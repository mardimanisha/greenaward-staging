import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { addDays } from '@gaf/checklist-schema';
import { importCo2Trips } from '../src/database/import-co2';
import { MAIL_TRANSPORT, type MailMessage } from '../src/mail/mail.types';
import { Co2RegistrationService, co2Today } from '../src/modules/co2/co2-registration.service';
import { Co2ReminderJob } from '../src/modules/co2/co2-reminder.job';
import { createTestApp, newUserId, type TestApp } from './support/app';

const ANNA = newUserId(), LIMITED = newUserId(), RIVAL = newUserId(), OFFICER = newUserId(), VIEWER = newUserId(), SEA = newUserId();
const today = co2Today(), ago = (n: number) => addDays(today, -n), date = (s: string) => new Date(`${s}T00:00:00Z`);

describe('Inland CO2 registration', { timeout: 90_000 }, () => {
  let a: TestApp;
  const id: Record<string, string> = {}, mails: MailMessage[] = [];
  let mailDown = false;
  const call = async (who: string, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => {
    const r = request(a.app.getHttpServer())[method](`/v1${path}`).set('Authorization', `Bearer ${await a.token(who)}`);
    return body ? r.send(body) : r;
  };
  const P = '/portal/inland/co2-registration';
  const trip = (over: object = {}) => ({ vesselId: id.one, loaded: true, departedAt: `${ago(5)}T08:00`, arrivedAt: `${ago(4)}T12:00`, origin: 'Rotterdam', destination: 'Duisburg', fuelStart: 9000, bunkered: 2000, fuelEnd: 8500, km: 220, fuel: 'DIESEL_B0_BLEND', tons: 2400, ...over });
  const ship = async (name: string, ref: string, companyId: string, active = true) => (await a.t.prisma.vessel.create({ data: { scheme: 'inland', name, ref, active, companyId, shipTypeId: id.type! } })).id;
  const row = async (vesselId: string) => (await call(OFFICER, 'get', '/inland/co2-registration')).body.ships.find((s: { vesselId: string }) => s.vesselId === vesselId);

  beforeAll(async () => {
    a = await createTestApp({ overrides: [{ provide: MAIL_TRANSPORT, useValue: { send: async (m: MailMessage) => { if (mailDown) throw new Error('down'); mails.push(m); } } }] });
    const p = a.t.prisma;
    await a.addStaff({ userId: OFFICER, name: 'Iris Officer', roles: ['cert-officer'], schemes: ['inland'] });
    await a.addStaff({ userId: VIEWER, name: 'Vic Viewer', roles: ['viewer'], schemes: ['inland'] });
    await a.addStaff({ userId: SEA, name: 'Sam Sea', roles: ['cert-officer'], schemes: ['sea'] });
    id.type = (await p.shipType.findFirstOrThrow({ where: { scheme: 'inland', code: { not: 'terminal' } } })).id;
    id.own = (await p.company.create({ data: { scheme: 'inland', name: 'Own Barges' } })).id;
    id.other = (await p.company.create({ data: { scheme: 'inland', name: 'Rival Barges' } })).id;
    id.one = await ship('Own One', '02300001', id.own);
    id.two = await ship('Own Two', '02300002', id.own);
    id.rival = await ship('Secret Barge', '02300003', id.other);
    id.gone = await ship('Left Programme', '02300004', id.own, false);
    await p.clientContact.create({ data: { scheme: 'inland', companyId: id.own, name: 'Anna', email: 'anna@own.example', access: 'Active', userId: ANNA, main: true } });
    await p.clientContact.create({ data: { scheme: 'inland', companyId: id.own, name: 'Lim', email: 'lim@own.example', access: 'Active', userId: LIMITED, allVessels: false, vessels: { create: { vesselId: id.two } } } });
    await p.clientContact.create({ data: { scheme: 'inland', companyId: id.other, name: 'Riv', email: 'riv@rival.example', access: 'Active', userId: RIVAL, main: true } });
  }, 150_000);
  afterAll(() => a?.close());

  it('registers a trip, works out the CO2 on the server and signs the vessel up', async () => {
    const r = await call(ANNA, 'post', `${P}/trips`, trip());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ litres: 2500, factor: 2.652, co2Kg: 6630, warnings: [], draft: false, registeredOn: today, departedAt: `${ago(5)}T08:00` });
    id.trip = r.body.id;
    expect((await call(ANNA, 'post', `${P}/trips`, trip({ origin: ' rotterdam' }))).status).toBe(409);
    const o = (await call(ANNA, 'get', P)).body;
    expect(o.compliantDays).toBe(120);
    expect(o.ships.map((s: { name: string }) => s.name)).toEqual(['Own One', 'Own Two']); // not the inactive one, not the rival's
    expect(o.ships[0]).toMatchObject({ signedUpOn: today, lastRegisteredOn: today, trips: 1, co2Kg: 6630 });
    expect(o.ships[1]).toMatchObject({ signedUpOn: null, trips: 0 });
  });

  it('refuses wrong trips with the reasons, but keeps an unfinished one', async () => {
    const bad = await call(ANNA, 'post', `${P}/trips`, trip({ fuelEnd: 20000, destination: '' }));
    expect(bad.status).toBe(400);
    expect(bad.body.message.join(' ')).toMatch(/port of arrival.*below zero/);
    expect((await call(ANNA, 'post', `${P}/trips`, trip({ km: -5 }))).status).toBe(400);
    expect((await call(ANNA, 'post', `${P}/trips`, trip({ fuel: 'COAL' }))).status).toBe(400);
    const d = await call(ANNA, 'post', `${P}/trips`, { vesselId: id.two, draft: true, origin: 'Mainz' });
    expect(d.status).toBe(201);
    expect((await row(id.two!))).toMatchObject({ trips: 0, lastRegisteredOn: null });
    const year = Number(today.slice(0, 4));
    expect((await call(ANNA, 'get', `${P}/trips?vesselId=${id.two}&year=${year}`)).body).toMatchObject([{ draft: true, origin: 'Mainz' }]);
    expect((await call(ANNA, 'get', `${P}/trips?vesselId=${id.one}`)).body).toMatchObject([{ id: id.trip }]);
    expect((await call(ANNA, 'get', `${P}/trips?vesselId=${id.one}&year=2019`)).body).toEqual([]);
    const done = await call(ANNA, 'put', `${P}/trips/${d.body.id}`, trip({ vesselId: id.two, origin: 'Mainz' }));
    expect(done.body).toMatchObject({ draft: false, co2Kg: 6630 });
    expect((await call(ANNA, 'put', `${P}/trips/${d.body.id}`, trip({ vesselId: id.two, draft: true }))).status).toBe(400);
    expect((await call(ANNA, 'delete', `${P}/trips/${d.body.id}`)).status).toBe(204);
  });

  it('keeps companies and vessels apart', async () => {
    expect((await call(RIVAL, 'get', `${P}/trips?vesselId=${id.one}&year=2026`)).status).toBe(404);
    expect((await call(RIVAL, 'post', `${P}/trips`, trip())).status).toBe(404);
    expect((await call(RIVAL, 'put', `${P}/trips/${id.trip}`, trip())).status).toBe(404);
    expect((await call(RIVAL, 'delete', `${P}/trips/${id.trip}`)).status).toBe(404);
    expect((await call(LIMITED, 'post', `${P}/trips`, trip())).status).toBe(403);
    expect((await call(LIMITED, 'delete', `${P}/trips/${id.trip}`)).status).toBe(403);
    expect((await call(LIMITED, 'get', P)).body.ships.map((s: { name: string }) => s.name)).toEqual(['Own Two']);
    expect((await call(ANNA, 'post', `${P}/trips`, trip({ vesselId: id.gone }))).status).toBe(404);
    expect((await call(ANNA, 'get', '/inland/co2-registration')).status).toBe(403);
    expect((await call(SEA, 'get', '/inland/co2-registration')).status).toBe(403);
    expect((await call(SEA, 'post', `/co2-trips/${id.trip}/checked`)).status).toBeGreaterThanOrEqual(403);
    expect((await call(VIEWER, 'get', '/inland/co2-registration')).status).toBe(200);
    expect((await call(VIEWER, 'post', `/vessels/${id.one}/co2-registration/remind`)).status).toBe(403);
  });

  it('hides the trips of the company that had the vessel before', async () => {
    await a.t.prisma.vessel.update({ where: { id: id.one }, data: { companyId: id.other } });
    const y = ago(5).slice(0, 4);
    expect((await call(RIVAL, 'get', `${P}/trips?vesselId=${id.one}&year=${y}`)).body).toEqual([]);
    expect((await call(RIVAL, 'get', P)).body.ships.find((s: { vesselId: string }) => s.vesselId === id.one)).toMatchObject({ trips: 0, co2Kg: 0 });
    await a.t.prisma.vessel.update({ where: { id: id.one }, data: { companyId: id.own } });
  });

  it('imports the good lines once and names the others', async () => {
    const { vesselId: _v, ...t } = trip({ origin: 'Basel' });
    const rows = [{ line: 2, ...t }, { line: 3, ...t }, { line: 4, ...t, km: 1 }, { line: 5, ...t, fuel: undefined }];
    const r = await call(ANNA, 'post', `${P}/import`, { vesselId: id.one, rows });
    expect(r.body).toEqual({ added: 2, duplicates: 1, refused: [{ line: 5, errors: ['Choose the fuel.'] }] });
    expect((await call(ANNA, 'post', `${P}/import`, { vesselId: id.one, rows })).body).toMatchObject({ added: 0, duplicates: 3 });
    expect((await call(RIVAL, 'post', `${P}/import`, { vesselId: id.one, rows })).status).toBe(404);
  });

  it('shows the staff the trips that stand out until someone checks them', async () => {
    const list = (await call(OFFICER, 'get', '/inland/co2-registration/trips')).body;
    expect(list).toMatchObject({ total: 1, trips: [{ km: 1, warnings: ['high-use'] }] });
    expect((await row(id.one!)).toCheck).toBe(1);
    const ok = await call(OFFICER, 'post', `/co2-trips/${list.trips[0].id}/checked`);
    expect(ok.body).toMatchObject({ checkedOn: today, checkedBy: 'Iris Officer' });
    expect((await row(id.one!)).toCheck).toBe(0);
    // A change by the client puts it back.
    await call(ANNA, 'put', `${P}/trips/${list.trips[0].id}`, trip({ origin: 'Basel', km: 2 }));
    expect((await row(id.one!)).toCheck).toBe(1);
  });

  it('reminds once per interval, says when the vessel lapsed, and takes the day back when no email went out', async () => {
    const p = a.t.prisma;
    await p.co2Trip.deleteMany({ where: { vesselId: id.two } });
    await call(OFFICER, 'put', `/vessels/${id.two}/co2-registration`, { signedUpOn: ago(200) });
    mailDown = true;
    expect((await call(OFFICER, 'post', `/vessels/${id.two}/co2-registration/remind`)).status).toBe(400);
    mailDown = false;
    expect((await row(id.two!)).remindedOn).toBeNull();
    const r = await call(OFFICER, 'post', `/vessels/${id.two}/co2-registration/remind`);
    expect(r.body).toMatchObject({ remindedOn: today, emailedTo: ['anna@own.example'] });
    expect(mails.at(-1)!.text).toMatch(/No trips of Own Two \(ENI 02300002\).*not been compliant.*\/inland\/co2\//s);
    expect((await call(OFFICER, 'post', `/vessels/${id.two}/co2-registration/remind`)).status).toBe(409);
    expect((await call(OFFICER, 'put', `/vessels/${id.two}/co2-registration`, { signedUpOn: addDays(today, 3) })).status).toBe(400);
  });

  it('sends nothing by itself until Green Award switches it on, and then once a day', async () => {
    const p = a.t.prisma, job = a.app.get(Co2ReminderJob), morning = new Date(`${today}T10:00:00Z`);
    await p.co2Ship.create({ data: { vesselId: id.rival!, signedUpOn: date(ago(31)) } });
    const before = mails.length;
    expect(await job.run(morning)).toBeNull();
    expect((await call(OFFICER, 'put', '/inland/co2-registration/settings', { compliantDays: 90, autoReminders: true })).body).toEqual({ compliantDays: 90, autoReminders: true });
    expect(await job.run(new Date(`${today}T02:00:00Z`))).toBeNull(); // at night
    expect(await job.run(morning)).toEqual({ sent: 1, failed: [] }); // Own One is up to date, Own Two was reminded today
    expect(await job.run(morning)).toBeNull();
    expect(mails.slice(before).map((m) => m.to)).toEqual([['riv@rival.example']]);
    // Two at the same moment: one email.
    await p.co2Ship.update({ where: { vesselId: id.rival }, data: { remindedOn: null } });
    const svc = a.app.get(Co2RegistrationService);
    const both = await Promise.all([svc.remindDue(null), svc.remindDue(null)]);
    expect(mails.length - before).toBe(2);
    expect(both.reduce((n, r) => n + r.sent, 0)).toBe(1);
    expect(both.flatMap((r) => r.failed)).toEqual([]);
  });

  it('brings in the old portal by ENI number, and repeats safely', async () => {
    const head = 'id,tripType,departure,arrival,origin,destination,litersAtStart,litersBunkered,litersAtEnd,litersUsed,kilometers,fuelType,ship,shipName,transportedTons,transportedPassengers,customer,createdDate,updatedDate';
    const line = (n: number, eni: string, when = `${ago(50)}T08:00:00Z`) => `${n},LOADED,${when},${ago(49)}T08:00:00Z,Antwerpen,Gent,,,,400,60,HVO_7,${eni},X,900,,,${ago(40)}T09:00:00Z,`;
    const file = strToU8([head, line(1, '02300003'), line(2, '2300003'), line(3, '02300003', ''), line(4, '09999999')].join('\n'));
    const p = a.t.prisma, count = () => p.co2Trip.count({ where: { vesselId: id.rival } });
    const dry = await importCo2Trips(p, file, { today, dryRun: true });
    expect(dry).toMatchObject({ read: 4, added: 2, refused: { 'Enter a valid departure date.': 1 }, unknown: { '09999999': 1 } });
    expect(await count()).toBe(0);
    expect(await importCo2Trips(p, file, { today })).toMatchObject({ added: 1, already: 1 }); // the same trip under two numbers
    expect(await importCo2Trips(p, file, { today })).toMatchObject({ added: 0, already: 2 });
    expect(await row(id.rival!)).toMatchObject({ lastRegisteredOn: ago(40), trips: 1 });
  });

  it('is Inland only', async () => expect((await call(SEA, 'get', '/sea/co2-registration')).status).toBe(404));
});
