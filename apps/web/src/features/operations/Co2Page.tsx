'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import type { SchemeKey } from '@gaf/checklist-schema';
import { useSort } from '@/components/useSort';
import { Kpi } from '@/components/charts';
import { EmptyState } from '@/components/EmptyState';
import { DocRefList } from '@/components/DocRefList';
import { PageHead } from '@/components/PageHead';
import { co2Documents } from '@/lib/documents';
import { seesAudit } from '@/lib/access';
import { fmtDate, statusLabel } from '@/lib/format';
import { co2Registrations } from '@/lib/operations';
import { useWorkspace } from '@/lib/platform';
import { routes } from '@/lib/routes';
import { typeName } from '@/lib/schemes';
import { useCo2Registration } from '@/lib/co2-registration';
import { Segments } from '@/components/ListToolbar';
import { ClientCo2Reports } from './ClientCo2Reports';
import { Co2Compliance, Co2TripsToCheck } from './Co2Compliance';

/**
 * CO₂ registrations for inland vessels: who is compliant, the trips that stand out, the older reports per period, and the yearly estimates.
 */
export function Co2Page({ scheme }: { scheme: SchemeKey }) {
  if (scheme !== 'inland') return (
    <>
      <PageHead icon="leaf" title="CO₂ registrations" />
      <div className="card">
        <EmptyState icon="leaf" title="CO₂ registrations are part of the Inland scheme" text="Clients register the trips of their inland vessels in the client portal.">
          <Link className="btn primary" href={routes.co2('inland')}>Open CO₂ in Inland</Link>
        </EmptyState>
      </div>
    </>
  );
  return <InlandCo2 />;
}

const VIEWS = [{ id: 'compliance', label: 'Compliance' }, { id: 'check', label: 'Trips to check' }, { id: 'reports', label: 'Reports per period' }, { id: 'estimates', label: 'Estimates from engine data' }] as const;

function InlandCo2() {
  const co2 = useCo2Registration();
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('compliance');
  return (
    <>
      <PageHead icon="leaf" title="CO₂ registrations" sub="Trips that clients register in the client portal, and which vessels are compliant." />
      <div className="toolbar list-toolbar"><Segments label="Show" value={view} onChange={setView} options={[...VIEWS]} /></div>
      {view === 'compliance' ? <Co2Compliance co2={co2} onCheck={() => setView('check')} /> : view === 'check' ? <Co2TripsToCheck co2={co2} /> : view === 'reports' ? <ClientCo2Reports scheme="inland" /> : <Co2Estimates scheme="inland" />}
      <section className="card docref-card" style={{ marginTop: 16 }} aria-label="Calculation sheets">
        <div className="card-h"><h2>Calculation sheets</h2></div>
        <DocRefList label="CO₂ calculation sheets" docs={co2Documents('inland')} />
      </section>
    </>
  );
}

/**
 * Yearly estimates per vessel. They start from the CO₂ question and the engine data (List A)
 * on the inspection, as in the "CO₂ Calculation GA Inland Navigation" sheets and the CO₂ portal.
 */
function Co2Estimates({ scheme }: { scheme: SchemeKey }) {
  const { S, sd, user } = useWorkspace(scheme);
  const rows = useMemo(() => co2Registrations(S, sd), [S, sd]);
  const sort = useSort<(typeof rows)[number]>();
  const router = useRouter();
  const right = { style: { textAlign: 'right' } } as const;
  const total = rows.reduce((a, r) => a + r.tonnes, 0);
  const kwh = rows.reduce((a, r) => a + r.kwh, 0);

  return (
    <>
      <p className="small muted">Yearly CO₂ per vessel, estimated from the engine data recorded at the inspection (power, running hours, fuel). These are estimates, not trip registrations.</p>
      <div className="kpis">
        <Kpi label="Vessels with engine data" icon="ship" value={rows.length} of={`of ${S.vessels.length}`} />
        <Kpi label="CO₂ per year, all vessels" icon="engine" value={`${Math.round(total)} t`} />
        <Kpi label="Average per kWh" icon="grid" value={kwh ? `${Math.round((total * 1000 / kwh) * 1000) / 1000}` : '–'} of="kg CO₂ / kWh" />
      </div>
      {!rows.length ? (
        <div className="card" style={{ marginTop: 16 }}>
          <EmptyState icon="engine" title="No engine data yet" text="CO₂ is estimated once an inspection records the engines and their running hours.">
            <Link className="btn" href={routes.audits(scheme)}>Go to {S.audits.toLowerCase()}</Link>
          </EmptyState>
        </div>
      ) : (
        <div className="tablewrap" style={{ marginTop: 16 }}>
          <table>
            <thead><tr>{sort.th('Vessel', (r) => r.vessel.name)}{sort.th('Inspection', (r) => r.audit.date)}{sort.th('Fuels', (r) => r.fuels.join(', '))}{sort.th('Energy per year', (r) => r.kwh, right)}{sort.th('CO₂ per year', (r) => r.tonnes, right)}{sort.th('kg CO₂ / kWh', (r) => r.perKwh, right)}</tr></thead>
            <tbody>
              {sort.rows(rows).map((r) => (
                <tr key={r.audit.id} className={seesAudit(user, r.audit) ? 'click' : undefined} onClick={(e) => { if (seesAudit(user, r.audit) && !(e.target as HTMLElement).closest('a, button')) router.push(routes.auditSheet(scheme, r.audit.id)); }}>
                  <td><b>{r.vessel.name}</b><div className="small muted">{typeName(S, r.vessel.type)} · {r.vessel.company}</div></td>
                  <td className="small">{seesAudit(user, r.audit) ? <Link href={routes.auditSheet(scheme, r.audit.id)}>{r.audit.ref}</Link> : r.audit.ref}<div className="small muted">{fmtDate(r.audit.date)} · {statusLabel(r.audit.status)}</div></td>
                  <td><div className="chips">{r.fuels.map((f) => <span key={f} className={`tag${f.includes('HVO') || f.includes('green') ? ' good' : ''}`}>{f}</span>)}</div></td>
                  <td className="num" style={{ textAlign: 'right' }}>{r.kwh.toLocaleString('en-GB')} kWh</td>
                  <td className="num" style={{ textAlign: 'right' }}><b>{r.tonnes.toLocaleString('en-GB')} t</b></td>
                  <td className="num" style={{ textAlign: 'right' }}>{r.perKwh}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
