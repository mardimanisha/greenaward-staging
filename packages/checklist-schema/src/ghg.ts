/**
 * The yearly GHG label of a Seagoing ship, as Green Award keeps it in its GHG Label database: the fuel the ship used in the
 * year before, the label that follows from it, and the steps with the client. One record per ship per label year.
 * The console and the API both change a record with `applyGhg`, so the rules are the same in both.
 */
import { GHG_LABELS } from './certificate-labels';

/** The fuels of the GHG Label database. `co2`: tonnes of CO2 per tonne of fuel, the IMO factors for the attained CII (MEPC.364(79)). */
export const GHG_FUELS = [
  { key: 'dogo', label: 'DO/GO', low: false, co2: 3.206 },
  { key: 'lfo', label: 'LFO', low: false, co2: 3.151 },
  { key: 'hfo', label: 'HFO', low: false, co2: 3.114 },
  { key: 'lpgPropane', label: 'LPG propane', low: true, co2: 3.0 },
  { key: 'lpgButane', label: 'LPG butane', low: true, co2: 3.03 },
  { key: 'lng', label: 'LNG', low: true, co2: 2.75 },
  { key: 'methanol', label: 'Methanol', low: true, co2: 1.375 },
  { key: 'ethanol', label: 'Ethanol', low: true, co2: 1.913 },
] as const;
export type GhgFuel = (typeof GHG_FUELS)[number]['key'];
export type GhgFuels = Partial<Record<GhgFuel, number>>;

/** Engine types of the GHG Label database. `low`: made to run on a low-carbon fuel. */
export const GHG_ENGINES = [
  { name: 'Steam turbine', low: false },
  { name: 'Diesel engine', low: false },
  { name: 'Diesel electric', low: false },
  { name: 'Dual fuel LNG', low: true },
  { name: 'Low-pressure dual fuel LNG with EGR', low: true },
  { name: 'Dual fuel LPG', low: true },
  { name: 'Dual fuel methanol', low: true },
  { name: 'Other', low: false },
] as const;
/** How the ship measured its fuel use. */
export const GHG_METHODS = ['Bunker delivery notes', 'Flow meters', 'Bunker tank monitoring'] as const;
export const GHG_CONSENTS = ['Yes', 'No', 'No response'] as const;
export type GhgConsent = (typeof GHG_CONSENTS)[number];
export const GHG_METHANE = ['Yes', 'No', 'Not applicable'] as const;
export type GhgMethane = (typeof GHG_METHANE)[number];

/** Level 2 starts at this low-carbon share (%), unless Green Award sets another one. */
export const GHG_LEVEL2_FROM = 50;
export const GHG_FIRST_YEAR = 2020;

/** What is known about the ship and its year. */
export interface GhgData {
  engine?: string;
  /** Delivered too recently to have a full year of data: the label can follow from the engine. */
  newShip?: boolean;
  /** Tonnes used in the period. */
  fuels?: GhgFuels;
  method?: string;
  /** Class society or flag that verified the data. */
  verifier?: string;
  from?: string;
  to?: string;
  /** Attained CII, MARPOL Annex VI regulation 28. */
  cii?: number;
  /** Another energy source, such as wind assistance, and the share (%) it adds. */
  otherSource?: string;
  otherShare?: number;
  /** Low or no methane-slip technology for main propulsion, verified at the survey. */
  methane?: GhgMethane;
}

export interface GhgRecord extends GhgData {
  vesselId: string;
  /** Label year. The data is about the year before. */
  year: number;
  requestedOn?: string;
  receivedOn?: string;
  /** The company does not want to share its data. */
  refusedOn?: string;
  /** Not followed up: the ship uses no low-carbon fuel or clean energy. */
  excludedOn?: string;
  assessedOn?: string;
  assessedBy?: string;
  /** The label Research decided on; empty for none. */
  label?: string;
  /** What the calculation gave then, and the limit it used. */
  suggested?: string;
  level2From?: number;
  /** Why Research decided otherwise. */
  reason?: string;
  informedOn?: string;
  consentAskedOn?: string;
  consent?: GhgConsent;
  consentOn?: string;
  /** The person at the client who answered in the Client Portal. Empty when the staff recorded the answer. */
  consentBy?: string;
  publishedOn?: string;
  note?: string;
  /** The data as the client sent it in the Client Portal, when and by whom. What the staff changed later is not in it. */
  sent?: GhgData;
  sentOn?: string;
  sentBy?: string;
  /** The company that had the ship when the record was started, or that sent the data. Another owner does not see the record. */
  companyId?: string;
  updatedOn: string;
  updatedBy: string;
  /** Goes up with every change, so two people cannot overwrite each other. */
  version: number;
}

export type GhgAction =
  | { kind: 'data'; data: GhgData }
  | { kind: 'request'; on: string }
  | { kind: 'refuse'; on: string }
  | { kind: 'exclude'; on: string }
  /** `label` empty: no label. `reason` is needed when it differs from the suggestion. */
  | { kind: 'assess'; label?: string; reason?: string }
  | { kind: 'reopen' }
  | { kind: 'inform'; on: string }
  | { kind: 'askConsent'; on: string }
  | { kind: 'consent'; answer: GhgConsent; on: string }
  | { kind: 'publish'; on: string }
  | { kind: 'note'; note: string }
  /** By the client, in the Client Portal: the data of the year, and the answer about publishing the label. */
  | { kind: 'send'; data: GhgData }
  | { kind: 'answer'; answer: 'Yes' | 'No' };
/** What the staff can do. `send` and `answer` are only for the client. */
export const GHG_ACTIONS = ['data', 'request', 'refuse', 'exclude', 'assess', 'reopen', 'inform', 'askConsent', 'consent', 'publish', 'note'] as const;

/** A change that the rules do not allow. The text is meant for the person who made it. */
export class GhgError extends Error {}

export const GHG_STEPS = ['Request data', 'Waiting for data', 'Assess', 'Inform client', 'Ask consent', 'Waiting for consent', 'Publish', 'Closed'] as const;
export type GhgStep = (typeof GHG_STEPS)[number];

export interface GhgShare { total: number; low: number; /** Low-carbon share of the fuel (%), or null without fuel data. */ fuel: number | null; /** With the other energy source, at most 100. */ level: number | null }
export function ghgShare(d: Pick<GhgData, 'fuels' | 'otherShare'>): GhgShare {
  const sum = (low: boolean) => GHG_FUELS.reduce((n, f) => (low && !f.low ? n : n + (d.fuels?.[f.key] ?? 0)), 0);
  const total = sum(false), low = sum(true);
  const fuel = total > 0 ? (low / total) * 100 : null;
  const other = d.otherShare ?? 0;
  return { total, low, fuel, level: fuel === null && !other ? null : Math.min(100, (fuel ?? 0) + other) };
}
/** Tonnes of CO2 from the fuel, or null without fuel data. */
export function ghgCo2(fuels: GhgFuels | undefined): number | null {
  const used = GHG_FUELS.filter((f) => fuels?.[f.key] !== undefined);
  return used.length ? Math.round(used.reduce((n, f) => n + (fuels![f.key] ?? 0) * f.co2, 0) * 10) / 10 : null;
}
/** "49.9%": rounded down, so a share just under the limit never reads as the limit. */
export const ghgPercent = (n: number | null): string => (n === null ? '–' : `${(Math.floor(n * 10 + 1e-6) / 10).toFixed(1)}%`);

export interface GhgSuggestion {
  /** False while there is not enough to go on: Research then decides by itself. */
  known: boolean;
  /** Empty: no label. */
  label: string;
  why: string;
}
/** The label that follows from the data. Research confirms it, or decides otherwise with a reason. */
export function suggestGhg(d: GhgData, level2From: number = GHG_LEVEL2_FROM): GhgSuggestion {
  const share = ghgShare(d).level;
  const why: string[] = [];
  let co2 = '', known = true;
  if (share !== null) {
    co2 = share >= level2From ? 'CO2 Level 2' : share > 0 ? 'CO2 Level 1' : '';
    why.push(co2 === 'CO2 Level 2' ? `${ghgPercent(share)} low-carbon, at or above the ${level2From}% for Level 2`
      : co2 ? `${ghgPercent(share)} low-carbon, below the ${level2From}% for Level 2` : 'No low-carbon fuel or other clean energy used');
  } else if (d.newShip && GHG_ENGINES.some((e) => e.low && e.name === d.engine)) {
    co2 = 'CO2 Level 1';
    why.push('New ship without a full year of data: Level 1 on its engine');
  } else {
    known = false;
    why.push(d.otherSource ? 'Enter the share that the other energy source adds' : 'Enter the fuel used');
  }
  const ch4 = d.methane === 'Yes';
  if (ch4) why.push('low or no methane-slip technology');
  return { known, label: known || ch4 ? [co2, ch4 ? 'CH4' : ''].filter(Boolean).join('; ') : '', why: why.join('; ') };
}

/** Where a ship stands in a year. Without a record, last year's "not eligible" still counts. */
export function ghgStep(r: GhgRecord | undefined, previous?: GhgRecord): GhgStep {
  if (!r) return previous?.excludedOn ? 'Closed' : 'Request data';
  if (r.assessedOn) {
    if (!r.label) return 'Closed';
    if (!r.informedOn) return 'Inform client';
    if (r.consent === 'Yes') return r.publishedOn ? 'Closed' : 'Publish';
    if (r.consent) return 'Closed';
    return r.consentAskedOn ? 'Waiting for consent' : 'Ask consent';
  }
  if (r.excludedOn || r.refusedOn) return 'Closed';
  if (r.receivedOn || r.newShip) return 'Assess';
  return r.requestedOn ? 'Waiting for data' : 'Request data';
}
/** How a closed record ended. */
export function ghgOutcome(r: GhgRecord | undefined, previous?: GhgRecord): string {
  if (ghgStep(r, previous) !== 'Closed') return '';
  if (r?.assessedOn) return r.label ? (r.publishedOn ? 'Published' : 'Internal only') : 'No label';
  return r?.refusedOn ? 'Data not shared' : 'Not eligible';
}
/** The label given most recently, up to `year`. Undefined when the ship was never assessed. */
export function latestGhg(records: readonly GhgRecord[], vesselId: string, year = Infinity): GhgRecord | undefined {
  return records.filter((r) => r.vesselId === vesselId && r.year <= year && r.assessedOn).sort((a, b) => b.year - a.year)[0];
}

/** Changes a record, or starts it. Throws a GhgError when the change does not fit where the ship stands. */
export function applyGhg(record: GhgRecord | undefined, action: GhgAction, ctx: { vesselId: string; year: number; today: string; by: string; level2From?: number; previous?: GhgRecord; /** The company that has the ship now. */ companyId?: string }): GhgRecord {
  const { today, by, previous, companyId } = ctx;
  /** Consent belongs to the company that gave it: after a sale the new owner is asked. */
  const sameOwner = (x: GhgRecord) => !companyId || !x.companyId || x.companyId === companyId;
  /* A new year starts with what stays the same: the engine, the methane technology and a consent that was given.
     A refusal is not kept: the client is asked again. */
  const r: GhgRecord = record ? { ...record } : {
    vesselId: ctx.vesselId, year: ctx.year, companyId, updatedOn: today, updatedBy: by, version: 0,
    ...(previous ? { engine: previous.engine, methane: previous.methane, verifier: previous.verifier } : {}),
    ...(previous?.consent === 'Yes' && sameOwner(previous) ? { consent: previous.consent, consentOn: previous.consentOn, consentBy: previous.consentBy } : {}),
  };
  const fail = (m: string): never => { throw new GhgError(m); };
  if ('on' in action && action.on > today) fail('The date is in the future.');
  const open = () => { if (r.assessedOn) fail('The label is already decided. Reopen the assessment first.'); };
  const labelled = () => { if (!r.assessedOn || !r.label) fail('Decide on a label first.'); };
  const informed = () => { labelled(); if (!r.informedOn) fail('Record that the client was informed first.'); };

  const setData = (d: GhgData) => {
    if (d.from && d.to && d.from > d.to) fail('The period ends before it starts.');
    for (const f of GHG_FUELS) { const n = d.fuels?.[f.key]; if (n !== undefined && !(Number.isFinite(n) && n >= 0)) fail(`${f.label}: enter tonnes, 0 or more.`); }
    if (d.otherShare !== undefined && !(d.otherShare >= 0 && d.otherShare <= 100)) fail('The other share is a percentage from 0 to 100.');
    const { engine, newShip, fuels, method, verifier, from, to, cii, otherSource, otherShare, methane } = d;
    Object.assign(r, { engine, newShip, fuels, method, verifier, from, to, cii, otherSource, otherShare, methane });
    if (ghgShare(r).level !== null) { r.receivedOn ??= today; r.refusedOn = undefined; } else r.receivedOn = undefined;
    r.excludedOn = undefined;
  };

  switch (action.kind) {
    case 'send': {
      open();
      const wrong = ghgSendErrors(action.data, r.year);
      if (wrong.length) fail(wrong.join(' '));
      if (!sameOwner(r)) Object.assign(r, { consent: undefined, consentOn: undefined, consentBy: undefined, consentAskedOn: undefined, note: undefined });
      Object.assign(r, { sent: action.data, sentOn: today, sentBy: by, companyId: companyId ?? r.companyId });
      setData(action.data);
      r.receivedOn = today;
      break;
    }
    case 'data': open(); setData(action.data); break;
    case 'request': open(); r.requestedOn = action.on; r.refusedOn = undefined; r.excludedOn = undefined; break;
    case 'refuse': open(); r.refusedOn = action.on; r.excludedOn = undefined; break;
    case 'exclude': open(); r.excludedOn = action.on; r.refusedOn = undefined; break;
    case 'assess': {
      open();
      const label = action.label ?? '';
      if (label && !(GHG_LABELS as readonly string[]).includes(label)) fail('That is not a GHG label.');
      const from = ctx.level2From ?? GHG_LEVEL2_FROM, s = suggestGhg(r, from);
      const reason = action.reason?.trim();
      if ((!s.known || s.label !== label) && !reason) fail(s.known ? 'This differs from the suggested label. Give the reason.' : 'There is not enough data for a suggestion. Give the reason for this decision.');
      Object.assign(r, { label: label || undefined, suggested: s.known ? s.label || 'No label' : undefined, level2From: from, reason, assessedOn: today, assessedBy: by, excludedOn: undefined, refusedOn: undefined });
      break;
    }
    case 'reopen':
      if (!r.assessedOn) fail('This ship has not been assessed yet.');
      Object.assign(r, { assessedOn: undefined, assessedBy: undefined, label: undefined, suggested: undefined, level2From: undefined, reason: undefined, informedOn: undefined, consentAskedOn: undefined, publishedOn: undefined });
      break;
    case 'inform': labelled(); r.informedOn = action.on; break;
    case 'askConsent': informed(); r.consentAskedOn = action.on; break;
    case 'consent': informed(); r.consent = action.answer; r.consentOn = action.on; r.consentBy = undefined; if (action.answer !== 'Yes') r.publishedOn = undefined; break;
    case 'answer':
      informed();
      if (r.publishedOn) fail('The label is already published. Email Green Award to change this.');
      Object.assign(r, { consent: action.answer, consentOn: today, consentBy: by });
      break;
    case 'publish': informed(); if (r.consent !== 'Yes') fail('The label can only be published with the consent of the client.'); r.publishedOn = action.on; break;
    case 'note': r.note = action.note.trim() || undefined; break;
  }
  r.version += 1; r.updatedOn = today; r.updatedBy = by;
  return r;
}

/* ---------- the client's side ---------- */

/** What is still missing or wrong in the data a client sends, in words for the client. Empty when it can be sent. */
export function ghgSendErrors(d: GhgData, year: number): string[] {
  const out: string[] = [], first = `${year - 1}-01-01`, last = `${year - 1}-12-31`;
  const total = ghgShare(d).total;
  if (!d.engine) out.push('Choose the engine type.');
  if (!total && !d.newShip) out.push('Enter the fuel used.');
  if (total) {
    if (!d.from || !d.to) out.push('Enter the period.');
    else if (d.from > d.to) out.push('The period ends before it starts.');
    else if (d.from < first || d.to > last) out.push(`The period must be in ${year - 1}.`);
    if (!d.method) out.push('Choose how the fuel was measured.');
    if (!d.verifier?.trim()) out.push('Enter the class society or flag that verified the data.');
  }
  if (d.otherShare && !d.otherSource?.trim()) out.push('Enter the other energy source.');
  if (d.otherSource?.trim() && !d.otherShare) out.push('Enter the share that the other energy source adds.');
  return out;
}

/** Where a ship's label stands for the client. */
export const GHG_CLIENT_STATES = { open: 'Fuel data needed', refused: 'Not shared', exempt: 'Not needed', checking: 'Being checked', consent: 'Your answer needed', agreed: 'To be published', published: 'Published', internal: 'Not published', none: 'No label', previous: 'Previous owner' } as const;
export type GhgClientState = keyof typeof GHG_CLIENT_STATES;
export interface ClientGhg {
  vesselId: string; year: number; version: number; state: GhgClientState;
  requestedOn?: string;
  /** What this company sent. */
  data?: GhgData; sentOn?: string; sentBy?: string;
  /** Only once Green Award has told the client. */
  label?: string; consentOn?: string; publishedOn?: string;
  /** The data can be sent, or sent again. */
  maySend: boolean;
  mayAnswer: boolean;
}
/** What the client may see of a record: no notes, no reasons, and no label before Green Award has told them about it. */
export function clientGhg(vesselId: string, year: number, r: GhgRecord | undefined, previous: GhgRecord | undefined, companyId: string | undefined, currentYear: number): ClientGhg {
  const now = year === currentYear;
  const own = !r || !companyId || !r.companyId || r.companyId === companyId;
  if (!r || !own) return { vesselId, year, version: r?.version ?? 0, state: r?.assessedOn ? 'previous' : !r && previous?.excludedOn ? 'exempt' : 'open', maySend: now && !r?.assessedOn, mayAnswer: false };
  const told = !!(r.assessedOn && r.label && r.informedOn);
  const state: GhgClientState = r.assessedOn
    ? !r.label ? 'none' : !told ? 'checking' : r.publishedOn ? 'published' : r.consent === 'Yes' ? 'agreed' : r.consent === 'No' ? 'internal' : 'consent'
    : r.refusedOn ? 'refused' : r.excludedOn ? 'exempt' : r.receivedOn || r.newShip ? 'checking' : 'open';
  return {
    vesselId, year, version: r.version, state, requestedOn: r.requestedOn, data: r.sent, sentOn: r.sentOn, sentBy: r.sentBy,
    ...(told ? { label: r.label, consentOn: r.consent === 'No response' ? undefined : r.consentOn, publishedOn: r.publishedOn } : {}),
    maySend: now && !r.assessedOn, mayAnswer: told && !r.publishedOn,
  };
}
