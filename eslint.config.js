import js from '@eslint/js'
import ts from 'typescript-eslint'

export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ['**/*.mjs'], languageOptions: { globals: {
    process: 'readonly', fetch: 'readonly', console: 'readonly',
    setTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
    AbortSignal: 'readonly', performance: 'readonly'
  } } }
]
