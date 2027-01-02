/**
 * Puts the trips of the old CO2 portal into the database, from its Excel export. Shows what it would do; add --write to do it.
 *
 *   npm run db:import:co2 --workspace @gaf/api -- --file "<export>.xlsx"            try it, change nothing
 *   npm run db:import:co2 --workspace @gaf/api -- --file "<export>.xlsx" --write
 */
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { databaseUrl } from '../src/config/database-url';
import { createPrismaClient } from '../src/database/client';
import { importCo2Trips } from '../src/database/import-co2';

const { values } = parseArgs({ options: { file: { type: 'string' }, write: { type: 'boolean', default: false } } });

async function main() {
  const url = databaseUrl();
  if (!url) throw new Error('DATABASE_URL is not set.');
  if (!values.file) throw new Error('Add --file with the Excel export of the old CO2 portal.');
  const db = createPrismaClient(url);
  try {
    const r = await importCo2Trips(db, await readFile(values.file), { today: new Date().toISOString().slice(0, 10), dryRun: !values.write });
    console.log(values.write ? 'Written to the database:' : 'Nothing was changed. This is what --write would do:');
    console.log(JSON.stringify(r, null, 2));
  } finally { await db.$disconnect(); }
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
