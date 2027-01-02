import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditsService } from '../src/modules/audits/audits.service';
import type { ClientBenchmark } from '../src/modules/reports/client-benchmark.service';
import { createTestApp, newUserId, type TestApp } from './support/app';

const ANNA = newUserId(), LIMITED = newUserId(), RIVAL = newUserId();

describe('benchmarking in the client portal', { timeout: 90_000 }, () => {
  let a: TestApp;
  const id: Record<string, string> = {};
  let n = 0;
  const get = async (u: string, scheme = 'sea') => request(a.app.getHttpServer()).get(`/v1/portal/${scheme}/benchmark`).set('Authorization', `Bearer ${await a.token(u)}`);
  const bench = async (u: string) => { const r = await get(u); expect(r.status).toBe(200); return r.body as ClientBenchmark; };

  const company = async (name: string) => (await a.t.prisma.company.create({ data: { scheme: 'sea', name } })).id;
  const ship = async (name: string, companyId: string) => (await a.t.prisma.vessel.create({ data: { scheme: 'sea', name, ref: String(9000000 + ++n), shipTypeId: id.type!, companyId } })).id;
  const certify = (vesselId: string, companyId: string) => a.t.prisma.certificate.create({ data: { scheme: 'sea', number: `T-${vesselId}`, scope: 'ship', companyId, vesselId, issuedOn: new Date('2026-01-01'), expiresOn: new Date('2029-01-01') } });
  /** An audit with "yes" on the first `yes` ranking questions. */
  const audit = async (vesselId: string, date: string, yes: number, kind = 'ship', status: 'Approved' | 'Submitted' = 'Approved') => {
    const c = kind === 'ship' ? { type: id.shipAudit!, list: id.shipList! } : { type: id.officeAudit!, list: id.officeList! };
    const row = await a.t.prisma.audit.create({ data: { scheme: 'sea', ref: `BM-${++n}`, vesselId, auditTypeId: c.type, checklistId: c.list, plannedDate: new Date(date), status } });
    const items = await a.t.prisma.checklistItem.findMany({ where: { checklistId: c.list, type: 'ranking' }, orderBy: { position: 'asc' }, take: yes });
    await a.t.prisma.answer.createMany({ data: items.map((i) => ({ auditId: row.id, checklistId: c.list, questionId: i.questionId, value: 'yes' as const })) });
    return row.ref;
  };

  beforeAll(async () => {
    a = await createTestApp();
    const p = a.t.prisma;
    const s = await p.assignment.findFirstOrThrow({ where: { scheme: 'sea', checklistId: { not: null }, auditType: { scope: 'ship' } } });
    const o = await p.assignment.findFirstOrThrow({ where: { scheme: 'sea', checklistId: { not: null }, auditType: { scope: 'office' } } });
    Object.assign(id, { type: s.shipTypeId, shipAudit: s.auditTypeId, shipList: s.checklistId!, officeAudit: o.auditTypeId, officeList: o.checklistId! });
    id.own = await company('Own Lines');
    id.one = await ship('Own One', id.own);
    id.two = await ship('Own Two', id.own);
    id.bare = await ship('Own Uncertified', id.own);
    await certify(id.one, id.own); await certify(id.two, id.own);
    await p.clientContact.create({ data: { scheme: 'sea', companyId: id.own, name: 'Anna', email: 'anna@own.example', access: 'Active', userId: ANNA } });
    await p.clientContact.create({ data: { scheme: 'sea', companyId: id.own, name: 'Lim', email: 'lim@own.example', access: 'Active', userId: LIMITED, allVessels: false, vessels: { create: { vesselId: id.two } } } });
    id.ref1 = await audit(id.one, '2026-05-01', 30);
    id.ref0 = await audit(id.one, '2025-05-01', 5);
    await audit(id.one, '2026-11-01', 0, 'ship', 'Submitted');
    await audit(id.two, '2026-05-01', 10);
    await audit(id.bare, '2026-05-01', 60);
    id.office = await audit(id.one, '2026-03-01', 20, 'office');
    for (let i = 0; i < 4; i++) {
      const c = await company(`Rival ${i}`), v = await ship(`Secret Ship ${i}`, c);
      await certify(v, c);
      await audit(v, '2026-04-01', 15 + i * 5);
      if (!i) await p.clientContact.create({ data: { scheme: 'sea', companyId: c, name: 'Riv', email: 'riv@rival.example', access: 'Active', userId: RIVAL } });
    }
  }, 150_000);
  afterAll(() => a?.close());

  it('shows the own scores, and nothing about the others while there are too few', async () => {
    const b = await bench(ANNA);
    expect(b.ships.map((s) => s.vesselId)).toEqual([id.one, id.two]); // best first; the uncertified ship does not count
    expect(b.ships[0]!.results.map((r) => r.ref)).toEqual([id.ref1, id.ref0]); // approved only, newest first
    expect(b.ships[0]!.results[0]!.pct).toBeGreaterThan(b.ships[0]!.results[1]!.pct);
    expect(b.fleet).toEqual({ scored: 6, average: null, highest: null }); // six ships, but only four of others
    expect(b.ships.every((s) => s.position === null)).toBe(true);
    expect(b.topics.length).toBe(5);
    expect(b.topics.every((t) => t.average === null)).toBe(true);
    expect(b.office).toMatchObject({ scored: 1, average: null, highest: null, position: null, results: [{ ref: id.office }] });
  });

  it('compares once five ships of others are scored, without naming anyone', async () => {
    const c = await company('Rival 9'), v = await ship('Secret Ship 9', c);
    await certify(v, c);
    await audit(v, '2026-04-01', 80);
    const b = await bench(ANNA);
    expect(b.fleet.scored).toBe(7);
    expect(b.fleet.average).toBeGreaterThan(0);
    expect(b.fleet.highest).toBeGreaterThan(b.ships[0]!.results[0]!.pct);
    expect(b.ships[0]!.position).toBe(2);
    expect(b.ships[1]!.position).toBe(7);
    expect(JSON.stringify(b)).not.toMatch(/Secret|Rival/);
    // The staff's own calculation gives the same score.
    const row = await a.t.prisma.audit.findFirstOrThrow({ where: { ref: id.ref1! } });
    expect((await a.app.get(AuditsService, { strict: false }).officialScore(row.id)).pct).toBe(b.ships[0]!.results[0]!.pct);
  });

  it('keeps a contact to the ships they cover, and to their own company', async () => {
    const b = await bench(LIMITED);
    expect(b.ships.map((s) => s.vesselId)).toEqual([id.two]);
    expect(b.office).toBeNull();
    expect((await bench(RIVAL)).ships).toHaveLength(1);
    expect((await get(ANNA, 'inland')).status).toBe(403);
    expect((await get(newUserId())).status).toBe(403);
  });
});
