import { Module } from '@nestjs/common';
import { AuditsModule } from '../audits/audits.module';
import { ClientBenchmarkController } from './client-benchmark.controller';
import { ClientBenchmarkService } from './client-benchmark.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({ imports: [AuditsModule], controllers: [ReportsController, ClientBenchmarkController], providers: [ReportsService, ClientBenchmarkService] })
export class ReportsModule {}
