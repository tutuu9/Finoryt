import { defineConfig } from 'prisma/config';

// Migration diff uses a dedicated shadow database. Prisma generate needs no database connection.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://finoryt:finoryt@localhost:5432/finoryt',
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
