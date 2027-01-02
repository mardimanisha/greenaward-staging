'use client';

import type { SchemeKey } from '@gaf/checklist-schema';
import { InfoTip } from '@/components/InfoTip';
import { useSort } from '@/components/useSort';
import { MoreRows, useMoreRows } from '@/features/register/Pager';
import type { ClientCo2Report } from '@/lib/api-data';
import { CO2_SAMPLE } from '@/lib/co2-sample';
import { fmtDate } from '@/lib/format';
import { useWorkspace } from '@/lib/platform';

/** The reports of a workspace, newest first. Undefined when this person may not see them, or the API cannot send them yet. */
export function useClientCo2(scheme: SchemeKey): ClientCo2Report[] | undefined {
  const { S, remote } = useWorkspace(scheme);
  return remote ? S.co2Reports : CO2_SAMPLE[scheme];
}

const n = (x: number) => x.toLocaleString('en-GB', { maximumFractionDigits: 1 });

/** The CO₂ reports clients sent in the Client Portal: one total per ship and period, as they entered it. */
export function ClientCo2Reports({ scheme }: { scheme: SchemeKey }) {
  const { S } = useWorkspace(scheme);
  const rows = useClientCo2(scheme);
  const sort = useSort<ClientCo2Report>();
  const more = useMoreRows();
  const right = { style: { textAlign: 'right' } } as const;
  // Seagoing clients send their data for the GHG label now: only what was sent before is still listed.
  if (!rows || (scheme === 'sea' && !rows.length)) return null;
  const km = scheme === 'sea' ? 'nm' : 'km';
  return (
    <section aria-labelledby="co2-clients" style={{ display: 'grid', gap: 10, marginTop: 16 }}>
      <h2 id="co2-clients" className="ph-title" style={{ fontSize: 18, margin: 0 }}>Reported by clients ({rows.length}) <InfoTip label="About these reports">Sent by clients in the client portal: the total fuel and distance of one ship over one period. The CO₂ follows from the fuel. Green Award has not checked these figures.</InfoTip></h2>
      <div className="tablewrap rl">
        <table>
          <thead><tr>{sort.th(S.unit, (r) => r.vessel)}{sort.th('Period', (r) => r.period)}{sort.th('Fuel', (r) => r.fuel)}{sort.th('Fuel used', (r) => r.fuelTonnes, right)}{sort.th('Distance', (r) => r.distance, right)}{sort.th('CO₂', (r) => r.co2Tonnes, right)}{sort.th('Sent', (r) => r.sentOn)}</tr></thead>
          <tbody>
            {sort.rows(rows).slice(0, more.shown).map((r) => (
              <tr key={r.id}>
                <td data-label={S.unit}><b translate="no">{r.vessel}</b><div className="small muted" translate="no">{r.vesselRef} · {r.company}</div></td>
                <td data-label="Period" className="num nowrap">{r.period}</td>
                <td data-label="Fuel">{r.fuel}</td>
                <td data-label="Fuel used" className="num nowrap" style={{ textAlign: 'right' }}>{n(r.fuelTonnes)} t</td>
                <td data-label="Distance" className="num nowrap" style={{ textAlign: 'right' }}>{n(r.distance)} {km}</td>
                <td data-label="CO₂" className="num nowrap" style={{ textAlign: 'right' }}><b>{n(r.co2Tonnes)} t</b></td>
                <td data-label="Sent" className="nowrap">{fmtDate(r.sentOn)}{r.sentBy ? <div className="small muted" translate="no">{r.sentBy}</div> : null}</td>
              </tr>
            ))}
            {!rows.length ? <tr><td colSpan={7} className="empty">No client has sent a CO₂ report yet.</td></tr> : null}
          </tbody>
        </table>
        <MoreRows total={rows.length} shown={more.shown} onMore={more.more} label="reports" />
      </div>
    </section>
  );
}
