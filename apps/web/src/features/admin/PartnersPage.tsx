'use client';

import { useState, type ReactNode } from 'react';
import { apiAddress } from '@gaf/auth';
import { PARTNER_API_KEYS, PARTNER_APIS, partnerState, type Partner, type PartnerApi, type PartnerState, type SchemeKey } from '@gaf/checklist-schema';
import { Drawer } from '@/components/Drawer';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { InfoTip } from '@/components/InfoTip';
import { Modal } from '@/components/Modal';
import { PageHead } from '@/components/PageHead';
import { Req } from '@/components/Req';
import { canOpen } from '@/lib/access';
import { fmtDate, TODAY } from '@/lib/format';
import { usePartners, type PartnerInput } from '@/lib/partners';
import { useWorkspace } from '@/lib/platform';

const STATE: Record<PartnerState, [label: string, tone: string]> = { active: ['Active', 'good'], expired: ['Expired', 'warn'], stopped: ['Stopped', 'neutral'] };
const SCHEMES: [SchemeKey, string][] = [['sea', 'Seagoing'], ['inland', 'Inland']];
const ABOUT: Record<PartnerApi, string> = {
  ships: 'The certified ships: number, name, type, certificate holder, certificate and how long it is valid.',
  co2: 'Inland: CO₂ figures, only as far as each client allows. Seagoing: the published GHG labels.',
};
const StatePill = ({ p }: { p: Partner }) => { const [label, tone] = STATE[partnerState(p, TODAY)]; return <span className={`pill status ${tone}`}>{label}</span>; };
const Names = ({ of }: { of: string[] }) => <>{of.map((x, i) => <span key={x}>{i ? ' · ' : ''}<span>{x}</span></span>)}</>;
const schemeNames = (p: Partner) => SCHEMES.filter(([k]) => p.schemes.includes(k)).map(([, l]) => l);

/** Settings, Port access: which ports read the register with a key, and what they see. */
export function PartnersPage({ scheme }: { scheme: SchemeKey }) {
  const { user, toast } = useWorkspace(scheme);
  const partners = usePartners(scheme);
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const [key, setKey] = useState<{ name: string; secret: string } | null>(null);
  if (!canOpen(user, 'partners')) return <><PageHead icon="lock" title="Port access" /><div className="notice">Only the administrator can open this page.</div></>;
  const list = partners.list, open = list?.find((p) => p.id === openId);

  return (
    <>
      <PageHead icon="lock" title="Port access" sub="Ports and other organisations that read Green Award’s data from their own system, each with its own key.">
        <a className="btn" href="/ports-api.html" target="_blank" rel="noreferrer"><Icon n="file" s={16} />Guide for ports</a>
        <button type="button" className="btn primary" onClick={() => setOpenId('new')}><Icon n="plus" s={16} />Add organisation</button>
      </PageHead>
      {list === undefined ? <div className="card empty">Loading…</div> : list === null ? <div className="notice">The list could not be loaded. It may need the next update of the Green Award service.</div> : !list.length ? (
        <EmptyState brand title="No port has access yet" text="Add the first organisation to make its key." />
      ) : (
        <div className="tablewrap rl">
          <table>
            <thead><tr><th>Organisation</th><th>Status</th><th>May read</th><th>Last used</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id} className="ux-click" onClick={() => setOpenId(p.id)}>
                <td data-label="Organisation"><button type="button" className="ux-rowlink" translate="no" onClick={(e) => { e.stopPropagation(); setOpenId(p.id); }}>{p.name}</button></td>
                <td data-label="Status"><StatePill p={p} /></td>
                <td data-label="May read"><Names of={p.apis.map((x) => PARTNER_APIS[x])} /><div className="small muted"><Names of={schemeNames(p)} /></div></td>
                <td data-label="Last used" className="nowrap">{p.lastUsedOn ? fmtDate(p.lastUsedOn) : '–'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {openId === 'new' || open ? (
        <PartnerDrawer key={openId} p={open} partners={partners} onClose={() => setOpenId(null)} onKey={(name, k) => { setOpenId(null); setKey({ name, secret: k }); }} onDone={(text) => { setOpenId(null); toast(text); }} />
      ) : null}
      {key ? <KeyDialog {...key} onClose={() => setKey(null)} /> : null}
    </>
  );
}

function PartnerDrawer({ p, partners, onClose, onKey, onDone }: { p?: Partner; partners: ReturnType<typeof usePartners>; onClose: () => void; onKey: (name: string, key: string) => void; onDone: (text: string) => void }) {
  const [f, setF] = useState<PartnerInput>({ name: p?.name ?? '', email: p?.email ?? '', schemes: p?.schemes ?? ['sea', 'inland'], apis: p?.apis ?? ['ships'], expiresOn: p?.expiresOn ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sure, setSure] = useState<'key' | 'stop' | null>(null);
  const toggle = <T extends string>(list: T[], x: T, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));
  const run = async (job: () => Promise<{ wrong: string; key?: string }>, done: string) => {
    setBusy(true); const r = await job(); setBusy(false); setSure(null);
    if (r.wrong) setError(r.wrong); else if (r.key) onKey(f.name.trim(), r.key); else onDone(done);
  };
  const save = () => {
    const x: PartnerInput = { name: f.name.trim(), email: f.email?.trim() || undefined, schemes: f.schemes, apis: f.apis, expiresOn: f.expiresOn || undefined };
    if (!x.name || !x.schemes.length || !x.apis.length) { setError('Give a name, and choose at least one workspace and one kind of data.'); return; }
    if (x.expiresOn && x.expiresOn < TODAY && x.expiresOn !== p?.expiresOn) { setError('The end date is in the past.'); return; }
    void run(() => (p ? partners.change(p, x) : partners.add(x)), 'Saved.');
  };
  const state = p && partnerState(p, TODAY);
  const facts: [string, ReactNode][] = p ? [
    ['Key ends in', p.keyEnd ? <span key="k" className="num" translate="no">…{p.keyEnd}</span> : '–'], ['Key made on', p.keyOn ? <span key="o">{fmtDate(p.keyOn)}{p.keyBy ? <span className="small muted" translate="no"> · {p.keyBy}</span> : null}</span> : '–'],
    ['Last used', p.lastUsedOn ? fmtDate(p.lastUsedOn) : '–'], ['Requests, last 30 days', p.calls],
  ] : [];
  return (
    <Drawer label={p ? p.name : 'Add organisation'} style={{ width: 'min(620px, 100vw)' }} onClose={onClose}>
      <div className="drawer-head stay"><h2 className="ph-title">{p ? <span translate="no">{p.name}</span> : 'Add organisation'}</h2><button type="button" className="btn sm" aria-label="Close panel" onClick={onClose}>Close</button></div>
      {p ? (
        <section className="card ghg-card" aria-label="Key">
          <h3><StatePill p={p} /></h3>
          <dl className="ghg-dates">{facts.map(([k, v]) => <div key={k}><dt className="small muted">{k}</dt><dd>{v}</dd></div>)}</dl>
          {sure ? (
            <div className="notice" role="alert">
              <p>{sure === 'stop' ? 'The key stops working at once. You can give a new key later.' : 'The old key stops working at once. The port needs the new key to go on.'}</p>
              <div className="chips">
                <button type="button" className="btn primary" disabled={busy} onClick={() => void run(() => (sure === 'stop' ? partners.stop(p) : partners.newKey(p)), 'Access stopped.')}>{sure === 'stop' ? 'Stop access' : 'Make a new key'}</button>
                <button type="button" className="btn" onClick={() => setSure(null)}>Keep it</button>
              </div>
            </div>
          ) : (
            <div className="chips">
              {state === 'stopped' ? <button type="button" className="btn" disabled={busy} onClick={() => void run(() => partners.newKey(p), '')}>Give access again</button>
                : <><button type="button" className="btn" onClick={() => setSure('key')}>Make a new key</button><button type="button" className="btn" onClick={() => setSure('stop')}>Stop access</button></>}
            </div>
          )}
        </section>
      ) : null}
      <div className="field"><label htmlFor="pa-name">Name<Req /></label><input id="pa-name" className="input" aria-required="true" maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="pa-email">Email of the contact person</label><input id="pa-email" type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
      <fieldset className="field pa-set"><legend>May read<Req /></legend>
        {PARTNER_API_KEYS.map((x) => <label key={x} className="ghg-check"><input type="checkbox" checked={f.apis.includes(x)} onChange={(e) => setF({ ...f, apis: toggle(f.apis, x, e.target.checked) })} /> {PARTNER_APIS[x]} <InfoTip label={`About ${PARTNER_APIS[x]}`}>{ABOUT[x]}</InfoTip></label>)}
      </fieldset>
      <fieldset className="field pa-set"><legend>Workspaces<Req /></legend>
        {SCHEMES.map(([x, l]) => <label key={x} className="ghg-check"><input type="checkbox" checked={f.schemes.includes(x)} onChange={(e) => setF({ ...f, schemes: toggle(f.schemes, x, e.target.checked) })} /> {l}</label>)}
      </fieldset>
      <div className="field"><label htmlFor="pa-end">Last day of access</label><input id="pa-end" type="date" className="input" min={TODAY} value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /><span className="small muted">Leave empty for no end date.</span></div>
      {error ? <div className="notice" role="alert">{error}</div> : null}
      <div className="chips"><button type="button" className="btn primary" disabled={busy} onClick={save}>{p ? 'Save' : 'Add and make the key'}</button><button type="button" className="btn cancel" onClick={onClose}>Cancel</button></div>
    </Drawer>
  );
}

/** The only moment the key can be read: it is not kept anywhere. */
function KeyDialog({ name, secret, onClose }: { name: string; secret: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(secret); setCopied(true); } catch { setCopied(false); } };
  return (
    <Modal title="Copy the key now" onClose={onClose}>
      <p>This is the key for <b translate="no">{name}</b>. It is shown only once. Send it to the port in a safe way, for example by phone or in a password manager, not together with the guide.</p>
      <code className="pa-key" translate="no">{secret}</code>
      <div className="chips"><button type="button" className="btn primary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the key'}</button><button type="button" className="btn" onClick={onClose}>I have saved it</button></div>
      {apiAddress ? <p className="small muted">Address of the service: <span translate="no">{apiAddress}/v1/partner/</span></p> : <p className="small muted">This is sample data: the key does not open anything.</p>}
    </Modal>
  );
}
