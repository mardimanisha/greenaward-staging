'use client';

import { useState } from 'react';
import { GHG_CLIENT_STATES, GHG_ENGINES, GHG_FUELS, GHG_METHANE, GHG_METHODS, ghgCo2, ghgPercent, ghgSendErrors, ghgShare, readAmount, type ClientGhg, type GhgClientState, type GhgData, type GhgFuel, type GhgFuels } from '@gaf/checklist-schema';
import { Icon } from '@/components/Icon';
import { usePortal } from '@/components/PortalShell';
import { Empty, Modal, PageHead, Pill } from '@/components/ui';
import { day, fmtDate } from '@/lib/data';
import { answerGhg, sendGhg, useGhg, type GhgShip } from '@/lib/ghg';

const TONE: Record<GhgClientState, 'good' | 'warn' | 'bad' | 'neutral' | 'brand'> = {
  open: 'warn', consent: 'warn', checking: 'brand', agreed: 'brand', published: 'good', internal: 'neutral', none: 'neutral', refused: 'neutral', exempt: 'neutral', previous: 'neutral',
};
/** What the state means for the client, in a sentence. */
const ABOUT: Record<GhgClientState, (x: ClientGhg) => string> = {
  open: (x) => (x.requestedOn ? `Green Award asked for the fuel data on ${fmtDate(x.requestedOn)}.` : 'Green Award asks for the fuel data between 1 May and 15 June. You can also send it now.'),
  refused: () => 'You told Green Award that you do not share the data of this year.',
  exempt: () => 'This ship uses no low-carbon fuel or other clean energy, so no data is needed. If that changed, you can send the data.',
  checking: (x) => `${x.sentOn ? `Sent on ${fmtDate(x.sentOn)}. ` : ''}Green Award checks the data and tells you about the label.`,
  consent: () => 'May Green Award publish this label? Without your answer it is not published.',
  agreed: () => 'You agreed that Green Award publishes this label.',
  published: (x) => `Published on ${fmtDate(x.publishedOn ?? '')}.`,
  internal: () => 'You chose not to publish this label.',
  none: () => 'Green Award checked the data: this ship gets no GHG label for this year.',
  previous: () => 'The label of this year was decided for the previous owner of the ship.',
};
const n = (x: number | null | undefined, digits = 0) => (x === null || x === undefined ? '—' : x.toLocaleString('en-GB', { maximumFractionDigits: digits }));
const Label = ({ text }: { text: string }) => <span className="ghg-label">{text.replace(/;\s*/g, ' + ')}</span>;

export function GhgLabels() {
  const { d } = usePortal();
  const { overview: o, reload } = useGhg(d.vessels);
  const [picked, setPicked] = useState(0);
  const [open, setOpen] = useState<{ ship: GhgShip; x: ClientGhg; form: boolean } | null>(null);
  const [note, setNote] = useState('');

  const head = <PageHead title="GHG labels" sub="Each year a certified ship can get a label for using low-carbon fuel or other clean energy (CO₂ Level 1 or 2) and for low methane slip (CH₄). Send the fuel data of each ship; Green Award checks it and decides on the label." />;
  if (!o) return <>{head}<div className="boot"><span className="spinner" aria-label="Loading" /></div></>;
  if ('error' in o) return <>{head}<Empty icon="alert" title="The GHG labels could not be loaded" text={o.error} /></>;

  const year = picked || o.year;
  const years = [...new Set([o.year, ...o.ships.flatMap((s) => s.years.map((x) => x.year))])].sort((a, b) => b - a);
  const rows = o.ships.flatMap((ship) => { const x = ship.years.find((y) => y.year === year); return x ? [{ ship, x }] : []; });
  const done = (text: string) => { setOpen(null); setNote(text); reload(); };

  return (
    <>
      {head}
      <div className="pp-toolbar">
        <div className="co2-pick">
          <label className="small muted" htmlFor="ghg-year">Label year</label>
          <select id="ghg-year" className="input" value={year} onChange={(e) => { setPicked(Number(e.target.value)); setNote(''); }}>{years.map((y) => <option key={y}>{y}</option>)}</select>
          <span className="small muted">About the fuel used in {year - 1}</span>
        </div>
      </div>
      {note ? <div className="af-alert good" role="status">{note}</div> : null}

      <div className="card tablewrap">
        <table className="pp-table">
          <thead><tr><th>Ship</th><th>Status</th><th>Label</th><th className="r">Low-carbon share</th><th className="r">CO₂</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {rows.map(({ ship, x }) => {
              const verb = x.mayAnswer && x.state === 'consent' ? 'Answer' : x.state === 'open' && x.maySend ? 'Enter data' : 'View';
              return (
                <tr key={ship.vesselId}>
                  <td><b>{ship.name}</b><div className="small muted">IMO {ship.ref}</div></td>
                  <td><Pill tone={TONE[x.state]}>{GHG_CLIENT_STATES[x.state]}</Pill></td>
                  <td>{x.label ? <Label text={x.label} /> : <span className="muted">—</span>}</td>
                  <td className="r num">{x.data ? ghgPercent(ghgShare(x.data).level) : '—'}</td>
                  <td className="r num">{x.data ? `${n(ghgCo2(x.data.fuels))} t` : '—'}</td>
                  <td className="pp-td-act"><button className={`btn sm${verb === 'View' ? '' : ' primary'}`} aria-label={`${verb}: ${ship.name}, ${year}`} onClick={() => { setNote(''); setOpen({ ship, x, form: verb === 'Enter data' }); }}>{verb}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length ? null : <Empty icon="leaf" title={o.ships.length ? `Nothing for ${year}` : 'No certified ships yet'} text={o.ships.length ? undefined : 'A ship can get a GHG label once it has a Green Award certificate.'} />}
      </div>

      {d.co2.length ? (
        <details className="card pp-card co2-old">
          <summary>Earlier reports per period ({d.co2.length})</summary>
          <table className="pp-table">
            <thead><tr><th>Ship</th><th>Period</th><th>Fuel</th><th className="r">Fuel (t)</th><th className="r">Distance (nm)</th></tr></thead>
            <tbody>{d.co2.map((r) => <tr key={r.id}><td>{d.vessels.find((v) => v.id === r.vesselId)?.name}</td><td>{r.period}</td><td>{r.fuel}</td><td className="r num">{n(r.tonnes)}</td><td className="r num">{n(r.distance)}</td></tr>)}</tbody>
          </table>
        </details>
      ) : null}

      {open?.form ? <DataForm ship={open.ship} x={open.x} onClose={() => setOpen(null)} onDone={done} /> : null}
      {open && !open.form ? <Details ship={open.ship} x={open.x} onClose={() => setOpen(null)} onChange={() => setOpen({ ...open, form: true })} onDone={done} /> : null}
    </>
  );
}

/** One ship and year: where the label stands, the question about publishing, and the data that was sent. */
function Details({ ship, x, onClose, onChange, onDone }: { ship: GhgShip; x: ClientGhg; onClose: () => void; onChange: () => void; onDone: (note: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const answer = async (a: 'Yes' | 'No') => {
    setBusy(true); const wrong = await answerGhg(x, a); setBusy(false);
    if (wrong) setErr(wrong); else onDone(a === 'Yes' ? `Thank you. Green Award will publish the label of ${ship.name}.` : `Your answer is saved. The label of ${ship.name} is not published.`);
  };
  const f = x.data, used = GHG_FUELS.filter((k) => f?.fuels?.[k.key]);
  const facts: [string, string | undefined][] = f ? [
    ['Engine type', f.engine], ['Period', f.from && f.to && used.length ? `${fmtDate(f.from)} to ${fmtDate(f.to)}` : f.newShip ? 'New ship, no full year yet' : undefined], ['How it was measured', f.method], ['Verified by', f.verifier],
    ['Other energy source', f.otherSource ? `${f.otherSource}, ${f.otherShare}%` : undefined], ['Low methane-slip technology', f.methane], ['Attained CII', f.cii === undefined ? undefined : n(f.cii, 3)], ['Sent', x.sentOn ? `${fmtDate(x.sentOn)}${x.sentBy ? ` by ${x.sentBy}` : ''}` : undefined],
  ] : [];
  return (
    <Modal wide title={`GHG label ${x.year} of ${ship.name}`} onClose={onClose} footer={x.state === 'consent'
      ? <><button className="btn" disabled={busy} onClick={() => void answer('No')}>No, do not publish</button><button className="btn primary" disabled={busy} onClick={() => void answer('Yes')}>Yes, publish the label</button></>
      : <>{x.mayAnswer ? <button className="btn" disabled={busy} onClick={() => void answer(x.state === 'agreed' ? 'No' : 'Yes')}>{x.state === 'agreed' ? 'Do not publish after all' : 'Publish after all'}</button> : null}
        {x.maySend ? <button className="btn" onClick={onChange}>{f ? 'Change the data' : 'Enter data'}</button> : null}<button className="btn primary" onClick={onClose}>Close</button></>}>
      {err ? <div className="af-alert bad" role="alert">{err}</div> : null}
      <div className="co2-state"><Pill tone={TONE[x.state]}>{GHG_CLIENT_STATES[x.state]}</Pill>{x.label ? <Label text={x.label} /> : null}<span>{ABOUT[x.state](x)}</span></div>
      {f ? <>
        <div className="pp-kvs">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
        {used.length ? (
          <table className="pp-table">
            <thead><tr><th>Fuel</th><th className="r">Used</th><th className="r">CO₂</th></tr></thead>
            <tbody>{used.map((k) => <tr key={k.key}><td>{k.label}{k.low ? <span className="small muted"> · low-carbon</span> : null}</td><td className="r num">{n(f.fuels![k.key], 3)} t</td><td className="r num">{n(f.fuels![k.key]! * k.co2)} t</td></tr>)}
              <tr><td><b>Total</b> <span className="small muted">· {ghgPercent(ghgShare(f).level)} low-carbon</span></td><td className="r num"><b>{n(ghgShare(f).total, 3)} t</b></td><td className="r num"><b>{n(ghgCo2(f.fuels))} t</b></td></tr></tbody>
          </table>
        ) : null}
      </> : null}
    </Modal>
  );
}

type Text = 'engine' | 'method' | 'verifier' | 'from' | 'to' | 'cii' | 'otherSource' | 'otherShare' | 'methane' | GhgFuel;
function DataForm({ ship, x, onClose, onDone }: { ship: GhgShip; x: ClientGhg; onClose: () => void; onDone: (note: string) => void }) {
  // The engine, class and methane technology rarely change: taken over from what was sent before.
  const last = ship.years.find((y) => y.data && y.year < x.year)?.data;
  const s: GhgData = x.data ?? { engine: last?.engine, method: last?.method, verifier: last?.verifier, methane: last?.methane };
  const text = (v?: number) => (v === undefined ? '' : String(v));
  const [first] = useState<Record<Text, string>>({
    engine: s.engine ?? '', method: s.method ?? '', verifier: s.verifier ?? '', from: s.from ?? `${x.year - 1}-01-01`, to: s.to ?? `${x.year - 1}-12-31`, cii: text(s.cii), otherSource: s.otherSource ?? '', otherShare: text(s.otherShare), methane: s.methane ?? '',
    ...(Object.fromEntries(GHG_FUELS.map((k) => [k.key, text(s.fuels?.[k.key])])) as Record<GhgFuel, string>),
  });
  const [f, setF] = useState(first);
  const [newShip, setNewShip] = useState(!!s.newShip);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: Text) => (e: { target: { value: string } }) => { setErrors([]); setF((v) => ({ ...v, [k]: e.target.value })); };

  const unclear: string[] = [], fuels: GhgFuels = {};
  const amount = (k: Text, name: string, max = Infinity) => {
    const v = readAmount(f[k]);
    // "4,300" can be 4300 or 4.3: ask, a wrong guess would change the label.
    if (f[k] !== first[k] && /^\d{1,3}([.,]\d{3})+$/.test(f[k].trim())) { unclear.push(`${name}: “${f[k].trim()}” is not clear. Write ${f[k].trim().replace(/[.,]/g, '')} without a separator, or use one or two decimals.`); return undefined; }
    if (v === undefined) return undefined;
    if (!(v >= 0 && v <= max)) { unclear.push(`${name}: enter a number ${max === 100 ? 'from 0 to 100' : 'of 0 or more, without a thousands separator'}.`); return undefined; }
    return Math.round(v * 1000) / 1000;
  };
  for (const k of GHG_FUELS) { const v = amount(k.key, k.label, 1_000_000); if (v !== undefined) fuels[k.key] = v; }
  const cii = amount('cii', 'Attained CII', 9999), otherShare = amount('otherShare', 'Share it adds', 100);
  const data: GhgData = {
    engine: f.engine || undefined, newShip: newShip || undefined, fuels: Object.keys(fuels).length ? fuels : undefined, method: f.method || undefined, verifier: f.verifier.trim() || undefined, from: f.from || undefined, to: f.to || undefined,
    cii: cii || undefined, otherSource: f.otherSource.trim() || undefined, otherShare: otherShare ? Math.round(otherShare * 100) / 100 : undefined, methane: (f.methane || undefined) as GhgData['methane'],
  };
  const share = ghgShare(data);

  const save = async () => {
    const wrong = [...unclear, ...ghgSendErrors(data, x.year)];
    if (!wrong.length) { setBusy(true); const e = await sendGhg(x, data); setBusy(false); if (e) wrong.push(e); }
    setErrors(wrong);
    if (!wrong.length) onDone(`The fuel data of ${ship.name} is sent. Green Award checks it and tells you about the label.`);
  };
  const pick = (k: Text, name: string, options: readonly string[], empty = 'Choose…') => <div className="af-field"><label htmlFor={`gl-${k}`}>{name}</label><select id={`gl-${k}`} className="input" value={f[k]} onChange={set(k)}><option value="">{empty}</option>{options.map((v) => <option key={v}>{v}</option>)}</select></div>;
  const box = (k: Text, name: string, optional = false) => <div key={k} className="af-field"><label htmlFor={`gl-${k}`}>{name}{optional ? <span className="af-optional"> (optional)</span> : null}</label><input id={`gl-${k}`} className="input" inputMode="decimal" autoComplete="off" value={f[k]} onChange={set(k)} /></div>;

  return (
    <Modal wide title={`Fuel used by ${ship.name} in ${x.year - 1}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => void save()}><Icon n="leaf" s={15} />Send to Green Award</button></>}>
      {errors.length ? <div className="af-alert bad" role="alert">{errors.map((e) => <div key={e}>{e}</div>)}</div> : null}
      {pick('engine', 'Engine type', GHG_ENGINES.map((e) => e.name))}
      <label className="ghg-new"><input type="checkbox" checked={newShip} onChange={(e) => { setErrors([]); setNewShip(e.target.checked); }} /> New ship, no full year of data yet</label>
      <fieldset className="ghg-fuels"><legend>Fuel used, in tonnes</legend>{GHG_FUELS.map((k) => box(k.key, k.label))}</fieldset>
      <p className="co2-sum" aria-live="polite">{share.total > 0 && !unclear.length
        ? <><b className="num">{n(ghgCo2(fuels))} t CO₂</b><span className="small muted">{n(share.total, 1)} t of fuel · {ghgPercent(share.level)} low-carbon share</span></>
        : <span className="small muted">The CO₂ and the low-carbon share appear here once the fuel is filled in.</span>}</p>
      <div className="auth-row">
        <div className="af-field"><label htmlFor="gl-from">Period from</label><input id="gl-from" type="date" className="input" min={`${x.year - 1}-01-01`} max={`${x.year - 1}-12-31`} value={f.from} onChange={set('from')} /></div>
        <div className="af-field"><label htmlFor="gl-to">Period to</label><input id="gl-to" type="date" className="input" min={`${x.year - 1}-01-01`} max={day(0) < `${x.year - 1}-12-31` ? day(0) : `${x.year - 1}-12-31`} value={f.to} onChange={set('to')} /></div>
      </div>
      <div className="auth-row">
        {pick('method', 'How it was measured', GHG_METHODS)}
        <div className="af-field"><label htmlFor="gl-verifier">Verified by (class society or flag)</label><input id="gl-verifier" className="input" maxLength={60} value={f.verifier} onChange={set('verifier')} /></div>
      </div>
      <div className="auth-row">
        {pick('methane', 'Low or no methane-slip technology', GHG_METHANE, 'Not known')}
        {box('cii', 'Attained CII', true)}
      </div>
      <div className="auth-row">
        <div className="af-field"><label htmlFor="gl-otherSource">Other energy source <span className="af-optional">(optional)</span></label><input id="gl-otherSource" className="input" maxLength={120} placeholder="e.g. wind assistance" value={f.otherSource} onChange={set('otherSource')} /></div>
        {box('otherShare', 'Share it adds (%)', true)}
      </div>
      <p className="small muted">Green Award treats this data as confidential, and only publishes a label if you agree.</p>
    </Modal>
  );
}
