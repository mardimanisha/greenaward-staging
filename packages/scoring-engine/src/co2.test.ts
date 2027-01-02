import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { CO2_FUELS, co2Compliance, co2Errors, co2Fuel, co2Result, co2Totals, co2TripKey, co2Warnings, readAmount, readCo2Trips, readWhen, type Co2TripInput, type FileCell } from '@gaf/checklist-schema';
import { sheetLines } from '@gaf/checklist-schema/sheet-file';

// Invented figures.
const today = '2026-12-10';
const trip: Co2TripInput = { loaded: true, departedAt: '2026-12-01T08:00', arrivedAt: '2026-12-02T16:30', origin: 'Rotterdam', destination: 'Duisburg', fuelStart: 9000, bunkered: 2000, fuelEnd: 8500, km: 220, fuel: 'DIESEL_B0_BLEND', tons: 2400 };

describe('CO2 of a trip', () => {
  it('follows the Excel sheet: A + B − C, per tonne and per tonne-km', () => {
    expect(co2Result(trip)).toEqual({ litres: 2500, factor: 2.652, kg: 6630, perUnit: 2.763, perUnitKm: 12.56 });
  });
  it('takes a typed use, and gives no figure per tonne for an empty trip', () => {
    expect(co2Result({ loaded: false, litres: 1000, km: 100, fuel: 'BIODIESEL_HVO_100', tons: 50 })).toMatchObject({ litres: 1000, kg: 32, perUnit: null, perUnitKm: null });
  });
  it('uses passengers for a passenger ship', () => expect(co2Result({ loaded: true, litres: 1000, km: 100, fuel: 'DIESEL_B7_BLEND', passengers: 100 })).toMatchObject({ perUnit: 24.68, perUnitKm: 246.8 }));
  it('works out the HVO blends the way the sheet has HVO 20', () => {
    expect(0.8 * 2.652 + 0.2 * 0.032).toBeCloseTo(co2Fuel('HVO_20')!.factor, 9);
    expect(CO2_FUELS.filter((f) => 'derived' in f).map((f) => f.factor)).toEqual([2.469, 1.866, 1.342]);
  });
  it('adds up trips with the empty ones included', () => {
    expect(co2Totals([trip, { ...trip, loaded: false, tons: undefined }])).toEqual({ trips: 2, litres: 5000, km: 440, kg: 13260, perUnitKm: 25.11 });
  });
});

describe('checks on a trip', () => {
  it('accepts a good trip', () => { expect(co2Errors(trip, today)).toEqual([]); expect(co2Warnings(trip)).toEqual([]); });
  it.each<[string, Partial<Co2TripInput>, RegExp]>([
    ['negative use', { fuelEnd: 12000 }, /below zero/], ['arrival first', { arrivedAt: '2026-11-30T08:00' }, /before the departure/],
    ['future', { departedAt: '2026-12-20T08:00', arrivedAt: undefined }, /in the future/], ['1899', { departedAt: '1899-12-31T00:00' }, /too long ago/],
    ['impossible day', { departedAt: '2026-02-30T00:00' }, /valid departure/], ['no fuel', { fuel: 'COAL' }, /Choose the fuel/], ['no distance', { km: undefined }, /distance/],
  ])('refuses: %s', (_n, over, message) => expect(co2Errors({ ...trip, ...over }, today).join(' ')).toMatch(message));
  it.each<[string, Partial<Co2TripInput>, string[]]>([
    ['zero fuel', { fuelEnd: 11000 }, ['no-fuel']], ['zero km', { km: 0 }, ['no-distance']], ['high', { km: 10 }, ['high-use']], ['low', { km: 4000 }, ['low-use']],
    ['cargo', { tons: 0 }, ['no-cargo']], ['heavy', { tons: 2_602_002 }, ['heavy']], ['long', { departedAt: '2026-08-01T00:00' }, ['long']],
  ])('points out: %s', (_n, over, want) => expect(co2Warnings({ ...trip, ...over })).toEqual(want));
  it('recognises the same trip', () => expect(co2TripKey({ ...trip, origin: ' rotterdam ' })).toBe(co2TripKey(trip)));
});

describe('compliance', () => {
  const s = { signedUpOn: '2026-01-01' };
  it.each([
    ['2026-01-20', 'compliant', false], ['2026-01-31', 'due', true], ['2026-05-01', 'due', true], ['2026-05-02', 'lapsed', true],
  ])('a new vessel on %s is %s', (day, state, remind) => expect(co2Compliance(s, day)).toMatchObject({ state, remind, until: '2026-05-01' }));
  it('starts again at each registration, and reminds once per interval', () => {
    expect(co2Compliance({ ...s, lastRegisteredOn: '2026-04-20' }, '2026-05-02')).toMatchObject({ state: 'compliant', until: '2026-08-18', days: 12 });
    expect(co2Compliance({ ...s, remindedOn: '2026-01-31' }, '2026-02-10').remind).toBe(false);
    expect(co2Compliance({ ...s, remindedOn: '2026-01-31' }, '2026-03-02').remind).toBe(true);
    expect(co2Compliance({}, '2026-02-10').state).toBe('none');
    expect(co2Compliance(s, '2026-02-10', 30).state).toBe('lapsed');
  });
});

describe('files', () => {
  it.each<[FileCell, number | undefined]>([['1234,5', 1234.5], ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['0,125', 0.125], ['1.234', NaN], ['', undefined], [12, 12], ['x', NaN], ['1.234.567', 1234567]])('reads %s', (c, n) => expect(readAmount(c)).toEqual(n));
  it.each<[FileCell, string | undefined]>([[46357.5, '2026-12-01T12:00'], [0.5, undefined], ['1-12-2026 8:05', '2026-12-01T08:05'], ['2026-12-01T08:05:00Z', '2026-12-01T08:05'], ['31-2-2026', undefined]])('reads date %s', (c, d) => expect(readWhen(c)).toBe(d));

  const csv = (s: string) => [...readCo2Trips(sheetLines(strToU8(s)))];
  it('reads the old portal and a template with semicolons', () => {
    const old = csv('id,tripType,departure,arrival,origin,destination,litersAtStart,litersBunkered,litersAtEnd,litersUsed,kilometers,fuelType,ship,shipName,transportedTons,transportedPassengers,customer,createdDate,updatedDate\n7,EMPTY,2026-01-01T23:00:00Z,2026-01-02T03:00:00Z,"Gent, dok 4",Antwerpen,,,,300.5,60,DIESEL_B7_BLEND,2334567,Test,,,,2026-01-05T10:00:00Z,\n');
    expect(old).toMatchObject([{ line: 2, eni: '02334567', externalId: '7', registeredOn: '2026-01-05', trip: { loaded: false, origin: 'Gent, dok 4', litres: 300.5, km: 60, fuel: 'DIESEL_B7_BLEND' } }]);
    const own = csv('\ufeffType;Departure;Arrival;Port of departure;Port of arrival;Fuel used (l);Distance (km);Fuel type;Tonnes\r\nLoaded;1-12-2026;;Rotterdam;Basel;4500,5;840;HVO 20;1.234\r\n');
    expect(own[0]).toMatchObject({ problem: expect.stringMatching(/not a clear number/), trip: { loaded: true, litres: 4500.5, fuel: 'HVO_20', departedAt: '2026-12-01T00:00' } });
  });
  it('says when a file is something else', () => expect(() => csv('a,b\n1,2\n')).toThrow(/no trips we can read/));

  it("reads Green Award's Excel sheet", () => {
    const col = (i: number) => String.fromCharCode(65 + i);
    const row = (n: number, cells: Record<number, FileCell>) => `<row r="${n}">${Object.entries(cells).map(([i, v]) => (typeof v === 'number' ? `<c r="${col(Number(i))}${n}"><v>${v}</v></c>` : `<c r="${col(Number(i))}${n}" t="inlineStr"><is><t>${v}</t></is></c>`)).join('')}</row>`;
    const sheet = [row(2, { 1: 'Green Award CO2 Calculation' }), row(4, { 1: 'Ship', 9: '02334567' }), row(11, { 18: 'tons' }),
      row(13, { 1: 1, 2: 46357, 4: 'Loaded', 5: 'Rotterdam', 6: 'Mainz &amp; Kastel', 7: 9000, 9: 0, 11: 6000, 13: 3000, 14: 'Diesel (B0 blend)', 17: 500, 18: 2000 }),
      row(14, { 1: 2, 2: 46359, 4: 'Empty', 5: 'Mainz', 6: 'Rotterdam', 7: 6000, 13: 1200, 14: 'Biodiesel (GTL)', 16: 500 }),
      row(15, { 1: 3, 5: 'Rotterdam', 7: 0, 13: 0, 14: 'Select fuel' }), row(160, { 6: 'Summary', 17: 'km' })].join('');
    const file = zipSync({ 'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="A" sheetId="1" r:id="rId3"/></sheets></workbook>'), 'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId3" Target="worksheets/sheet1.xml"/></Relationships>'), 'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`) });
    const got = [...readCo2Trips(sheetLines(file))];
    expect(got.map((g) => g.line)).toEqual([13, 14]);
    expect(got[0]).toMatchObject({ eni: '02334567', trip: { loaded: true, departedAt: '2026-12-01T00:00', destination: 'Mainz & Kastel', tons: 2000, km: 500, fuel: 'DIESEL_B0_BLEND' } });
    expect(co2Result(got[0]!.trip)?.kg).toBe(7956);
    expect(got[1]!.trip).toMatchObject({ loaded: false, litres: 1200, km: 500, fuel: 'BIODIESEL_GTL' });
    expect(got.flatMap((g) => co2Errors(g.trip, '2026-12-10'))).toEqual([]);
  });
});
