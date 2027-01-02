/**
 * Ports and other organisations that read Green Award's data through the API, and what a client allows them to see.
 * The API (apps/api/src/modules/partners), the console and the portal share these rules. For ports: apps/web/public/ports-api.html.
 */
import type { SchemeKey } from './index';

export const PARTNER_APIS = { ships: 'Certified ships', co2: 'CO₂ data' } as const;
export type PartnerApi = keyof typeof PARTNER_APIS;
export const PARTNER_API_KEYS = Object.keys(PARTNER_APIS) as PartnerApi[];

/** Requests a key may make per minute. */
export const PARTNER_CALLS_PER_MINUTE = 60;

export interface Partner {
  id: string; name: string; email?: string; schemes: SchemeKey[]; apis: PartnerApi[];
  /** The last day the key works; without one it works until it is stopped. */
  expiresOn?: string;
  /** The end of the key, to recognise it. Missing when access was stopped. */
  keyEnd?: string; keyOn?: string; keyBy?: string; stoppedOn?: string;
  lastUsedOn?: string; /** Requests in the last 30 days. */ calls: number;
  version: number;
}
export type PartnerState = 'active' | 'expired' | 'stopped';
export const partnerState = (p: Pick<Partner, 'keyEnd' | 'expiresOn'>, today: string): PartnerState =>
  (!p.keyEnd ? 'stopped' : p.expiresOn && p.expiresOn < today ? 'expired' : 'active');

/* ---------- what an Inland client allows ---------- */

/** The choices of the Inland application form. Without a choice nothing is shared. */
export const CO2_SHARING = { shared: 'Share with the ENI number', anonymous: 'Share anonymously', 'not-shared': 'Do not share' } as const;
export type Co2Sharing = keyof typeof CO2_SHARING;
export const CO2_SHARING_KEYS = Object.keys(CO2_SHARING) as Co2Sharing[];
export const isCo2Sharing = (v: unknown): v is Co2Sharing => typeof v === 'string' && v in CO2_SHARING;
/** A choice, the day it was made and who made it. `by` is missing when it comes from the application form. */
export interface Co2SharingChoice { value: Co2Sharing; on: string; by?: string }

/**
 * Anonymous figures are only given about at least this many vessels of at least this many companies, so that no vessel can be recognised.
 * PROVISIONAL, for Green Award to confirm.
 */
export const CO2_ANONYMOUS_MIN = { ships: 5, companies: 3 };
