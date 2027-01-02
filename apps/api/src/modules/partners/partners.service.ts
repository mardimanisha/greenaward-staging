import { ConflictException, ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import type { Partner, PartnerApi } from '@gaf/checklist-schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import type { Actor } from '../../auth/actor';
import { newPartnerKey, partnerKeyHash, partnerToday } from '../../auth/partner-key';
import { DatabaseService } from '../../database/database.service';
import { Prisma, type Partner as Row } from '../../generated/prisma/client';
import type { PartnerDto, UpdatePartnerDto } from './partners.dto';

const ymd = (d: Date | null | undefined) => d?.toISOString().slice(0, 10);
const day = (s?: string) => (s ? new Date(`${s}T00:00:00Z`) : null);
const local = (d: Date | null) => d?.toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
const view = (r: Row, use?: { last?: Date | null; calls?: number | null }): Partner => ({
  id: r.id, name: r.name, email: r.email ?? undefined, schemes: r.schemes, apis: r.apis as PartnerApi[], expiresOn: ymd(r.expiresOn), keyEnd: r.keyEnd ?? undefined,
  keyOn: local(r.keyAt), keyBy: r.keyBy ?? undefined, stoppedOn: local(r.stoppedAt), lastUsedOn: ymd(use?.last), calls: use?.calls ?? 0, version: r.version,
});

/** Which ports and other organisations may read the API, and their keys. A key is shown once; only its hash is kept. */
@Injectable()
export class PartnersService {
  constructor(private readonly database: DatabaseService, private readonly log: AuditLogService) {}
  private get db() { return this.database.db; }

  async list(): Promise<Partner[]> {
    const since = new Date(partnerToday().getTime() - 29 * 864e5);
    const [rows, last, month] = await Promise.all([
      this.db.partner.findMany({ orderBy: { name: 'asc' } }),
      this.db.partnerUse.groupBy({ by: ['partnerId'], _max: { day: true } }),
      this.db.partnerUse.groupBy({ by: ['partnerId'], where: { day: { gte: since } }, _sum: { calls: true } }),
    ]);
    const lastOf = new Map(last.map((r) => [r.partnerId, r._max.day])), callsOf = new Map(month.map((r) => [r.partnerId, r._sum.calls]));
    return rows.map((r) => view(r, { last: lastOf.get(r.id), calls: callsOf.get(r.id) }));
  }
  private async one(id: string) { return (await this.list()).find((p) => p.id === id)!; }

  private async found(actor: Actor, id: string) {
    const row = await this.db.partner.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    this.within(actor, row.schemes);
    return row;
  }
  /** Nobody gives access to a workspace they cannot open themselves. */
  private within(actor: Actor, schemes: readonly string[]) {
    if (schemes.some((s) => !(actor.schemes as string[]).includes(s))) throw new ForbiddenException('You can only manage access to workspaces that you can open yourself.');
  }
  private fields(dto: PartnerDto) {
    if (dto.expiresOn && day(dto.expiresOn)! < partnerToday()) throw new BadRequestException('The end date is in the past.');
    return { name: dto.name, email: dto.email ?? null, schemes: dto.schemes, apis: dto.apis, expiresOn: day(dto.expiresOn) };
  }
  private key(actor: Actor) {
    const key = newPartnerKey();
    return { key, data: { keyHash: partnerKeyHash(key), keyEnd: key.slice(-4), keyAt: new Date(), keyBy: actor.name, stoppedAt: null } };
  }
  private async unique<T>(job: () => Promise<T>): Promise<T> {
    try { return await job(); } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('There is already an organisation with this name.');
      throw e;
    }
  }

  async add(actor: Actor, dto: PartnerDto) {
    this.within(actor, dto.schemes);
    const { key, data } = this.key(actor), fields = this.fields(dto);
    const id = await this.unique(() => this.db.$transaction(async (tx) => {
      const r = await tx.partner.create({ data: { ...fields, ...data } });
      await this.log.record(actor, { action: 'partner.add', entity: 'partner', entityId: r.id, after: { ...dto, keyEnd: data.keyEnd } }, tx);
      return r.id;
    }));
    return { partner: await this.one(id), key };
  }

  async change(actor: Actor, id: string, { version, ...dto }: UpdatePartnerDto) {
    const before = await this.found(actor, id);
    this.within(actor, dto.schemes);
    const same = dto.expiresOn && dto.expiresOn === ymd(before.expiresOn);
    const fields = same ? { ...this.fields({ ...dto, expiresOn: undefined }), expiresOn: before.expiresOn } : this.fields(dto);
    await this.unique(() => this.db.$transaction(async (tx) => {
      const r = await tx.partner.updateMany({ where: { id, version }, data: { ...fields, version: { increment: 1 } } });
      if (!r.count) throw new ConflictException('Someone else changed this organisation. Reload the page and try again.');
      await this.log.record(actor, { action: 'partner.change', entity: 'partner', entityId: id, before: { name: before.name, email: before.email, schemes: before.schemes, apis: before.apis, expiresOn: ymd(before.expiresOn) ?? null }, after: { ...dto } }, tx);
    }));
    return this.one(id);
  }

  /** A new key. The old one stops working at once; an organisation whose access was stopped gets access again. */
  async newKey(actor: Actor, id: string) {
    const before = await this.found(actor, id);
    if (before.expiresOn && before.expiresOn < partnerToday()) throw new BadRequestException('The end date has passed. Change the end date first.');
    const { key, data } = this.key(actor);
    await this.db.$transaction(async (tx) => {
      await tx.partner.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
      await this.log.record(actor, { action: 'partner.key', entity: 'partner', entityId: id, before: { keyEnd: before.keyEnd }, after: { keyEnd: data.keyEnd } }, tx);
    });
    return { partner: await this.one(id), key };
  }

  async stop(actor: Actor, id: string) {
    const before = await this.found(actor, id);
    if (before.keyHash) await this.db.$transaction(async (tx) => {
      await tx.partner.update({ where: { id }, data: { keyHash: null, keyEnd: null, stoppedAt: new Date(), version: { increment: 1 } } });
      await this.log.record(actor, { action: 'partner.stop', entity: 'partner', entityId: id, before: { keyEnd: before.keyEnd } }, tx);
    });
    return this.one(id);
  }
}
