import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

const MIGRATIONS = join(import.meta.dirname, '../../prisma/migrations');
const DATABASE = 'track_relay_test';

/** Creates an empty test database and applies the committed migrations to it. */
export default async function setup() {
  const server =
    process.env.TEST_DATABASE_SERVER ?? 'postgresql://track:track@localhost:5442/track_relay';
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DATABASE}`);
  await admin.end();

  const url = new URL(server);
  url.pathname = `/${DATABASE}`;
  process.env.TEST_DATABASE_URL = url.href;
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const folders = (await readdir(MIGRATIONS, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const folder of folders) {
    await client.query(await readFile(join(MIGRATIONS, folder, 'migration.sql'), 'utf8'));
  }
  await client.end();
}
