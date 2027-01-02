'use client';

/**
 * The ports and other organisations that read Green Award's data with a key: from the API (apps/api/src/modules/partners), or in the
 * role preview invented ones that change only until the page is reloaded. Keys made in the preview open nothing.
 */
import { useEffect, useState } from 'react';
import { api, ApiError } from '@gaf/auth';
import type { Partner, SchemeKey } from '@gaf/checklist-schema';
import { TODAY } from './format';
import { addDays } from './operations';
import { useWorkspace } from './platform';

export type PartnerInput = Pick<Partner, 'name' | 'email' | 'schemes' | 'apis' | 'expiresOn'>;
interface WithKey { partner: Partner; key: string }

const sample: { list: Partner[] } = { list: [
  { id: 'pa1', name: 'Noordhaven Port Authority', email: 'dues@noordhaven.example', schemes: ['sea', 'inland'], apis: ['ships', 'co2'], keyEnd: 'x7Qa', keyOn: addDays(TODAY, -96), keyBy: 'Maria Santos', lastUsedOn: TODAY, calls: 64, version: 1 },
  { id: 'pa2', name: 'Port of Santa Brisa', email: 'tariffs@santabrisa.example', schemes: ['sea'], apis: ['ships'], expiresOn: addDays(TODAY, 240), keyEnd: 'Lm02', keyOn: addDays(TODAY, -125), keyBy: 'Maria Santos', lastUsedOn: addDays(TODAY, -3), calls: 9, version: 1 },
  { id: 'pa3', name: 'Rijnpoort Inland Ports', schemes: ['inland'], apis: ['ships', 'co2'], keyOn: addDays(TODAY, -300), keyBy: 'Maria Santos', stoppedOn: addDays(TODAY, -20), lastUsedOn: addDays(TODAY, -41), calls: 0, version: 3 },
] };
const sampleKey = () => `gaf_sample_${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

const problem = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error && !(e instanceof TypeError) ? e.message : 'It was not saved. Check the connection and try again.');

/** Each action answers what went wrong, or an empty text; making a key also answers the key, once. */
export function usePartners(scheme: SchemeKey) {
  const { remote, user } = useWorkspace(scheme);
  const [list, setList] = useState<Partner[] | null>();
  useEffect(() => {
    let on = true;
    (remote ? api<Partner[]>('/partners') : Promise.resolve(sample.list)).catch(() => null).then((x) => { if (on) setList(x); });
    return () => { on = false; };
  }, [remote]);

  const keep = (p: Partner) => {
    const put = (l: Partner[]) => [...l.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name));
    if (!remote) sample.list = put(sample.list);
    setList((l) => put(l ?? []));
  };
  const act = async (job: () => Promise<Partner | WithKey>): Promise<{ wrong: string; key?: string }> => {
    try { const r = await job(); keep('key' in r ? r.partner : r); return { wrong: '', key: 'key' in r ? r.key : undefined }; } catch (e) { return { wrong: problem(e) }; }
  };
  const free = (name: string, id?: string) => { if (sample.list.some((p) => p.id !== id && p.name === name)) throw new Error('There is already an organisation with this name.'); };
  const keyed = (p: Partner): WithKey => { const key = sampleKey(); return { key, partner: { ...p, keyEnd: key.slice(-4), keyOn: TODAY, keyBy: user.name, stoppedOn: undefined, version: p.version + 1 } }; };

  return {
    list,
    add: (x: PartnerInput) => act(async () => {
      if (remote) return api<WithKey>('/partners', { method: 'POST', body: x });
      free(x.name); return keyed({ ...x, id: `pa-${Date.now().toString(36)}`, calls: 0, version: 0 });
    }),
    change: (p: Partner, x: PartnerInput) => act(async () => {
      if (remote) return api<Partner>(`/partners/${p.id}`, { method: 'PUT', body: { ...x, version: p.version } });
      free(x.name, p.id); return { ...p, ...x, version: p.version + 1 };
    }),
    newKey: (p: Partner) => act(async () => (remote ? api<WithKey>(`/partners/${p.id}/key`, { method: 'POST' }) : keyed(p))),
    stop: (p: Partner) => act(async () => (remote ? api<Partner>(`/partners/${p.id}/stop`, { method: 'POST' }) : { ...p, keyEnd: undefined, stoppedOn: TODAY, version: p.version + 1 })),
  };
}
