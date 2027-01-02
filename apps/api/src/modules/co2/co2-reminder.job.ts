import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Co2RegistrationService, co2Today } from './co2-registration.service';

const EVERY = 15 * 60_000, FROM_HOUR = 8;

/**
 * Sends the CO2 reminders once a day, from 8:00 in Amsterdam, while Green Award has the automatic reminders switched on in the
 * console. It needs a server that keeps running. After a restart it looks again the same day, which sends nothing twice.
 */
@Injectable()
export class Co2ReminderJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('CO2 reminders');
  private timer?: NodeJS.Timeout;
  private doneOn = '';
  private busy = false;

  constructor(private readonly co2: Co2RegistrationService) {}

  onApplicationBootstrap() {
    if (process.env.VITEST) return;
    this.timer = setInterval(() => void this.run(), EVERY);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  async run(now = new Date()) {
    const today = co2Today(now), hour = Number(now.toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Amsterdam' }));
    if (this.busy || this.doneOn === today || hour < FROM_HOUR) return null;
    this.busy = true;
    try {
      if (!(await this.co2.settings()).autoReminders) return null;
      const r = await this.co2.remindDue(null);
      this.doneOn = today;
      this.logger.log(`${r.sent} sent, ${r.failed.length} not sent.`);
      return r;
    } catch (e) {
      this.logger.error(`Could not send the reminders: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally { this.busy = false; }
  }
}
