import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Authenticators } from '../src/auth/authenticators';
import type { LogTransport } from '../src/mail/log.transport';
import { MAIL_TRANSPORT } from '../src/mail/mail.types';
import { createTestApp, newUserId, type TestApp } from './support/app';

const OFFICER = newUserId(), SURVEYOR = newUserId(), INLAND = newUserId(), BUSINESS = newUserId(), CLIENT = newUserId(), ASKER = newUserId(), STRANGER = newUserId();
const plus = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

describe('what clients do in the portal reaches the staff', { timeout: 90_000 }, () => {
  const reset: string[] = [];
  let a: TestApp, mail: LogTransport, companyId: string, contactId: string, vesselId: string;
  const http = () => request(a.app.getHttpServer());
  const as = async (u: string, claims = {}) => `Bearer ${await a.token(u, claims)}`;
  const EVA = { email: 'eva@lines-test.example' };
  const access = async (id: string, action: string, who = OFFICER) => http().post(`/v1/company-contacts/${id}/access`).set('Authorization', await as(who)).send({ action });
  const signIn = async (u: string, claims: object, body?: object) => { const r = http().post('/v1/portal/sign-in').set('Authorization', await as(u, claims)); return body ? r.send(body) : r; };
  const row = (id: string) => a.t.prisma.clientContact.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    a = await createTestApp({ overrides: [{ provide: Authenticators, useValue: { reset: async (u: string) => { reset.push(u); return 1; }, invite: async () => false } }] });
    mail = a.app.get(MAIL_TRANSPORT);
    await a.addStaff({ userId: OFFICER, name: 'Daan Smit', roles: ['cert-officer'], schemes: ['sea'] });
    await a.addStaff({ userId: SURVEYOR, name: 'Rahul Menon', roles: ['surveyor'], schemes: ['sea'] });
    await a.addStaff({ userId: BUSINESS, name: 'Bo Vos', roles: ['business'], schemes: ['sea', 'inland'] });
    await a.addStaff({ userId: INLAND, name: 'Femke de Graaf', roles: ['cert-officer'], schemes: ['inland'] });
    const p = a.t.prisma;
    const company = await p.company.create({ data: { scheme: 'sea', name: 'Lines Test Shipping' } });
    companyId = company.id;
    contactId = (await p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Eva Kral', email: EVA.email, main: true } })).id;
    const type = await p.shipType.findFirstOrThrow({ where: { scheme: 'sea' } });
    vesselId = (await p.vessel.create({ data: { scheme: 'sea', name: 'Test Star', ref: '9234563', shipTypeId: type.id, companyId } })).id;
  }, 120_000);
  afterAll(() => a?.close());

  it('invites a contact by email; only who opens the link gets in', async () => {
    expect((await access(contactId, 'invite', SURVEYOR)).status).toBe(403);
    expect((await access(contactId, 'invite', INLAND)).status).toBe(404);
    expect((await access(contactId, 'approve')).status).toBe(409);
    expect((await access(contactId, 'open')).status).toBe(400);
    const res = await access(contactId, 'invite');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ access: 'Invited', emailedTo: [EVA.email] });
    expect(JSON.stringify(res.body)).not.toContain((await row(contactId)).inviteToken); // staff cannot use it for the client
    const token = (await row(contactId)).inviteToken!;
    expect(mail.sent.at(-1)).toMatchObject({ kind: 'client.invite', to: [EVA.email] });
    expect(mail.sent.at(-1)!.text).toContain(`/invite/?token=${token}`);
    expect((await http().get(`/v1/portal/invites/${token}`).expect(200)).body).toEqual({ name: 'Eva Kral', email: EVA.email, scheme: 'sea', company: 'Lines Test Shipping' });

    // Someone who made an account with that address without the email, then the same with a made-up token.
    for (const body of [undefined, { inviteToken: newUserId() }]) {
      const no = await signIn(STRANGER, EVA, body);
      expect(no.status).toBe(200);
      expect(no.body.workspaces).toEqual([]);
      expect(no.body.problems[0].message).toMatch(/invitation email/);
    }
    // The link itself does not help another address.
    expect((await signIn(STRANGER, { email: 'x@else.example' }, { inviteToken: token })).body.workspaces).toEqual([]);
    expect((await row(contactId)).access).toBe('Invited');

    // Sending it again makes the earlier link useless.
    expect((await access(contactId, 'invite')).status).toBe(200);
    await http().get(`/v1/portal/invites/${token}`).expect(404);
    const fresh = (await row(contactId)).inviteToken!;
    const ok = await signIn(CLIENT, { ...EVA, user_metadata: { audience: 'client', invite_token: fresh } });
    expect(ok.body.workspaces).toMatchObject([{ scheme: 'sea', company: { name: 'Lines Test Shipping' } }]);
    expect(await row(contactId)).toMatchObject({ access: 'Active', userId: CLIENT, inviteToken: null });
    await http().get(`/v1/portal/invites/${fresh}`).expect(404);
    expect((await access(contactId, 'invite')).status).toBe(409);
  });

  it('refuses an expired invitation, a missing address and an address used at another company', async () => {
    const p = a.t.prisma;
    const old = await p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Old Invite', email: 'old@lines-test.example', access: 'Invited', inviteToken: newUserId(), invitedAt: new Date(Date.now() - 15 * 864e5) } });
    await http().get(`/v1/portal/invites/${old.inviteToken}`).expect(404);
    expect((await signIn(newUserId(), { email: old.email! }, { inviteToken: old.inviteToken })).body.workspaces).toEqual([]);
    expect((await access(old.id, 'stop')).body).toMatchObject({ access: 'None', emailedTo: [] });
    const phone = await p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Only Phone', phone: '+31 10 1' } });
    expect((await access(phone.id, 'invite')).status).toBe(400);
    const second = await p.company.create({ data: { scheme: 'sea', name: 'Second Test Shipping' } });
    const same = await p.clientContact.create({ data: { scheme: 'sea', companyId: second.id, name: 'Eva Kral', email: EVA.email } });
    const res = await access(same.id, 'invite');
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('Lines Test Shipping');
  });

  it('approves or declines someone who registered under an existing company', async () => {
    const p = a.t.prisma;
    const ask = (email: string, userId: string) => p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Tom Asker', email, access: 'Requested', userId } });
    const c = await ask('tom@lines-test.example', ASKER);
    const open = async () => (await http().get('/v1/portal/sea').set('Authorization', await as(ASKER, { email: c.email }))).status;
    expect(await open()).toBe(403);
    expect((await access(c.id, 'invite')).status).toBe(409);
    expect((await access(c.id, 'approve')).body).toMatchObject({ access: 'Active', emailedTo: [c.email] });
    expect(mail.sent.at(-1)!.kind).toBe('client.approve');
    expect(await open()).toBe(200);
    expect((await access(c.id, 'stop')).body).toMatchObject({ access: 'Deactivated' });
    expect(await open()).toBe(403);

    const d = await ask('no@lines-test.example', STRANGER);
    expect((await access(d.id, 'decline')).body).toMatchObject({ access: 'None' });
    expect(mail.sent.at(-1)!.kind).toBe('client.decline');
    expect((await row(d.id)).userId).toBeNull();
    expect(await p.auditLog.count({ where: { entityId: d.id, action: 'company.contact.access.decline' } })).toBe(1);
  });

  it('resets the two-factor login of a client with a new phone', async () => {
    expect((await access(contactId, 'reset-2fa', SURVEYOR)).status).toBe(403);
    expect((await access(contactId, 'reset-2fa', INLAND)).status).toBe(404);
    const p = a.t.prisma;
    const never = await p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Never In', email: 'never@lines-test.example' } });
    const colleague = await p.clientContact.create({ data: { scheme: 'sea', companyId, name: 'Also Staff', email: 'both@lines-test.example', access: 'Active', userId: BUSINESS } });
    for (const c of [never, colleague]) expect((await access(c.id, 'reset-2fa')).status).toBe(409);
    expect(reset).toEqual([]);
    const res = await access(contactId, 'reset-2fa');
    expect(res.body).toMatchObject({ id: contactId, access: 'Active', emailedTo: [EVA.email] });
    expect(JSON.stringify(res.body)).not.toContain(CLIENT);
    expect(reset).toEqual([CLIENT]);
    expect(mail.sent.at(-1)!.kind).toBe('client.reset-2fa');
    expect(await p.auditLog.count({ where: { entityId: contactId, action: 'company.contact.access.reset-2fa' } })).toBe(1);
  });

  it('shows staff the date a client asks for, and tells the client the answer', async () => {
    const p = a.t.prisma;
    const checklist = await p.checklist.findFirstOrThrow({ where: { key: 'CLS02' } });
    const type = await p.auditType.findFirstOrThrow({ where: { scheme: 'sea', code: 'initial' } });
    const { id } = await p.audit.create({ data: { scheme: 'sea', ref: 'AU-S-901', vesselId, auditTypeId: type.id, checklistId: checklist.id, plannedDate: new Date(`${plus(12)}T00:00:00Z`) } });
    const ask = async (date: string) => http().post(`/v1/portal/sea/audits/${id}/request-change`).set('Authorization', await as(CLIENT, EVA)).send({ date, note: 'Ship arrives a week later.' }).expect(200);
    const shown = async () => (await http().get('/v1/sea/audits').set('Authorization', await as(OFFICER)).expect(200)).body.find((x: { id: string }) => x.id === id);
    const move = async (plannedDate: string) => (await http().patch(`/v1/audits/${id}`).set('Authorization', await as(OFFICER)).send({ plannedDate }).expect(200)).body;
    await ask(plus(19));
    expect(await shown()).toMatchObject({ confirmation: 'ChangeRequested', requestedDate: plus(19), requestNote: 'Ship arrives a week later.' });
    expect(await move(plus(19))).toMatchObject({ date: plus(19), confirmation: 'Proposed', requestedDate: null, emailedTo: [EVA.email] });
    expect(mail.sent.at(-1)!.kind).toBe('audit.changed');
    // Keeping the date is an answer as well.
    await ask(plus(26));
    expect(await move(plus(19))).toMatchObject({ confirmation: 'Proposed', emailedTo: [EVA.email] });
    expect(mail.sent.at(-1)!.kind).toBe('audit.planned');
    await http().post(`/v1/portal/sea/audits/${id}/confirm`).set('Authorization', await as(CLIENT, EVA)).expect(200);
    expect(await shown()).toMatchObject({ confirmation: 'Confirmed' });
  });

  it('shows staff the CO2 reports of clients; Seagoing fuel data only to the GHG staff', async () => {
    await http().post('/v1/portal/sea/co2').set('Authorization', await as(CLIENT, EVA)).send({ vesselId, period: '2026-H1', fuel: 'VLSFO', fuelTonnes: 120.5, distance: 4000, co2Tonnes: 379.6 }).expect(201);
    const list = async (who: string, scheme = 'sea') => http().get(`/v1/${scheme}/co2-reports`).set('Authorization', await as(who));
    expect((await list(OFFICER)).body).toMatchObject([{ vessel: 'Test Star', vesselRef: '9234563', company: 'Lines Test Shipping', period: '2026-H1', fuel: 'VLSFO', fuelTonnes: 120.5, distance: 4000, co2Tonnes: 379.6, status: 'Submitted', sentBy: 'Eva Kral' }]);
    expect((await list(SURVEYOR)).status).toBe(403);
    expect((await list(BUSINESS)).status).toBe(403);
    expect((await list(BUSINESS, 'inland')).body).toEqual([]);
    expect((await list(INLAND)).status).toBe(403);
  });
});
