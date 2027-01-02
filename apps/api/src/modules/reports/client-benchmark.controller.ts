import { Controller, Get } from '@nestjs/common';
import { ClientAccess } from '../../auth/access.decorators';
import { ClientCompany, type ClientWorkspace } from '../../auth/actor';
import { ClientBenchmarkService } from './client-benchmark.service';

/** A client's own scores compared with all others, for the Client Portal. */
@Controller('portal/:scheme/benchmark')
export class ClientBenchmarkController {
  constructor(private readonly reports: ClientBenchmarkService) {}

  @Get()
  @ClientAccess()
  benchmark(@ClientCompany() w: ClientWorkspace) { return this.reports.benchmark(w); }
}
