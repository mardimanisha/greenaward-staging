import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAIL_TRANSPORT, type MailMessage } from '../src/mail/mail.types';
import { createTestApp, newUserId, type TestApp } from './support/app';

const RESEARCH = newUserId(), BUSINESS = newUserId(), ANNA = newUserId(), LIMITED = newUserId(), RIVAL = newUserId(), BARGE = newUserId();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Amsterdam' }), YEAR = Number(today.slice(0, 4));
// Invented figures.
const data = { engine: 'Dual fuel LNG', fuels: { dogo: 1200.5, lng: 4300 }, method: 'Flow meters', verifier: 'DNV', from: `${YEAR - 1}-01-01`, to: `${YEAR - 1}-12-31`, methane: 'Yes' };

describe('GHG labels with the client', { timeout: 90_000 }, () => {
  let a: TestApp, mailDown = false;
  const id: Record<string, string> = {}, mails: MailMessage[] = [];
  const call = async (who: string, method: 'get' | 'post', path: string, body?: object) => {
    const r = request(a.app.getHttpServer())[method](`/v1${path}`).set('Authorization', `Bearer ${await a.token(who)}`);
    return body ? r.send(body) : r;
  };
  const mine = async (ship: string, who = ANNA, year = YEAR) => (await call(who, 'get', '/portal/sea/ghg')).body.ships.find((s: { vesselId: string }) => s.vesselId === id[ship])?.years.find((y: { year: number }) => y.year === year);
  const send = (ship: string, body: object, who = ANNA) => call(who, 'post', `/portal/sea/ghg/${id[ship]}/data`, body);
  const answer = (ship: string, body: object, who = ANNA) => call(who, 'post', `/portal/sea/ghg/${id[ship]}/${YEAR}/answer`, body);
  const act = (ship: string, body: object, who = RESEARCH) => call(who, 'post', `/vessels/${id[ship]}/ghg/${YEAR}`, body);
  const row = async (ship: string) => (await call(RESEARCH, 'get', '/sea/ghg')).body.records.find((r: { vesselId: string; year: number }) => r.vesselId === id[ship] && r.year === YEAR);

  beforeAll(async () => {
    a = await createTestApp({ overrides: [{ provide: MAIL_TRANSPORT, useValue: { send: async (m: MailMessage) => { if (mailDown) throw new Error('down'); mails.push(m); } } }] });
    const p = a.t.prisma;
    await a.addStaff({ userId: RESEARCH, name: 'Iris de Wit', roles: ['research'], schemes: ['sea'] });
    await a.addStaff({ userId: BUSINESS, name: 'Bo Vos', roles: ['business'], schemes: ['sea'] });
    const type = (await p.shipType.findFirstOrThrow({ where: { scheme: 'sea' } })).id;
    for (const [k, name] of [['own', 'Own Gas'], ['other', 'Rival Gas'], ['silent', 'Silent Lines']] as const) id[k] = (await p.company.create({ data: { scheme: 'sea', name } })).id;
    id.barge = (await p.company.create({ data: { scheme: 'inland', name: 'Barge Co' } })).id;
    const ship = async (k: string, ref: string, companyId: string, certified = true) => {
      id[k] = (await p.vessel.create({ data: { scheme: 'sea', name: `MV ${k}`, ref, companyId, shipTypeId: type } })).id;
      if (certified) id[`${k}Cert`] = (await p.certificate.create({ data: { scheme: 'sea', number: `GA-${k}`, scope: 'ship', companyId, vesselId: id[k], issuedOn: new Date(`${YEAR - 1}-01-01`), expiresOn: new Date(`${YEAR + 2}-01-01`) } })).id;
    };
    await ship('one', '9700001', id.own!); await ship('two', '9700002', id.own!); await ship('new', '9700003', id.own!, false);
    await ship('rival', '9700004', id.other!); await ship('quiet', '9700005', id.silent!);
    const contact = (companyId: string, name: string, userId: string, over: object = {}) => p.clientContact.create({ data: { scheme: 'sea', companyId, name, email: `${name.toLowerCase()}@client.example`, access: 'Active', userId, main: true, ...over } });
    await contact(id.own!, 'Anna', ANNA); await contact(id.own!, 'Lim', LIMITED, { main: false, allVessels: false, vessels: { create: { vesselId: id.two } } });
    await contact(id.other!, 'Riv', RIVAL); await contact(id.barge!, 'Bart', BARGE, { scheme: 'inland' });
  }, 150_000);
  afterAll(() => a?.close());

  it('shows a client only its own certified ships', async () => {
    const { body } = await call(ANNA, 'get', '/portal/sea/ghg');
    expect(body.year).toBe(YEAR);
    expect(body.ships.map((s: { name: string }) => s.name)).toEqual(['MV one', 'MV two']);
    expect(body.ships[0].years).toEqual([{ vesselId: id.one, year: YEAR, version: 0, state: 'open', maySend: true, mayAnswer: false }]);
    expect((await call(LIMITED, 'get', '/portal/sea/ghg')).body.ships).toHaveLength(1);
    expect((await call(BARGE, 'get', '/portal/inland/ghg')).status).toBe(404);
  });

  it('asks the companies for the data in one email each, and says who could not be reached', async () => {
    const ask = (who: string, ships: string[]) => call(who, 'post', '/sea/ghg/requests', { vesselIds: ships.map((s) => id[s]) });
    expect((await ask(BUSINESS, ['one'])).status).toBe(403);
    const r = await ask(RESEARCH, ['one', 'two', 'quiet']);
    expect(r.body).toMatchObject({ sent: 1, failed: ['Silent Lines'] });
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ kind: 'ghg.request', to: ['anna@client.example'], scheme: 'sea' });
    expect(mails[0]!.text).toMatch(/MV one[\s\S]*MV two/);
    expect(mails[0]!.text).toContain('/sea/co2/');
    expect(await row('one')).toMatchObject({ requestedOn: today, version: 1, companyId: id.own });
    expect(await row('quiet')).toBeUndefined(); // nothing was sent, so nothing is recorded
    expect((await mine('one')).requestedOn).toBe(today);
  });

  it('refuses incomplete data, other people’s ships and ships without a certificate', async () => {
    const bad = await send('one', { version: 1, data: { engine: 'Dual fuel LNG', fuels: { lng: 10 } } });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body.message)).toMatch(/period.*measured.*class society/);
    expect((await send('one', { version: 1, data: { ...data, fuels: { lng: -1 } } })).status).toBe(400);
    expect((await send('one', { version: 0, data })).status).toBe(409);
    expect((await send('rival', { version: 0, data })).status).toBe(404);
    expect((await send('new', { version: 0, data })).status).toBe(400);
    expect((await send('one', { version: 1, data }, LIMITED)).status).toBeGreaterThanOrEqual(403);
    expect(await row('one')).toMatchObject({ version: 1 });
  });

  it('puts what the client sends in the record the staff assess', async () => {
    const r = await send('one', { version: 1, data });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'checking', data, sentBy: 'Anna', sentOn: today, maySend: true });
    expect(await row('one')).toMatchObject({ ...data, sent: data, receivedOn: today, sentBy: 'Anna', version: 2 });
    // The staff correct a figure: the client still sees what was sent.
    await act('one', { kind: 'data', version: 2, data: { ...data, fuels: { dogo: 1300, lng: 4300 } } });
    await act('one', { kind: 'note', version: 3, note: 'Checked with the class' });
    expect((await mine('one')).data).toEqual(data);
    expect(JSON.stringify(await mine('one'))).not.toMatch(/Checked|1300/);
  });

  it('keeps the label from the client until Green Award tells them', async () => {
    expect((await act('one', { kind: 'assess', version: 4, label: 'CO2 Level 2; CH4' })).status).toBe(201);
    expect(await mine('one')).toMatchObject({ state: 'checking', maySend: false, mayAnswer: false });
    const onCert = async () => (await call(ANNA, 'get', '/portal/sea')).body.certificates.find((c: { vesselId: string }) => c.vesselId === id.one).ghgLabel;
    expect(await onCert()).toBeNull();
    expect((await send('one', { version: 5, data })).status).toBe(409);
    expect((await answer('one', { version: 5, answer: 'Yes' })).status).toBe(409);

    mailDown = true;
    const failed = await act('one', { kind: 'inform', on: today, email: true, version: 5 });
    mailDown = false;
    expect(failed.status).toBe(400);
    expect(await row('one')).toMatchObject({ version: 5 });
    expect((await row('one')).informedOn).toBeUndefined();

    const ok = await act('one', { kind: 'inform', on: today, email: true, version: 5 });
    expect(ok.body).toMatchObject({ record: { informedOn: today, version: 6 }, emailedTo: ['anna@client.example'] });
    expect(mails.at(-1)!.subject).toBe(`GHG label ${YEAR} for MV one: CO2 Level 2 and CH4`);
    expect(mails.at(-1)!.text).toContain('May we publish this label?');
    expect(await mine('one')).toMatchObject({ state: 'consent', label: 'CO2 Level 2; CH4', mayAnswer: true });
    expect(await onCert()).toBe('CO2 Level 2; CH4');
  });

  it('takes the answer of the client, until the label is published', async () => {
    await act('one', { kind: 'askConsent', on: today, email: true, version: 6 });
    expect(mails.at(-1)!.kind).toBe('ghg.consent');
    expect((await answer('one', { version: 7, answer: 'Maybe' })).status).toBe(400);
    expect((await answer('one', { version: 7, answer: 'Yes' }, RIVAL)).status).toBe(404);
    expect((await answer('one', { version: 7, answer: 'No' })).body.state).toBe('internal');
    expect((await act('one', { kind: 'publish', on: today, version: 8 })).status).toBe(400);
    expect((await answer('one', { version: 8, answer: 'Yes' })).body.state).toBe('agreed');
    expect(await row('one')).toMatchObject({ consent: 'Yes', consentBy: 'Anna', consentOn: today });
    expect((await act('one', { kind: 'publish', on: today, version: 9 })).status).toBe(201);
    expect((await mine('one')).state).toBe('published');
    expect((await answer('one', { version: 10, answer: 'No' })).status).toBe(409);
    expect(await a.t.prisma.auditLog.count({ where: { entityId: id.one, action: { startsWith: 'portal.ghg.' } } })).toBe(3);
  });

  it('does not show a new owner what the old owner sent', async () => {
    await a.t.prisma.vessel.update({ where: { id: id.one }, data: { companyId: id.other } });
    const seen = (await call(RIVAL, 'get', '/portal/sea/ghg')).body.ships.find((s: { vesselId: string }) => s.vesselId === id.one);
    expect(seen.years).toEqual([{ vesselId: id.one, year: YEAR, version: 10, state: 'previous', maySend: false, mayAnswer: false }]);
    expect((await call(ANNA, 'get', '/portal/sea/ghg')).body.ships).toHaveLength(1);
  });

  it('only emails at the steps that have an email', async () => {
    expect((await act('two', { kind: 'refuse', on: today, email: true, version: 1 })).status).toBe(400);
    expect((await act('quiet', { kind: 'request', on: today, email: true, version: 0 })).body.message).toContain('no email address');
    expect((await act('two', { kind: 'send', version: 1, data })).status).toBe(400); // only for the client
  });
});
