import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const restrict = (patterns, message) => ({
  'no-restricted-imports': ['error', { patterns: patterns.map((group) => ({ group: [group], message })) }],
});

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'artifacts/**', 'playwright-report/**', 'test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-constant-condition': ['error', { checkLoops: false }],
      'prefer-const': 'error',
    },
  },
  // --- Import boundaries (see CLAUDE.md, "The central rule") ---
  {
    // shared: pure gameplay. No other packages, no DOM, no Node, no three.js, no wall clock, no ambient randomness.
    files: ['packages/shared/src/**/*.ts'],
    rules: {
      ...restrict(
        ['@game/server', '@game/server/*', '@game/client', '@game/client/*', '@game/headless', '@game/headless/*', 'three', 'three/*', 'ws', 'node:*', 'fs', 'path'],
        'shared must stay pure: no other packages, no DOM, no Node, no three.js.',
      ),
      'no-restricted-globals': ['error', 'window', 'document', 'performance', 'process', 'setTimeout', 'setInterval', 'requestAnimationFrame'],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded PRNG passed in; shared must be deterministic.' },
        { object: 'Date', property: 'now', message: 'Time is passed in; shared must be deterministic.' },
        ...['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'exp', 'log', 'log2', 'log10', 'pow', 'hypot', 'sinh', 'cosh', 'tanh', 'cbrt', 'expm1', 'log1p'].map((property) => ({
          object: 'Math',
          property,
          message: 'Engines disagree on the last bit of this function. Use the deterministic versions in math/trig.ts (or sqrt and arithmetic).',
        })),
      ],
      'no-restricted-syntax': ['error', { selector: "BinaryExpression[operator='**']", message: 'Use multiplication; ** is not guaranteed identical across engines.' }],
    },
  },
  {
    files: ['packages/shared/src/**/*.test.ts'],
    rules: { 'no-restricted-globals': 'off', 'no-restricted-properties': 'off', 'no-restricted-syntax': 'off' },
  },
  {
    files: ['packages/server/src/**/*.ts'],
    rules: restrict(['@game/client', '@game/client/*', '@game/headless', '@game/headless/*', 'three', 'three/*'], 'server may import only @game/shared.'),
  },
  {
    // client/core: DOM-free networking and prediction, reused by the headless client.
    files: ['packages/client/src/core/**/*.ts'],
    rules: {
      ...restrict(
        ['@game/server', '@game/server/*', '@game/headless', '@game/headless/*', 'three', 'three/*', '../render/*', '../ui/*', '../audio/*', '../vfx/*', '../characters/*', '../input/*'],
        'client/core must stay DOM-free and renderer-free.',
      ),
      'no-restricted-globals': ['error', 'window', 'document', 'requestAnimationFrame', 'localStorage', 'sessionStorage', 'navigator'],
    },
  },
  {
    files: ['packages/client/src/**/*.ts'],
    ignores: ['packages/client/src/core/**'],
    rules: restrict(['@game/server', '@game/server/*', '@game/headless', '@game/headless/*'], 'client may import only @game/shared and client/core.'),
  },
);
