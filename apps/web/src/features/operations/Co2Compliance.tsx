'use client';

import { useEffect, useState } from 'react';
import { CO2_SHARING, CO2_SHARING_KEYS, CO2_STATES, CO2_WARNINGS, co2Fuel, type Co2Sharing, type Co2State } from '@gaf/checklist-schema';
import { Kpi } from '@/components/charts';
import { Drawer } from '@/components/Drawer';
import { InfoTip } from '@/components/InfoTip';
import { ListToolbar, SearchField, Segments } from '@/components/ListToolbar';
import { Modal } from '@/components/Modal';
import { useSort } from '@/components/useSort';
import { MoreRows, useMoreRows } from '@/features/register/Pager';
import { can } from '@/lib/access';
import { useCo2Registration, type Co2ShipRow, type Co2TripRow } from '@/lib/co2-registration';
import { fmtDate, TODAY } from '@/lib/format';
import { useWorkspace } from '@/lib/platform';
import { downloadCsv } from '@/lib/vessel-report';

const TONE: Record<Co2State, string> = { compliant: 'good', due: 'warn', lapsed: 'bad', none: 'neutral' };
const ORDER: Co2State[] = ['lapsed', 'due', 'compliant', 'none'];
const num = (x: number, digits = 0) => x.toLocaleString('en-GB', { maximumFractionDigits: digits });
const right = { style: { textAlign: 'right' } } as const;
type Registration = ReturnType<typeof useCo2Registration>;

const StatePill = ({ state }: { state: Co2State }) => <span className={`pill status ${TONE[state]}`}>{CO2_STATES[state]}</span>;

/** Loads trips, again after every change. Undefined while loading. */
function useTripList(co2: Registration, vesselId?: string) {
  const { loadTrips, stamp } = co2;
  const [got, setGot] = useState<{ total: number; trips: Co2TripRow[] } | null>();
  useEffect(() => {
    let on = true;
    loadTrips(vesselId).catch(() => null).then((x) => { if (on) setGot(x); });
    return () => { on = false; };
  }, [loadTrips, stamp, vesselId]);
  return got;
}

/** Who is compliant with the Inland CO₂ registration, and the reminders. */
export function Co2Compliance({ co2, onCheck }: { co2: Registration; onCheck: () => void }) {
  const { S, user, toast } = useWorkspace('inland');
  const [q, setQ] = useState('');
  const [show, setShow] = useState<'signed' | Co2State>('signed');
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'remind' | 'settings' | null>(null);
  const sort = useSort<Co2ShipRow>();
  const more = useMoreRows();
  const manage = can(user, 'register.manage');
  if (co2.loading) return <div className="card empty">Loading…</div>;
  if (co2.error || !co2.settings) return <div className="notice">{co2.error}</div>;

  const signed = co2.ships.filter((r) => r.state !== 'none'), due = co2.ships.filter((r) => r.remind), toCheck = co2.ships.reduce((n, r) => n + r.toCheck, 0);
  const needle = q.trim().toLowerCase();
  const found = co2.ships.filter((r) => !needle || [r.name, r.ref, r.company].some((x) => x.toLowerCase().includes(needle)));
  const shown = found.filter((r) => (show === 'signed' ? r.state !== 'none' : r.state === show)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  const exportCsv = () => downloadCsv(`gaf-co2-compliance-${TODAY}.csv`, [
    [S.unit, S.idLabel, 'Company', 'Status', 'Compliant until', 'Signed up on', 'Last registration', 'Last reminder', 'Trips, last 12 months', 'CO₂, last 12 months (t)', 'Trips to check', 'Data for ports'],
    ...sort.rows(shown).map((r) => [r.name, r.ref, r.company, CO2_STATES[r.state], r.until, r.signedUpOn, r.lastRegisteredOn, r.remindedOn, r.trips, Math.round(r.co2Kg / 100) / 10, r.toCheck, r.sharing ? CO2_SHARING[r.sharing.value] : 'No choice yet']),
  ]);

  return (
    <>
      <div className="kpis">
        <Kpi label="Compliant" icon="check" value={signed.filter((r) => r.state !== 'lapsed').length} of={`of ${signed.length} signed up`} />
        <Kpi label="Not compliant" icon="alert" tone="bad" value={signed.filter((r) => r.state === 'lapsed').length} />
        <Kpi label="Reminders to send" icon="bell" value={due.length} />
        <Kpi label="Trips to check" icon="eye" value={toCheck} />
      </div>
      <ListToolbar label="CO₂ registration" count={`${shown.length} vessels`} onClear={needle ? () => { setQ(''); more.reset(); } : undefined}>
        <SearchField value={q} onChange={(v) => { setQ(v); more.reset(); }} placeholder="Search vessel, ENI or company" />
        <Segments<typeof show> label="Status" value={show} onChange={(v) => { setShow(v); more.reset(); }} options={[
          { id: 'signed', label: 'All signed up', count: found.filter((r) => r.state !== 'none').length }, ...ORDER.map((s) => ({ id: s, label: CO2_STATES[s], count: found.filter((r) => r.state === s).length })),
        ]} />
        {manage ? <button type="button" className="btn sm" disabled={!due.length} onClick={() => setDialog('remind')}>Send reminders ({due.length})</button> : null}
        {manage ? <button type="button" className="btn sm" onClick={() => setDialog('settings')}>Settings</button> : null}
        <button type="button" className="btn sm" onClick={exportCsv} disabled={!shown.length}>Export to Excel (CSV)</button>
        <InfoTip label="About compliance">A vessel is compliant from the day it signs up and after each registered trip, for the number of days in the settings. Green Award still has to confirm this rule.</InfoTip>
      </ListToolbar>
      <div className="tablewrap rl">
        <table>
          <thead><tr>{sort.th(S.unit, (r) => r.name)}{sort.th('Status', (r) => ORDER.indexOf(r.state))}{sort.th('Compliant until', (r) => r.until)}{sort.th('Last registration', (r) => r.lastRegisteredOn)}{sort.th('Trips, last 12 months', (r) => r.trips, right)}{sort.th('CO₂, last 12 months', (r) => r.co2Kg, right)}</tr></thead>
          <tbody>
            {sort.rows(shown).slice(0, more.shown).map((r) => (
              <tr key={r.vesselId} className="ux-click" onClick={() => setOpen(r.vesselId)}>
                <td data-label={S.unit}><button type="button" className="ux-rowlink" translate="no" onClick={(e) => { e.stopPropagation(); setOpen(r.vesselId); }}>{r.name}</button><div className="small muted" translate="no">{r.company}</div></td>
                <td data-label="Status"><StatePill state={r.state} /></td>
                <td data-label="Compliant until" className="nowrap">{r.until ? fmtDate(r.until) : '–'}</td>
                <td data-label="Last registration" className="nowrap">{r.lastRegisteredOn ? fmtDate(r.lastRegisteredOn) : '–'}</td>
                <td data-label="Trips, last 12 months" className="num" style={{ textAlign: 'right' }}>{num(r.trips)}</td>
                <td data-label="CO₂, last 12 months" className="num nowrap" style={{ textAlign: 'right' }}>{num(r.co2Kg / 1000, 1)} t</td>
              </tr>
            ))}
            {!shown.length ? <tr><td colSpan={6} className="empty">{needle ? 'No vessels match your search.' : 'Nothing in this view.'}</td></tr> : null}
          </tbody>
        </table>
        <MoreRows total={shown.length} shown={more.shown} onMore={more.more} label="vessels" />
      </div>
      {toCheck ? <p className="small"><button type="button" className="btn sm" onClick={onCheck}>Open the trips to check ({toCheck})</button></p> : null}

      {open ? <ShipDrawer key={open} co2={co2} vesselId={open} manage={manage} onClose={() => setOpen(null)} /> : null}
      {dialog === 'remind' ? <RemindDialog co2={co2} due={due} onClose={() => setDialog(null)} onDone={(text, bad) => { setDialog(null); toast(text, bad ? 'error' : undefined); }} /> : null}
      {dialog === 'settings' ? <SettingsDialog co2={co2} onClose={() => setDialog(null)} onDone={() => { setDialog(null); toast('The settings are saved.'); }} /> : null}
    </>
  );
}

function RemindDialog({ co2, due, onClose, onDone }: { co2: Registration; due: Co2ShipRow[]; onClose: () => void; onDone: (text: string, bad: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setBusy(true);
    const r = await co2.remindDue(due);
    setBusy(false);
    if (r.wrong) { setError(r.wrong); return; }
    onDone(r.failed.length ? `Reminders sent: ${r.sent}. Not sent, no working email address: ${r.failed.join(', ')}.` : `Reminders sent: ${r.sent}.`, r.failed.length > 0);
  };
  return (
    <Modal title="Send reminders" onClose={onClose} actions={<button type="button" className="btn primary" disabled={busy} onClick={() => void send()}>Send reminders ({due.length})</button>}>
      <p>These vessels have had no new trips for a while. The main contact of each vessel gets an email that asks for the trips.</p>
      <ul className="small">{due.slice(0, 10).map((r) => <li key={r.vesselId}><span translate="no">{r.name} · {r.company}</span></li>)}</ul>
      {due.length > 10 ? <p className="small muted">And {due.length - 10} more.</p> : null}
      {error ? <div className="notice" role="alert">{error}</div> : null}
    </Modal>
  );
}

function SettingsDialog({ co2, onClose, onDone }: { co2: Registration; onClose: () => void; onDone: () => void }) {
  const [days, setDays] = useState(String(co2.settings!.compliantDays));
  const [auto, setAuto] = useState(co2.settings!.autoReminders);
  const [error, setError] = useState('');
  const save = async () => {
    const n = Number(days);
    if (!(Number.isInteger(n) && n >= 30 && n <= 400)) { setError('Enter a whole number of days from 30 to 400.'); return; }
    const wrong = await co2.saveSettings({ compliantDays: n, autoReminders: auto });
    if (wrong) setError(wrong); else onDone();
  };
  return (
    <Modal title="CO₂ registration settings" onClose={onClose} actions={<button type="button" className="btn primary" onClick={() => void save()}>Save</button>}>
      <div className="field"><label htmlFor="co2-days">Days a vessel stays compliant</label><input id="co2-days" className="input num" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></div>
      <label className="ghg-check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Send reminders automatically</label>
      <p className="small muted">Every morning, clients whose vessel has had no new trips for the set number of days get an email. While this is off, nothing is sent by itself.</p>
      {error ? <div className="notice" role="alert">{error}</div> : null}
    </Modal>
  );
}

function ShipDrawer({ co2, vesselId, manage, onClose }: { co2: Registration; vesselId: string; manage: boolean; onClose: () => void }) {
  const { S, toast } = useWorkspace('inland');
  const r = co2.ships.find((s) => s.vesselId === vesselId)!;
  const list = useTripList(co2, vesselId);
  const [on, setOn] = useState(r.signedUpOn ?? TODAY);
  const [days, setDays] = useState(String(r.reminderDays));
  const [sharing, setSharing] = useState<Co2Sharing | ''>(r.sharing?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const n = Number(days);
    if (!on || !(Number.isInteger(n) && n >= 7 && n <= 90)) { setError('Enter a date, and a whole number of days from 7 to 90.'); return; }
    setBusy(true); const wrong = await co2.saveShip(vesselId, { signedUpOn: on, reminderDays: n, ...(sharing && sharing !== r.sharing?.value ? { sharing } : {}) }); setBusy(false);
    setError(wrong); if (!wrong) toast('Saved.');
  };
  const remind = async () => {
    setBusy(true); const x = await co2.remind(vesselId); setBusy(false);
    setError(x.wrong); if (!x.wrong) toast(`Reminder sent.${x.to.length ? ` Emailed to ${x.to.join(', ')}.` : ''}`);
  };
  const facts: [string, string][] = [
    ['Compliant until', r.until ? fmtDate(r.until) : '–'], ['Last registration', r.lastRegisteredOn ? fmtDate(r.lastRegisteredOn) : '–'], ['Last reminder', r.remindedOn ? fmtDate(r.remindedOn) : '–'],
    ['Trips, last 12 months', num(r.trips)], ['CO₂, last 12 months', `${num(r.co2Kg / 1000, 1)} t`],
  ];
  return (
    <Drawer label={`CO₂ registration of ${r.name}`} style={{ width: 'min(760px, 100vw)', maxWidth: '100vw' }} onClose={onClose}>
      <div className="drawer-head stay"><h2 className="ph-title"><span translate="no">{r.name}</span></h2><button type="button" className="btn sm" aria-label="Close panel" onClick={onClose}>Close</button></div>
      <p className="small muted" translate="no">{S.idLabel} {r.ref} · {r.company}</p>
      <section className="card ghg-card" aria-label="Status">
        <h3><StatePill state={r.state} /></h3>
        <dl className="ghg-dates">{facts.map(([k, v]) => <div key={k}><dt className="small muted">{k}</dt><dd>{v}</dd></div>)}</dl>
        {manage ? (
          <div className="ghg-act">
            <div className="field"><label htmlFor="co2-on">Signed up on</label><input id="co2-on" type="date" className="input" max={TODAY} value={on} onChange={(e) => setOn(e.target.value)} /></div>
            <div className="field"><label htmlFor="co2-every">Reminder after (days)</label><input id="co2-every" className="input num" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></div>
            {r.sharing !== undefined ? <div className="field"><label htmlFor="co2-share">Data for ports</label><select id="co2-share" className="input" value={sharing} onChange={(e) => setSharing(e.target.value as Co2Sharing)}>{r.sharing ? null : <option value="">No choice yet</option>}{CO2_SHARING_KEYS.map((x) => <option key={x} value={x}>{CO2_SHARING[x]}</option>)}</select></div> : null}
            <button type="button" className="btn" disabled={busy} onClick={() => void save()}>{r.signedUpOn ? 'Save' : 'Sign up'}</button>
            {r.signedUpOn ? <button type="button" className="btn primary" disabled={busy || r.remindedOn === TODAY} onClick={() => void remind()}>{r.remindedOn === TODAY ? 'Reminder sent today' : 'Send reminder'}</button> : null}
          </div>
        ) : null}
        {r.sharing ? <p className="small muted">{r.sharing.by ? <>Data for ports: chosen by <span translate="no">{r.sharing.by}</span> on {fmtDate(r.sharing.on)}.</> : <>Data for ports: chosen on the application form of {fmtDate(r.sharing.on)}.</>}</p> : r.sharing === null ? <p className="small muted">Ports see nothing of this vessel until the client makes a choice. Only record a choice that the client gave you.</p> : null}
        {error ? <div className="notice small" role="alert">{error}</div> : null}
      </section>
      <section className="card ghg-card" aria-label="Trips">
        <h3>Trips</h3>
        {list === null ? <div className="notice">The trips could not be loaded. Close this panel and try again.</div> : !list ? <div className="empty">Loading…</div> : <TripTable co2={co2} trips={list.trips} manage={manage} />}
        {list && list.total > list.trips.length ? <p className="small muted">Only the 200 newest trips are shown.</p> : null}
      </section>
      <div className="chips"><button type="button" className="btn cancel" onClick={onClose}>Cancel</button></div>
    </Drawer>
  );
}

/** Trips with what is unusual about them. `ships`: also say which vessel. */
function TripTable({ co2, trips, manage, ships }: { co2: Registration; trips: Co2TripRow[]; manage: boolean; ships?: Map<string, Co2ShipRow> }) {
  const { toast } = useWorkspace('inland');
  const more = useMoreRows();
  const [busy, setBusy] = useState('');
  const accept = async (id: string) => { setBusy(id); const wrong = await co2.checked(id); setBusy(''); toast(wrong || 'Marked as checked.', wrong ? 'error' : undefined); };
  return (
    <div className="tablewrap rl">
      <table>
        <thead><tr>{ships ? <th>Vessel</th> : null}<th>Trip</th><th {...right}>Distance</th><th {...right}>Fuel used</th><th {...right}>CO₂</th><th>Remarks</th></tr></thead>
        <tbody>
          {trips.slice(0, more.shown).map((t) => (
            <tr key={t.id}>
              {ships ? <td data-label="Vessel"><b translate="no">{ships.get(t.vesselId)?.name}</b><div className="small muted" translate="no">{ships.get(t.vesselId)?.company}</div></td> : null}
              <td data-label="Trip"><span translate="no">{t.origin} – {t.destination}</span><div className="small muted">{fmtDate(t.departedAt!.slice(0, 10))} · {t.loaded ? <span>{t.passengers ? `${num(t.passengers)} pax` : `${num(t.tons ?? 0)} t`}</span> : <span>Empty trip</span>}</div></td>
              <td data-label="Distance" className="num nowrap" style={{ textAlign: 'right' }}>{num(t.km ?? 0)} km</td>
              <td data-label="Fuel used" className="num nowrap" style={{ textAlign: 'right' }}>{num(t.litres ?? 0)} l<div className="small muted">{co2Fuel(t.fuel)?.label}</div></td>
              <td data-label="CO₂" className="num nowrap" style={{ textAlign: 'right' }}>{num((t.co2Kg ?? 0) / 1000, 2)} t</td>
              <td data-label="Remarks">{t.warnings.map((w) => <div key={w} className="small">{CO2_WARNINGS[w]}</div>)}{t.checkedOn ? <div className="small muted">Checked on {fmtDate(t.checkedOn)}</div> : t.warnings.length && manage ? <button type="button" className="btn sm" disabled={busy === t.id} onClick={() => void accept(t.id)}>Mark as checked</button> : !t.warnings.length ? <span className="muted">–</span> : null}</td>
            </tr>
          ))}
          {!trips.length ? <tr><td colSpan={ships ? 6 : 5} className="empty">No trips.</td></tr> : null}
        </tbody>
      </table>
      <MoreRows total={trips.length} shown={more.shown} onMore={more.more} label="trips" />
    </div>
  );
}

/** Trips that stand out: saved and counted, but worth a look. */
export function Co2TripsToCheck({ co2 }: { co2: Registration }) {
  const { user } = useWorkspace('inland');
  const list = useTripList(co2);
  if (co2.error) return <div className="notice">{co2.error}</div>;
  return (
    <section aria-labelledby="co2-check" style={{ display: 'grid', gap: 10 }}>
      <h2 id="co2-check" className="ph-title" style={{ fontSize: 18, margin: 0 }}>Trips to check <InfoTip label="About these trips">These trips have unusual figures, such as no fuel or a very high use for the distance. They count as they are. If a figure is wrong, ask the client to correct it. If it is right, mark the trip as checked.</InfoTip></h2>
      {list === null ? <div className="notice">The trips could not be loaded. Reload the page to try again.</div> : !list ? <div className="card empty">Loading…</div>
        : <TripTable co2={co2} trips={list.trips} manage={can(user, 'register.manage')} ships={new Map(co2.ships.map((s) => [s.vesselId, s]))} />}
      {list && list.total > list.trips.length ? <p className="small muted">Only the 200 newest trips are shown.</p> : null}
    </section>
  );
}
