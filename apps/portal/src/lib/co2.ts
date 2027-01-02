'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@gaf/auth';
import { CO2_COMPLIANT_DAYS, CO2_REMINDER_DAYS, co2Errors, co2Result, co2TripKey, co2Warnings, type Co2FileTrip, type Co2Sharing, type Co2SharingChoice, type Co2TripInput, type Co2Warning } from '@gaf/checklist-schema';
import { day, LIVE, type Vessel } from './data';

/*
 * The Inland CO2 registration. Connected: from the API (apps/api/src/modules/co2). Otherwise invented trips, kept in this
 * browser. The rules (calculation, checks, compliance) are shared with the API: packages/checklist-schema/src/co2.ts.
 */
export interface Trip extends Co2TripInput { id: string; vesselId: string; draft: boolean; co2Kg: number | null; warnings: Co2Warning[]; registeredOn: string }
export interface Co2Ship {
  vesselId: string; name: string; ref: string; passengers: boolean; signedUpOn: string | null; defaultFuel: string | null; cemtClass: string | null;
  reminderDays: number; lastRegisteredOn: string | null;
  /** What ports may see. Null: no choice yet, so nothing. Missing: the API cannot tell yet. */
  sharing?: Co2SharingChoice | null;
}
export interface Co2Overview { compliantDays: number; ships: Co2Ship[] }
export interface ShipSettings { defaultFuel?: string; cemtClass?: string; reminderDays: number; sharing?: Co2Sharing }
export interface Refused { line: number; errors: string[] }

const BASE = '/portal/inland/co2-registration';
const message = (e: unknown) => (e instanceof Error ? e.message : 'We could not reach the Green Award service.');

/* ---------- sample trips, for the sample vessels of data.ts ---------- */

interface Store { version: number; ships: Record<string, ShipSettings & { signedUpOn: string; sharingOn?: string }>; trips: Trip[] }
const KEY = 'gaf-portal-co2', VERSION = 1;
const full = (t: Co2TripInput, id: string, vesselId: string, registeredOn: string, draft = false): Trip =>
  ({ ...t, id, vesselId, registeredOn, draft, litres: co2Result(t)?.litres ?? t.litres, co2Kg: co2Result(t)?.kg ?? null, warnings: draft ? [] : co2Warnings(t) });

function sample(): Store {
  const trips: Trip[] = [];
  const ports = [['Rotterdam', 'Duisburg', 218], ['Duisburg', 'Mainz', 276], ['Mainz', 'Antwerpen', 528], ['Antwerpen', 'Rotterdam', 142]] as const;
  for (let i = 0; i < 26; i++) {
    const [origin, destination, km] = ports[i % 4]!, loaded = i % 4 !== 3, from = -8 - i * 9;
    trips.push(full({ loaded, departedAt: `${day(from)}T06:30`, arrivedAt: `${day(from + 2)}T15:00`, origin, destination, km: i === 5 ? 12 : km, litres: Math.round(km * (loaded ? 11.4 : 6.1) + (i % 5) * 40), fuel: i > 18 ? 'DIESEL_B0_BLEND' : 'HVO_20', tons: loaded ? 2150 + (i % 3) * 120 : undefined }, `t${i}`, 'n1', day(from + 3)));
  }
  for (let i = 0; i < 4; i++) trips.push(full({ loaded: true, departedAt: `${day(-150 - i * 6)}T09:00`, arrivedAt: `${day(-149 - i * 6)}T18:00`, origin: i % 2 ? 'Nijmegen' : 'Rotterdam', destination: i % 2 ? 'Rotterdam' : 'Nijmegen', km: 118, litres: 1480 + i * 35, fuel: 'DIESEL_B7_BLEND', tons: 1620 }, `w${i}`, 'n2', day(-142)));
  return {
    version: VERSION, trips,
    ships: { n1: { signedUpOn: day(-240), defaultFuel: 'HVO_20', cemtClass: 'Va', reminderDays: 30, sharing: 'shared', sharingOn: day(-240) }, n2: { signedUpOn: day(-200), defaultFuel: 'DIESEL_B7_BLEND', cemtClass: 'IV', reminderDays: 30 } },
  };
}
const read = (): Store => {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store | null; if (s?.version === VERSION) return s; } catch { /* unreadable: start again */ }
  return sample();
};
const write = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window: kept until reload */ } };
export const resetSampleTrips = () => { try { localStorage.removeItem(KEY); } catch { /* nothing kept */ } };
const signUp = (s: Store, id: string) => { s.ships[id] ??= { signedUpOn: day(0), reminderDays: CO2_REMINDER_DAYS }; };
const taken = (s: Store, vesselId: string, t: Co2TripInput, but?: string) => s.trips.some((x) => !x.draft && x.vesselId === vesselId && x.id !== but && co2TripKey(x) === co2TripKey(t));

/* ---------- reading ---------- */

function sampleOverview(vessels: readonly Vessel[]): Co2Overview {
  const s = read();
  return {
    compliantDays: CO2_COMPLIANT_DAYS,
    ships: vessels.filter((v) => v.type !== 'terminal').map((v) => {
      const own = s.ships[v.id], last = s.trips.filter((t) => t.vesselId === v.id && !t.draft).map((t) => t.registeredOn).sort().at(-1);
      return { vesselId: v.id, name: v.name, ref: v.ref, passengers: /cruise|passenger/.test(v.type), signedUpOn: own?.signedUpOn ?? null, defaultFuel: own?.defaultFuel ?? null, cemtClass: own?.cemtClass ?? null, reminderDays: own?.reminderDays ?? CO2_REMINDER_DAYS, lastRegisteredOn: last ?? null, sharing: own?.sharing ? { value: own.sharing, on: own.sharingOn ?? own.signedUpOn } : null };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** The vessels with their registration, and a way to load them again. */
export function useCo2Overview(vessels: readonly Vessel[]) {
  const [got, setGot] = useState<Co2Overview | { error: string }>();
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    (LIVE ? api<Co2Overview>(BASE) : Promise.resolve(sampleOverview(vessels))).catch((e: unknown) => ({ error: message(e) })).then((x) => { if (on) setGot(x); });
    return () => { on = false; };
  }, [n, vessels]);
  return { overview: got, reload: useCallback(() => setN((x) => x + 1), []) };
}

/** The trips of a vessel in a year (0: the last 12 months), newest first, with the unfinished ones on top. `stamp` changes when they must be loaded again. */
export function useTrips(vesselId: string | undefined, year: number, stamp: number) {
  const key = `${vesselId}|${year}`;
  const [got, setGot] = useState<{ key: string; trips: Trip[] } | { key: string; error: string }>();
  useEffect(() => {
    if (!vesselId) return;
    let on = true;
    const local = () => read().trips.filter((t) => t.vesselId === vesselId && (t.draft || (year ? t.departedAt?.startsWith(String(year)) : (t.departedAt ?? '') >= day(-365)))).sort((a, b) => Number(b.draft) - Number(a.draft) || (b.departedAt ?? '').localeCompare(a.departedAt ?? ''));
    (LIVE ? api<Trip[]>(`${BASE}/trips?vesselId=${vesselId}${year ? `&year=${year}` : ''}`) : Promise.resolve(local()))
      .then((trips) => ({ key, trips })).catch((e: unknown) => ({ key, error: message(e) })).then((x) => { if (on) setGot(x); });
    return () => { on = false; };
  }, [vesselId, year, key, stamp]);
  return got?.key === key ? got : undefined;
}

/* ---------- changing: each answers what went wrong, or an empty text ---------- */

const tried = async (job: () => Promise<unknown>) => { try { await job(); return ''; } catch (e) { return message(e); } };

export const saveShip = (vesselId: string, x: ShipSettings) => tried(async () => {
  if (LIVE) { await api(`${BASE}/ships/${vesselId}`, { method: 'PUT', body: x }); return; }
  const s = read(), had = s.ships[vesselId];
  s.ships[vesselId] = { signedUpOn: had?.signedUpOn ?? day(0), ...x, sharing: x.sharing ?? had?.sharing, sharingOn: x.sharing ? day(0) : had?.sharingOn }; write(s);
});

export const saveTrip = (vesselId: string, t: Co2TripInput, draft: boolean, id?: string) => tried(async () => {
  if (LIVE) { await api(`${BASE}/trips${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: { ...t, vesselId, draft } }); return; }
  const s = read(), before = s.trips.find((x) => x.id === id);
  if (!draft && taken(s, vesselId, t, id)) throw new Error('This trip is already registered: same vessel, dates, ports, fuel and distance.');
  signUp(s, vesselId);
  const next = full(t, id ?? `t-${Date.now().toString(36)}`, vesselId, before && !before.draft ? before.registeredOn : day(0), draft);
  s.trips = before ? s.trips.map((x) => (x.id === id ? next : x)) : [next, ...s.trips];
  write(s);
});

export const deleteTrip = (id: string) => tried(async () => {
  if (LIVE) { await api(`${BASE}/trips/${id}`, { method: 'DELETE' }); return; }
  const s = read(); s.trips = s.trips.filter((x) => x.id !== id); write(s);
});

/** Splits what was read from a file into trips that can go in and lines that cannot, with the reason. */
export function sortFile(rows: readonly Co2FileTrip[], ship: Co2Ship) {
  const good: Co2FileTrip[] = [], refused: Refused[] = [];
  const own = ship.ref.replace(/\D/g, '').padStart(8, '0');
  for (const r of rows) {
    const trip = { ...r.trip, fuel: r.trip.fuel ?? ship.defaultFuel ?? undefined };
    const errors = r.eni && r.eni !== own ? [`This trip belongs to another vessel (ENI ${r.eni}).`] : [...(r.problem ? [r.problem] : []), ...co2Errors(trip, day(0))];
    if (errors.length) refused.push({ line: r.line, errors }); else good.push({ ...r, trip });
  }
  return { good, refused };
}

/** Sends the trips in parts of 200. If a part fails, the ones before it are in; the same file can be sent again without doubles. */
export async function importTrips(vesselId: string, rows: readonly Co2FileTrip[], onProgress: (done: number) => void): Promise<{ added: number; duplicates: number; refused: Refused[]; error?: string }> {
  const out = { added: 0, duplicates: 0, refused: [] as Refused[] };
  if (!LIVE) {
    const s = read(), have = new Set(s.trips.filter((t) => t.vesselId === vesselId && !t.draft).map(co2TripKey));
    rows.forEach((r, i) => { const k = co2TripKey(r.trip); if (have.has(k)) { out.duplicates++; return; } have.add(k); out.added++; s.trips.push(full(r.trip, `f-${Date.now().toString(36)}-${i}`, vesselId, day(0))); });
    if (out.added) signUp(s, vesselId);
    write(s);
    return out;
  }
  for (let i = 0; i < rows.length; i += 200) {
    try {
      const r = await api<typeof out>(`${BASE}/import`, { method: 'POST', body: { vesselId, rows: rows.slice(i, i + 200).map(({ line, trip }) => ({ line, ...trip })) } });
      out.added += r.added; out.duplicates += r.duplicates; out.refused.push(...r.refused);
    } catch (e) { return { ...out, error: message(e) }; }
    onProgress(Math.min(rows.length, i + 200));
  }
  return out;
}

/** Saves lines as a CSV file that Excel opens in columns. Text that starts like a formula is kept as text. */
export function downloadCsv(name: string, rows: readonly (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => {
    if (typeof v === 'number') return String(v);
    const s = /^[=+\-@\t\r]/.test(v ?? '') ? `'${v}` : v ?? '';
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
