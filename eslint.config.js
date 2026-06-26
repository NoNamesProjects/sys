// @ts-check
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.next/**',
      '**/*.generated.ts',
      'packages/oxygen/src/spec-types.ts',
      'docs/design-reference/**',
      '**/next-env.d.ts',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Guard the tax path: a raw JS number must never carry money.
      'no-restricted-syntax': [
        'warn',
        {
          selector: "MemberExpression[property.name='toNumber']",
          message: 'Do not call Money.toNumber() in the tax/amount path — use decimal-string serialization.',
        },
      ],
    },
  },
);
