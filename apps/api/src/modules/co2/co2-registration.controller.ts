import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import type { SchemeKey } from '@gaf/checklist-schema';
import { ClientAccess, RequirePermission } from '../../auth/access.decorators';
import { ClientCompany, CurrentActor, CurrentClient, type Actor, type ClientActor, type ClientWorkspace } from '../../auth/actor';
import { Co2RegistrationService } from './co2-registration.service';
import { Co2SettingsDto, Co2ShipDto, ImportCo2TripsDto, SaveCo2TripDto, StaffCo2ShipDto } from './co2.dto';

const inland = (scheme: string) => { if (scheme !== 'inland') throw new NotFoundException(); };

/** The CO2 registration in the Client Portal. Inland only; Seagoing reports its fuel for the GHG label. */
@Controller('portal/:scheme/co2-registration')
export class ClientCo2RegistrationController {
  constructor(private readonly co2: Co2RegistrationService) {}

  @Get() @ClientAccess()
  overview(@ClientCompany() w: ClientWorkspace) { inland(w.scheme); return this.co2.clientOverview(w); }

  @Put('ships/:vesselId') @ClientAccess()
  ship(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Param('vesselId', ParseUUIDPipe) id: string, @Body() dto: Co2ShipDto) { inland(w.scheme); return this.co2.saveShip(c, w, id, dto); }

  @Get('trips') @ClientAccess()
  trips(@ClientCompany() w: ClientWorkspace, @Query('vesselId', ParseUUIDPipe) vesselId: string, @Query('year', new ParseIntPipe({ optional: true })) year?: number) {
    inland(w.scheme);
    if (year !== undefined && (year < 2000 || year > 2100)) throw new NotFoundException();
    return this.co2.clientTrips(w, vesselId, year);
  }

  @Post('trips') @ClientAccess()
  add(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Body() dto: SaveCo2TripDto) { inland(w.scheme); return this.co2.saveTrip(c, w, dto); }

  @Put('trips/:id') @ClientAccess()
  change(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveCo2TripDto) { inland(w.scheme); return this.co2.saveTrip(c, w, dto, id); }

  @Delete('trips/:id') @HttpCode(204) @ClientAccess()
  remove(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Param('id', ParseUUIDPipe) id: string) { inland(w.scheme); return this.co2.deleteTrip(c, w, id); }

  @Post('import') @HttpCode(200) @ClientAccess()
  import(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Body() dto: ImportCo2TripsDto) { inland(w.scheme); return this.co2.importTrips(c, w, dto); }
}

/** The same registration for the staff: who is compliant, which trips stand out, and the reminders. */
@Controller()
export class Co2RegistrationController {
  constructor(private readonly co2: Co2RegistrationService) {}

  @Get(':scheme/co2-registration') @RequirePermission('results.view', 'certificates.view')
  overview(@Param('scheme') scheme: SchemeKey) { inland(scheme); return this.co2.overview(); }

  @Get(':scheme/co2-registration/trips') @RequirePermission('results.view', 'certificates.view')
  trips(@Param('scheme') scheme: SchemeKey, @Query('vesselId', new ParseUUIDPipe({ optional: true })) vesselId?: string) { inland(scheme); return this.co2.trips(vesselId); }

  @Post('co2-trips/:id/checked') @HttpCode(200) @RequirePermission('register.manage')
  checked(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.co2.checked(a, id); }

  @Put(':scheme/co2-registration/settings') @RequirePermission('register.manage')
  settings(@CurrentActor() a: Actor, @Param('scheme') scheme: SchemeKey, @Body() dto: Co2SettingsDto) { inland(scheme); return this.co2.saveSettings(a, dto); }

  @Put('vessels/:id/co2-registration') @RequirePermission('register.manage')
  ship(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffCo2ShipDto) { return this.co2.staffShip(a, id, dto); }

  @Post('vessels/:id/co2-registration/remind') @HttpCode(200) @RequirePermission('register.manage')
  remind(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string) { return this.co2.remind(a, id); }

  @Post(':scheme/co2-registration/remind') @HttpCode(200) @RequirePermission('register.manage')
  remindDue(@CurrentActor() a: Actor, @Param('scheme') scheme: SchemeKey) { inland(scheme); return this.co2.remindDue(a); }
}
