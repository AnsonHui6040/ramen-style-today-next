import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: ['**/dist/**', 'coverage/**', 'apps/analytics/.next/**', 'apps/analytics/out/**', 'apps/analytics/next-env.d.ts', '.local/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: ['apps/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [{
          name: '@ramen-style/classification-core/compiler',
          message: 'apps may use only the classification-core runtime entrypoint',
        }],
        patterns: [{
          group: ['**/packages/classification-core/src/**'],
          message: 'cross-package source imports are forbidden',
        }],
      }],
    },
  },
  {
    files: ['tools/**/*.{ts,tsx,mts,cts}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['**/packages/classification-core/src/**'],
          message: 'tools must use the classification-core compiler entrypoint',
        }],
      }],
    },
  },
)
