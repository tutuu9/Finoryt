import { defineConfig } from 'prisma/config';

// DATABASE_URL is only needed for migrate/deploy; `prisma generate` works without a database.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://finoryt:finoryt@localhost:5432/finoryt' },
});
