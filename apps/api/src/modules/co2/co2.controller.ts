import { Controller, ForbiddenException, Get, Param } from '@nestjs/common';
import { can } from '@gaf/access';
import type { SchemeKey } from '@gaf/checklist-schema';
import { RequirePermission } from '../../auth/access.decorators';
import { CurrentActor, type Actor } from '../../auth/actor';
import { DatabaseService } from '../../database/database.service';

/** The CO2 reports clients send in the Client Portal, for the staff. Reading only. */
@Controller()
export class Co2Controller {
  constructor(private readonly database: DatabaseService) {}

  @Get(':scheme/co2-reports') @RequirePermission('results.view', 'certificates.view')
  async list(@CurrentActor() actor: Actor, @Param('scheme') scheme: SchemeKey) {
    // Seagoing owners share their fuel data in confidence: the same staff as the GHG label.
    if (scheme === 'sea' && !can(actor, 'certificates.ghg')) throw new ForbiddenException('You cannot see the fuel data of Seagoing ships.');
    const db = this.database.db;
    const rows = await db.co2Report.findMany({
      where: { scheme }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { company: { select: { name: true } }, vessel: { select: { name: true, ref: true } } },
    });
    const people = new Map((await db.clientContact.findMany({ where: { scheme, userId: { in: [...new Set(rows.flatMap((r) => r.submittedBy ?? []))] } }, select: { userId: true, name: true } })).map((c) => [c.userId, c.name]));
    return rows.map((r) => ({
      id: r.id, vesselId: r.vesselId, vessel: r.vessel.name, vesselRef: r.vessel.ref, company: r.company.name, period: r.period, fuel: r.fuel,
      fuelTonnes: Number(r.fuelTonnes), distance: Number(r.distance), co2Tonnes: Number(r.co2Tonnes),
      status: r.status, sentOn: r.createdAt.toISOString().slice(0, 10), sentBy: people.get(r.submittedBy) ?? null,
    }));
  }
}
