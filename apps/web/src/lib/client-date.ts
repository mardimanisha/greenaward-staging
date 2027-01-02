import type { Audit } from '@gaf/checklist-schema';

/** The date a client asks for instead of the planned one (Client Portal), while nobody has answered yet. */
export const askedDate = (a: Audit): string | undefined => (a.status === 'Planned' && a.confirmation === 'ChangeRequested' && a.requestedDate ? a.requestedDate : undefined);
/** The client confirmed the planned date in the Client Portal. */
export const dateConfirmed = (a: Audit) => a.status === 'Planned' && a.confirmation === 'Confirmed';
