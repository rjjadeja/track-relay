import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // The client is generated in builds that have no database, so the URL may be absent there.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
