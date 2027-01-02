'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@gaf/auth';
import { applyGhg, clientGhg, type ClientGhg, type GhgAction, type GhgData, type GhgRecord } from '@gaf/checklist-schema';
import { day, LIVE, type Vessel } from './data';

/*
 * The yearly GHG labels of Seagoing ships. Connected: from the API (apps/api/src/modules/ghg). Otherwise invented records, kept in
 * this browser. The rules are shared with the API and the staff console: packages/checklist-schema/src/ghg.ts.
 */
export interface GhgShip { vesselId: string; name: string; ref: string; years: ClientGhg[] }
export interface GhgOverview { year: number; ships: GhgShip[] }

const BASE = '/portal/sea/ghg', KEY = 'gaf-portal-ghg', VERSION = 1, BY = 'Sanne Visser';
const message = (e: unknown) => (e instanceof Error ? e.message : 'We could not reach the Green Award service.');
const thisYear = () => Number(day(0).slice(0, 4));

/* ---------- sample records, for the sample ships of data.ts ---------- */

const run = (vesselId: string, year: number, steps: [on: string, GhgAction][], previous?: GhgRecord) =>
  steps.reduce<GhgRecord | undefined>((r, [today, a]) => applyGhg(r, a, { vesselId, year, today, by: BY, previous }), undefined)!;

function sample(): GhgRecord[] {
  const year = thisYear();
  const data = (y: number, d: GhgData): GhgData => ({ method: 'Bunker delivery notes', verifier: 'DNV', from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, ...d });
  const on = (m: string) => `${year - 1}-${m}`;
  const aurora = run('s1', year - 1, [
    [on('05-12'), { kind: 'request', on: on('05-12') }], [on('05-28'), { kind: 'send', data: data(year - 1, { engine: 'Dual fuel LNG', methane: 'No', fuels: { dogo: 2150, hfo: 3900, lng: 2800 } }) }],
    [on('06-20'), { kind: 'assess', label: 'CO2 Level 1' }], [on('06-22'), { kind: 'inform', on: on('06-22') }], [on('06-25'), { kind: 'answer', answer: 'Yes' }], [on('07-02'), { kind: 'publish', on: on('07-02') }],
  ]);
  const celeste = run('s2', year - 1, [
    [on('05-12'), { kind: 'request', on: on('05-12') }], [on('06-03'), { kind: 'send', data: data(year - 1, { engine: 'Diesel engine', methane: 'Not applicable', fuels: { dogo: 1480, lfo: 4760 } }) }], [on('06-20'), { kind: 'assess' }],
  ]);
  return [
    aurora, celeste,
    // A label to answer about: a better level than last year, so the client is asked again.
    { ...run('s1', year, [
      [day(-60), { kind: 'request', on: day(-60) }], [day(-40), { kind: 'send', data: data(year, { engine: 'Dual fuel LNG', methane: 'Yes', fuels: { dogo: 1240, hfo: 900, lng: 5350 } }) }],
      [day(-12), { kind: 'assess', label: 'CO2 Level 2; CH4' }], [day(-8), { kind: 'inform', on: day(-8) }],
    ]) },
    // Asked for, not sent yet.
    run('s2', year, [[day(-9), { kind: 'request', on: day(-9) }]], celeste),
  ];
}
function read(): GhgRecord[] {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { version: number; year: number; records: GhgRecord[] } | null;
    if (s?.version === VERSION && s.year === thisYear()) return s.records;
  } catch { /* start again below */ }
  return sample();
}
const write = (records: GhgRecord[]) => { try { localStorage.setItem(KEY, JSON.stringify({ version: VERSION, year: thisYear(), records })); } catch { /* storage blocked: nothing is kept */ } };
export const resetSampleGhg = () => { try { localStorage.removeItem(KEY); } catch { /* nothing was kept */ } };

const before = (records: GhgRecord[], id: string, year: number) => records.filter((r) => r.vesselId === id && r.year < year).sort((a, b) => b.year - a.year)[0];
function sampleOverview(vessels: readonly Vessel[]): GhgOverview {
  const records = read(), year = thisYear();
  return {
    year,
    ships: vessels.filter((v) => v.status === 'certified').map((v) => {
      const years = [...new Set([year, ...records.filter((r) => r.vesselId === v.id).map((r) => r.year)])].sort((a, b) => b - a);
      return { vesselId: v.id, name: v.name, ref: v.ref, years: years.map((y) => clientGhg(v.id, y, records.find((r) => r.vesselId === v.id && r.year === y), before(records, v.id, y), undefined, year)) };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
function sampleChange(vesselId: string, year: number, action: GhgAction) {
  const records = read(), now = records.find((r) => r.vesselId === vesselId && r.year === year);
  write([...records.filter((r) => r !== now), applyGhg(now, action, { vesselId, year, today: day(0), by: BY, previous: before(records, vesselId, year) })]);
}

/* ---------- reading and changing ---------- */

export function useGhg(vessels: readonly Vessel[]) {
  const [got, setGot] = useState<GhgOverview | { error: string }>();
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    (LIVE ? api<GhgOverview>(BASE) : Promise.resolve(sampleOverview(vessels))).catch((e: unknown) => ({ error: message(e) })).then((x) => { if (on) setGot(x); });
    return () => { on = false; };
  }, [n, vessels]);
  return { overview: got, reload: useCallback(() => setN((x) => x + 1), []) };
}

/** Each answers what went wrong, or an empty text. */
const tried = async (job: () => unknown) => { try { await job(); return ''; } catch (e) { return message(e); } };
export const sendGhg = (x: ClientGhg, data: GhgData) => tried(() =>
  (LIVE ? api(`${BASE}/${x.vesselId}/data`, { method: 'POST', body: { version: x.version, data } }) : sampleChange(x.vesselId, x.year, { kind: 'send', data })));
export const answerGhg = (x: ClientGhg, answer: 'Yes' | 'No') => tried(() =>
  (LIVE ? api(`${BASE}/${x.vesselId}/${x.year}/answer`, { method: 'POST', body: { version: x.version, answer } }) : sampleChange(x.vesselId, x.year, { kind: 'answer', answer })));
