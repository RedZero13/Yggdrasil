import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'resources/', 'suite/', 'android/', 'ios/'] },
  js.configs.recommended,
  { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: { eqeqeq: ['error', 'smart'], 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', 'no-var': 'error', 'prefer-const': ['error', { destructuring: 'all' }], 'no-empty': ['error', { allowEmptyCatch: true }], 'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }] } },
  { files: ['src/main/**', 'server/**', 'scripts/**', 'test/**', '*.js'], languageOptions: { globals: globals.node } },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: globals.node } },
  { files: ['src/shared/**'], languageOptions: { globals: globals['shared-node-browser'] } },
  { files: ['src/main/watch.js', 'src/main/extensions.js'], languageOptions: { globals: globals.browser } }, // Hold functions that are sent to pages.
  { files: ['src/ui/**', 'src/phone/**', 'src/preload/**', 'test/**', 'scripts/smoke.mjs'], languageOptions: { globals: { ...globals.browser, ...globals.node } } },
];
