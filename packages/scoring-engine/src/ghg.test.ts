import { describe, expect, it } from 'vitest';
import { applyGhg, clientGhg, ghgCo2, ghgSendErrors, ghgOutcome, ghgPercent, ghgShare, ghgStep, latestGhg, suggestGhg, type GhgAction, type GhgRecord } from '@gaf/checklist-schema';

const ctx = { vesselId: 'v1', year: 2026, today: '2026-06-20', by: 'Iris' };
const run = (actions: GhgAction[], start?: GhgRecord, over: Partial<typeof ctx & { previous: GhgRecord; level2From: number }> = {}) =>
  actions.reduce<GhgRecord | undefined>((r, a) => applyGhg(r, a, { ...ctx, ...over }), start)!;

describe('GHG label calculation', () => {
  // Invented figures.
  it.each([
    ['Level 2', { dogo: 2000, lpgPropane: 300, lng: 5000 }, 'CO2 Level 2'],
    ['Level 1 on LPG', { dogo: 700, hfo: 3500, lpgPropane: 600 }, 'CO2 Level 1'],
    ['Level 1 just under half', { dogo: 1000, hfo: 9100, lng: 10000 }, 'CO2 Level 1'],
    ['Level 2 just over half', { dogo: 100, lfo: 9800, lng: 10000 }, 'CO2 Level 2'],
    ['no low-carbon fuel', { dogo: 1500.5, hfo: 2500 }, ''],
  ])('%s', (_, fuels, label) => expect(suggestGhg({ fuels })).toMatchObject({ known: true, label }));

  it('uses the limit that is set, and gives Level 2 at exactly the limit', () => {
    expect(suggestGhg({ fuels: { hfo: 50, lng: 50 } }).label).toBe('CO2 Level 2');
    expect(suggestGhg({ fuels: { hfo: 50, lng: 50 } }, 60).label).toBe('CO2 Level 1');
  });
  it('adds another energy source to the share, at most 100%', () => {
    expect(suggestGhg({ fuels: { dogo: 900, hfo: 2000 }, otherSource: 'Wind', otherShare: 55.5 }).label).toBe('CO2 Level 2');
    expect(ghgShare({ fuels: { lng: 9, dogo: 1 }, otherShare: 40 }).level).toBe(100);
  });
  it('gives CH4 next to a level, or on its own', () => {
    expect(suggestGhg({ fuels: { lng: 10, hfo: 90 }, methane: 'Yes' }).label).toBe('CO2 Level 1; CH4');
    expect(suggestGhg({ fuels: { hfo: 90 }, methane: 'Yes' }).label).toBe('CH4');
  });
  it('gives a new ship Level 1 on its engine, and nothing without data', () => {
    expect(suggestGhg({ newShip: true, engine: 'Dual fuel LNG' })).toMatchObject({ known: true, label: 'CO2 Level 1' });
    expect(suggestGhg({ newShip: true, engine: 'Diesel engine' }).known).toBe(false);
    expect(suggestGhg({}).known).toBe(false);
  });
  it('never rounds a share up to the limit', () => {
    expect(ghgPercent(49.96)).toBe('49.9%');
    expect(ghgPercent(50)).toBe('50.0%');
    expect(ghgPercent(null)).toBe('–');
  });
});

describe('GHG label steps', () => {
  const data: GhgAction = { kind: 'data', data: { engine: 'Dual fuel LNG', methane: 'Yes', fuels: { lng: 60, dogo: 40 } } };
  const on = '2026-06-10';

  it('goes from the request to publication', () => {
    expect(ghgStep(undefined)).toBe('Request data');
    let r = run([{ kind: 'request', on }]);
    expect(ghgStep(r)).toBe('Waiting for data');
    r = run([data], r); expect(ghgStep(r)).toBe('Assess');
    r = run([{ kind: 'assess', label: 'CO2 Level 2; CH4' }], r); expect(ghgStep(r)).toBe('Inform client');
    r = run([{ kind: 'inform', on }], r); expect(ghgStep(r)).toBe('Ask consent');
    r = run([{ kind: 'askConsent', on }], r); expect(ghgStep(r)).toBe('Waiting for consent');
    r = run([{ kind: 'consent', answer: 'Yes', on }], r); expect(ghgStep(r)).toBe('Publish');
    r = run([{ kind: 'publish', on }], r);
    expect([ghgStep(r), ghgOutcome(r), r.version]).toEqual(['Closed', 'Published', 7]);
    // Consent withdrawn later: the label stays, but only internally.
    r = run([{ kind: 'consent', answer: 'No', on }], r);
    expect([ghgOutcome(r), r.publishedOn, r.label]).toEqual(['Internal only', undefined, 'CO2 Level 2; CH4']);
  });
  it('needs a reason for another label than the suggested one', () => {
    const r = run([data]);
    expect(() => run([{ kind: 'assess', label: 'CO2 Level 1' }], r)).toThrow(/reason/);
    expect(() => run([{ kind: 'assess', label: '' }])).toThrow(/reason/);
    expect(run([{ kind: 'assess', label: 'CO2 Level 1', reason: 'Trial year' }], r)).toMatchObject({ label: 'CO2 Level 1', suggested: 'CO2 Level 2; CH4', reason: 'Trial year', level2From: 50 });
  });
  it('locks the data once decided, until it is reopened', () => {
    const r = run([data, { kind: 'assess', label: 'CO2 Level 2; CH4' }]);
    expect(() => run([data], r)).toThrow(/Reopen/);
    expect(ghgStep(run([{ kind: 'reopen' }], r))).toBe('Assess');
  });
  it('publishes only with consent, after the client was informed', () => {
    const r = run([data, { kind: 'assess', label: 'CO2 Level 2; CH4' }]);
    expect(() => run([{ kind: 'publish', on }], r)).toThrow(/informed/);
    expect(() => run([{ kind: 'inform', on }, { kind: 'publish', on }], r)).toThrow(/consent/);
    expect(() => run([{ kind: 'inform', on: '2026-07-01' }], r)).toThrow(/future/);
  });
  it('closes refused and not eligible ships, and keeps not eligible the next year', () => {
    expect(ghgOutcome(run([{ kind: 'refuse', on }]))).toBe('Data not shared');
    const out = run([{ kind: 'exclude', on }]);
    expect([ghgStep(undefined, out), ghgOutcome(undefined, out)]).toEqual(['Closed', 'Not eligible']);
  });
  it('carries engine and consent into the next year, not the fuel', () => {
    const last = run([data, { kind: 'assess', label: 'CO2 Level 2; CH4' }, { kind: 'inform', on }, { kind: 'consent', answer: 'Yes', on }]);
    const next = run([{ kind: 'note', note: ' x ' }], undefined, { year: 2027, previous: last });
    expect(next).toMatchObject({ year: 2027, engine: 'Dual fuel LNG', consent: 'Yes', consentOn: on, note: 'x' });
    expect(next.fuels).toBeUndefined();
    expect(latestGhg([last, next], 'v1')?.year).toBe(2026);
  });
  it('refuses wrong figures', () => {
    expect(() => run([{ kind: 'data', data: { fuels: { lng: -1 } } }])).toThrow(/LNG/);
    expect(() => run([{ kind: 'data', data: { from: '2025-12-31', to: '2025-01-01' } }])).toThrow(/period/);
  });
});

describe('data and consent from the client', () => {
  const sent = { engine: 'Dual fuel LNG', fuels: { dogo: 1000, lng: 3000 }, method: 'Flow meters', verifier: 'DNV', from: '2025-01-01', to: '2025-12-31' };
  const own = { companyId: 'c1' } as object;
  const see = (r: GhgRecord | undefined, company = 'c1', previous?: GhgRecord) => clientGhg('v1', 2026, r, previous, company, 2026);

  it('works out the CO2 with the IMO factors', () => {
    expect(ghgCo2(sent.fuels)).toBe(11456); // 1000 × 3.206 + 3000 × 2.75
    expect(ghgCo2(undefined)).toBeNull();
    expect(ghgCo2({ lng: 0 })).toBe(0);
  });
  it('says what is missing', () => {
    expect(ghgSendErrors(sent, 2026)).toEqual([]);
    expect(ghgSendErrors({}, 2026)).toEqual(['Choose the engine type.', 'Enter the fuel used.']);
    expect(ghgSendErrors({ engine: 'Dual fuel LNG', newShip: true }, 2026)).toEqual([]);
    expect(ghgSendErrors({ ...sent, to: '2026-01-31' }, 2026)).toEqual(['The period must be in 2025.']);
    expect(ghgSendErrors({ ...sent, otherShare: 5 }, 2026)).toEqual(['Enter the other energy source.']);
    expect(() => run([{ kind: 'send', data: { engine: 'Other' } }])).toThrow('Enter the fuel used.');
  });
  it('goes to the assessment, and keeps what the client sent when the staff correct it', () => {
    const r = run([{ kind: 'send', data: sent }, { kind: 'data', data: { ...sent, fuels: { dogo: 1100, lng: 3000 } } }], undefined, own);
    expect(ghgStep(r)).toBe('Assess');
    expect(r).toMatchObject({ sentBy: 'Iris', sentOn: '2026-06-20', fuels: { dogo: 1100 }, sent: { fuels: { dogo: 1000 } }, companyId: 'c1' });
    expect(see(r)).toMatchObject({ state: 'checking', maySend: true, data: sent });
  });
  it('shows a label only after the client was told, then takes the answer', () => {
    let r = run([{ kind: 'send', data: sent }, { kind: 'assess', label: 'CO2 Level 2' }, { kind: 'note', note: 'Internal' }], undefined, own);
    expect(see(r)).toMatchObject({ state: 'checking', maySend: false, mayAnswer: false });
    expect(see(r).label).toBeUndefined();
    expect(() => run([{ kind: 'send', data: sent }], r)).toThrow('already decided');
    expect(() => run([{ kind: 'answer', answer: 'Yes' }], r)).toThrow('informed');
    r = run([{ kind: 'inform', on: '2026-06-20' }], r);
    expect(see(r)).toMatchObject({ state: 'consent', label: 'CO2 Level 2', mayAnswer: true });
    expect(JSON.stringify(see(r))).not.toContain('Internal');
    r = run([{ kind: 'answer', answer: 'Yes' }], r);
    expect([ghgStep(r), see(r).state, r.consentBy]).toEqual(['Publish', 'agreed', 'Iris']);
    r = run([{ kind: 'publish', on: '2026-06-20' }], r);
    expect(see(r)).toMatchObject({ state: 'published', mayAnswer: false });
    expect(() => run([{ kind: 'answer', answer: 'No' }], r)).toThrow('already published');
  });
  it('keeps one owner out of the record of another', () => {
    const r = run([{ kind: 'send', data: sent }, { kind: 'assess', label: 'CO2 Level 2' }, { kind: 'inform', on: '2026-06-20' }, { kind: 'answer', answer: 'Yes' }], undefined, own);
    expect(see(r, 'c2')).toEqual({ vesselId: 'v1', year: 2026, version: 4, state: 'previous', maySend: false, mayAnswer: false });
    expect(run([{ kind: 'request', on: '2026-06-20' }], undefined, { previous: r, ...{ companyId: 'c2' } }).consent).toBeUndefined();
    expect(run([{ kind: 'request', on: '2026-06-20' }], undefined, { previous: r, ...own }).consent).toBe('Yes');
  });
  it('tells a ship that was not eligible that nothing is needed, but takes its data', () => {
    const last = run([{ kind: 'exclude', on: '2026-06-20' }]);
    expect(see(undefined, 'c1', last)).toMatchObject({ state: 'exempt', maySend: true });
    expect(see(undefined)).toMatchObject({ state: 'open', maySend: true, version: 0 });
  });
});
