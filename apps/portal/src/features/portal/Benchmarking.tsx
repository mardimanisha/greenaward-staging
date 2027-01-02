'use client';

import { useState } from 'react';
import { usePortal } from '@/components/PortalShell';
import { Empty, Modal, PageHead, Stat } from '@/components/ui';
import { useBenchmark, type Benchmark, type Comparison, type Score } from '@/lib/benchmark';
import { fmtDate } from '@/lib/data';

interface Row { id: string; name: string; what: string; of: string; position: number | null; all: Comparison; results: Score[] }

/** A score as a bar, with a line at the average of all others. */
function Bar({ label, note, pct, average }: { label: string; note?: string; pct: number; average: number | null }) {
  return (
    <div className="pp-score">
      <div className="pp-score-top"><b>{label}</b><span className="num">{pct}%</span></div>
      <div className="pp-bar" role="img" aria-label={`${label}: ${pct}%${average === null ? '' : `, average ${average}%`}`}>
        <span className="own" style={{ width: `${pct}%` }} />
        {average === null ? null : <i style={{ left: `${average}%` }} />}
      </div>
      <span className="small muted">{[note, average === null ? '' : `Average ${average}%`].filter(Boolean).join(' · ')}</span>
    </div>
  );
}

function Against({ pct, average }: { pct: number; average: number | null }) {
  if (average === null) return <span className="muted">—</span>;
  const n = pct - average;
  return <>{average}%<span className="small muted"> · {n ? `you ${Math.abs(n)} ${n > 0 ? 'higher' : 'lower'}` : 'the same'}</span></>;
}

/** The company's own scores against all other certified ships. Other companies are never named. */
export function Benchmarking() {
  const { W, d, all } = usePortal();
  const b = useBenchmark(W.key);
  const [open, setOpen] = useState<string | null>(null);
  const units = W.units.toLowerCase();
  const head = <PageHead title="Benchmarking" sub={`How your ${units} score compared with all ${units} certified by Green Award. Other companies are never named, and they do not see your scores by name.`} />;

  if (!b) return <>{head}<div className="boot"><span className="spinner" aria-label="Loading" /></div></>;
  if ('error' in b) return <>{head}<Empty icon="alert" title="The benchmark could not be loaded" text={b.error} /></>;

  const rows: Row[] = [
    ...b.ships.map((s) => ({ id: s.vesselId, name: d.vessels.find((v) => v.id === s.vesselId)?.name ?? W.unit, what: s.results[0].kind, of: units, position: s.position, all: b.fleet, results: s.results })),
    ...(b.office ? [{ id: 'office', name: all.organisation.name, what: b.office.results[0].kind, of: 'companies', position: b.office.position, all: b.office, results: b.office.results }] : []),
  ];
  if (!rows.length) return <>{head}<Empty icon="chart" title="Nothing to compare yet" text={`Your scores appear here once Green Award has approved a ${W.key === 'sea' ? 'survey' : 'inspection'} and issued the certificate.`} /></>;
  const shown = rows.find((r) => r.id === open);

  return (
    <>
      {head}
      <div className="pp-stats">
        <Stat icon="ship" label={`Certified ${units} compared`} value={b.fleet.scored} />
        {b.fleet.average === null ? null : <Stat icon="chart" label="Average score" value={`${b.fleet.average}%`} />}
        {b.fleet.highest === null ? null : <Stat icon="award" label="Highest score" value={`${b.fleet.highest}%`} />}
      </div>
      {rows.some((r) => r.all.average === null) ? <p className="small muted">A comparison is shown once at least {b.minimum} {units} or offices of other companies have a score, so that nobody&apos;s score can be worked out from it.</p> : null}
      <div className="card tablewrap">
        <table className="pp-table">
          <thead><tr><th>{W.key === 'sea' ? 'Ship or office' : W.unit}</th><th>Latest result</th><th>Your score</th><th>Average</th><th>Position</th><th><span className="sr-only">Details</span></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b></td>
                <td>{fmtDate(r.results[0].date)}<span className="small muted"> · {r.what}</span></td>
                <td><b className="num">{r.results[0].pct}%</b></td>
                <td><Against pct={r.results[0].pct} average={r.all.average} /></td>
                <td>{r.position === null ? <span className="muted">—</span> : <>{r.position}<span className="small muted"> of {r.all.scored} {r.of}</span></>}</td>
                <td className="pp-td-act"><button className="btn sm" onClick={() => setOpen(r.id)} aria-label={`Details: ${r.name}`}>Details</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">{W.key === 'sea' ? 'The score is the share of the ranking points earned.' : 'The score is the share of the List B points earned. Engines (List A) are not part of it.'} Each {W.unit.toLowerCase()} counts with its latest approved {W.key === 'sea' ? 'survey' : 'inspection'}.</p>
      {shown ? <Details row={shown} topics={shown.id === 'office' ? [] : b.topics} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Details({ row, topics, onClose }: { row: Row; topics: Benchmark['topics']; onClose: () => void }) {
  const now = row.results[0];
  const scored = topics.filter((t) => t.code in now.topics);
  return (
    <Modal title={row.name} wide onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <h3>Scores over time</h3>
      <div className="pp-scores">{row.results.map((r) => <Bar key={r.ref} label={fmtDate(r.date)} note={`${r.kind} · ${r.result}`} pct={r.pct} average={row.all.average} />)}</div>
      {scored.length ? <>
        <h3>By subject, latest result</h3>
        <div className="pp-scores">{scored.map((t) => <Bar key={t.code} label={t.name} pct={now.topics[t.code]} average={t.average} />)}</div>
      </> : null}
      {row.all.average === null ? null : <p className="small muted">The line in a bar is today&apos;s average of all {row.of}.</p>}
    </Modal>
  );
}
