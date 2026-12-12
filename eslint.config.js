// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Allowed import directions between the layers in src/. The domain layer is pure and imports
 * nothing; each layer above it may use only the layers below it.
 * A layer may import only the layers listed for it. Everything else in src/ outside these
 * folders (main.tsx, app.tsx) is the composition root and may import any layer.
 */
const LAYER_IMPORTS = {
  domain: [],
  persistence: ['domain'],
  io: ['domain', 'persistence'],
  pwa: [],
  ui: ['domain', 'persistence', 'io', 'pwa'],
};
const LAYERS = Object.keys(LAYER_IMPORTS);

/** Packages the pure domain layer must not use: no React, no Dexie, no UI kit. */
const DOMAIN_FORBIDDEN_PACKAGES = ['react', 'react-dom', 'dexie', '@ionic/*', 'zustand'];

/** Browser globals the domain layer must not touch ("no DOM"). */
const DOMAIN_FORBIDDEN_GLOBALS = [
  'window',
  'document',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
];

/**
 * Builds the boundary rule for one layer. Relative imports are matched by the layer folder
 * name reached through `../` (e.g. `../persistence`, `../../ui/x`); ESLint does not resolve
 * paths, so a sub-folder named like a layer inside another layer would also match.
 */
function boundaryConfig(layer, allowed) {
  const forbidden = LAYERS.filter((other) => other !== layer && !allowed.includes(other));
  const patterns = [];
  if (forbidden.length > 0) {
    patterns.push({
      regex: `^(\\.\\./)+(${forbidden.join('|')})(/|$)`,
      message: `The ${layer} layer may import only: ${allowed.join(', ') || 'no other layer'}. See LAYER_IMPORTS in eslint.config.js.`,
    });
  }
  if (layer === 'domain') {
    patterns.push({
      group: DOMAIN_FORBIDDEN_PACKAGES.flatMap((p) => (p.endsWith('/*') ? [p] : [p, `${p}/*`])),
      message: 'src/domain is pure TypeScript: no React, Dexie or UI packages.',
    });
  }
  return {
    name: `atlas/boundaries/${layer}`,
    files: [`src/${layer}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': ['error', { patterns }],
      ...(layer === 'domain' && {
        'no-restricted-globals': [
          'error',
          ...DOMAIN_FORBIDDEN_GLOBALS.map((name) => ({
            name,
            message: 'src/domain is pure TypeScript: no DOM or browser storage.',
          })),
        ],
      }),
    },
  };
}

export default tseslint.config(
  {
    name: 'atlas/ignores',
    // Boundary fixtures break the rules on purpose; scripts/check-import-boundaries.ts lints them.
    ignores: [
      'dist/',
      'dev-dist/',
      'coverage/',
      '.claude/',
      '**/__fixtures__/import-boundaries.ts',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    name: 'atlas/typescript',
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    name: 'atlas/browser',
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
  { ...reactHooks.configs.flat['recommended-latest'], files: ['src/**/*.{ts,tsx}'] },
  ...Object.entries(LAYER_IMPORTS).map(([layer, allowed]) => boundaryConfig(layer, allowed)),
  {
    name: 'atlas/node-tooling',
    files: ['*.{js,ts}', 'scripts/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    name: 'atlas/plain-js',
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  prettier,
);
