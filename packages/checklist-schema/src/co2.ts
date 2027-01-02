/**
 * Inland CO2 registration: what a trip is, how its CO2 is calculated, which trips need a look and when a vessel counts as
 * compliant. From Green Award's "CO2 Calculation GA Inland Navigation 2025" sheet and the manual of the CO2 portal (v1.5).
 * The portal, the console and the API share these rules.
 */

/** Diesel B0 mixed with a share of HVO 100. It gives exactly the sheet's own figure for HVO 20. */
const hvoBlend = (share: number) => Math.round((2.652 * (1 - share) + 0.032 * share) * 1000) / 1000;

/** The fuels of the CO2 portal, with kg CO2 per litre. `derived`: not in Green Award's sheet, worked out as a blend; for Green Award to confirm. */
export const CO2_FUELS = [
  { key: 'DIESEL_B0_BLEND', label: 'Diesel (B0 blend)', factor: 2.652 },
  { key: 'DIESEL_B7_BLEND', label: 'Diesel (B7 blend)', factor: 2.468 },
  { key: 'HVO_7', label: 'HVO 7', factor: hvoBlend(0.07), derived: true },
  { key: 'HVO_20', label: 'HVO 20', factor: 2.128 },
  { key: 'HVO_30', label: 'HVO 30', factor: hvoBlend(0.3), derived: true },
  { key: 'HVO_50', label: 'HVO 50', factor: hvoBlend(0.5), derived: true },
  { key: 'BIODIESEL_HVO_100', label: 'Biodiesel (HVO 100)', factor: 0.032 },
  { key: 'BIODIESEL_FAME', label: 'Biodiesel (FAME)', factor: 0.031 },
  { key: 'BIODIESEL_GTL', label: 'GTL', factor: 2.465 },
  { key: 'NATURAL_GAS', label: 'Natural gas', factor: 2.945 },
  { key: 'NATURAL_GAS_BIO', label: 'Natural gas (bio)', factor: 0.176 },
] as const satisfies readonly { key: string; label: string; factor: number; derived?: boolean }[];
export type Co2Fuel = (typeof CO2_FUELS)[number]['key'];
export const co2Fuel = (key: string | undefined) => CO2_FUELS.find((f) => f.key === key);

export const CEMT_CLASSES = ['I', 'II', 'III', 'IV', 'Va', 'Vb', 'VIa', 'VIb', 'VIc', 'VIIa', 'VIIb'] as const;

/** A trip as it is typed or read from a file. Dates are the clock time on board: YYYY-MM-DDTHH:mm. */
export interface Co2TripInput {
  loaded?: boolean;
  departedAt?: string; arrivedAt?: string;
  origin?: string; destination?: string;
  /** Litres in the bunkers. With a start and an end the use is calculated; otherwise `litres` is the use as typed. */
  fuelStart?: number; bunkered?: number; fuelEnd?: number; litres?: number;
  km?: number; fuel?: string;
  tons?: number; passengers?: number;
}

export const CO2_WARNINGS = {
  'no-fuel': 'No fuel used',
  'no-distance': 'No distance',
  'high-use': 'Very high fuel use for the distance',
  'low-use': 'Very low fuel use for the distance',
  'no-cargo': 'Loaded, but no cargo or passengers',
  heavy: 'Very heavy cargo',
  long: 'Longer than 60 days',
} as const;
export type Co2Warning = keyof typeof CO2_WARNINGS;

/** Litres per km outside which a trip gets a look. About 1% of the trips in the old portal are above and 1% below. */
export const CO2_USE_PER_KM = { low: 1.5, high: 130 };
const HEAVY = 20_000, LONG_DAYS = 60, FIRST_DAY = '2015-01-01';
const DAY = 864e5;
const round = (n: number, d: number) => Math.round((n + Number.EPSILON) * 10 ** d) / 10 ** d;
const has = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n);
const WHEN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const realTime = (s: string) => WHEN.test(s) && !Number.isNaN(Date.parse(`${s}Z`)) && new Date(`${s}Z`).toISOString().slice(0, 16) === s;
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/** Fuel used: start + bunkered − end, or what was typed. */
export function co2Litres(t: Co2TripInput): number | undefined {
  if (has(t.fuelStart) && has(t.fuelEnd)) return round(t.fuelStart + (t.bunkered ?? 0) - t.fuelEnd, 2);
  return has(t.litres) ? round(t.litres, 2) : undefined;
}

export interface Co2Result { litres: number; /** kg CO2 per litre. */ factor: number; kg: number; /** kg per tonne or passenger carried. */ perUnit: number | null; /** g per tonne-km or passenger-km. */ perUnitKm: number | null }
/** The CO2 of a trip, or null while the fuel or its amount is missing. An empty trip has no figure per tonne. */
export function co2Result(t: Co2TripInput): Co2Result | null {
  const litres = co2Litres(t), f = co2Fuel(t.fuel);
  if (litres === undefined || litres < 0 || !f) return null;
  const kg = litres * f.factor;
  const carried = t.loaded ? t.passengers || t.tons || 0 : 0;
  return {
    litres, factor: f.factor, kg: round(kg, 3),
    perUnit: carried ? round(kg / carried, 3) : null,
    perUnitKm: carried && t.km ? round((kg / (carried * t.km)) * 1000, 2) : null,
  };
}

/** What stops a trip from being saved as complete, in the order of the form. An unfinished trip can be kept and completed later. */
export function co2Errors(t: Co2TripInput, today: string): string[] {
  const out: string[] = [];
  if (t.loaded === undefined) out.push('Say whether the vessel was loaded or empty.');
  const from = t.departedAt && realTime(t.departedAt) ? t.departedAt : undefined, to = t.arrivedAt && realTime(t.arrivedAt) ? t.arrivedAt : undefined;
  if (!from) out.push('Enter a valid departure date.');
  else if (from.slice(0, 10) < FIRST_DAY) out.push('The departure date is too long ago.');
  // One day of slack: the clock on board can be ahead of Amsterdam.
  else if (from.slice(0, 10) > addDays(today, 1)) out.push('The departure date is in the future.');
  if (t.arrivedAt && !to) out.push('Enter a valid arrival date.');
  else if (to && to.slice(0, 10) > addDays(today, 1)) out.push('The arrival date is in the future.');
  else if (from && to && to < from) out.push('The arrival is before the departure.');
  if (!t.origin?.trim()) out.push('Enter the port of departure.');
  if (!t.destination?.trim()) out.push('Enter the port of arrival.');
  if ([t.fuelStart, t.bunkered, t.fuelEnd, t.km, t.tons, t.passengers].some((n) => n !== undefined && !(n >= 0 && n < 10_000_000))) out.push('Amounts must be 0 or more.');
  const litres = co2Litres(t);
  if (litres === undefined) out.push('Enter the fuel used, or the fuel at the start and at the end.');
  else if (!(litres >= 0 && litres < 10_000_000)) out.push('The fuel used is below zero. Check the amounts at the start, bunkered and at the end.');
  if (!co2Fuel(t.fuel)) out.push('Choose the fuel.');
  if (!has(t.km)) out.push('Enter the distance.');
  return out;
}

/** What is unusual about a complete trip. It is saved and counted, and Green Award can look at it. */
export function co2Warnings(t: Co2TripInput): Co2Warning[] {
  const out: Co2Warning[] = [];
  const litres = co2Litres(t) ?? 0, km = t.km ?? 0;
  if (!litres) out.push('no-fuel');
  if (!km) out.push('no-distance');
  if (litres && km) {
    if (litres / km > CO2_USE_PER_KM.high) out.push('high-use');
    if (litres / km < CO2_USE_PER_KM.low) out.push('low-use');
  }
  if (t.loaded && !t.tons && !t.passengers) out.push('no-cargo');
  if ((t.tons ?? 0) > HEAVY) out.push('heavy');
  if (t.departedAt && t.arrivedAt && Date.parse(`${t.arrivedAt}Z`) - Date.parse(`${t.departedAt}Z`) > LONG_DAYS * DAY) out.push('long');
  return out;
}

/** Two trips of a vessel with the same key are the same trip, entered or imported twice. */
export const co2TripKey = (t: Co2TripInput) =>
  [t.departedAt, t.arrivedAt ?? '', t.origin?.trim().toLowerCase(), t.destination?.trim().toLowerCase(), co2Litres(t), round(t.km ?? 0, 2)].join('|');

export interface Co2Totals { trips: number; litres: number; km: number; kg: number; /** g per tonne-km (or passenger-km), empty trips included. */ perUnitKm: number | null }
export function co2Totals(trips: readonly Co2TripInput[]): Co2Totals {
  let litres = 0, km = 0, kg = 0, work = 0;
  for (const t of trips) {
    const r = co2Result(t);
    if (!r) continue;
    litres += r.litres; km += t.km ?? 0; kg += r.kg;
    if (t.loaded) work += (t.passengers || t.tons || 0) * (t.km ?? 0);
  }
  return { trips: trips.length, litres: round(litres, 0), km: round(km, 0), kg: round(kg, 1), perUnitKm: work ? round((kg / work) * 1000, 2) : null };
}

/* ---------- compliance and reminders ---------- */

/** A vessel stays compliant this many days after it signed up or last registered a trip, unless Green Award sets another number. */
export const CO2_COMPLIANT_DAYS = 120;
/** Days without a registration after which the client is reminded, unless the vessel has its own number. */
export const CO2_REMINDER_DAYS = 30;

export const CO2_STATES = { compliant: 'Compliant', due: 'Registration due', lapsed: 'Not compliant', none: 'Not signed up' } as const;
export type Co2State = keyof typeof CO2_STATES;
export interface Co2Standing {
  /** The day the vessel was signed up for the CO2 registration; missing when it is not. */
  signedUpOn?: string | null;
  /** The day a complete trip was last registered (not the day of the trip). */
  lastRegisteredOn?: string | null;
  reminderDays?: number;
  remindedOn?: string | null;
}
export interface Co2Compliance { state: Co2State; /** The last day it counts as compliant. */ until: string | null; /** Days since the last registration, or since signing up. */ days: number | null; /** A reminder should go out now. */ remind: boolean }

/**
 * PROVISIONAL, for Green Award to confirm. The manual only says that a vessel is compliant for 120 days from the day it is
 * added and then needs a registration; here each registration starts a new period of 120 days.
 */
export function co2Compliance(s: Co2Standing, today: string, compliantDays = CO2_COMPLIANT_DAYS): Co2Compliance {
  if (!s.signedUpOn) return { state: 'none', until: null, days: null, remind: false };
  const since = [s.signedUpOn, s.lastRegisteredOn ?? ''].sort().at(-1)!;
  const age = (d: string) => Math.round((Date.parse(today) - Date.parse(d)) / DAY);
  const every = s.reminderDays ?? CO2_REMINDER_DAYS, days = Math.max(0, age(since)), until = addDays(since, compliantDays);
  const due = days >= every;
  return { state: today > until ? 'lapsed' : due ? 'due' : 'compliant', until, days, remind: due && (!s.remindedOn || age(s.remindedOn) >= every) };
}

/* ---------- reading files ---------- */

export type FileCell = string | number | null | undefined;
/** A trip read from a file: the line it stood on, and the vessel's ENI number when the file names one. */
export interface Co2FileTrip { line: number; trip: Co2TripInput; eni?: string; externalId?: string; registeredOn?: string; vesselName?: string; problem?: string }

const isBlank = (c: FileCell) => c === null || c === undefined || (typeof c === 'string' && !c.trim());
const text = (c: FileCell) => (isBlank(c) ? undefined : String(c).trim());
const NOT_A_NUMBER = Number.NaN;
/** A number as people write it: 1234.5, 1234,5 or 1.234,5. Something like "1.234" can mean two things and is refused (NaN). */
export function readAmount(c: FileCell): number | undefined {
  if (isBlank(c)) return undefined;
  if (typeof c === 'number') return c;
  const s = String(c).replace(/[\s\u00a0']/g, '');
  if (!/^-?[\d.,]+$/.test(s)) return NOT_A_NUMBER;
  const dot = s.lastIndexOf('.'), comma = s.lastIndexOf(',');
  if (dot < 0 && comma < 0) return Number(s);
  if (dot >= 0 && comma >= 0) {
    const [dec, sep] = dot > comma ? ['.', ','] : [',', '.'];
    return Number(s.split(sep).join('').replace(dec, '.'));
  }
  const mark = dot >= 0 ? '.' : ',', parts = s.split(mark);
  if (parts.length > 2) return parts.slice(1).every((p) => p.length === 3) ? Number(parts.join('')) : NOT_A_NUMBER;
  if (parts[1]!.length === 3 && !/^-?0?$/.test(parts[0]!)) return NOT_A_NUMBER;
  return Number(parts.join('.'));
}
/** An Excel date number, 2026-05-01 10:30, or 1-5-2026 10:30 (day first). Undefined when it is none of these. */
export function readWhen(c: FileCell): string | undefined {
  if (typeof c === 'number') return c >= 30_000 && c < 80_000 ? new Date(Math.round((c - 25569) * 1440) * 60_000).toISOString().slice(0, 16) : undefined;
  const s = text(c);
  if (!s) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(s), eu = iso ? null : /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T ,]+(\d{1,2}):(\d{2}))?/.exec(s);
  const p = (x: string | undefined) => (x ?? '0').padStart(2, '0');
  const out = iso ? `${iso[1]}-${iso[2]}-${iso[3]}T${p(iso[4])}:${p(iso[5])}` : eu ? `${eu[3]}-${p(eu[2])}-${p(eu[1])}T${p(eu[4])}:${p(eu[5])}` : '';
  return realTime(out) ? out : undefined;
}
const readLoaded = (c: FileCell) => {
  const s = text(c)?.toLowerCase();
  return s === undefined ? undefined : /^(loaded|geladen|beladen|charg)/.test(s) ? true : /^(empty|leeg|leer|vide)/.test(s) ? false : undefined;
};
const plain = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');
const readFuel = (c: FileCell) => {
  const s = text(c);
  if (!s || /^select fuel$/i.test(s)) return undefined;
  const whole = s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return CO2_FUELS.find((f) => [f.key, f.label].some((x) => x.toLowerCase().replace(/[^a-z0-9]/g, '') === whole))?.key ?? (whole === 'biodieselgtl' ? 'BIODIESEL_GTL' : s);
};
const readEni = (c: FileCell) => { const s = text(c)?.replace(/\D/g, ''); return s ? s.padStart(8, '0') : undefined; };

/** The columns of our own template, in order. The old portal's export names them differently; both are read. */
export const CO2_COLUMNS = ['Type', 'Departure', 'Arrival', 'Port of departure', 'Port of arrival', 'Fuel at start', 'Bunkered', 'Fuel at end', 'Fuel used', 'Distance', 'Fuel type', 'Tonnes', 'Passengers', 'ENI'] as const;
const HEADINGS: Record<string, string> = {
  type: 'type', triptype: 'type', departure: 'departedAt', departuredate: 'departedAt', date: 'departedAt', arrival: 'arrivedAt', arrivaldate: 'arrivedAt',
  origin: 'origin', from: 'origin', portofdeparture: 'origin', destination: 'destination', to: 'destination', portofarrival: 'destination',
  litersatstart: 'fuelStart', fuelatstart: 'fuelStart', litersbunkered: 'bunkered', bunkered: 'bunkered', litersatend: 'fuelEnd', fuelatend: 'fuelEnd',
  litersused: 'litres', fuelused: 'litres', consumption: 'litres', kilometers: 'km', distance: 'km', fueltype: 'fuel', fuel: 'fuel',
  transportedtons: 'tons', tonnes: 'tons', tons: 'tons', transportedpassengers: 'passengers', passengers: 'passengers',
  ship: 'eni', eni: 'eni', shipname: 'vesselName', id: 'id', createddate: 'createdDate',
};
const AMOUNTS = ['fuelStart', 'bunkered', 'fuelEnd', 'litres', 'km', 'tons', 'passengers'] as const;

/** Reads amounts; one that cannot be read is named instead of guessed. */
function amounts(get: (k: (typeof AMOUNTS)[number]) => FileCell) {
  const trip: Co2TripInput = {}; let problem: string | undefined;
  for (const k of AMOUNTS) {
    const n = readAmount(get(k));
    if (n === undefined) continue;
    if (Number.isNaN(n)) problem ??= `"${text(get(k))}" is not a clear number. Write it without a thousands separator.`;
    else trip[k] = round(n, k === 'passengers' ? 0 : 2);
  }
  return { trip, problem };
}

/** Green Award's own Excel sheet: fixed columns, trips from line 13 on. */
function* readSheet(rows: Iterable<readonly [number, readonly FileCell[]]>, head: [number, readonly FileCell[]][]): Generator<Co2FileTrip> {
  const cells = (n: number) => head.find(([l]) => l === n)?.[1] ?? [];
  const eni = readEni(cells(4)[9] ?? cells(4)[10]);
  const pax = /^pax/i.test(text(cells(11)[18]) ?? '');
  const all = function* () { yield* head; yield* rows; };
  for (const [line, c] of all()) {
    // Trips have a number in front; the summary below them does not. Every prepared line has formulas, so one without a date, destination and distance is still empty.
    if (line < 13 || typeof c[1] !== 'number' || (isBlank(c[2]) && isBlank(c[6]) && !c[16] && !c[17])) continue;
    const loaded = readLoaded(c[4]), start = readAmount(c[7]), end = readAmount(c[11]), used = readAmount(c[13]), bunkered = readAmount(c[9]);
    // Without an amount at the end the sheet shows all fuel as used. Then only a use that was typed over the formula counts.
    const typed = end === undefined && used !== undefined && used !== (start ?? 0) + (bunkered ?? 0);
    const { trip, problem } = amounts((k) => ({
      fuelStart: typed ? null : c[7], bunkered: c[9], fuelEnd: c[11], litres: typed ? c[13] : null,
      km: loaded === false ? c[16] ?? c[17] : c[17] ?? c[16], tons: loaded && !pax ? c[18] : null, passengers: loaded && pax ? c[18] : null,
    })[k]);
    const origin = text(c[5]);
    yield {
      line, eni, trip: { ...trip, loaded, departedAt: readWhen(c[2]), origin: origin && !/^(xx|0)$/i.test(origin) ? origin : undefined, destination: text(c[6]), fuel: readFuel(c[14]) },
      problem: problem ?? (c[16] && c[17] ? 'Enter the empty and the loaded part as two trips.' : undefined),
    };
  }
}

/** Reads trips from Green Award's Excel sheet, our template or an export of the old CO2 portal. Throws when the file is none of these. */
export function* readCo2Trips(source: Iterable<readonly [number, readonly FileCell[]]>): Generator<Co2FileTrip> {
  const it = source[Symbol.iterator](), head: [number, readonly FileCell[]][] = [];
  const rest = { [Symbol.iterator]: () => it } as Iterable<readonly [number, readonly FileCell[]]>;
  for (let r = it.next(); !r.done; r = it.next()) {
    const [line, cells] = r.value;
    if (line > 12) { head.push([line, cells]); break; }
    head.push([line, cells]);
    if (head.some(([, c]) => c.some((x) => /^green award co2 calculation$/i.test(text(x) ?? '')))) { if (line < 12) continue; yield* readSheet(rest, head); return; }
    const names = cells.map((x) => HEADINGS[plain(text(x) ?? '')]);
    if (['departedAt', 'origin', 'destination', 'km'].every((k) => names.includes(k))) {
      for (const [n, c] of rest) {
        if (c.every(isBlank)) continue;
        const at = (k: string) => { const i = names.indexOf(k); return i < 0 ? undefined : c[i]; };
        const { trip, problem } = amounts(at);
        const loaded = readLoaded(at('type'));
        yield {
          line: n, problem, eni: readEni(at('eni')), vesselName: text(at('vesselName')), externalId: text(at('id')), registeredOn: readWhen(at('createdDate'))?.slice(0, 10),
          trip: { ...trip, loaded, departedAt: readWhen(at('departedAt')) ?? text(at('departedAt')), arrivedAt: readWhen(at('arrivedAt')) ?? text(at('arrivedAt')), origin: text(at('origin')), destination: text(at('destination')), fuel: readFuel(at('fuel')) },
        };
      }
      return;
    }
  }
  if (head.some(([, c]) => c.some((x) => /^green award co2 calculation$/i.test(text(x) ?? '')))) { yield* readSheet(rest, head); return; }
  throw new Error('This file has no trips we can read. Use the Green Award Excel sheet, our template or an export of the old CO₂ portal.');
}
