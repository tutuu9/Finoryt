import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// The database package re-exports the generated Prisma client.
const frameworkImport =
  /^(?:@nestjs\/|@prisma\/|@next\/|(?:nestjs|prisma|\.prisma|next|@finoryt\/database)(?:$|\/)|(?:\.\.\/)+(?:packages\/)?database(?:$|\/))/;
const frameworkImportMessage = 'Domain packages must not import NestJS, Prisma, or Next.js. See ADR-0001.';
const decimalConversionMessage = 'Keep domain amounts as Decimal. See ADR-0004.';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'packages/database/src/generated/**', '**/.next/**', '.claude/**', '**/next-env.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Money and quantities must never go through JavaScript numbers (ADR-0004).
      'no-restricted-globals': ['error', { name: 'parseFloat', message: 'Use Decimal; see ADR-0004.' }],
      'no-restricted-properties': [
        'error',
        { object: 'Number', property: 'parseFloat', message: 'Use Decimal; see ADR-0004.' },
      ],
    },
  },
  {
    files: ['packages/{shared,ledger,tax-engine}/**/*.{js,cjs,mjs,ts,cts,mts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: frameworkImport.source, message: frameworkImportMessage }] },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'CallExpression[callee.name="Number"], NewExpression[callee.name="Number"]', message: decimalConversionMessage },
        { selector: 'CallExpression[callee.property.name="toNumber"], UnaryExpression[operator="+"]', message: decimalConversionMessage },
        { selector: `ImportExpression[source.value=${frameworkImport}]`, message: frameworkImportMessage },
        { selector: `TSImportType[source.value=${frameworkImport}]`, message: frameworkImportMessage },
        {
          selector: `CallExpression[callee.name="require"][arguments.0.value=${frameworkImport}]`,
          message: frameworkImportMessage,
        },
      ],
    },
  },
);
