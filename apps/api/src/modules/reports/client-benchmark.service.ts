import { Injectable } from '@nestjs/common';
import type { SchemeKey } from '@gaf/checklist-schema';
import { FLEET_MIN_SHIPS, isListB, positionOf, SEA_TOPICS } from '@gaf/scoring-engine';
import type { ClientWorkspace } from '../../auth/actor';
import { vesselScope } from '../../auth/vessel-scope';
import { DatabaseService } from '../../database/database.service';
import { AuditsService } from '../audits/audits.service';

export interface ClientScore { ref: string; kind: string; date: string; pct: number; result: string; topics: Record<string, number> }
/** How the others did. Every figure is null while there are too few of them (see `compare`). */
export interface Comparison { scored: number; average: number | null; highest: number | null }
export interface ClientBenchmark {
  minimum: number;
  fleet: Comparison;
  topics: { code: string; name: string; average: number | null }[];
  /** The company's own ships with a score, newest survey first within a ship. */
  ships: { vesselId: string; position: number | null; results: ClientScore[] }[];
  /** Seagoing: the company's office audits, compared among companies. Null without one, or for a contact limited to some ships. */
  office: (Comparison & { position: number | null; results: ClientScore[] }) | null;
}

interface Row extends ClientScore { vesselId: string; companyId: string }

const mean = (xs: number[]) => Math.round(xs.reduce((n, x) => n + x, 0) / xs.length);
/** The first row of each group; the rows are sorted newest first. */
const latest = (rows: Row[], by: 'vesselId' | 'companyId') => [...new Map([...rows].reverse().map((r) => [r[by], r])).values()];
const KEEP = 10 * 60_000;

/**
 * Benchmarking in the Client Portal: a company's own scores against everyone else's. Like the console's report, only
 * approved surveys of certified ships count, each ship with its latest one. No other company is ever named, and nothing
 * about the others is shown until FLEET_MIN_SHIPS of them are scored: a client knows its own scores, so with fewer it
 * could work out somebody else's.
 */
@Injectable()
export class ClientBenchmarkService {
  /** The scores of a whole workspace take a while to work out, so they are kept for a few minutes. */
  private readonly kept = new Map<SchemeKey, { at: number; key: string; rows: { ships: Row[]; offices: Row[] } }>();

  constructor(private readonly database: DatabaseService, private readonly audits: AuditsService) {}

  private get db() { return this.database.db; }

  private async scored(scheme: SchemeKey) {
    const [audits, certificates] = await Promise.all([
      this.db.audit.findMany({
        where: { scheme, status: 'Approved' }, orderBy: [{ plannedDate: 'desc' }, { ref: 'desc' }],
        select: { id: true, ref: true, plannedDate: true, updatedAt: true, vesselId: true, vessel: { select: { companyId: true } }, auditType: { select: { name: true, scope: true } } },
      }),
      this.db.certificate.findMany({ where: { scheme, vesselId: { not: null }, withdrawnAt: null }, select: { vesselId: true } }),
    ]);
    const certified = new Set(certificates.map((c) => c.vesselId));
    const counted = audits.filter((a) => a.auditType.scope === 'office' || certified.has(a.vesselId));
    const key = counted.map((a) => `${a.id}${a.updatedAt.getTime()}${a.vessel.companyId}`).join();
    const had = this.kept.get(scheme);
    if (had && had.key === key && Date.now() - had.at < KEEP) return had.rows;
    const scores = await this.audits.officialScores(counted.map((a) => a.id));
    const rows = { ships: [] as Row[], offices: [] as Row[] };
    for (const a of counted) {
      const s = scores.get(a.id);
      if (s) rows[a.auditType.scope === 'office' ? 'offices' : 'ships'].push({ ...s, ref: a.ref, kind: a.auditType.name, date: a.plannedDate.toISOString().slice(0, 10), vesselId: a.vesselId, companyId: a.vessel.companyId });
    }
    this.kept.set(scheme, { at: Date.now(), key, rows });
    return rows;
  }

  async benchmark(w: ClientWorkspace): Promise<ClientBenchmark> {
    const [{ ships, offices }, scope, listB] = await Promise.all([
      this.scored(w.scheme), vesselScope(this.db, w.contactId),
      w.scheme === 'inland' ? this.db.element.findMany({ where: { scheme: 'inland', code: { startsWith: 'B' } }, select: { code: true, name: true }, orderBy: { code: 'asc' } }) : [],
    ]);
    const fleet = latest(ships, 'vesselId'), companies = latest(offices, 'companyId');
    const enough = (rows: Row[]) => rows.filter((r) => r.companyId !== w.companyId).length >= FLEET_MIN_SHIPS;
    const compare = (rows: Row[]): Comparison => (enough(rows)
      ? { scored: rows.length, average: mean(rows.map((r) => r.pct)), highest: Math.max(...rows.map((r) => r.pct)) } : { scored: rows.length, average: null, highest: null });
    const position = (rows: Row[], pct: number) => (enough(rows) ? positionOf(pct, rows.map((r) => r.pct)) : null);
    const view = ({ ref, kind, date, pct, result, topics }: Row): ClientScore => ({ ref, kind, date, pct, result, topics: Object.fromEntries(subjects.flatMap((t) => (t.code in topics ? [[t.code, topics[t.code]!]] : []))) });

    const subjects = w.scheme === 'sea' ? SEA_TOPICS : listB.filter((e) => isListB(e.code));
    const mine = fleet.filter((r) => r.companyId === w.companyId && (!scope || scope.includes(r.vesselId)));
    const office = scope ? undefined : companies.find((r) => r.companyId === w.companyId);
    return {
      minimum: FLEET_MIN_SHIPS,
      fleet: compare(fleet),
      topics: subjects.map(({ code, name }) => {
        const has = fleet.filter((r) => code in r.topics);
        return { code, name, average: enough(has) ? mean(has.map((r) => r.topics[code]!)) : null };
      }),
      ships: mine.sort((a, b) => b.pct - a.pct).map((r) => ({ vesselId: r.vesselId, position: position(fleet, r.pct), results: ships.filter((x) => x.vesselId === r.vesselId).map(view) })),
      office: office ? { ...compare(companies), position: position(companies, office.pct), results: offices.filter((x) => x.companyId === w.companyId).map(view) } : null,
    };
  }
}
