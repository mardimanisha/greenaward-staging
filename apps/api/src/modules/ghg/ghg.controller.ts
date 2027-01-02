import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import type { SchemeKey } from '@gaf/checklist-schema';
import { ClientAccess, RequirePermission } from '../../auth/access.decorators';
import { ClientCompany, CurrentActor, CurrentClient, type Actor, type ClientActor, type ClientWorkspace } from '../../auth/actor';
import { GhgActionDto, GhgAnswerDto, GhgRequestDto, GhgSendDto, GhgSettingsDto } from './ghg.dto';
import { GhgService } from './ghg.service';

/** The yearly GHG label follow-up. Seagoing only, and only for the staff who follow it up: owners share this data in confidence. */
@Controller()
export class GhgController {
  constructor(private readonly ghg: GhgService) {}

  @Get(':scheme/ghg') @RequirePermission('certificates.ghg')
  list(@Param('scheme') scheme: SchemeKey) {
    if (scheme !== 'sea') throw new NotFoundException();
    return this.ghg.list();
  }

  /** The share from which a ship gets CO2 Level 2. Labels that were already given stay as they are. */
  @Put(':scheme/ghg/settings') @RequirePermission('certificates.ghg')
  settings(@CurrentActor() a: Actor, @Param('scheme') scheme: SchemeKey, @Body() dto: GhgSettingsDto) {
    if (scheme !== 'sea') throw new NotFoundException();
    return this.ghg.settings(a, dto.level2From);
  }

  /** Asks the companies of these ships for their fuel data by email, and records it. */
  @Post(':scheme/ghg/requests') @HttpCode(200) @RequirePermission('certificates.ghg')
  request(@CurrentActor() a: Actor, @Param('scheme') scheme: SchemeKey, @Body() dto: GhgRequestDto) {
    if (scheme !== 'sea') throw new NotFoundException();
    return this.ghg.request(a, dto.vesselIds);
  }

  @Post('vessels/:id/ghg/:year') @RequirePermission('certificates.ghg')
  act(@CurrentActor() a: Actor, @Param('id', ParseUUIDPipe) id: string, @Param('year', ParseIntPipe) year: number, @Body() dto: GhgActionDto) { return this.ghg.act(a, id, year, dto); }
}

const sea = (scheme: string) => { if (scheme !== 'sea') throw new NotFoundException(); };

/** The GHG labels in the Client Portal: the client sends the fuel data, sees the label and answers whether it may be published. */
@Controller('portal/:scheme/ghg')
export class ClientGhgController {
  constructor(private readonly ghg: GhgService) {}

  @Get() @ClientAccess()
  list(@ClientCompany() w: ClientWorkspace) { sea(w.scheme); return this.ghg.clientList(w); }

  @Post(':vesselId/data') @HttpCode(200) @ClientAccess()
  send(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Param('vesselId', ParseUUIDPipe) id: string, @Body() dto: GhgSendDto) { sea(w.scheme); return this.ghg.clientSend(c, w, id, dto); }

  @Post(':vesselId/:year/answer') @HttpCode(200) @ClientAccess()
  answer(@CurrentClient() c: ClientActor, @ClientCompany() w: ClientWorkspace, @Param('vesselId', ParseUUIDPipe) id: string, @Param('year', ParseIntPipe) year: number, @Body() dto: GhgAnswerDto) { sea(w.scheme); return this.ghg.clientAnswer(c, w, id, year, dto); }
}
