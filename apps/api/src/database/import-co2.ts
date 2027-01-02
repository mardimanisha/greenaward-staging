import { CO2_REMINDER_DAYS, co2Errors, co2Warnings, readCo2Trips } from '@gaf/checklist-schema';
import { sheetLines } from '@gaf/checklist-schema/sheet-file';
import { co2Row } from '../modules/co2/co2-registration.service';
import type { Prisma, PrismaClient } from '../generated/prisma/client';

export interface Co2ImportResult { read: number; added: number; already: number; refused: Record<string, number>; /** Trips of vessels that are not in the register, per ENI number. */ unknown: Record<string, number>; signedUp: number; standingOut: number }

/**
 * Puts an export of the old CO2 portal (coperniapps) into the database. Safe to repeat: trips that are there stay as they are.
 * Vessels are found by ENI number. The trips go to the company the vessel has now, so check vessels that changed hands first.
 */
export async function importCo2Trips(db: PrismaClient, file: Uint8Array, opts: { today: string; dryRun?: boolean }): Promise<Co2ImportResult> {
  const ships = new Map((await db.vessel.findMany({ where: { scheme: 'inland' }, select: { id: true, ref: true, companyId: true } })).map((v) => [v.ref.replace(/\D/g, '').padStart(8, '0'), v]));
  const out: Co2ImportResult = { read: 0, added: 0, already: 0, refused: {}, unknown: {}, signedUp: 0, standingOut: 0 };
  const first = new Map<string, string>();
  let batch: Prisma.Co2TripCreateManyInput[] = [];
  const flush = async () => {
    if (!batch.length) return;
    const n = opts.dryRun ? batch.length : (await db.co2Trip.createMany({ data: batch, skipDuplicates: true })).count;
    out.added += n; out.already += batch.length - n; batch = [];
  };
  for (const { trip, eni, externalId, registeredOn, problem } of readCo2Trips(sheetLines(file))) {
    out.read++;
    const ship = eni ? ships.get(eni) : undefined;
    if (!ship) { const k = eni ?? 'no ENI'; out.unknown[k] = (out.unknown[k] ?? 0) + 1; continue; }
    const wrong = problem ?? co2Errors(trip, opts.today)[0] ?? (externalId && registeredOn ? undefined : 'No trip number or registration date.');
    if (wrong) { out.refused[wrong] = (out.refused[wrong] ?? 0) + 1; continue; }
    const day = registeredOn! > opts.today ? opts.today : registeredOn!;
    if (day < (first.get(ship.id) ?? '9999')) first.set(ship.id, day);
    if (co2Warnings(trip).length) out.standingOut++;
    batch.push({ ...co2Row(trip), vesselId: ship.id, companyId: ship.companyId, externalId: externalId!, registeredOn: new Date(`${day}T00:00:00Z`) });
    if (batch.length >= 1000) await flush();
  }
  await flush();
  const signUp = [...first].map(([vesselId, day]) => ({ vesselId, signedUpOn: new Date(`${day}T00:00:00Z`), reminderDays: CO2_REMINDER_DAYS }));
  out.signedUp = opts.dryRun || !signUp.length ? signUp.length : (await db.co2Ship.createMany({ data: signUp, skipDuplicates: true })).count;
  return out;
}
