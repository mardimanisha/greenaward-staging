import { type CanActivate, type ExecutionContext, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isRoleId, permissionsFor } from '@gaf/access';
import { PARTNER_CALLS_PER_MINUTE, PARTNER_APIS, type PartnerApi, type SchemeKey } from '@gaf/checklist-schema';
import { DatabaseService } from '../database/database.service';
import { ACCESS_RULE, type AccessRule } from './access.decorators';
import type { Actor, ActorRequest, ClientActor } from './actor';
import { partnerKeyHash, partnerToday } from './partner-key';
import { TokenVerifier } from './token-verifier';

const isScheme = (v: string): v is SchemeKey => v === 'sea' || v === 'inland';

/**
 * Runs before every route:
 *  1. the route must declare an access rule (deny by default);
 *  2. a valid Supabase token (enough for @HasSession and client routes), with the authenticator step passed (aal2);
 *  3. an Active staff record linked to that sign-in user;
 *  4. the permission the route names;
 *  5. a `:scheme` in the path must be one of the person's workspaces.
 * Client routes replace 3 to 5: an Active portal contact linked to that sign-in user, and a `:scheme` in the path
 * must be a workspace where the person has a company.
 * Partner routes take a key instead of a sign-in, and nothing else: a key opens no other route.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly log = new Logger('Access');
  /** Requests per partner in the minute under way. Each server counts its own. */
  private readonly calls = new Map<string, { minute: number; n: number }>();

  constructor(private readonly reflector: Reflector, private readonly tokens: TokenVerifier, private readonly database: DatabaseService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [ctx.getHandler(), ctx.getClass()]);
    if (!rule) {
      this.log.error(`${ctx.getClass().name}.${ctx.getHandler().name} has no access rule; refused.`);
      throw new ForbiddenException('This route has no access rule.');
    }
    if (rule.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<ActorRequest>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' && /^Bearer /i.test(header) ? header.slice(7).trim() : '';
    if (!token) throw new UnauthorizedException(rule.kind === 'partner' ? 'Send your key in the header: Authorization: Bearer <key>.' : 'Sign in first.');

    if (rule.kind === 'partner') return this.partner(req, token, rule.api);

    const claims = await this.tokens.verify(token);
    req.claims = claims;
    if (rule.kind === 'session') return true;
    if (rule.kind === 'client-sign-in' || rule.kind === 'client') {
      // Clients need the authenticator step as well. CLIENT_TWO_FACTOR=off turns it off.
      if (process.env.CLIENT_TWO_FACTOR !== 'off' && claims.aal !== 'aal2') throw new UnauthorizedException('Enter the code from your authenticator app first. Sign out and sign in again.');
      if (rule.kind === 'client-sign-in') return true;
      return this.client(req, claims.sub, claims.email);
    }
    // Staff two-factor sign-in is off for now (STAFF_TWO_FACTOR=on turns the authenticator step back on).
    if (process.env.STAFF_TWO_FACTOR === 'on' && claims.aal !== 'aal2') throw new UnauthorizedException('Enter the code from your authenticator app first.');

    const staff = await this.database.db.staff.findUnique({ where: { userId: claims.sub } });
    if (!staff) throw new ForbiddenException('This account is not a Green Award staff account.');
    if (staff.status !== 'Active') throw new ForbiddenException(`This staff account is ${staff.status.toLowerCase()}.`);

    const roles = staff.roles.filter(isRoleId);
    const actor: Actor = {
      userId: claims.sub, staffId: staff.id, name: staff.name, email: staff.email,
      roles, schemes: staff.schemes, perms: permissionsFor(roles),
    };
    req.actor = actor;

    if (rule.kind === 'permission' && !rule.any.some((p) => actor.perms.includes(p))) {
      throw new ForbiddenException('You do not have permission for this.');
    }

    const scheme = req.params?.scheme;
    if (scheme !== undefined) {
      if (!isScheme(scheme)) throw new NotFoundException();
      if (!actor.schemes.includes(scheme)) throw new ForbiddenException(`You do not have access to the ${scheme === 'sea' ? 'Seagoing' : 'Inland'} workspace.`);
    }
    return true;
  }

  private async partner(req: ActorRequest, key: string, api: PartnerApi): Promise<boolean> {
    const partner = await this.database.db.partner.findUnique({ where: { keyHash: partnerKeyHash(key) } });
    const today = partnerToday();
    if (!partner) throw new UnauthorizedException('This key does not work. Ask Green Award for a new one.');
    if (partner.expiresOn && partner.expiresOn < today) throw new UnauthorizedException('This key has expired. Ask Green Award for a new one.');

    const minute = Math.floor(Date.now() / 60_000), had = this.calls.get(partner.id), n = had?.minute === minute ? had.n + 1 : 1;
    this.calls.set(partner.id, { minute, n });
    if (n > PARTNER_CALLS_PER_MINUTE) throw new HttpException(`Too many requests: ${PARTNER_CALLS_PER_MINUTE} per minute at most. Try again in a minute.`, 429);

    const scheme = req.params?.scheme;
    if (scheme === undefined || !isScheme(scheme)) throw new NotFoundException();
    if (!partner.schemes.includes(scheme)) throw new ForbiddenException(`This key does not give access to ${scheme === 'sea' ? 'Seagoing' : 'Inland'}.`);
    if (!partner.apis.includes(api)) throw new ForbiddenException(`This key does not give access to: ${PARTNER_APIS[api]}.`);
    await this.database.db.partnerUse.upsert({
      where: { partnerId_day_scheme_api: { partnerId: partner.id, day: today, scheme, api } },
      create: { partnerId: partner.id, day: today, scheme, api }, update: { calls: { increment: 1 } },
    });
    return true;
  }

  private async client(req: ActorRequest, userId: string, email?: string): Promise<boolean> {
    const contacts = await this.database.db.clientContact.findMany({
      where: { userId, access: 'Active' }, select: { id: true, scheme: true, companyId: true, company: { select: { name: true } } },
    });
    if (!contacts.length) throw new ForbiddenException('This account has no Client Portal access yet. Ask Green Award to invite you.');
    const workspaces = contacts.map((c) => ({ scheme: c.scheme, companyId: c.companyId, companyName: c.company.name, contactId: c.id }));
    const client: ClientActor = { userId, email, workspaces };
    const scheme = req.params?.scheme;
    if (scheme !== undefined) {
      if (!isScheme(scheme)) throw new NotFoundException();
      client.current = workspaces.find((w) => w.scheme === scheme);
      if (!client.current) throw new ForbiddenException(`Your company is not registered in the ${scheme === 'sea' ? 'Seagoing' : 'Inland'} workspace.`);
    }
    req.client = client;
    return true;
  }
}
