'use client';

/**
 * The Inland CO2 registration in the console: from the API (apps/api/src/modules/co2), or in the role preview invented
 * vessels and trips that change only until the page is reloaded. The rules are shared: packages/checklist-schema/src/co2.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@gaf/auth';
import { addDays, CO2_COMPLIANT_DAYS, CO2_REMINDER_DAYS, co2Compliance, co2Result, co2Warnings, type Co2Compliance, type Co2Sharing, type Co2SharingChoice, type Co2TripInput, type Co2Warning } from '@gaf/checklist-schema';
import { isActive } from './api-data';
import { TODAY } from './format';
import { useWorkspace } from './platform';
import type { SchemeConfig } from './schemes';

export interface Co2Ship {
  vesselId: string; name: string; ref: string; company: string; passengers: boolean; signedUpOn: string | null; reminderDays: number; remindedOn: string | null; lastRegisteredOn: string | null;
  /** Of the last 12 months. */ trips: number; co2Kg: number; /** Trips that stand out and nobody looked at. */ toCheck: number;
  /** What the client lets ports see. Null: no choice yet, so nothing. Missing: the API cannot tell yet. */ sharing?: Co2SharingChoice | null;
}
export interface Co2ShipRow extends Co2Ship, Co2Compliance {}
export interface Co2TripRow extends Co2TripInput { id: string; vesselId: string; co2Kg: number | null; warnings: Co2Warning[]; registeredOn: string; checkedOn: string | null; checkedBy: string | null }
export interface Co2Settings { compliantDays: number; autoReminders: boolean }
interface Overview extends Co2Settings { ships: Co2Ship[] }

/* ---------- invented figures for the preview ---------- */

const ago = (n: number) => addDays(TODAY, -n);
const trip = (id: string, vesselId: string, from: number, origin: string, destination: string, t: Co2TripInput): Co2TripRow => {
  const full = { ...t, departedAt: `${ago(from)}T07:00`, arrivedAt: `${ago(from - 2)}T16:00`, origin, destination };
  return { ...full, id, vesselId, co2Kg: co2Result(full)?.kg ?? null, warnings: co2Warnings(full), registeredOn: ago(from - 3), checkedOn: null, checkedBy: null };
};
const sampleTrips = (): Co2TripRow[] => [
  ...Array.from({ length: 24 }, (_, i) => trip(`a${i}`, 'i1', 9 + i * 13, i % 2 ? 'Duisburg' : 'Rotterdam', i % 2 ? 'Rotterdam' : 'Duisburg', { loaded: i % 2 === 0, km: i === 3 ? 9 : 218, litres: i % 2 ? 1380 : 2490 + i * 10, fuel: 'HVO_20', tons: i % 2 ? undefined : 2250 })),
  ...Array.from({ length: 9 }, (_, i) => trip(`b${i}`, 'i2', 52 + i * 21, 'Antwerpen', 'Ludwigshafen', { loaded: true, km: 612, litres: i === 2 ? 0 : 7350 + i * 60, fuel: 'DIESEL_B7_BLEND', tons: 2810 })),
  ...Array.from({ length: 5 }, (_, i) => trip(`c${i}`, 'i3', 158 + i * 16, 'Nijmegen', 'Rotterdam', { loaded: true, km: 118, litres: 1540, fuel: 'DIESEL_B0_BLEND', tons: i === 1 ? 64_000 : 1710 })),
  ...Array.from({ length: 7 }, (_, i) => trip(`d${i}`, 'i5', 20 + i * 24, 'Köln', 'Basel', { loaded: true, km: 540, litres: 9800, fuel: 'DIESEL_B7_BLEND', passengers: 148 })),
];
type SampleShip = { signedUpOn: string; remindedOn?: string; reminderDays?: number; sharing?: Co2SharingChoice };
const SAMPLE_SHIPS: Record<string, SampleShip> = { i1: { signedUpOn: ago(400), sharing: { value: 'shared', on: ago(400), by: 'Ruben Smit' } }, i2: { signedUpOn: ago(260), sharing: { value: 'anonymous', on: ago(260) } }, i3: { signedUpOn: ago(300), remindedOn: ago(12) }, i5: { signedUpOn: ago(190) }, i6: { signedUpOn: ago(6) } };
let sample: { settings: Co2Settings; ships: Record<string, SampleShip>; trips: Co2TripRow[] } | undefined;
const store = () => (sample ??= { settings: { compliantDays: CO2_COMPLIANT_DAYS, autoReminders: false }, ships: { ...SAMPLE_SHIPS }, trips: sampleTrips() });
function sampleOverview(vessels: SchemeConfig['vessels']): Overview {
  const s = store();
  return {
    ...s.settings,
    ships: vessels.filter((v) => v.type !== 'terminal' && isActive(v)).map((v) => {
      const mine = s.trips.filter((t) => t.vesselId === v.id), year = mine.filter((t) => t.departedAt! >= ago(365)), own = s.ships[v.id];
      return {
        vesselId: v.id, name: v.name, ref: v.ref, company: v.company, passengers: v.type === 'cruise', signedUpOn: own?.signedUpOn ?? null, reminderDays: own?.reminderDays ?? CO2_REMINDER_DAYS, remindedOn: own?.remindedOn ?? null,
        lastRegisteredOn: mine.map((t) => t.registeredOn).sort().at(-1) ?? null, trips: year.length, co2Kg: year.reduce((n, t) => n + (t.co2Kg ?? 0), 0), toCheck: mine.filter((t) => t.warnings.length && !t.checkedOn).length, sharing: own?.sharing ?? null,
      };
    }),
  };
}

/* ---------- the hook ---------- */

const problem = (e: unknown) => (e instanceof ApiError ? e.message : 'It was not saved. Check the connection and try again.');

/** The vessels with their standing, and what staff can do. `act` functions answer what went wrong, or an empty text. */
export function useCo2Registration() {
  const { S, remote, user } = useWorkspace('inland');
  const [got, setGot] = useState<Overview | { error: string }>();
  const [stamp, setStamp] = useState(0);
  const vessels = S.vessels;
  useEffect(() => {
    let on = true;
    (remote ? api<Overview>('/inland/co2-registration') : Promise.resolve(sampleOverview(vessels)))
      .catch((e: unknown) => ({ error: e instanceof ApiError && e.status !== 404 ? e.message : 'The CO₂ registration needs the next update of the Green Award service.' }))
      .then((x) => { if (on) setGot(x); });
    return () => { on = false; };
  }, [remote, stamp, vessels]);

  const loadTrips = useCallback(async (vesselId?: string): Promise<{ total: number; trips: Co2TripRow[] }> => {
    if (remote) return api(`/inland/co2-registration/trips${vesselId ? `?vesselId=${vesselId}` : ''}`);
    const all = store().trips.filter((t) => (vesselId ? t.vesselId === vesselId : t.warnings.length && !t.checkedOn)).sort((a, b) => b.departedAt!.localeCompare(a.departedAt!));
    return { total: all.length, trips: all };
  }, [remote]);

  const act = async (job: () => Promise<unknown>) => { try { await job(); setStamp((n) => n + 1); return ''; } catch (e) { return problem(e); } };
  return {
    loading: !got, error: got && 'error' in got ? got.error : '', stamp,
    settings: got && 'ships' in got ? { compliantDays: got.compliantDays, autoReminders: got.autoReminders } : null,
    ships: got && 'ships' in got ? got.ships.map((s): Co2ShipRow => ({ ...s, ...co2Compliance(s, TODAY, got.compliantDays) })) : [],
    loadTrips,
    checked: (id: string) => act(async () => {
      if (remote) { await api(`/co2-trips/${id}/checked`, { method: 'POST' }); return; }
      const s = store(); s.trips = s.trips.map((t) => (t.id === id ? { ...t, checkedOn: TODAY, checkedBy: user.name } : t));
    }),
    saveSettings: (x: Co2Settings) => act(async () => { if (remote) await api('/inland/co2-registration/settings', { method: 'PUT', body: x }); else store().settings = x; }),
    saveShip: (vesselId: string, x: { signedUpOn: string; reminderDays: number; sharing?: Co2Sharing }) => act(async () => {
      if (remote) await api(`/vessels/${vesselId}/co2-registration`, { method: 'PUT', body: x });
      else { const s = store(), { sharing, ...rest } = x; s.ships[vesselId] = { ...s.ships[vesselId], ...rest, ...(sharing ? { sharing: { value: sharing, on: TODAY, by: user.name } } : {}) }; }
    }),
    /** Answers the addresses it went to. */
    remind: async (vesselId: string): Promise<{ wrong: string; to: string[] }> => {
      let to: string[] = [];
      const wrong = await act(async () => {
        if (remote) to = (await api<{ emailedTo: string[] }>(`/vessels/${vesselId}/co2-registration/remind`, { method: 'POST' })).emailedTo;
        else { const s = store(); s.ships[vesselId] = { ...s.ships[vesselId]!, remindedOn: TODAY }; }
      });
      return { wrong, to };
    },
    remindDue: async (due: readonly Co2ShipRow[]): Promise<{ wrong: string; sent: number; failed: string[] }> => {
      let r = { sent: 0, failed: [] as string[] };
      const wrong = await act(async () => {
        if (remote) r = await api('/inland/co2-registration/remind', { method: 'POST' });
        else { const s = store(); for (const d of due) s.ships[d.vesselId] = { ...s.ships[d.vesselId]!, remindedOn: TODAY }; r = { sent: due.length, failed: [] }; }
      });
      return { wrong, ...r };
    },
  };
}
