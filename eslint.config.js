import haraka from '@haraka/eslint-config'
import tseslint from 'typescript-eslint'

const coreFiles = ['packages/*/src/**/*.ts']

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', 'coverage/**', '.work/**', 'bench/v3/**', 'conformance/work/**'] },
  ...haraka,
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { caughtErrorsIgnorePattern: '^ignore', argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: coreFiles,
    rules: {
      // 00 §3.2.14: core logs only through the context-bound logger
      'no-console': 'error',
      // 08 §11.3: no worker_threads; synchronous drivers run in store processes
      'no-restricted-imports': ['error', { paths: ['node:worker_threads', 'worker_threads'] }],
    },
  },
)
