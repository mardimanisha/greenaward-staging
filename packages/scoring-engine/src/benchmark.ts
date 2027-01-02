/* The rules of benchmarking that the console, the portal and the API share. */

/** Below this many, an average or a highest score would give away what a single client scored. */
export const FLEET_MIN_SHIPS = 5;

/** One subject of the benchmark: a ranking element, with the goals it belongs to. */
export interface Topic { code: string; name: string; sdg: number[]; esg: string }

/** The subjects Green Award's own report compares seagoing ships on (Benchmarking, 31-12-2024). Inland uses the parts of its List B. */
export const SEA_TOPICS: Topic[] = [
  { code: '5810', name: 'Stern tube lubrication', sdg: [6, 9, 14], esg: 'E' },
  { code: '7500', name: 'Fatigue management', sdg: [8], esg: 'SG' },
  { code: '5500', name: 'Sewage management', sdg: [6, 9, 14], esg: 'E' },
  { code: '5510', name: 'Grey water management', sdg: [6, 12, 14], esg: 'E' },
  { code: '7200', name: 'Extra personnel', sdg: [3, 8], esg: 'SG' },
];
/** A part of Inland's List B, e.g. B10. */
export const isListB = (code: string) => /^B\d/.test(code);

/** 1 is the best; equal scores share a position. */
export const positionOf = (pct: number, all: number[]) => 1 + all.filter((p) => p > pct).length;
