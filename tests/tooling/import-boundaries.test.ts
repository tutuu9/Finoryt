import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const eslint = new ESLint();

async function lint(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages;
}

// The first call loads ESLint and all plugins. From a cold disk cache that alone takes longer than one test may.
beforeAll(async () => {
  await lint('', 'packages/ledger/src/example.ts');
}, 60_000);

describe.each(['shared', 'ledger', 'tax-engine'])('import boundaries in %s', (packageName) => {
  const filePath = `packages/${packageName}/src/example.ts`;

  it.each([
    ["import '@nestjs/common';", 'no-restricted-imports'],
    ["import type { PrismaClient } from '@prisma/client'; export type Client = PrismaClient;", 'no-restricted-imports'],
    ["export * from 'next/server';", 'no-restricted-imports'],
  ])('rejects %s', async (code, ruleId) => {
    expect(await lint(code, filePath)).toContainEqual(expect.objectContaining({ ruleId, severity: 2 }));
  });
});

it.each([
  ["import 'next';", 'no-restricted-imports'],
  ["import '@next/env';", 'no-restricted-imports'],
  ["import '@finoryt/database';", 'no-restricted-imports'],
  ["import '../../database/src/generated/client.js';", 'no-restricted-imports'],
  ["void import('@nestjs/core');", 'no-restricted-syntax'],
  ["export type Client = import('@prisma/client').PrismaClient;", 'no-restricted-syntax'],
  ["require('prisma');", 'no-restricted-syntax'],
])('rejects %s in a domain test', async (code, ruleId) => {
  const filePath = 'packages/ledger/test/example.ts';
  expect(await lint(code, filePath)).toContainEqual(expect.objectContaining({ ruleId, severity: 2 }));
});

it('allows Decimal and cross-package domain imports', async () => {
  const code = "import 'decimal.js'; import '@finoryt/shared';";
  expect(await lint(code, 'packages/ledger/src/example.ts')).toEqual([]);
});

it.each(['Number(amount)', 'amount.toNumber()', '+amount'])('rejects numeric coercion %s in the domain', async (expression) => {
  const filePath = 'packages/ledger/src/example.ts';
  const source = `declare const amount: unknown; void (${expression});`;
  expect(await lint(source, filePath)).toContainEqual(expect.objectContaining({ ruleId: 'no-restricted-syntax', severity: 2 }));
});

it('allows framework imports in the app layer', async () => {
  const code = "import '@nestjs/common'; import '@finoryt/database';";
  expect(await lint(code, 'apps/api/src/example.ts')).toEqual([]);
  expect(await lint("import 'next/server';", 'apps/web/src/example.ts')).toEqual([]);
});
