'use client';

import { useEffect, useState } from 'react';
import { api } from '@gaf/auth';
import { day, LIVE } from './data';
import type { SchemeKey } from './workspaces';

/* The answer of GET /portal/:scheme/benchmark (apps/api/src/modules/reports/client-benchmark.service.ts). */
export interface Score { ref: string; kind: string; date: string; pct: number; result: string; topics: Record<string, number> }
/** `average` and `highest` are null while fewer than `minimum` ships of other companies are scored. */
export interface Comparison { scored: number; average: number | null; highest: number | null }
export interface Benchmark {
  minimum: number; fleet: Comparison;
  topics: { code: string; name: string; average: number | null }[];
  ships: { vesselId: string; position: number | null; results: Score[] }[];
  office: (Comparison & { position: number | null; results: Score[] }) | null;
}

const OK = 'Meets the requirements';
/** Invented figures for the preview, for the sample ships of data.ts. */
const SAMPLE: Record<SchemeKey, () => Benchmark> = {
  sea: () => ({
    minimum: 5, fleet: { scored: 42, average: 74, highest: 91 },
    topics: [['5810', 'Stern tube lubrication', 52], ['7500', 'Fatigue management', 77], ['5500', 'Sewage management', 70], ['5510', 'Grey water management', 43], ['7200', 'Extra personnel', 72]]
      .map(([code, name, average]) => ({ code: String(code), name: String(name), average: Number(average) })),
    ships: [
      { vesselId: 's1', position: 7, results: [
        { ref: 'AU-S-198', kind: 'Annual ship survey', date: day(-322), pct: 83, result: OK, topics: { 5810: 67, 7500: 84, 5500: 78, 5510: 40, 7200: 83 } },
        { ref: 'AU-S-171', kind: 'Initial ship survey', date: day(-700), pct: 76, result: OK, topics: { 5810: 42, 7500: 79, 5500: 78, 5510: 20, 7200: 83 } },
      ] },
      { vesselId: 's2', position: 16, results: [
        { ref: 'AU-S-205', kind: 'Annual ship survey', date: day(-31), pct: 78, result: '2 basic requirements not met', topics: { 5810: 50, 7500: 74, 5500: 89, 5510: 60, 7200: 67 } },
        { ref: 'AU-S-166', kind: 'Annual ship survey', date: day(-745), pct: 72, result: OK, topics: { 5810: 25, 7500: 68, 5500: 64, 5510: 40, 7200: 67 } },
        { ref: 'AU-S-142', kind: 'Initial ship survey', date: day(-1110), pct: 69, result: OK, topics: { 5810: 25, 7500: 63, 5500: 56, 5510: 20, 7200: 50 } },
      ] },
    ],
    office: { scored: 14, average: 73, highest: 88, position: 3, results: [{ ref: 'AU-S-180', kind: 'Office audit', date: day(-722), pct: 81, result: OK, topics: {} }] },
  }),
  inland: () => ({
    minimum: 5, fleet: { scored: 63, average: 58, highest: 84 },
    topics: [], office: null,
    ships: [
      { vesselId: 'n1', position: 24, results: [{ ref: 'IN-0377', kind: 'Initial inspection', date: day(-262), pct: 61, result: 'Complete', topics: {} }] },
      { vesselId: 'n2', position: 51, results: [{ ref: 'IN-0201', kind: 'Initial inspection', date: day(-1040), pct: 47, result: 'Complete', topics: {} }] },
    ],
  }),
};

/** The company's benchmark in one workspace: undefined while it loads, or the reason it could not be loaded. */
export function useBenchmark(scheme: SchemeKey): Benchmark | { error: string } | undefined {
  const [got, setGot] = useState<{ scheme: SchemeKey; value: Benchmark | { error: string } }>();
  useEffect(() => {
    let on = true;
    (LIVE ? api<Benchmark>(`/portal/${scheme}/benchmark`) : Promise.resolve(SAMPLE[scheme]()))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : 'We could not reach the Green Award service.' }))
      .then((value) => { if (on) setGot({ scheme, value }); });
    return () => { on = false; };
  }, [scheme]);
  return got?.scheme === scheme ? got.value : undefined;
}
