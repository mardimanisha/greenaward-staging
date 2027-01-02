import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { applyGhg, clientGhg, GHG_FIRST_YEAR, GHG_FUELS, GHG_LEVEL2_FROM, GhgError, type ClientGhg, type GhgAction, type GhgConsent, type GhgData, type GhgFuels, type GhgMethane, type GhgRecord } from '@gaf/checklist-schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import type { Actor, ClientActor, ClientWorkspace } from '../../auth/actor';
import { assertInScheme } from '../../auth/scheme-access';
import { assertVesselInScope, inScope, vesselScope } from '../../auth/vessel-scope';
import { DatabaseService } from '../../database/database.service';
import { Prisma, type GhgRecord as Row } from '../../generated/prisma/client';
import { MailService } from '../../mail/mail.service';
import { companyRecipients, defaultTo, nameFor, vesselRecipients } from '../../mail/recipients';
import { ghgConsentRequest, ghgDataRequest, ghgLabelGiven } from '../../mail/templates';
import type { GhgActionDto, GhgAnswerDto, GhgSendDto } from './ghg.dto';

const DATES = ['requestedOn', 'receivedOn', 'refusedOn', 'excludedOn', 'assessedOn', 'informedOn', 'consentAskedOn', 'consentOn', 'publishedOn', 'sentOn'] as const;
const TEXTS = ['engine', 'method', 'verifier', 'otherSource', 'assessedBy', 'label', 'suggested', 'reason', 'note', 'sentBy', 'consentBy', 'companyId'] as const;
const NUMBERS = ['cii', 'otherShare', 'level2From'] as const;
const ymd = (d: Date | null) => d?.toISOString().slice(0, 10);
const day = (s: string | undefined) => (s ? new Date(`${s}T00:00:00Z`) : null);
/** The day in Amsterdam, where Green Award works. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
const thisYear = () => Number(today().slice(0, 4));
const isDuplicate = (e: unknown) => (e as { code?: string })?.code === 'P2002';

const NO_ADDRESS = 'There is no email address for this ship or its company. Add a contact in the register first.';

/** A database row as the shared rules use it: numbers and dates as text, empty fields left out. */
function toRecord(r: Row): GhgRecord {
  const fuels: GhgFuels = {};
  for (const f of GHG_FUELS) if (r[f.key] !== null) fuels[f.key] = Number(r[f.key]);
  const out: Record<string, unknown> = {
    vesselId: r.vesselId, year: r.year, newShip: r.newShip || undefined, from: ymd(r.periodFrom), to: ymd(r.periodTo),
    methane: (r.methane as GhgMethane | null) ?? undefined, consent: (r.consent as GhgConsent | null) ?? undefined,
    fuels: Object.keys(fuels).length ? fuels : undefined, sent: (r.sent as GhgData | null) ?? undefined, updatedOn: ymd(r.updatedOn), updatedBy: r.updatedBy, version: r.version,
  };
  for (const k of DATES) out[k] = ymd(r[k]);
  for (const k of TEXTS) out[k] = r[k] ?? undefined;
  for (const k of NUMBERS) out[k] = r[k] === null ? undefined : Number(r[k]);
  return out as unknown as GhgRecord;
}
function toRow(r: GhgRecord) {
  return {
    newShip: !!r.newShip, periodFrom: day(r.from), periodTo: day(r.to), methane: r.methane ?? null, consent: r.consent ?? null,
    updatedOn: day(r.updatedOn)!, updatedBy: r.updatedBy, version: r.version, sent: r.sent ? (r.sent as Prisma.InputJsonObject) : Prisma.DbNull,
    ...Object.fromEntries(GHG_FUELS.map((f) => [f.key, r.fuels?.[f.key] ?? null])),
    ...Object.fromEntries(DATES.map((k) => [k, day(r[k])])),
    ...Object.fromEntries([...TEXTS, ...NUMBERS].map((k) => [k, r[k] ?? null])),
  } satisfies Omit<Prisma.GhgRecordUncheckedCreateInput, 'scheme' | 'vesselId' | 'year'>;
}

/** The yearly GHG records. The rules are in @gaf/checklist-schema (ghg.ts); this stores them and keeps the certificate's label in step. */
@Injectable()
export class GhgService {
  constructor(private readonly database: DatabaseService, private readonly log: AuditLogService, private readonly mail: MailService) {}
  private get db() { return this.database.db; }

  private async level2From() {
    const s = await this.db.ghgSetting.findUnique({ where: { scheme: 'sea' } });
    return s ? Number(s.level2From) : GHG_LEVEL2_FROM;
  }

  async list() {
    const [rows, level2From] = await Promise.all([this.db.ghgRecord.findMany({ where: { scheme: 'sea' }, orderBy: [{ year: 'desc' }, { vesselId: 'asc' }] }), this.level2From()]);
    return { level2From, records: rows.map(toRecord) };
  }

  async settings(actor: Actor, level2From: number) {
    const before = await this.level2From();
    await this.db.$transaction(async (tx) => {
      await tx.ghgSetting.upsert({ where: { scheme: 'sea' }, create: { scheme: 'sea', level2From, updatedBy: actor.userId }, update: { level2From, updatedBy: actor.userId } });
      await this.log.record(actor, { action: 'ghg.settings', entity: 'ghgSetting', entityId: 'sea', scheme: 'sea', before: { level2From: before }, after: { level2From } }, tx);
    });
    return { level2From };
  }

  /** One step by the staff. With `email` the client is written to as well; if that fails, the step is taken back. */
  async act(actor: Actor, vesselId: string, year: number, dto: GhgActionDto) {
    const vessel = assertInScheme(actor, await this.db.vessel.findUnique({ where: { id: vesselId }, select: { id: true, scheme: true } }));
    if (vessel.scheme !== 'sea') throw new BadRequestException('Only Seagoing ships have a GHG label.');
    if (year < GHG_FIRST_YEAR || year > thisYear()) throw new BadRequestException(`The year must be from ${GHG_FIRST_YEAR} up to this year.`);
    const { version, email, ...action } = dto;
    if (!email) return this.change(actor, vesselId, year, version, action as GhgAction, actor.name);

    if (!['request', 'inform', 'askConsent'].includes(dto.kind)) throw new BadRequestException('This step has no email.');
    if (!defaultTo(await vesselRecipients(this.db, vesselId)).length) throw new BadRequestException(NO_ADDRESS);
    const done = await this.change(actor, vesselId, year, version, { ...action, on: today() } as GhgAction, actor.name);
    const emailedTo = dto.kind === 'request' ? await this.mailRequest(year, [vesselId]) : await this.mailLabel(done.record, dto.kind === 'inform');
    if (!emailedTo.length) { await this.undo(done.record, done.before); throw new BadRequestException('The email could not be sent, so nothing was recorded. Try again, or email the client yourself and record the date.'); }
    await this.log.record(actor, { action: 'ghg.email', entity: 'vessel', entityId: vesselId, scheme: 'sea', after: { year, kind: dto.kind, to: emailedTo } });
    return { record: done.record, certificate: done.certificate, emailedTo };
  }

  /** Asks for the fuel data of this year: one email per company, about all its ships in the list. */
  async request(actor: Actor, vesselIds: string[]) {
    assertInScheme(actor, { scheme: 'sea' });
    const year = thisYear();
    const vessels = await this.db.vessel.findMany({ where: { id: { in: vesselIds }, scheme: 'sea', active: true }, orderBy: { name: 'asc' }, select: { id: true, companyId: true, company: { select: { name: true } } } });
    const companies = new Map<string, typeof vessels>();
    for (const v of vessels) companies.set(v.companyId, [...(companies.get(v.companyId) ?? []), v]);
    const failed: string[] = [], records: GhgRecord[] = [];
    let sent = 0;
    for (const ships of companies.values()) {
      const done: { record: GhgRecord; before: Row | null }[] = [];
      for (const v of ships) {
        const now = await this.db.ghgRecord.findUnique({ where: { vesselId_year: { vesselId: v.id, year } } });
        // Data that is already in, or a label that is decided, is not asked for again.
        if (now?.assessedOn || now?.receivedOn) continue;
        try { done.push(await this.change(actor, v.id, year, now?.version ?? 0, { kind: 'request', on: today() }, actor.name)); } catch (e) { if (!(e instanceof ConflictException)) throw e; }
      }
      if (!done.length) continue;
      const to = await this.mailRequest(year, done.map((d) => d.record.vesselId));
      if (!to.length) { for (const d of done) await this.undo(d.record, d.before); failed.push(ships[0]!.company.name); continue; }
      sent++; records.push(...done.map((d) => d.record));
      await this.log.record(actor, { action: 'ghg.email', entity: 'company', entityId: ships[0]!.companyId, scheme: 'sea', after: { year, kind: 'request', to, ships: done.map((d) => d.record.vesselId) } });
    }
    return { sent, failed, records };
  }

  /* ---------- the client ---------- */

  async clientList(w: ClientWorkspace) {
    const year = thisYear();
    const ships = await this.db.vessel.findMany({
      where: { scheme: 'sea', companyId: w.companyId, id: inScope(await vesselScope(this.db, w.contactId)) }, orderBy: { name: 'asc' },
      select: { id: true, name: true, ref: true, active: true, certificates: { where: { scope: 'ship', withdrawnAt: null }, select: { id: true }, take: 1 }, ghgRecords: { orderBy: { year: 'desc' } } },
    });
    return {
      year,
      ships: ships.flatMap((v) => {
        const records = v.ghgRecords.map(toRecord), view = (y: number) => this.view(v.id, y, records, w);
        const mine = records.filter((r) => r.year !== year).map((r) => view(r.year)).filter((x) => x.state !== 'previous');
        // Only certified ships get a label; the others keep what was recorded.
        const years = [...((v.active && v.certificates.length) || records.some((r) => r.year === year) ? [view(year)] : []), ...mine];
        return years.length ? [{ vesselId: v.id, name: v.name, ref: v.ref, years }] : [];
      }),
    };
  }
  private view(vesselId: string, year: number, records: GhgRecord[], w: ClientWorkspace): ClientGhg {
    return clientGhg(vesselId, year, records.find((r) => r.year === year), records.filter((r) => r.year < year).sort((a, b) => b.year - a.year)[0], w.companyId, thisYear());
  }

  private async clientChange(client: ClientActor, w: ClientWorkspace, vesselId: string, year: number, version: number, action: GhgAction) {
    const vessel = await this.db.vessel.findFirst({ where: { id: vesselId, scheme: 'sea', companyId: w.companyId }, select: { id: true, active: true, certificates: { where: { scope: 'ship', withdrawnAt: null }, select: { id: true }, take: 1 } } });
    if (!vessel) throw new NotFoundException('This ship is not in your account.');
    assertVesselInScope(await vesselScope(this.db, w.contactId), vesselId);
    const records = async () => (await this.db.ghgRecord.findMany({ where: { vesselId } })).map(toRecord);
    const before = this.view(vesselId, year, await records(), w);
    if (action.kind === 'send' && !(before.version || (vessel.active && vessel.certificates.length))) throw new BadRequestException('Only a certified ship gets a GHG label.');
    if (action.kind === 'send' ? !before.maySend : !before.mayAnswer) throw new ConflictException(action.kind === 'send' ? 'Green Award has already decided on this label. Email Green Award to change the data.' : 'This label cannot be answered now. Email Green Award to change your answer.');
    const contact = await this.db.clientContact.findUniqueOrThrow({ where: { id: w.contactId }, select: { name: true } });
    await this.change({ userId: client.userId }, vesselId, year, version, action, contact.name, 'portal.ghg');
    return this.view(vesselId, year, await records(), w);
  }
  clientSend(client: ClientActor, w: ClientWorkspace, vesselId: string, dto: GhgSendDto) {
    return this.clientChange(client, w, vesselId, thisYear(), dto.version, { kind: 'send', data: JSON.parse(JSON.stringify(dto.data)) as GhgData });
  }
  clientAnswer(client: ClientActor, w: ClientWorkspace, vesselId: string, year: number, dto: GhgAnswerDto) {
    return this.clientChange(client, w, vesselId, year, dto.version, { kind: 'answer', answer: dto.answer });
  }

  /* ---------- both ---------- */

  private async change(actor: Actor | { userId: string }, vesselId: string, year: number, version: number, action: GhgAction, by: string, logAs = 'ghg') {
    const [vessel, row, last, level2From] = await Promise.all([
      this.db.vessel.findUniqueOrThrow({ where: { id: vesselId }, select: { companyId: true } }),
      this.db.ghgRecord.findUnique({ where: { vesselId_year: { vesselId, year } } }),
      this.db.ghgRecord.findFirst({ where: { vesselId, year: { lt: year } }, orderBy: { year: 'desc' } }),
      this.level2From(),
    ]);
    const changed = () => new ConflictException('Someone else just changed this GHG record. Reload and try again.');
    if ((row?.version ?? 0) !== version) throw changed();
    let next: GhgRecord;
    try {
      next = applyGhg(row ? toRecord(row) : undefined, action, { vesselId, year, today: today(), by, level2From, previous: last ? toRecord(last) : undefined, companyId: vessel.companyId });
    } catch (e) {
      if (e instanceof GhgError) throw new BadRequestException(e.message);
      throw e;
    }

    try {
      return await this.db.$transaction(async (tx) => {
        const data = toRow(next);
        if (row) {
          const { count } = await tx.ghgRecord.updateMany({ where: { id: row.id, version }, data });
          if (!count) throw changed();
        } else await tx.ghgRecord.create({ data: { scheme: 'sea', vesselId, year, ...data } });
        const certificate = action.kind === 'assess' ? await this.toCertificate(tx, vesselId, year, next.label ?? null) : null;
        await this.log.record(actor, {
          action: `${logAs}.${action.kind}`, entity: 'vessel', entityId: vesselId, scheme: 'sea',
          before: { year, version, label: row?.label ?? null },
          after: {
            year, version: next.version, label: next.label ?? null, ...(next.reason ? { reason: next.reason } : {}), ...(certificate ? { certificate: certificate.id } : {}),
            ...(action.kind === 'send' ? { data: action.data as Prisma.InputJsonObject } : {}), ...(action.kind === 'answer' ? { answer: action.answer } : {}),
          },
        }, tx);
        return { record: next, certificate, before: row };
      });
    } catch (e) {
      if (isDuplicate(e)) throw changed();
      throw e;
    }
  }

  /** Takes back a step whose email did not go out, unless someone changed the record since. */
  private async undo(now: GhgRecord, before: Row | null) {
    const where = { vesselId: now.vesselId, year: now.year, version: now.version };
    if (!before) await this.db.ghgRecord.deleteMany({ where });
    else await this.db.ghgRecord.updateMany({ where, data: toRow(toRecord(before)) });
  }

  /** The link to the portal, only when someone at the company can sign in there. */
  private async portalLink(companyId: string) {
    return (await this.db.clientContact.count({ where: { companyId, access: 'Active' } })) ? `${this.mail.portalUrl}/sea/co2/` : undefined;
  }
  private async mailRequest(year: number, vesselIds: string[]) {
    const ships = await this.db.vessel.findMany({ where: { id: { in: vesselIds } }, orderBy: { name: 'asc' }, select: { id: true, name: true, ref: true, companyId: true } });
    const ofShip = ships.length === 1 ? await vesselRecipients(this.db, ships[0]!.id) : [], ofCompany = ofShip.length ? ofShip : await companyRecipients(this.db, ships[0]!.companyId);
    const list = ofCompany.length ? ofCompany : await vesselRecipients(this.db, ships[0]!.id), to = defaultTo(list);
    return to.length ? this.mail.send(ghgDataRequest({ to, name: nameFor(list, to), year, ships, url: await this.portalLink(ships[0]!.companyId) })) : [];
  }
  private async mailLabel(r: GhgRecord, given: boolean) {
    const ship = await this.db.vessel.findUniqueOrThrow({ where: { id: r.vesselId }, select: { name: true, ref: true, companyId: true } });
    const list = await vesselRecipients(this.db, r.vesselId), to = defaultTo(list);
    const p = { to, name: nameFor(list, to), year: r.year, ship: ship.name, imo: ship.ref, label: r.label!, url: await this.portalLink(ship.companyId) };
    return this.mail.send(given ? ghgLabelGiven({ ...p, agreed: r.consent === 'Yes' }) : ghgConsentRequest(p));
  }

  /** The label of the latest year also goes on the ship's current certificate record, where the lists, reports and portal read it. */
  private async toCertificate(tx: Prisma.TransactionClient, vesselId: string, year: number, ghgLabel: string | null) {
    if (await tx.ghgRecord.findFirst({ where: { vesselId, year: { gt: year }, assessedOn: { not: null } }, select: { id: true } })) return null;
    const cert = await tx.certificate.findFirst({ where: { vesselId, scheme: 'sea', scope: 'ship', withdrawnAt: null }, orderBy: { issuedOn: 'desc' }, select: { id: true } });
    if (!cert) return null;
    await tx.certificate.update({ where: { id: cert.id }, data: { ghgLabel } });
    return { id: cert.id, ghgLabel };
  }
}
