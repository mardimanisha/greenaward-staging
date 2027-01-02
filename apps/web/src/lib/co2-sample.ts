import type { ClientCo2Report } from './api-data';
import { sampleDay } from './sample-date';

/** Invented CO₂ reports for the sample ships, as clients send them in the Client Portal. The figures belong to no real ship. */
export const CO2_SAMPLE: Record<'sea' | 'inland', ClientCo2Report[]> = {
  sea: [
    { id: 'cr1', vesselId: 'v4', vessel: 'Pacific Lumen', vesselRef: '9812045', company: 'Meridian Gas Carriers', period: '2026-H1', fuel: 'LNG', fuelTonnes: 4900, distance: 41200, co2Tonnes: 13475, status: 'Submitted', sentOn: sampleDay('2026-11-18'), sentBy: 'Sanne Visser' },
    { id: 'cr2', vesselId: 'v9', vessel: 'Iberia Gas', vesselRef: '9745566', company: 'Meridian Gas Carriers', period: '2025', fuel: 'VLSFO', fuelTonnes: 3100, distance: 38650, co2Tonnes: 9765, status: 'Submitted', sentOn: sampleDay('2026-10-02'), sentBy: 'Sanne Visser' },
  ],
  inland: [
    { id: 'cr3', vesselId: 'i2', vessel: 'Mosella', vesselRef: '04801234', company: 'Rheinland Tankschiff GmbH', period: '2026-Q3', fuel: 'HVO', fuelTonnes: 46, distance: 5120, co2Tonnes: 24.84, status: 'Submitted', sentOn: sampleDay('2026-11-12'), sentBy: 'Jens Brandt' },
    { id: 'cr4', vesselId: 'i1', vessel: 'Rijnvaart 7', vesselRef: '02334567', company: 'Van Dijk Binnenvaart', period: '2026-H1', fuel: 'Diesel (EN 590)', fuelTonnes: 88.5, distance: 9340, co2Tonnes: 283.2, status: 'Submitted', sentOn: sampleDay('2026-09-20'), sentBy: 'Joost van Dijk' },
  ],
};
