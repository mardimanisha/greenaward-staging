import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import type { SchemeKey } from '@gaf/checklist-schema';
import { PartnerAccess, RequirePermission } from '../../auth/access.decorators';
import { CurrentActor, type Actor } from '../../auth/actor';
import { PartnerDataService } from './partner-data.service';
import { PartnerCo2Query, PartnerDto, PartnerShipsQuery, UpdatePartnerDto } from './partners.dto';
import { PartnersService } from './partners.service';

/** The two APIs for ports, described for them in apps/web/public/ports-api.html. Read-only, with a key. */
@Controller('partner')
export class PartnerController {
  constructor(private readonly data: PartnerDataService) {}

  @Get(':scheme/ships') @PartnerAccess('ships') @Header('Cache-Control', 'no-store')
  ships(@Param('scheme') scheme: SchemeKey, @Query() q: PartnerShipsQuery) { return this.data.ships(scheme, q); }

  @Get(':scheme/ships/:number') @PartnerAccess('ships') @Header('Cache-Control', 'no-store')
  ship(@Param('scheme') scheme: SchemeKey, @Param('number') number: string) { return this.data.ship(scheme, number); }

  @Get(':scheme/co2') @PartnerAccess('co2') @Header('Cache-Control', 'no-store')
  co2(@Param('scheme') scheme: SchemeKey, @Query() q: PartnerCo2Query) { return this.data.co2Data(scheme, q); }
}

/** Who has a key. For the administrator, like the staff accounts. */
@Controller('partners')
@RequirePermission('users.manage')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get() list() { return this.partners.list(); }
  @Post() add(@CurrentActor() a: Actor, @Body() dto: PartnerDto) { return this.partners.add(a, dto); }
  @Put(':id') change(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePartnerDto) { return this.partners.change(a, id, dto); }
  @Post(':id/key') @HttpCode(200) newKey(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.partners.newKey(a, id); }
  @Post(':id/stop') @HttpCode(200) stop(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.partners.stop(a, id); }
}
