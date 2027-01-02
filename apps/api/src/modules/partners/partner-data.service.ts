import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CO2_ANONYMOUS_MIN, co2Compliance, splitLevel, type SchemeKey } from '@gaf/checklist-schema';
import { partnerToday } from '../../auth/partner-key';
import { DatabaseService } from '../../database/database.service';
import { Co2RegistrationService } from '../co2/co2-registration.service';
import type { PartnerCo2Query, PartnerShipsQuery, SHIP_STATUSES } from './partners.dto';

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const round = (n: number, digits = 0) => Math.round(n * 10 ** digits) / 10 ** digits;
const now = () => new Date().toISOString();

/** Everything ports can read about a ship. Only the fields named here leave the database: a new one also needs a line in apps/web/public/ports-api.html and in the test. */
export interface PartnerShip {
  /** IMO number (sea) or ENI number (inland). */
  number: string; name: string; type: string;
  certificateHolder: string;
  /** Sea only: an owner of an inland vessel is often a private person. */
  owner?: string | null;
  status: (typeof SHIP_STATUSES)[number];
  certificateNumber: string; issuedOn: string; validUntil: string; withdrawnOn: string | null;
  /** Inland only. */
  level?: string | null; platinum?: string[];
}
interface Sum { trips: number; litres: number; km: number; co2Kg: number; work: number }
interface PeriodRow extends Sum { vessel_id: string; company_id: string; to_check: number }

/** What a port reads with its key. Never add notes, contacts, reasons, trips or places here. */
@Injectable()
export class PartnerDataService {
  constructor(private readonly database: DatabaseService, private readonly co2: Co2RegistrationService) {}
  private get db() { return this.database.db; }

  /* ---------- certified ships ---------- */

  private async all(scheme: SchemeKey, ref?: string) {
    const today = ymd(partnerToday());
    const rows = await this.db.vessel.findMany({
      where: { scheme, ...(ref ? { ref } : {}), shipType: { code: { not: 'terminal' } }, certificates: { some: { scope: 'ship' } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        name: true, ref: true, owner: true, active: true, updatedAt: true, shipType: { select: { name: true } }, company: { select: { name: true, updatedAt: true } },
        certificates: {
          where: { scope: 'ship', issuedOn: { lte: partnerToday() } },
          select: { number: true, level: true, platinum: true, issuedOn: true, expiresOn: true, extendedTo: true, withdrawnAt: true, updatedAt: true, company: { select: { name: true } } },
        },
      },
    });
    return rows.flatMap((v) => {
      const certs = v.certificates.map((c) => {
        const until = ymd(c.extendedTo ?? c.expiresOn);
        return { ...c, until, state: c.withdrawnAt ? ('withdrawn' as const) : until < today ? ('expired' as const) : ('valid' as const) };
      });
      // The valid certificate, or else the newest one.
      const c = certs.sort((a, b) => Number(b.state === 'valid') - Number(a.state === 'valid') || b.issuedOn.getTime() - a.issuedOn.getTime() || b.until.localeCompare(a.until))[0];
      if (!c) return [];
      const ship: PartnerShip = {
        number: v.ref, name: v.name, type: v.shipType.name, certificateHolder: c.company.name, ...(scheme === 'sea' ? { owner: v.owner } : {}),
        status: c.state === 'valid' && !v.active ? 'left' : c.state,
        certificateNumber: c.number, issuedOn: ymd(c.issuedOn), validUntil: c.until, withdrawnOn: c.withdrawnAt ? c.withdrawnAt.toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }) : null,
        ...(scheme === 'inland' ? { level: splitLevel(c.level).level || null, platinum: [...new Set([...splitLevel(c.level).platinum, ...c.platinum])] } : {}),
      };
      const touched = new Date(Math.max(v.updatedAt.getTime(), v.company.updatedAt.getTime(), c.updatedAt.getTime()));
      return [{ ship, touched, today }];
    });
  }

  async ships(scheme: SchemeKey, q: PartnerShipsQuery) {
    const page = q.page ?? 1, limit = q.limit ?? 200, since = q.changedSince;
    const list = (await this.all(scheme)).filter(({ ship, touched, today }) =>
      // Without a question about changes or status: the ships that are certified now.
      (q.status ? ship.status === q.status : since ? true : ship.status === 'valid')
      // A certificate that ran out counts as a change on the day after its last day.
      && (!since || touched >= new Date(`${since}T00:00:00Z`) || (ship.validUntil < today && ship.validUntil >= ymd(new Date(Date.parse(since) - 864e5)))));
    return { scheme, generatedAt: now(), total: list.length, page, pages: Math.max(1, Math.ceil(list.length / limit)), ships: list.slice((page - 1) * limit, page * limit).map((x) => x.ship) };
  }

  async ship(scheme: SchemeKey, number: string) {
    const [found] = await this.all(scheme, number.trim());
    if (!found) throw new NotFoundException(`No Green Award certificate is known for ${scheme === 'sea' ? 'IMO' : 'ENI'} number ${number.slice(0, 20)}.`);
    return { scheme, generatedAt: now(), ship: found.ship };
  }

  /* ---------- CO2 ---------- */

  co2Data(scheme: SchemeKey, q: PartnerCo2Query) { return scheme === 'sea' ? this.labels(q.period) : this.trips(q.period); }

  /** Seagoing: the labels that the client agreed to publish. The fuel data stays between the client and Green Award. */
  private async labels(period: string) {
    if (period.includes('Q')) throw new BadRequestException('GHG labels are given per year. Use a year, for example 2026.');
    const rows = await this.db.ghgRecord.findMany({
      where: { scheme: 'sea', year: Number(period), label: { not: null }, consent: 'Yes', publishedOn: { lte: partnerToday() }, vessel: { active: true } },
      orderBy: { vessel: { name: 'asc' } }, select: { label: true, publishedOn: true, companyId: true, vessel: { select: { name: true, ref: true, companyId: true } } },
    });
    return {
      scheme: 'sea' as const, generatedAt: now(), period,
      // Consent is not carried over to a new owner.
      ships: rows.filter((r) => !r.companyId || r.companyId === r.vessel.companyId).map((r) => ({ number: r.vessel.ref, name: r.vessel.name, label: r.label!, publishedOn: ymd(r.publishedOn!) })),
    };
  }

  /** Inland: figures per vessel where the client shares them with the ENI number, and totals per CEMT class where the client shares them anonymously. */
  private async trips(period: string) {
    const year = Number(period.slice(0, 4)), quarter = Number(period.slice(6)) || 0;
    const from = new Date(Date.UTC(year, quarter ? (quarter - 1) * 3 : 0, 1)), to = new Date(Date.UTC(quarter ? year : year + 1, quarter ? quarter * 3 : 0, 1));
    const today = partnerToday();
    if (from > today) throw new BadRequestException('This period has not started yet.');
    const [{ compliantDays, ships }, rows] = await Promise.all([this.co2.overview(), this.db.$queryRaw<PeriodRow[]>`
      SELECT t.vessel_id, t.company_id, count(*)::int AS trips, coalesce(sum(t.litres), 0)::float8 AS litres, coalesce(sum(t.km), 0)::float8 AS km, coalesce(sum(t.co2_kg), 0)::float8 AS "co2Kg",
        coalesce(sum(CASE WHEN t.loaded THEN coalesce(nullif(t.passengers, 0), t.tons, 0) * coalesce(t.km, 0) END), 0)::float8 AS work,
        (count(*) FILTER (WHERE cardinality(t.warnings) > 0 AND t.checked_on IS NULL))::int AS to_check
      FROM gaf.co2_trips t JOIN gaf.vessels v ON v.id = t.vessel_id AND v.company_id = t.company_id
      WHERE NOT t.draft AND t.departed_at >= ${ymd(from)}::timestamp AND t.departed_at < ${ymd(to)}::timestamp GROUP BY t.vessel_id, t.company_id`]);
    const sumOf = new Map(rows.map((r) => [r.vessel_id, r]));
    const figures = (s: Sum, passengers: boolean) => ({
      trips: s.trips, litres: round(s.litres), km: round(s.km), co2Kg: round(s.co2Kg),
      /** Trips without cargo are counted in the CO2. */
      gramsPerUnitKm: s.work ? round((s.co2Kg / s.work) * 1000, 2) : null, unit: passengers ? 'passenger-km' as const : 'tonne-km' as const,
    });
    const none: Sum = { trips: 0, litres: 0, km: 0, co2Kg: 0, work: 0 };

    const open = ships.filter((s) => s.sharing?.value === 'shared' && s.signedUpOn).map((s) => {
      const c = co2Compliance(s, ymd(today), compliantDays), sum = sumOf.get(s.vesselId);
      return { number: s.ref, name: s.name, cemtClass: s.cemtClass, compliant: c.state === 'compliant' || c.state === 'due', compliantUntil: c.until!, ...figures(sum ?? none, s.passengers), tripsToCheck: sum?.to_check ?? 0 };
    });

    /*
     * Anonymous figures are for whole, finished years only. Quarters next to years, or a period that is still filling up, would let
     * a reader subtract two answers and find a single vessel.
     */
    const finished = !quarter && to <= today;
    const groups: (ReturnType<typeof figures> & { cemtClass: string; ships: number })[] = [];
    let withheld = false;
    if (finished) {
      const hidden = ships.filter((s) => s.sharing?.value === 'anonymous' && sumOf.has(s.vesselId));
      for (const passengers of [false, true]) {
        const byClass = new Map<string, PeriodRow[]>();
        for (const s of hidden.filter((x) => x.passengers === passengers)) byClass.set(s.cemtClass ?? 'unknown', [...(byClass.get(s.cemtClass ?? 'unknown') ?? []), sumOf.get(s.vesselId)!]);
        const enough = (r: PeriodRow[]) => r.length >= CO2_ANONYMOUS_MIN.ships && new Set(r.map((x) => x.company_id)).size >= CO2_ANONYMOUS_MIN.companies;
        const add = (cemtClass: string, r: PeriodRow[]) => groups.push({
          cemtClass, ships: r.length, ...figures(r.reduce((a, b) => ({ trips: a.trips + b.trips, litres: a.litres + b.litres, km: a.km + b.km, co2Kg: a.co2Kg + b.co2Kg, work: a.work + b.work }), none), passengers),
        });
        const small: PeriodRow[] = [];
        for (const [k, r] of [...byClass].sort(([a], [b]) => a.localeCompare(b))) if (enough(r)) add(k, r); else small.push(...r);
        if (enough(small)) add('other', small); else if (small.length) withheld = true;
      }
    }
    return { scheme: 'inland' as const, generatedAt: now(), period, ships: open, anonymous: finished ? { groups, withheld } : null };
  }
}
