import type { ClientCo2Report } from './api-data';
import { sampleDay } from './sample-date';

/** Invented CO₂ reports for the sample ships, as clients send them in the Client Portal. The figures belong to no real ship. */
export const CO2_SAMPLE: Record<'sea' | 'inland', ClientCo2Report[]> = {
  /* Seagoing clients now send their data for the GHG label (ghg-sample.ts). */
  sea: [],
  inland: [
    { id: 'cr3', vesselId: 'i2', vessel: 'Mosella', vesselRef: '04801234', company: 'Rheinland Tankschiff GmbH', period: '2026-Q3', fuel: 'HVO', fuelTonnes: 46, distance: 5120, co2Tonnes: 24.84, status: 'Submitted', sentOn: sampleDay('2026-11-12'), sentBy: 'Jens Brandt' },
    { id: 'cr4', vesselId: 'i1', vessel: 'Rijnvaart 7', vesselRef: '02334567', company: 'Van Dijk Binnenvaart', period: '2026-H1', fuel: 'Diesel (EN 590)', fuelTonnes: 88.5, distance: 9340, co2Tonnes: 283.2, status: 'Submitted', sentOn: sampleDay('2026-09-20'), sentBy: 'Joost van Dijk' },
  ],
};
