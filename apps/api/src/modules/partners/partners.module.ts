import { Module } from '@nestjs/common';
import { Co2Module } from '../co2/co2.module';
import { PartnerDataService } from './partner-data.service';
import { PartnerController, PartnersController } from './partners.controller';
import { PartnersService } from './partners.service';

@Module({ imports: [Co2Module], controllers: [PartnerController, PartnersController], providers: [PartnersService, PartnerDataService] })
export class PartnersModule {}
