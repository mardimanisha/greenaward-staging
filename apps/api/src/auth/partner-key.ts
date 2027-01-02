import { createHash, randomBytes } from 'node:crypto';

/** A key has 256 random bits, so a plain hash is enough to keep it safe in the database. */
export const newPartnerKey = () => `gaf_${randomBytes(32).toString('base64url')}`;
export const partnerKeyHash = (key: string) => createHash('sha256').update(key).digest('hex');
/** Today in Amsterdam, where Green Award works, as the database keeps a day. */
export const partnerToday = () => new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' })}T00:00:00Z`);
