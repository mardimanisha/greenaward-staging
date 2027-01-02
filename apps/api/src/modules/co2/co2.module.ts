import { Module } from '@nestjs/common';
import { Co2Controller } from './co2.controller';

@Module({ controllers: [Co2Controller] })
export class Co2Module {}
