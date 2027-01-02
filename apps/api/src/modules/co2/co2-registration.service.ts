import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CO2_COMPLIANT_DAYS, CO2_REMINDER_DAYS, co2Compliance, co2Errors, co2Result, co2TripKey, co2Warnings, isCo2Sharing, type Co2Sharing, type Co2SharingChoice, type Co2TripInput, type Co2Warning } from '@gaf/checklist-schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import type { Actor, ClientActor, ClientWorkspace } from '../../auth/actor';
import { assertInScheme } from '../../auth/scheme-access';
import { assertVesselInScope, inScope, vesselScope } from '../../auth/vessel-scope';
import { DatabaseService } from '../../database/database.service';
import { Prisma, type Co2Trip } from '../../generated/prisma/client';
import { MailService } from '../../mail/mail.service';
import { defaultTo, nameFor, vesselRecipients } from '../../mail/recipients';
import { co2Reminder } from '../../mail/templates';
import type { Co2SettingsDto, Co2ShipDto, Co2TripDto, ImportCo2TripsDto, SaveCo2TripDto, StaffCo2ShipDto } from './co2.dto';

const ymd = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
const date = (s: string) => new Date(`${s}T00:00:00Z`);
/** The day in Amsterdam, where Green Award works. */
export const co2Today = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' });
const yearBefore = (today: string) => { const d = date(today); d.setUTCFullYear(d.getUTCFullYear() - 1); return d; };
const isDuplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const SAME_TRIP = 'This trip is already registered: same vessel, dates, ports, fuel and distance.';
/** A terminal is a place: it makes no trips. */
export const SAILS = { scheme: 'inland', active: true, shipType: { code: { not: 'terminal' } } } as const;

/** What a trip looks like to the portal and the console. Times are the clock time on board. */
export interface Co2TripView extends Co2TripInput {
  id: string; vesselId: string; draft: boolean; factor: number | null; co2Kg: number | null; warnings: Co2Warning[];
  registeredOn: string; checkedOn: string | null; checkedBy: string | null;
}
export interface Co2ShipView {
  vesselId: string; name: string; ref: string; company: string; passengers: boolean;
  signedUpOn: string | null; defaultFuel: string | null; cemtClass: string | null; reminderDays: number; remindedOn: string | null; lastRegisteredOn: string | null;
  /** Complete trips of the last 12 months. */
  trips: number; co2Kg: number;
  /** Trips that stand out and nobody looked at. */
  toCheck: number;
  /** What the company that has the vessel now allows ports to see; null without a choice, and then nothing is shared. */
  sharing: Co2SharingChoice | null;
}

/** The columns of a trip, worked out from what was entered. */
export function co2Row(t: Co2TripInput, draft = false) {
  const r = co2Result(t), clock = (s?: string) => (s ? new Date(`${s}Z`) : null);
  const fuelKnown = r || t.fuelStart === undefined || t.fuelEnd === undefined;
  return {
    draft, loaded: t.loaded ?? null, departedAt: clock(t.departedAt), arrivedAt: clock(t.arrivedAt), origin: t.origin?.trim() || null, destination: t.destination?.trim() || null,
    fuelStart: t.fuelStart ?? null, bunkered: t.bunkered ?? null, fuelEnd: t.fuelEnd ?? null, litres: r?.litres ?? (fuelKnown ? t.litres ?? null : null), km: t.km ?? null, fuel: t.fuel ?? null,
    tons: t.tons ?? null, passengers: t.passengers ?? null, factor: r?.factor ?? null, co2Kg: r?.kg ?? null, warnings: draft ? [] : co2Warnings(t), key: draft ? null : co2TripKey(t),
  };
}
function tripView(r: Co2Trip): Co2TripView {
  const n = (d: Prisma.Decimal | number | null) => (d === null ? undefined : Number(d)), t = (d: Date | null) => d?.toISOString().slice(0, 16);
  return {
    id: r.id, vesselId: r.vesselId, draft: r.draft, loaded: r.loaded ?? undefined, departedAt: t(r.departedAt), arrivedAt: t(r.arrivedAt), origin: r.origin ?? undefined, destination: r.destination ?? undefined,
    fuelStart: n(r.fuelStart), bunkered: n(r.bunkered), fuelEnd: n(r.fuelEnd), litres: n(r.litres), km: n(r.km), fuel: r.fuel ?? undefined, tons: n(r.tons), passengers: n(r.passengers),
    factor: n(r.factor) ?? null, co2Kg: n(r.co2Kg) ?? null, warnings: r.warnings as Co2Warning[], registeredOn: ymd(r.registeredOn)!, checkedOn: ymd(r.checkedOn), checkedBy: r.checkedBy,
  };
}
const inputOf = (d: Co2TripDto): Co2TripInput => ({
  loaded: d.loaded, departedAt: d.departedAt, arrivedAt: d.arrivedAt, origin: d.origin, destination: d.destination, fuelStart: d.fuelStart, bunkered: d.bunkered, fuelEnd: d.fuelEnd,
  litres: d.litres, km: d.km, fuel: d.fuel, tons: d.tons, passengers: d.passengers,
});

/** The newest choice counts: the one kept with the registration, or the one on the application form. A choice of an earlier owner does not count. */
function sharingOf(v: { companyId: string; co2Ship: { sharing: string | null; sharingAt: Date | null; sharingBy: string | null; sharingCompanyId: string | null } | null }, form?: { value: Co2Sharing; at: Date }): Co2SharingChoice | null {
  const s = v.co2Ship, own = s && isCo2Sharing(s.sharing) && s.sharingAt && s.sharingCompanyId === v.companyId ? { value: s.sharing, at: s.sharingAt } : undefined;
  if (own && (!form || own.at >= form.at)) return { value: own.value, on: co2Today(own.at), by: s!.sharingBy ?? undefined };
  return form ? { value: form.value, on: co2Today(form.at) } : null;
}
const sharingData = (sharing: Co2Sharing | undefined, by: string, companyId: string) => (sharing ? { sharing, sharingAt: new Date(), sharingBy: by, sharingCompanyId: companyId } : {});

/** The Inland CO2 registration: trips, compliance and reminders. The rules are in @gaf/checklist-schema (co2.ts). */
@Injectable()
export class Co2RegistrationService {
  constructor(private readonly database: DatabaseService, private readonly log: AuditLogService, private readonly mail: MailService) {}
  private get db() { return this.database.db; }

  async settings() {
    const s = await this.db.co2Setting.findUnique({ where: { scheme: 'inland' } });
    return { compliantDays: s?.compliantDays ?? CO2_COMPLIANT_DAYS, autoReminders: s?.autoReminders ?? false };
  }

  /** The vessels with their registration. `companyId`: what the people of that company may see of it. */
  private async ships(where: Prisma.VesselWhereInput, companyId?: string): Promise<Co2ShipView[]> {
    const vessels = await this.db.vessel.findMany({
      where, orderBy: { name: 'asc' }, select: { id: true, name: true, ref: true, companyId: true, shipType: { select: { code: true } }, company: { select: { name: true } }, co2Ship: true },
    });
    const trips = { draft: false, vessel: where };
    const own = companyId ? { companyId } : {};
    const [last, year, check, asked] = await Promise.all([
      this.db.co2Trip.groupBy({ by: ['vesselId'], where: trips, _max: { registeredOn: true } }),
      this.db.co2Trip.groupBy({ by: ['vesselId'], where: { ...trips, ...own, departedAt: { gte: yearBefore(co2Today()) } }, _count: { _all: true }, _sum: { co2Kg: true } }),
      this.db.co2Trip.groupBy({ by: ['vesselId'], where: { ...trips, ...own, checkedOn: null, warnings: { isEmpty: false } }, _count: { _all: true } }),
      this.formChoices(),
    ]);
    const lastOf = new Map(last.map((r) => [r.vesselId, r._max.registeredOn])), yearOf = new Map(year.map((r) => [r.vesselId, r])), checkOf = new Map(check.map((r) => [r.vesselId, r._count._all]));
    return vessels.map((v) => ({
      vesselId: v.id, name: v.name, ref: v.ref, company: v.company.name, passengers: /cruise|passenger/.test(v.shipType.code),
      signedUpOn: ymd(v.co2Ship?.signedUpOn), defaultFuel: v.co2Ship?.defaultFuel ?? null, cemtClass: v.co2Ship?.cemtClass ?? null, reminderDays: v.co2Ship?.reminderDays ?? CO2_REMINDER_DAYS,
      remindedOn: ymd(v.co2Ship?.remindedOn), lastRegisteredOn: ymd(lastOf.get(v.id)), trips: yearOf.get(v.id)?._count._all ?? 0, co2Kg: Number(yearOf.get(v.id)?._sum.co2Kg ?? 0), toCheck: checkOf.get(v.id) ?? 0,
      sharing: sharingOf(v, asked.get(`${v.id}|${v.companyId}`)),
    }));
  }

  /** The newest answer about sharing on an application form, by vessel and company. */
  private async formChoices() {
    const rows = await this.db.$queryRaw<{ vessel_id: string; company_id: string; value: string; at: Date }[]>`
      SELECT DISTINCT ON (vessel_id, company_id) vessel_id, company_id, answers->>'co2' AS value, submitted_at AS at FROM gaf.applications
      WHERE scheme = 'inland' AND answers->>'co2' IN ('shared', 'anonymous', 'not-shared') ORDER BY vessel_id, company_id, submitted_at DESC`;
    return new Map(rows.map((r) => [`${r.vessel_id}|${r.company_id}`, { value: r.value as Co2Sharing, at: r.at }]));
  }

  /* ---------- clients ---------- */

  private async ownVessel(w: ClientWorkspace, vesselId: string) {
    const vessel = await this.db.vessel.findFirst({ where: { ...SAILS, id: vesselId, companyId: w.companyId }, select: { id: true, name: true } });
    if (!vessel) throw new NotFoundException('This vessel is not in your account.');
    assertVesselInScope(await vesselScope(this.db, w.contactId), vessel.id);
    return vessel;
  }
  private async ownTrip(w: ClientWorkspace, id: string) {
    const trip = await this.db.co2Trip.findFirst({ where: { id, companyId: w.companyId } });
    if (!trip) throw new NotFoundException('This trip is not in your account.');
    return { trip, vessel: await this.ownVessel(w, trip.vesselId) };
  }

  async clientOverview(w: ClientWorkspace) {
    const where = { ...SAILS, companyId: w.companyId, id: inScope(await vesselScope(this.db, w.contactId)) };
    const [{ compliantDays }, ships] = await Promise.all([this.settings(), this.ships(where, w.companyId)]);
    return { compliantDays, ships };
  }

  /** The trips of one vessel in a year, or in the last 12 months, newest first, and always the unfinished ones. */
  async clientTrips(w: ClientWorkspace, vesselId: string, year?: number) {
    await this.ownVessel(w, vesselId);
    const when = year ? { gte: date(`${year}-01-01`), lt: date(`${year + 1}-01-01`) } : { gte: yearBefore(co2Today()) };
    const rows = await this.db.co2Trip.findMany({
      where: { vesselId, companyId: w.companyId, OR: [{ draft: true }, { departedAt: when }] },
      orderBy: [{ departedAt: { sort: 'desc', nulls: 'first' } }, { id: 'asc' }], take: 5000,
    });
    return rows.map(tripView);
  }

  async saveShip(client: ClientActor, w: ClientWorkspace, vesselId: string, dto: Co2ShipDto) {
    const vessel = await this.ownVessel(w, vesselId);
    const person = dto.sharing ? await this.db.clientContact.findUnique({ where: { id: w.contactId }, select: { name: true } }) : null;
    const data = { defaultFuel: dto.defaultFuel ?? null, cemtClass: dto.cemtClass ?? null, reminderDays: dto.reminderDays ?? CO2_REMINDER_DAYS, ...sharingData(dto.sharing, person?.name ?? w.companyName, w.companyId) };
    await this.db.$transaction(async (tx) => {
      const r = await tx.co2Ship.upsert({ where: { vesselId }, create: { vesselId, signedUpOn: date(co2Today()), ...data }, update: data });
      await this.log.record({ userId: client.userId }, { action: 'portal.co2-ship', entity: 'vessel', entityId: vesselId, scheme: 'inland', after: { vessel: vessel.name, signedUpOn: ymd(r.signedUpOn), ...dto } }, tx);
    });
    return this.clientOverview(w);
  }

  /** A first trip also signs the vessel up. */
  private signUp = (tx: Prisma.TransactionClient, vesselId: string) => tx.co2Ship.createMany({ data: [{ vesselId, signedUpOn: date(co2Today()) }], skipDuplicates: true });

  async saveTrip(client: ClientActor, w: ClientWorkspace, dto: SaveCo2TripDto, id?: string) {
    const before = id ? await this.ownTrip(w, id) : null;
    const vessel = before?.vessel ?? (await this.ownVessel(w, dto.vesselId));
    const today = co2Today(), input = inputOf(dto), draft = !!dto.draft;
    if (draft && before && !before.trip.draft) throw new BadRequestException('This trip is already registered. Save it complete, or delete it.');
    const wrong = draft ? [] : co2Errors(input, today);
    if (wrong.length) throw new BadRequestException(wrong);
    // An impossible day such as 30 February would otherwise be refused by the database.
    for (const d of [input.departedAt, input.arrivedAt]) if (d && Number.isNaN(Date.parse(`${d}Z`))) throw new BadRequestException('Enter a valid date.');
    const row = co2Row(input, draft);
    try {
      return await this.db.$transaction(async (tx) => {
        await this.signUp(tx, vessel.id);
        const mine = { registeredBy: client.userId, registeredOn: date(today) };
        const r = before
          // A trip counts from the day it is complete; a later correction does not make it newer. Green Award looks again after a change.
          ? await tx.co2Trip.update({ where: { id: before.trip.id }, data: { ...row, checkedOn: null, checkedBy: null, ...(before.trip.draft ? mine : {}) } })
          : await tx.co2Trip.create({ data: { ...row, vesselId: vessel.id, companyId: w.companyId, ...mine } });
        await this.log.record({ userId: client.userId }, { action: before ? 'portal.co2-trip-change' : 'portal.co2-trip', entity: 'co2_trip', entityId: r.id, scheme: 'inland', ...(before ? { before: { ...tripView(before.trip) } } : {}), after: { ...tripView(r), vessel: vessel.name } }, tx);
        return tripView(r);
      });
    } catch (e) { if (isDuplicate(e)) throw new ConflictException(SAME_TRIP); throw e; }
  }

  async deleteTrip(client: ClientActor, w: ClientWorkspace, id: string) {
    const { trip, vessel } = await this.ownTrip(w, id);
    await this.db.$transaction(async (tx) => {
      await tx.co2Trip.delete({ where: { id } });
      await this.log.record({ userId: client.userId }, { action: 'portal.co2-trip-delete', entity: 'co2_trip', entityId: id, scheme: 'inland', before: { ...tripView(trip), vessel: vessel.name } }, tx);
    });
  }

  /** Adds the good trips of a file; says which lines were refused and how many were there already. */
  async importTrips(client: ClientActor, w: ClientWorkspace, dto: ImportCo2TripsDto) {
    const vessel = await this.ownVessel(w, dto.vesselId), today = co2Today();
    const read = dto.rows.map((r) => ({ line: r.line, trip: inputOf(r), errors: co2Errors(inputOf(r), today) }));
    const good = read.filter((r) => !r.errors.length);
    const added = !good.length ? 0 : await this.db.$transaction(async (tx) => {
      await this.signUp(tx, vessel.id);
      const { count } = await tx.co2Trip.createMany({ skipDuplicates: true, data: good.map((r) => ({ ...co2Row(r.trip), vesselId: vessel.id, companyId: w.companyId, registeredBy: client.userId, registeredOn: date(today) })) });
      if (count) await this.log.record({ userId: client.userId }, { action: 'portal.co2-import', entity: 'vessel', entityId: vessel.id, scheme: 'inland', after: { vessel: vessel.name, trips: count } }, tx);
      return count;
    });
    return { added, duplicates: good.length - added, refused: read.filter((r) => r.errors.length).map(({ line, errors }) => ({ line, errors })) };
  }

  /* ---------- staff ---------- */

  async overview() {
    const [settings, ships] = await Promise.all([this.settings(), this.ships(SAILS)]);
    return { ...settings, ships };
  }

  /** The newest trips of a vessel, or the trips that stand out and nobody looked at. */
  async trips(vesselId?: string) {
    const where: Prisma.Co2TripWhereInput = { draft: false, vessel: SAILS, ...(vesselId ? { vesselId } : { checkedOn: null, warnings: { isEmpty: false } }) };
    const [total, rows] = await Promise.all([this.db.co2Trip.count({ where }), this.db.co2Trip.findMany({ where, orderBy: [{ departedAt: 'desc' }, { id: 'asc' }], take: 200 })]);
    return { total, trips: rows.map(tripView) };
  }

  async checked(actor: Actor, id: string) {
    const trip = await this.db.co2Trip.findUnique({ where: { id }, include: { vessel: { select: { scheme: true } } } });
    if (trip) assertInScheme(actor, trip.vessel);
    if (!trip || trip.draft) throw new NotFoundException();
    return this.db.$transaction(async (tx) => {
      const r = await tx.co2Trip.update({ where: { id }, data: { checkedOn: date(co2Today()), checkedBy: actor.name } });
      await this.log.record(actor, { action: 'co2.trip-checked', entity: 'co2_trip', entityId: id, scheme: 'inland', after: { warnings: trip.warnings } }, tx);
      return tripView(r);
    });
  }

  async saveSettings(actor: Actor, dto: Co2SettingsDto) {
    const before = await this.settings();
    await this.db.$transaction(async (tx) => {
      const data = { compliantDays: dto.compliantDays, autoReminders: dto.autoReminders, updatedBy: actor.userId };
      await tx.co2Setting.upsert({ where: { scheme: 'inland' }, create: { scheme: 'inland', ...data }, update: data });
      await this.log.record(actor, { action: 'co2.settings', entity: 'co2Setting', entityId: 'inland', scheme: 'inland', before, after: { ...dto } }, tx);
    });
    return this.settings();
  }

  private async sailing(actor: Actor, vesselId: string) {
    assertInScheme(actor, await this.db.vessel.findUnique({ where: { id: vesselId }, select: { scheme: true } }));
    const [ship] = await this.ships({ ...SAILS, id: vesselId });
    if (!ship) throw new NotFoundException('This vessel cannot take part in the CO₂ registration.');
    return ship;
  }

  /** Signs a vessel up, or changes its start day or reminder. What is left out stays as it is. */
  async staffShip(actor: Actor, vesselId: string, dto: StaffCo2ShipDto) {
    const ship = await this.sailing(actor, vesselId), today = co2Today();
    const { companyId } = await this.db.vessel.findUniqueOrThrow({ where: { id: vesselId }, select: { companyId: true } });
    if (dto.signedUpOn && dto.signedUpOn > today) throw new BadRequestException('The start day cannot be in the future.');
    const data = { ...(dto.defaultFuel ? { defaultFuel: dto.defaultFuel } : {}), ...(dto.cemtClass ? { cemtClass: dto.cemtClass } : {}), ...(dto.reminderDays ? { reminderDays: dto.reminderDays } : {}), ...sharingData(dto.sharing, actor.name, companyId) };
    await this.db.$transaction(async (tx) => {
      await tx.co2Ship.upsert({ where: { vesselId }, create: { vesselId, signedUpOn: date(dto.signedUpOn ?? today), ...data }, update: { ...data, ...(dto.signedUpOn ? { signedUpOn: date(dto.signedUpOn) } : {}) } });
      await this.log.record(actor, { action: 'co2.ship', entity: 'vessel', entityId: vesselId, scheme: 'inland', before: { signedUpOn: ship.signedUpOn, reminderDays: ship.reminderDays, sharing: ship.sharing?.value ?? null }, after: { ...dto } }, tx);
    });
    return this.sailing(actor, vesselId);
  }

  /* ---------- reminders ---------- */

  /** Emails the client and answers the addresses. The day is noted first, so two servers or a double click never send the same reminder twice; null when another run was first. */
  private async sendReminder(ship: Co2ShipView, compliantDays: number, actor: Actor | null): Promise<string[] | null> {
    const today = co2Today(), before = ship.remindedOn ? date(ship.remindedOn) : null;
    const claim = await this.db.co2Ship.updateMany({ where: { vesselId: ship.vesselId, remindedOn: before }, data: { remindedOn: date(today) } });
    if (!claim.count) return null;
    const list = await vesselRecipients(this.db, ship.vesselId), to = defaultTo(list), c = co2Compliance(ship, today, compliantDays);
    const long = (d: string) => date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const sent = await this.mail.send(co2Reminder({
      to, name: nameFor(list, to), vessel: ship.name, eni: ship.ref, last: ship.lastRegisteredOn && long(ship.lastRegisteredOn), until: long(c.until!), lapsed: c.state === 'lapsed', url: `${this.mail.portalUrl}/inland/co2/`,
    }));
    if (!sent.length) await this.db.co2Ship.updateMany({ where: { vesselId: ship.vesselId, remindedOn: date(today) }, data: { remindedOn: before } });
    else await this.log.record(actor, { action: 'co2.reminder', entity: 'vessel', entityId: ship.vesselId, scheme: 'inland', after: { to: sent, automatic: !actor } });
    return sent;
  }

  async remind(actor: Actor, vesselId: string) {
    const ship = await this.sailing(actor, vesselId), { compliantDays } = await this.settings(), today = co2Today();
    if (!ship.signedUpOn) throw new BadRequestException('This vessel is not signed up for the CO₂ registration.');
    if (ship.remindedOn === today) throw new ConflictException('A reminder was already sent today.');
    const emailedTo = await this.sendReminder(ship, compliantDays, actor);
    if (!emailedTo) throw new ConflictException('A reminder was already sent today.');
    if (!emailedTo.length) throw new BadRequestException('The reminder was not sent. Check that the vessel or its company has a contact with an email address.');
    return { ...(await this.sailing(actor, vesselId)), emailedTo };
  }

  /** Reminds every vessel that is due. Used by the button in the console and by the daily job. */
  async remindDue(actor: Actor | null) {
    const { compliantDays, ships } = await this.overview(), today = co2Today();
    const due = ships.filter((s) => co2Compliance(s, today, compliantDays).remind), failed: string[] = [];
    let sent = 0;
    for (const s of due) {
      const to = await this.sendReminder(s, compliantDays, actor);
      if (to?.length) sent++; else if (to) failed.push(s.name);
    }
    return { sent, failed };
  }
}
