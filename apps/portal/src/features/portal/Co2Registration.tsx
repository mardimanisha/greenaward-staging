'use client';

import { useState } from 'react';
import { CEMT_CLASSES, CO2_COLUMNS, CO2_FUELS, CO2_SHARING_KEYS, CO2_STATES, CO2_WARNINGS, co2Compliance, co2Errors, co2Fuel, co2Result, co2Totals, readAmount, readCo2Trips, type Co2FileTrip, type Co2Sharing, type Co2State, type Co2TripInput } from '@gaf/checklist-schema';
import { sheetLines } from '@gaf/checklist-schema/sheet-file';
import { Icon } from '@/components/Icon';
import { usePortal } from '@/components/PortalShell';
import { Empty, Modal, PageHead, Pill, Stat } from '@/components/ui';
import { deleteTrip, downloadCsv, importTrips, saveShip, saveTrip, sortFile, useCo2Overview, useTrips, type Co2Ship, type Refused, type Trip } from '@/lib/co2';
import { day, fmtDate } from '@/lib/data';
import { GhgLabels } from './GhgLabels';

const TONE: Record<Co2State, 'good' | 'warn' | 'bad' | 'neutral'> = { compliant: 'good', due: 'warn', lapsed: 'bad', none: 'neutral' };
const n = (x: number | null | undefined, digits = 0) => (x === null || x === undefined ? '—' : x.toLocaleString('en-GB', { maximumFractionDigits: digits }));
const SHOWN = 15;
/** The same words as on the application form. */
const SHARING: Record<Co2Sharing, string> = {
  shared: 'Share with the ENI number', anonymous: 'Share anonymously', 'not-shared': 'Do not share (no incentives can then be given)',
};

/** Seagoing sends its fuel data for the yearly GHG label; Inland registers the trips of each vessel. */
export function Co2Page() {
  const { W } = usePortal();
  return W.key === 'sea' ? <GhgLabels /> : <Co2Registration />;
}

function Co2Registration() {
  const { d } = usePortal();
  const { overview: o, reload } = useCo2Overview(d.vessels);
  const [picked, setPicked] = useState('');
  const [year, setYear] = useState(0);
  const [stamp, setStamp] = useState(0);
  const [shown, setShown] = useState(SHOWN);
  const [open, setOpen] = useState<'add' | 'import' | 'settings' | Trip | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const ships = o && 'ships' in o ? o.ships : [];
  const ship = ships.find((s) => s.vesselId === picked) ?? ships.find((s) => s.signedUpOn) ?? ships[0];
  const got = useTrips(ship?.vesselId, year, stamp);

  const head = (
    <PageHead title="CO₂ registration" sub="Register the trips of each vessel: the fuel, the distance and the cargo. The CO₂ is worked out for you. Regular registration keeps the vessel compliant for the port dues discount."
      actions={ship ? <><button className="btn" onClick={() => setOpen('import')}><Icon n="cloud" s={16} />Import a file</button><button className="btn primary" onClick={() => setOpen('add')}><Icon n="plus" s={16} />Add trip</button></> : undefined} />
  );
  if (!o) return <>{head}<div className="boot"><span className="spinner" aria-label="Loading" /></div></>;
  if ('error' in o) return <>{head}<Empty icon="alert" title="The CO₂ registration could not be loaded" text={o.error} /></>;
  if (!ship) return <>{head}<Empty icon="leaf" title="No vessels yet" text="Your vessels appear here once they are in your Green Award account." /></>;

  const c = co2Compliance(ship, day(0), o.compliantDays), now = Number(day(0).slice(0, 4));
  const trips = got && 'trips' in got ? got.trips : [], done = trips.filter((t) => !t.draft), sum = co2Totals(done), unit = ship.passengers ? 'passenger' : 'tonne', period = year ? `in ${year}` : 'in the last 12 months';
  const changed = (text: string) => { setOpen(null); setNote(text); setError(''); reload(); setStamp((x) => x + 1); };
  const choose = (f: () => void) => { f(); setShown(SHOWN); setNote(''); setError(''); };
  const start = async () => { const wrong = await saveShip(ship.vesselId, { reminderDays: ship.reminderDays }); if (wrong) setError(wrong); else changed(`${ship.name} is signed up for the CO₂ registration.`); };

  const exportCsv = () => downloadCsv(`co2-trips-${ship.ref}-${year || day(0)}.csv`, [
    [...CO2_COLUMNS, 'CO₂ (kg)', `CO₂ per ${unit} (kg)`, `CO₂ per ${unit}-km (g)`],
    ...done.map((t) => { const r = co2Result(t); return [t.loaded ? 'Loaded' : 'Empty', t.departedAt?.replace('T', ' '), t.arrivedAt?.replace('T', ' '), t.origin, t.destination, ...[t.fuelStart, t.bunkered, t.fuelEnd, t.litres, t.km].map(amount), co2Fuel(t.fuel)?.label, amount(t.tons), amount(t.passengers), ship.ref, amount(t.co2Kg), amount(r?.perUnit), amount(r?.perUnitKm)]; }),
  ]);

  return (
    <>
      {head}
      <div className="pp-toolbar">
        <div className="co2-pick">
          <label className="small muted" htmlFor="co2-ship">Vessel</label>
          <select id="co2-ship" className="input" value={ship.vesselId} onChange={(e) => choose(() => setPicked(e.target.value))}>{ships.map((s) => <option key={s.vesselId} value={s.vesselId}>{s.name} · {CO2_STATES[co2Compliance(s, day(0), o.compliantDays).state]}</option>)}</select>
          <label className="small muted" htmlFor="co2-year">Period</label>
          <select id="co2-year" className="input" value={year} onChange={(e) => choose(() => setYear(Number(e.target.value)))}><option value={0}>Last 12 months</option>{Array.from({ length: 4 }, (_, i) => now - i).map((y) => <option key={y}>{y}</option>)}</select>
        </div>
        <button className="btn sm" onClick={exportCsv} disabled={!done.length}>Export to Excel (CSV)</button>
      </div>
      {note ? <div className="af-alert good" role="status">{note}</div> : null}
      {error ? <div className="af-alert bad" role="alert">{error}</div> : null}

      <section className="card pp-card" aria-label="Status">
        <div className="pp-card-head">
          <div className="co2-state"><Pill tone={TONE[c.state]}>{CO2_STATES[c.state]}</Pill>
            <span>{c.state === 'none' ? `Sign ${ship.name} up to start. It is compliant from that day, for ${o.compliantDays} days; after that it needs registered trips.`
              : c.state === 'lapsed' ? `Not compliant since ${fmtDate(c.until!)}. Register trips to become compliant again.`
              : `Compliant until ${fmtDate(c.until!)}. ${ship.lastRegisteredOn ? `Last trip registered on ${fmtDate(ship.lastRegisteredOn)}.` : 'No trips registered yet.'}${c.state === 'due' ? ' Please add your latest trips.' : ''}`}</span>
          </div>
          {c.state === 'none' ? <button className="btn primary sm" onClick={() => void start()}>Sign up</button> : <button className="btn sm" onClick={() => setOpen('settings')}>Settings</button>}
        </div>
        {c.state !== 'none' && ship.sharing === null ? <p className="small co2-ask">You have not said yet whether ports may see the CO₂ data of this vessel. Until then nothing is shared, and ports cannot use it for an incentive. <button type="button" className="co2-link" onClick={() => setOpen('settings')}>Make a choice</button></p> : null}
      </section>

      <div className="pp-stats">
        <Stat icon="ship" label={year ? `Trips in ${year}` : 'Trips, last 12 months'} value={n(sum.trips)} note={`${n(sum.km)} km`} />
        <Stat icon="engine" label="Fuel used" value={`${n(sum.litres)} l`} />
        <Stat icon="leaf" label="CO₂" value={`${n(sum.kg / 1000, 1)} t`} />
        <Stat icon="chart" label={`CO₂ per ${unit}-km`} value={sum.perUnitKm === null ? '—' : `${n(sum.perUnitKm, 1)} g`} note="Empty trips included" />
      </div>

      <div className="card tablewrap">
        <table className="pp-table">
          <thead><tr><th>Date</th><th>Trip</th><th className="r">{ship.passengers ? 'Passengers' : 'Cargo'}</th><th className="r">Distance</th><th className="r">Fuel</th><th className="r">CO₂</th><th><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {trips.slice(0, shown).map((t) => (
              <tr key={t.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(t.departedAt?.slice(0, 10) ?? '')}</td>
                <td><b>{t.origin || '…'} – {t.destination || '…'}</b>{t.draft ? <> <Pill tone="warn">Unfinished</Pill></> : null}{t.warnings.length ? <div className="small co2-warn">{t.warnings.map((w) => CO2_WARNINGS[w]).join(' · ')}</div> : null}</td>
                <td className="r num">{t.loaded === false ? <span className="muted">Empty</span> : ship.passengers ? n(t.passengers) : t.tons === undefined ? '—' : `${n(t.tons)} t`}</td>
                <td className="r num">{t.km === undefined ? '—' : `${n(t.km)} km`}</td>
                <td className="r num">{t.litres === undefined ? '—' : `${n(t.litres)} l`}</td>
                <td className="r num">{t.co2Kg === null || t.draft ? '—' : `${n(t.co2Kg)} kg`}</td>
                <td className="pp-td-act"><button className="btn sm" onClick={() => setOpen(t)} aria-label={`${t.draft ? 'Complete' : 'Edit'} ${t.origin ?? ''} – ${t.destination ?? ''}`}>{t.draft ? 'Complete' : 'Edit'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!got ? <div className="boot"><span className="spinner" aria-label="Loading" /></div> : 'error' in got ? <Empty icon="alert" title="The trips could not be loaded" text={got.error} /> : trips.length ? null : <Empty icon="leaf" title={`No trips ${period}`} text="Add a trip, or import the Green Award Excel sheet you already keep." />}
        {trips.length > shown ? <div className="co2-more"><button className="btn sm" onClick={() => setShown((x) => x + 50)}>Show more trips ({n(trips.length - shown)})</button></div> : null}
      </div>

      {d.co2.length ? (
        <details className="card pp-card co2-old">
          <summary>Earlier reports per period ({d.co2.length})</summary>
          <table className="pp-table">
            <thead><tr><th>Vessel</th><th>Period</th><th>Fuel</th><th className="r">Fuel (t)</th><th className="r">Distance (km)</th></tr></thead>
            <tbody>{d.co2.map((r) => <tr key={r.id}><td>{d.vessels.find((v) => v.id === r.vesselId)?.name}</td><td>{r.period}</td><td>{r.fuel}</td><td className="r num">{n(r.tonnes)}</td><td className="r num">{n(r.distance)}</td></tr>)}</tbody>
          </table>
        </details>
      ) : null}

      {open === 'settings' ? <Settings ship={ship} onClose={() => setOpen(null)} onSaved={() => changed('The settings are saved.')} /> : null}
      {open === 'import' ? <ImportFile ship={ship} onClose={() => setOpen(null)} onDone={() => { reload(); setStamp((x) => x + 1); }} /> : null}
      {open === 'add' || (open && typeof open === 'object') ? <TripForm key={typeof open === 'object' ? open.id : 'new'} ship={ship} trip={typeof open === 'object' ? open : undefined} last={done[0]} onClose={() => setOpen(null)} onDone={changed} /> : null}
    </>
  );
}
/** A number for a CSV file as Excel in Europe reads it. */
const amount = (x: number | null | undefined) => (x === null || x === undefined ? undefined : String(x).replace('.', ','));

function Settings({ ship, onClose, onSaved }: { ship: Co2Ship; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ fuel: ship.defaultFuel ?? '', cemt: ship.cemtClass ?? '', sharing: ship.sharing?.value ?? '', days: String(ship.reminderDays) });
  const [err, setErr] = useState('');
  const save = async () => {
    const days = Number(f.days);
    if (!(Number.isInteger(days) && days >= 7 && days <= 90)) { setErr('Enter a whole number of days from 7 to 90.'); return; }
    const wrong = await saveShip(ship.vesselId, { defaultFuel: f.fuel || undefined, cemtClass: f.cemt || undefined, reminderDays: days, ...(f.sharing && f.sharing !== ship.sharing?.value ? { sharing: f.sharing as Co2Sharing } : {}) });
    if (wrong) setErr(wrong); else onSaved();
  };
  return (
    <Modal title={`CO₂ settings of ${ship.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={() => void save()}>Save</button></>}>
      {err ? <div className="af-alert bad" role="alert">{err}</div> : null}
      <div className="af-field"><label htmlFor="cs-fuel">Usual fuel</label><FuelSelect id="cs-fuel" value={f.fuel} onChange={(fuel) => setF({ ...f, fuel })} /><span className="af-hint">Filled in for you on new trips and on imported trips without a fuel.</span></div>
      <div className="auth-row">
        <div className="af-field"><label htmlFor="cs-cemt">CEMT class</label><select id="cs-cemt" className="input" value={f.cemt} onChange={(e) => setF({ ...f, cemt: e.target.value })}><option value="">Not known</option>{CEMT_CLASSES.map((x) => <option key={x}>{x}</option>)}</select></div>
        <div className="af-field"><label htmlFor="cs-days">Reminder after (days)</label><input id="cs-days" className="input" inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></div>
      </div>
      {ship.sharing !== undefined ? <div className="af-field"><label htmlFor="cs-share">CO₂ data for ports and other incentive providers</label>
        <select id="cs-share" className="input" value={f.sharing} onChange={(e) => setF({ ...f, sharing: e.target.value })}>{ship.sharing ? null : <option value="">Choose…</option>}{CO2_SHARING_KEYS.map((x) => <option key={x} value={x}>{SHARING[x]}</option>)}</select>
        <span className="af-hint">{f.sharing === 'shared' ? 'Ports see the vessel, whether it is compliant, and its totals per period: trips, fuel, distance and CO₂. They never see single trips, places or cargo.' : f.sharing === 'anonymous' ? 'Your figures are only used in yearly totals of several vessels of the same CEMT class.' : f.sharing ? 'Ports see nothing of this vessel.' : 'Until you choose, nothing is shared.'}</span>
      </div> : null}
    </Modal>
  );
}
const FuelSelect = ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => (
  <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{CO2_FUELS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
);

const FIELDS = ['fuelStart', 'bunkered', 'fuelEnd', 'litres', 'km', 'tons', 'passengers'] as const;
type Field = (typeof FIELDS)[number];
const NAME: Record<Field, string> = { fuelStart: 'Fuel at the start', bunkered: 'Bunkered', fuelEnd: 'Fuel at the end', litres: 'Fuel used', km: 'Distance', tons: 'Cargo', passengers: 'Passengers' };

function TripForm({ ship, trip, last, onClose, onDone }: { ship: Co2Ship; trip?: Trip; last?: Trip; onClose: () => void; onDone: (note: string) => void }) {
  const text = (x: number | undefined) => (x === undefined ? '' : String(x));
  // As in the Excel sheet, a new trip starts where the last one ended, with the fuel that was left.
  const s: Co2TripInput = trip ?? { origin: last?.destination, fuelStart: last?.fuelEnd, fuel: ship.defaultFuel ?? last?.fuel, loaded: true };
  const [f, setF] = useState({
    loaded: s.loaded === undefined ? '' : s.loaded ? 'loaded' : 'empty', from: s.departedAt?.slice(0, 10) ?? '', fromTime: s.departedAt?.slice(11) ?? '', to: s.arrivedAt?.slice(0, 10) ?? '', toTime: s.arrivedAt?.slice(11) ?? '',
    origin: s.origin ?? '', destination: s.destination ?? '', fuel: s.fuel ?? '', ...(Object.fromEntries(FIELDS.map((k) => [k, text(s[k])])) as Record<Field, string>),
  });
  const [way, setWay] = useState<'used' | 'bunkers'>(s.fuelStart !== undefined ? 'bunkers' : 'used');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setErrors([]); setF((x) => ({ ...x, [k]: e.target.value })); };

  const cargo: Field = ship.passengers ? 'passengers' : 'tons', full = f.loaded === 'loaded';
  const used: Field[] = [...(way === 'used' ? (['litres'] as const) : (['fuelStart', 'bunkered', 'fuelEnd'] as const)), 'km', ...(full ? [cargo] : [])];
  const unclear: string[] = [];
  const input: Co2TripInput = { loaded: f.loaded ? full : undefined, departedAt: f.from ? `${f.from}T${f.fromTime || '00:00'}` : undefined, arrivedAt: f.to ? `${f.to}T${f.toTime || '00:00'}` : undefined, origin: f.origin.trim() || undefined, destination: f.destination.trim() || undefined, fuel: f.fuel || undefined };
  for (const k of used) {
    const x = readAmount(f[k]);
    if (x !== undefined && !(x >= 0)) unclear.push(`${NAME[k]}: enter a number of 0 or more, without a thousands separator.`);
    else if (x !== undefined) input[k] = Math.round(x * (k === 'passengers' ? 1 : 100)) / (k === 'passengers' ? 1 : 100);
  }
  // Without a time an arrival on the day of departure would seem to be before it.
  if (f.to && f.to === f.from && !f.toTime) input.arrivedAt = input.departedAt;
  const r = unclear.length ? null : co2Result(input);

  const save = async (draft: boolean) => {
    const wrong = [...unclear, ...(draft ? [] : co2Errors(input, day(0)))];
    if (!wrong.length) { setBusy(true); const e = await saveTrip(ship.vesselId, input, draft, trip?.id); setBusy(false); if (e) wrong.push(e); }
    setErrors(wrong);
    if (!wrong.length) onDone(draft ? 'The unfinished trip is kept. Complete it to let it count.' : 'The trip is registered.');
  };
  const remove = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true); const e = await deleteTrip(trip!.id); setBusy(false);
    if (e) setErrors([e]); else onDone('The trip is deleted.');
  };
  const box = (k: Field, unit: string) => <div className="af-field"><label htmlFor={`ct-${k}`}>{NAME[k]} ({unit})</label><input id={`ct-${k}`} className="input" inputMode="decimal" autoComplete="off" value={f[k]} onChange={set(k)} /></div>;

  return (
    <Modal wide title={trip ? (trip.draft ? 'Complete the trip' : 'Change the trip') : `Add a trip of ${ship.name}`} onClose={onClose} footer={<>
      {trip ? <button className="btn co2-del" disabled={busy} onClick={() => void remove()}>{sure ? 'Yes, delete this trip' : 'Delete'}</button> : null}
      <button className="btn" onClick={onClose}>Cancel</button>
      {!trip || trip.draft ? <button className="btn" disabled={busy} onClick={() => void save(true)}>Save unfinished</button> : null}
      <button className="btn primary" disabled={busy} onClick={() => void save(false)}>Save trip</button></>}>
      {errors.length ? <div className="af-alert bad" role="alert">{errors.map((e) => <div key={e}>{e}</div>)}</div> : null}
      <div className="auth-row">
        <div className="af-field"><label htmlFor="ct-from">Departure</label><div className="co2-when"><input id="ct-from" type="date" className="input" max={day(1)} value={f.from} onChange={set('from')} /><input type="time" className="input" aria-label="Time of departure" value={f.fromTime} onChange={set('fromTime')} /></div></div>
        <div className="af-field"><label htmlFor="ct-to">Arrival <span className="af-optional">(optional)</span></label><div className="co2-when"><input id="ct-to" type="date" className="input" max={day(1)} value={f.to} onChange={set('to')} /><input type="time" className="input" aria-label="Time of arrival" value={f.toTime} onChange={set('toTime')} /></div></div>
      </div>
      <div className="auth-row">
        <div className="af-field"><label htmlFor="ct-origin">Port of departure</label><input id="ct-origin" className="input" maxLength={120} value={f.origin} onChange={set('origin')} /></div>
        <div className="af-field"><label htmlFor="ct-dest">Port of arrival</label><input id="ct-dest" className="input" maxLength={120} value={f.destination} onChange={set('destination')} /></div>
      </div>
      <div className="co2-three">
        <div className="af-field"><label htmlFor="ct-type">Loaded or empty</label><select id="ct-type" className="input" value={f.loaded} onChange={set('loaded')}><option value="">Choose…</option><option value="loaded">{ship.passengers ? 'With passengers' : 'Loaded'}</option><option value="empty">Empty</option></select></div>
        {box('km', 'km')}
        {full ? box(cargo, ship.passengers ? 'number' : 'tonnes') : null}
      </div>
      <div className="auth-row">
        <div className="af-field"><label htmlFor="ct-fuel">Fuel type</label><FuelSelect id="ct-fuel" value={f.fuel} onChange={(fuel) => setF((x) => ({ ...x, fuel }))} /></div>
        <div className="af-field"><label htmlFor="ct-way">How do you enter the fuel?</label><select id="ct-way" className="input" value={way} onChange={(e) => setWay(e.target.value as typeof way)}><option value="used">The amount used</option><option value="bunkers">The amounts in the bunkers</option></select></div>
      </div>
      <div className="co2-three">{way === 'used' ? box('litres', 'litres') : <>{box('fuelStart', 'litres')}{box('bunkered', 'litres')}{box('fuelEnd', 'litres')}</>}</div>
      <p className="co2-sum" aria-live="polite">{r
        ? <><b className="num">{n(r.kg, 1)} kg CO₂</b><span className="small muted">{n(r.litres, 1)} litres × {r.factor} kg per litre{r.perUnit !== null ? ` · ${n(r.perUnit, 2)} kg per ${ship.passengers ? 'passenger' : 'tonne'}` : ''}{r.perUnitKm !== null ? ` · ${n(r.perUnitKm, 1)} g per ${ship.passengers ? 'passenger' : 'tonne'}-km` : ''}</span></>
        : <span className="small muted">The CO₂ appears here once the fuel is filled in.</span>}</p>
    </Modal>
  );
}

function ImportFile({ ship, onClose, onDone }: { ship: Co2Ship; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<{ name: string; good: Co2FileTrip[]; refused: Refused[] } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof importTrips>> | null>(null);
  const pick = async (x: File | undefined) => {
    setErr(''); setFile(null); setResult(null);
    if (!x) return;
    if (x.size > 20 * 1024 * 1024) { setErr('This file is larger than 20 MB.'); return; }
    try {
      const sorted = sortFile([...readCo2Trips(sheetLines(new Uint8Array(await x.arrayBuffer())))], ship);
      if (!sorted.good.length && !sorted.refused.length) setErr('There are no trips in this file.'); else setFile({ name: x.name, ...sorted });
    } catch (e) { setErr(e instanceof Error && e.message.startsWith('This') ? e.message : 'This file could not be read. Save it as .xlsx or .csv and try again.'); }
  };
  const go = async () => {
    setBusy(true); setErr('');
    const r = await importTrips(ship.vesselId, file!.good, setProgress);
    setBusy(false); setResult(r); setErr(r.error ?? ''); onDone();
  };
  const template = () => downloadCsv('co2-trips-template.csv', [[...CO2_COLUMNS], ['Loaded', '2026-12-01 08:00', '2026-12-02 16:30', 'Rotterdam', 'Duisburg', '', '', '', '2500', '220', 'Diesel (B7 blend)', '2400', '', ship.ref]]);
  const refused = [...(file?.refused ?? []), ...(result?.refused ?? [])];
  return (
    <Modal wide title={`Import trips of ${ship.name}`} onClose={onClose} footer={result ? <button className="btn primary" onClick={onClose}>Close</button> : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !file?.good.length} onClick={() => void go()}>{busy ? `Adding… ${n(progress)} of ${n(file?.good.length)}` : file?.good.length ? `Add ${n(file.good.length)} trip${file.good.length === 1 ? '' : 's'}` : 'Add trips'}</button></>}>
      {err ? <div className="af-alert bad" role="alert">{err}</div> : null}
      {result ? <div className="af-alert good" role="status">{n(result.added)} trip{result.added === 1 ? '' : 's'} added.{result.duplicates ? ` ${n(result.duplicates)} already registered, not added again.` : ''}</div> : (
        <>
          <p className="small">Use the Green Award Excel sheet, an export of the old CO₂ portal, or <button type="button" className="co2-link" onClick={template}>our template</button>. Nothing is saved until you confirm.</p>
          <div className="pp-file"><div className="pp-file-txt"><label htmlFor="co2-file"><b>Excel or CSV file</b></label><span className="small muted">{file?.name ?? 'At most 20 MB'}</span></div>
            <label className="btn sm pp-file-btn"><Icon n="cloud" s={15} /> {file ? 'Choose another' : 'Choose file'}<input id="co2-file" type="file" className="sr-only" accept=".xlsx,.csv" disabled={busy} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label></div>
          {file ? <p><b>{n(file.good.length)}</b> trip{file.good.length === 1 ? '' : 's'} can be added{file.refused.length ? <>, <b>{n(file.refused.length)}</b> line{file.refused.length === 1 ? '' : 's'} cannot</> : null}.</p> : null}
        </>
      )}
      {refused.length ? (
        <div className="co2-refused" role="group" aria-label="Lines that were not added"><b className="small">Lines that are not added</b>
          <ul className="small">{refused.slice(0, 50).map((r) => <li key={r.line}>Line {r.line}: {r.errors.join(' ')}</li>)}</ul>
          {refused.length > 50 ? <span className="small muted">And {n(refused.length - 50)} more.</span> : null}</div>
      ) : null}
    </Modal>
  );
}
