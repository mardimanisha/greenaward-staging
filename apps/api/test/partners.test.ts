import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CO2_ANONYMOUS_MIN, PARTNER_CALLS_PER_MINUTE } from '@gaf/checklist-schema';
import { createTestApp, newUserId, type TestApp } from './support/app';

/** The two APIs for ports: who gets in, and exactly what leaves. A new field must be added here and in apps/web/public/ports-api.html on purpose. */
describe('APIs for ports', { timeout: 120_000 }, () => {
  let a: TestApp, admin = '', officer = '', client = '', shipType = '';
  const http = () => request(a.app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const read = (key: string, path: string) => http().get(`/v1/partner/${path}`).set(as(key));
  const add = async (body: object, token = admin) => (await http().post('/v1/partners').set(as(token)).send({ schemes: ['sea', 'inland'], apis: ['ships', 'co2'], ...body }).expect(201)).body as { key: string; partner: { id: string; version: number; keyEnd: string } };
  const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const YEAR = new Date().getUTCFullYear() - 1;
  /** There is one administrator; for a moment they can only open Seagoing. */
  const seaOnly = async (job: () => Promise<unknown>) => {
    const set = (schemes: ('sea' | 'inland')[]) => a.t.prisma.staff.updateMany({ where: { name: 'Ada Admin' }, data: { schemes } });
    await set(['sea']); try { await job(); } finally { await set(['sea', 'inland']); }
  };
  let n = 0;
  const company = (scheme: 'sea' | 'inland', name: string) => a.t.prisma.company.create({ data: { scheme, name, country: 'Netherlands', email: 'SECRET@x.example' } });
  const vessel = (companyId: string, name: string, x: object = {}) => a.t.prisma.vessel.create({ data: { scheme: 'inland', name, ref: `0777${String(++n).padStart(4, '0')}`, shipTypeId: shipType, companyId, owner: 'SECRET Owner', ...x } });
  const trip = (vesselId: string, companyId: string, x: object = {}) => a.t.prisma.co2Trip.create({
    data: { vesselId, companyId, loaded: true, departedAt: new Date(`${YEAR}-02-03T08:00:00Z`), origin: 'SECRET Port', destination: 'SECRET Quay', litres: 1000, km: 200, tons: 2000, fuel: 'DIESEL_B7_BLEND', factor: 2.468, co2Kg: 2468, key: `k${++n}`, registeredOn: new Date(day(-5)), ...x },
  });
  const ship = async (co: string, name: string, sharing: string | null, cemtClass: string | null = 'Va', trips = 1) => {
    const v = await vessel(co, name);
    await a.t.prisma.co2Ship.create({ data: { vesselId: v.id, signedUpOn: new Date(day(-300)), cemtClass, ...(sharing ? { sharing, sharingAt: new Date(), sharingBy: 'SECRET Person', sharingCompanyId: co } : {}) } });
    for (let i = 0; i < trips; i++) await trip(v.id, co);
    return v;
  };

  beforeAll(async () => {
    a = await createTestApp();
    const people = [newUserId(), newUserId(), newUserId()];
    await a.addStaff({ userId: people[0]!, name: 'Ada Admin', roles: ['admin'], schemes: ['sea', 'inland'] });
    await a.addStaff({ userId: people[1]!, name: 'Otto Officer', roles: ['cert-officer'], schemes: ['sea', 'inland'] });
    [admin, officer, client] = await Promise.all(people.map((p) => a.token(p))) as [string, string, string];
    shipType = (await a.t.prisma.shipType.findFirstOrThrow({ where: { scheme: 'inland', code: 'tanker' } })).id;
    const co = await company('inland', 'Client Barging');
    await a.t.prisma.clientContact.create({ data: { scheme: 'inland', companyId: co.id, name: 'Clara Client', email: 'clara@x.example', userId: people[2]!, access: 'Active' } });
    await a.t.prisma.vessel.create({ data: { scheme: 'inland', name: 'Client Ship', ref: '07000001', shipTypeId: shipType, companyId: co.id } });
  }, 150_000);
  afterAll(() => a?.close());

  describe('keys', () => {
    it('are made by the administrator only, and only for their own workspaces', async () => {
      await http().get('/v1/partners').set(as(officer)).expect(403);
      await http().post('/v1/partners').set(as(officer)).send({ name: 'X', schemes: ['sea'], apis: ['ships'] }).expect(403);
      await seaOnly(() => http().post('/v1/partners').set(as(admin)).send({ name: 'X', schemes: ['inland'], apis: ['ships'] }).expect(403));
      await http().post('/v1/partners').set(as(admin)).send({ name: 'X', schemes: [], apis: ['ships'] }).expect(400);
      await http().post('/v1/partners').set(as(admin)).send({ name: 'X', schemes: ['sea'], apis: ['everything'] }).expect(400);
      await http().post('/v1/partners').set(as(admin)).send({ name: 'X', schemes: ['sea'], apis: ['ships'], expiresOn: day(-3) }).expect(400);
    });

    it('are shown once and never kept', async () => {
      const { key, partner } = await add({ name: 'Port of Keys' });
      expect(key).toMatch(/^gaf_[\w-]{43}$/);
      expect(partner.keyEnd).toBe(key.slice(-4));
      const kept = JSON.stringify([await a.t.prisma.partner.findMany(), await a.t.prisma.auditLog.findMany({ where: { entity: 'partner' }, select: { before: true, after: true } }), (await http().get('/v1/partners').set(as(admin)).expect(200)).body]);
      expect(kept).not.toContain(key);
      expect((await http().get('/v1/partners').set(as(admin))).text).not.toMatch(/hash/i);
      await http().post('/v1/partners').set(as(admin)).send({ name: 'Port of Keys', schemes: ['sea'], apis: ['ships'] }).expect(409);
    });

    it('open only what was given, and no other route', async () => {
      const { key } = await add({ name: 'Port of Ships', schemes: ['inland'], apis: ['ships'] });
      await read(key, 'inland/ships').expect(200);
      await read(key, 'sea/ships').expect(403);
      await read(key, 'inland/co2?period=2026').expect(403);
      await read(key, 'other/ships').expect(404);
      await http().get('/v1/inland/companies').set(as(key)).expect(401);
      await http().get('/v1/partners').set(as(key)).expect(401);
      await http().get('/v1/partner/inland/ships').expect(401);
      await http().get(`/v1/partner/inland/ships?key=${key}`).expect(401);
      await read(`${key}x`, 'inland/ships').expect(401);
      await read(admin, 'inland/ships').expect(401);
      await read(client, 'inland/ships').expect(401);
      await http().post('/v1/partner/inland/ships').set(as(key)).send({}).expect(404);
    });

    it('stop at once when replaced, stopped or expired', async () => {
      const { key, partner } = await add({ name: 'Port of Change' });
      const second = (await http().post(`/v1/partners/${partner.id}/key`).set(as(admin)).expect(200)).body.key as string;
      await read(key, 'sea/ships').expect(401);
      await read(second, 'sea/ships').expect(200);
      const stopped = (await http().post(`/v1/partners/${partner.id}/stop`).set(as(admin)).expect(200)).body;
      expect(stopped).toMatchObject({ stoppedOn: expect.any(String), calls: 1, lastUsedOn: expect.any(String) });
      expect(stopped.keyEnd).toBeUndefined();
      await read(second, 'sea/ships').expect(401);
      const third = (await http().post(`/v1/partners/${partner.id}/key`).set(as(admin)).expect(200)).body.key as string;
      await read(third, 'sea/ships').expect(200);
      await a.t.prisma.partner.update({ where: { id: partner.id }, data: { expiresOn: new Date(day(-2)) } });
      expect((await read(third, 'sea/ships').expect(401)).body.message).toMatch(/expired/);
      await http().post(`/v1/partners/${partner.id}/key`).set(as(admin)).expect(400);
      await seaOnly(() => http().post(`/v1/partners/${partner.id}/stop`).set(as(admin)).expect(403));
    });

    it('can be changed, not by two people at once', async () => {
      const { key, partner } = await add({ name: 'Port of Edits' });
      const body = { name: 'Port of Edits', schemes: ['sea'], apis: ['ships'], version: partner.version };
      const r = await http().put(`/v1/partners/${partner.id}`).set(as(admin)).send(body).expect(200);
      expect(r.body).toMatchObject({ schemes: ['sea'], apis: ['ships'], version: partner.version + 1 });
      await read(key, 'inland/ships').expect(403);
      await http().put(`/v1/partners/${partner.id}`).set(as(admin)).send(body).expect(409);
    });

    it('may ask a limited number of times per minute', async () => {
      const { key } = await add({ name: 'Port of Hurry' });
      const seen = new Set<number>();
      // Twice the limit, so that a new minute starting halfway does not matter.
      for (let i = 0; i < PARTNER_CALLS_PER_MINUTE * 2 + 1 && !seen.has(429); i++) seen.add((await read(key, 'inland/ships/00000000')).status);
      expect([...seen].sort()).toEqual([404, 429]);
    });
  });

  describe('certified ships', () => {
    let key = '';
    const cert = (vesselId: string, companyId: string, number: string, x: object = {}) =>
      a.t.prisma.certificate.create({ data: { scheme: 'inland', scope: 'ship', companyId, vesselId, number, level: 'Gold', issuedOn: new Date(day(-400)), expiresOn: new Date(day(400)), ...x } });
    const find = async (name: string, q = '') => ((await read(key, `inland/ships?limit=500${q}`).expect(200)).body.ships as { name: string }[]).find((s) => s.name === name);

    beforeAll(async () => {
      key = (await add({ name: 'Port of Certificates', apis: ['ships'] })).key;
      const co = (await company('inland', 'Holder B.V.')).id;
      const good = await vessel(co, 'Cert Good'), extended = await vessel(co, 'Cert Extended'), old = await vessel(co, 'Cert Old'), gone = await vessel(co, 'Cert Gone'), left = await vessel(co, 'Cert Left', { active: false }), future = await vessel(co, 'Cert Future');
      await vessel(co, 'Cert None');
      await cert(good.id, co, 'C-1', { platinum: ['Operations'], withdrawnNote: 'SECRET' });
      await cert(good.id, co, 'C-0', { issuedOn: new Date(day(-1500)), expiresOn: new Date(day(-401)) });
      await cert(extended.id, co, 'C-2', { expiresOn: new Date(day(-10)), extendedTo: new Date(day(60)) });
      await cert(old.id, co, 'C-3', { expiresOn: new Date(day(-10)) });
      await cert(gone.id, co, 'C-4', { withdrawnAt: new Date(), withdrawnNote: 'SECRET reason' });
      await cert(left.id, co, 'C-5');
      await cert(future.id, co, 'C-6', { issuedOn: new Date(day(20)) });
      // As if nothing was touched for a long time.
      await a.t.prisma.$executeRaw`UPDATE gaf.certificates SET updated_at = now() - interval '300 days' WHERE number IN ('C-1', 'C-3')`;
      await a.t.prisma.$executeRaw`UPDATE gaf.vessels SET updated_at = now() - interval '300 days'`;
      await a.t.prisma.$executeRaw`UPDATE gaf.companies SET updated_at = now() - interval '300 days'`;
    });

    it('gives exactly the agreed fields', async () => {
      const r = await read(key, 'inland/ships').expect(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(Object.keys(r.body).sort()).toEqual(['generatedAt', 'page', 'pages', 'scheme', 'ships', 'total']);
      for (const s of r.body.ships) expect(Object.keys(s).sort()).toEqual(['certificateHolder', 'certificateNumber', 'issuedOn', 'level', 'name', 'number', 'platinum', 'status', 'type', 'validUntil', 'withdrawnOn']);
      const sea = (await read(key, 'sea/ships').expect(200)).body;
      expect(sea.ships.length).toBeGreaterThan(0);
      for (const s of sea.ships) expect(Object.keys(s).sort()).toEqual(['certificateHolder', 'certificateNumber', 'issuedOn', 'name', 'number', 'owner', 'status', 'type', 'validUntil', 'withdrawnOn']);
      for (const q of ['', '?status=withdrawn', '?status=expired', '?status=left', `?changedSince=${day(-1)}`]) expect((await read(key, `inland/ships${q}`).expect(200)).text).not.toMatch(/secret/i);
    });

    it('tells valid, expired, withdrawn and left ships apart', async () => {
      expect(await find('Cert Good')).toMatchObject({ status: 'valid', certificateNumber: 'C-1', level: 'Gold', platinum: ['Operations'], certificateHolder: 'Holder B.V.', validUntil: day(400) });
      expect(await find('Cert Extended')).toMatchObject({ status: 'valid', validUntil: day(60) });
      for (const name of ['Cert Old', 'Cert Gone', 'Cert Left', 'Cert Future', 'Cert None']) expect(await find(name)).toBeUndefined();
      expect(await find('Cert Old', '&status=expired')).toMatchObject({ status: 'expired' });
      expect(await find('Cert Gone', '&status=withdrawn')).toMatchObject({ status: 'withdrawn', withdrawnOn: expect.stringMatching(/^\d{4}-/) });
      expect(await find('Cert Left', '&status=left')).toMatchObject({ status: 'left' });
    });

    it('tells what changed since a day, with what was lost', async () => {
      expect(await find('Cert Gone', `&changedSince=${day(-2)}`)).toMatchObject({ status: 'withdrawn' });
      expect(await find('Cert Good', `&changedSince=${day(-2)}`)).toBeUndefined();
      expect(await find('Cert Old', `&changedSince=${day(-2)}`)).toBeUndefined();
      expect(await find('Cert Old', `&changedSince=${day(-15)}`)).toMatchObject({ status: 'expired' });
      await read(key, 'inland/ships?changedSince=yesterday').expect(400);
      await read(key, 'inland/ships?color=red').expect(400);
    });

    it('finds one ship by its number, and gives the list in pages', async () => {
      const { number } = (await find('Cert Good')) as unknown as { number: string };
      expect((await read(key, `inland/ships/${number}`).expect(200)).body.ship).toMatchObject({ name: 'Cert Good', status: 'valid' });
      await read(key, `sea/ships/${number}`).expect(404);
      await read(key, 'inland/ships/07000001').expect(404);
      const one = (await read(key, 'inland/ships?limit=1').expect(200)).body, two = (await read(key, 'inland/ships?limit=1&page=2').expect(200)).body;
      expect(one.pages).toBe(one.total);
      expect(one.ships[0].number).not.toBe(two.ships[0].number);
    });
  });

  describe('CO2', () => {
    let key = '';
    const co2 = async (q: string | number = YEAR) => (await read(key, `inland/co2?period=${q}`).expect(200));
    const names = async () => ((await co2()).body.ships as { name: string }[]).map((s) => s.name);
    beforeAll(async () => { key = (await add({ name: 'Port of Carbon', apis: ['co2'] })).key; });

    it('gives a vessel only when its client shares it', async () => {
      const co = (await company('inland', 'Open B.V.')).id;
      const open = await ship(co, 'Open Ship', 'shared', 'Va', 2);
      await trip(open.id, co, { loaded: false, tons: null, litres: 500, co2Kg: 1234, warnings: ['low-use'] });
      await trip(open.id, co, { draft: true, key: null });
      await ship(co, 'SECRET Silent', null);
      await ship(co, 'SECRET Closed', 'not-shared');
      await ship(co, 'SECRET Hidden', 'anonymous');
      const r = await co2();
      expect(r.text).not.toMatch(/secret/i);
      expect(r.body.ships).toEqual([{
        number: open.ref, name: 'Open Ship', cemtClass: 'Va', compliant: true, compliantUntil: day(115), trips: 3, litres: 2500, km: 600, co2Kg: 6170,
        gramsPerUnitKm: 7.71, unit: 'tonne-km', tripsToCheck: 1,
      }]);
      // One hidden vessel is never enough for an anonymous figure, and the port hears that something is missing.
      expect(r.body.anonymous).toEqual({ groups: [], withheld: true });
      expect((await co2(`${YEAR}-Q1`)).body).toMatchObject({ ships: [{ trips: 3 }], anonymous: null });
      expect((await co2(`${YEAR}-Q3`)).body).toMatchObject({ ships: [{ trips: 0, co2Kg: 0, gramsPerUnitKm: null }], anonymous: null });
      expect((await co2(YEAR + 1)).body.anonymous).toBeNull();
      for (const bad of ['', '?period=26', '?period=2026-Q5']) await read(key, `inland/co2${bad}`).expect(400);
      await read(key, `inland/co2?period=${YEAR + 2}`).expect(400);
    });

    it('gives anonymous totals only for enough vessels of enough companies', async () => {
      const [x, y, z] = await Promise.all(['Anon X', 'Anon Y', 'Anon Z'].map(async (c) => (await company('inland', c)).id)) as [string, string, string];
      for (let i = 0; i < CO2_ANONYMOUS_MIN.ships; i++) await ship(x, `SECRET One Company ${i}`, 'anonymous', 'III');
      expect((await co2()).body.anonymous).toEqual({ groups: [], withheld: true });
      for (let i = 0; i < CO2_ANONYMOUS_MIN.ships; i++) await ship([x, y, z][i % 3]!, `SECRET Many ${i}`, 'anonymous', 'IV');
      const r = await co2();
      expect(r.text).not.toMatch(/secret|anon [xyz]/i);
      expect(r.body.anonymous.groups).toEqual([{ cemtClass: 'IV', ships: 5, trips: 5, litres: 5000, km: 1000, co2Kg: 12340, gramsPerUnitKm: 6.17, unit: 'tonne-km' }]);
      // The classes that are too small are put together once that is enough.
      await ship(y, 'SECRET Small Y', 'anonymous', 'II'); await ship(z, 'SECRET Small Z', 'anonymous', null);
      expect((await co2()).body.anonymous).toMatchObject({ groups: [{ cemtClass: 'IV', ships: 5 }, { cemtClass: 'other', ships: 8 }], withheld: false });
    });

    it('follows the newest choice, from the portal, the staff or the application form', async () => {
      const co = await a.t.prisma.company.findFirstOrThrow({ where: { name: 'Client Barging' } }), v = await a.t.prisma.vessel.findFirstOrThrow({ where: { ref: '07000001' } });
      const settings = (sharing?: string) => http().put(`/v1/portal/inland/co2-registration/ships/${v.id}`).set(as(client)).send({ reminderDays: 30, ...(sharing ? { sharing } : {}) });
      const mine = (r: { body: { ships: { vesselId: string; sharing: unknown }[] } }) => r.body.ships.find((s) => s.vesselId === v.id)!.sharing;
      await settings('everyone').expect(400);
      expect(mine(await settings().expect(200))).toBeNull();
      expect(await names()).not.toContain('Client Ship');
      const form = (value: string, at: string) => a.t.prisma.application.create({ data: { scheme: 'inland', ref: `APP-T-${++n}`, companyId: co.id, vesselId: v.id, programme: 'cargo', answers: { co2: value }, form: [], submittedAt: new Date(at) } });
      await form('shared', '2026-01-05T10:00:00Z');
      await form('not-yet', '2026-02-05T10:00:00Z');
      expect(await names()).toContain('Client Ship');
      expect(mine(await settings('not-shared').expect(200))).toMatchObject({ value: 'not-shared', by: 'Clara Client' });
      expect(await names()).not.toContain('Client Ship');
      // Saving other settings leaves the choice alone.
      expect(mine(await settings().expect(200))).toMatchObject({ value: 'not-shared' });
      await http().put(`/v1/vessels/${v.id}/co2-registration`).set(as(admin)).send({ sharing: 'shared' }).expect(200);
      expect(await names()).toContain('Client Ship');
      const log = await a.t.prisma.auditLog.findMany({ where: { entityId: v.id, action: { in: ['portal.co2-ship', 'co2.ship'] } }, select: { after: true } });
      expect(JSON.stringify(log)).toContain('not-shared');
      // A new owner decides for themselves.
      const buyer = await company('inland', 'Buyer B.V.');
      await a.t.prisma.vessel.update({ where: { id: v.id }, data: { companyId: buyer.id } });
      expect(await names()).not.toContain('Client Ship');
    });

    it('gives Seagoing labels only once they are published with consent', async () => {
      const p = a.t.prisma, ships = await p.vessel.findMany({ where: { scheme: 'sea', active: true }, take: 4, orderBy: { name: 'asc' } });
      const other = await company('sea', 'Former Owner');
      const base = { scheme: 'sea' as const, year: 2026, label: 'CO2 Level 1', dogo: 123.5, updatedOn: new Date(), updatedBy: 'X', note: 'SECRET' };
      const published = { consent: 'Yes', publishedOn: new Date('2026-07-01') };
      await p.ghgRecord.deleteMany({ where: { year: 2026 } });
      await p.ghgRecord.create({ data: { ...base, ...published, vesselId: ships[0]!.id, companyId: ships[0]!.companyId } });
      await p.ghgRecord.create({ data: { ...base, vesselId: ships[1]!.id, consent: 'Yes' } });
      await p.ghgRecord.create({ data: { ...base, ...published, consent: 'No', vesselId: ships[2]!.id } });
      await p.ghgRecord.create({ data: { ...base, ...published, vesselId: ships[3]!.id, companyId: other.id } });
      const r = await read(key, 'sea/co2?period=2026').expect(200);
      expect(r.body).toEqual({ scheme: 'sea', generatedAt: expect.any(String), period: '2026', ships: [{ number: ships[0]!.ref, name: ships[0]!.name, label: 'CO2 Level 1', publishedOn: '2026-07-01' }] });
      await read(key, 'sea/co2?period=2026-Q1').expect(400);
    });
  });
});
