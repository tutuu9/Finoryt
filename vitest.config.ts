import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run against package sources, so no build is needed before `pnpm test`.
const src = (pkg: string): string => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  // NestJS needs legacy (experimental) decorators with metadata, same as tsc in apps/api/tsconfig.json.
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  resolve: {
    alias: {
      '@finoryt/shared': src('shared'),
      '@finoryt/tax-engine': src('tax-engine'),
      '@finoryt/ledger': src('ledger'),
      '@finoryt/database': src('database'),
    },
  },
  test: {
    include: ['packages/**/test/**/*.test.ts', 'apps/**/test/**/*.test.ts', 'tests/tooling/**/*.test.ts'],
    environment: 'node',
  },
});
