import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'packages/database/src/generated/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      // Money and quantities must never go through JavaScript numbers (ADR-0004).
      'no-restricted-globals': ['error', { name: 'parseFloat', message: 'Use Decimal; see ADR-0004.' }],
      'no-restricted-properties': ['error', { object: 'Number', property: 'parseFloat', message: 'Use Decimal; see ADR-0004.' }],
    },
  },
);
