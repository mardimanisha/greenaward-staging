import { Module } from '@nestjs/common';
import { Co2Controller } from './co2.controller';
import { ClientCo2RegistrationController, Co2RegistrationController } from './co2-registration.controller';
import { Co2RegistrationService } from './co2-registration.service';
import { Co2ReminderJob } from './co2-reminder.job';

@Module({ controllers: [Co2Controller, ClientCo2RegistrationController, Co2RegistrationController], providers: [Co2RegistrationService, Co2ReminderJob], exports: [Co2RegistrationService] })
export class Co2Module {}
