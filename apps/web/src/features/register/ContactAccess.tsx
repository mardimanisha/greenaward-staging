'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { AccessAction, ContactInfo, PortalAccess } from '@/lib/api-data';

/** Saves the change. It rejects when it was not saved; the page then shows why. */
export type SaveAccess = (contact: ContactInfo, action: AccessAction) => Promise<void>;

const PILL: Record<PortalAccess, [string, string]> = {
  None: ['No portal access', 'neutral'], Requested: ['Asks for portal access', 'warn'], Invited: ['Invited to the portal', 'brand'], Active: ['Portal access', 'good'], Deactivated: ['Portal access stopped', 'neutral'],
};
const BUTTONS: Record<PortalAccess, [AccessAction, string][]> = {
  None: [['invite', 'Invite to portal']],
  Requested: [['approve', 'Approve'], ['decline', 'Decline']],
  Invited: [['invite', 'Send invitation again'], ['stop', 'Withdraw invitation']],
  Active: [['reset-2fa', 'Reset two-step sign-in'], ['stop', 'Stop access']],
  Deactivated: [['invite', 'Invite to portal']],
};

/** The buttons for one contact's access to the Client Portal. Each asks first, because the person is emailed or loses access. */
export function AccessButtons({ contact: c, company, onSave }: { contact: ContactInfo; company: string; onSave: SaveAccess }) {
  const [asking, setAsking] = useState<AccessAction | null>(null);
  const access = c.access ?? 'None';
  if (!c.email && access === 'None') return <span className="small muted">Add an email address to invite this person.</span>;
  const label = BUTTONS[access].find(([a]) => a === asking)?.[1];
  return (
    <>
      {BUTTONS[access].map(([a, text]) => <button key={a} type="button" className={`btn sm${a === 'approve' ? ' primary' : ''}`} aria-label={`${text}: ${c.name}`} onClick={() => setAsking(a)}>{text}</button>)}
      {asking && label ? (
        <ConfirmDialog title={`${label}?`} confirm={asking === 'stop' ? label : `${label} and email`} danger={asking === 'decline' || asking === 'stop'} onClose={() => setAsking(null)} onConfirm={() => onSave(c, asking).catch(() => undefined)}>
          <p translate="no"><b>{c.name}</b>{c.email ? ` · ${c.email}` : ''}<br />{company}</p>
          <p>{asking === 'approve' ? 'This person will see the applications, audits, findings, certificates and invoices of this company. Only approve someone you know works there.'
            : asking === 'decline' ? 'This person gets no access. They stay in the list of contacts; remove them with Edit if they do not belong there.'
            : asking === 'invite' ? 'They get an email with a link to choose a password, which works for 14 days. After that they see the applications, audits, findings, certificates and invoices of this company.'
            : asking === 'reset-2fa' ? 'For a new or lost phone. Their authenticator app stops working for this account; at the next sign-in they connect one again. Only do this when you are sure it is this person who asks.'
            : access === 'Invited' ? 'The link in the invitation email stops working.' : 'This person can no longer see this company in the client portal. They stay in the list of contacts.'}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** Where one contact stands with the Client Portal, with the buttons for people who manage the register. */
export function ContactAccess({ contact, company, onSave }: { contact: ContactInfo; company: string; onSave?: SaveAccess }) {
  const access = contact.access ?? 'None';
  const [text, tone] = PILL[access];
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
      <span className={`pill status ${tone}`}>{text}</span>
      {onSave ? <AccessButtons contact={contact} company={company} onSave={onSave} /> : null}
    </div>
  );
}
