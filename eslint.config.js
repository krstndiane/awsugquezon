import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/dist/',
    '**/.astro/',
    '**/cdk.out/',
    '**/coverage/',
    '**/test-results/',
    '**/playwright-report/',
  ]),
  js.configs.recommended,
  tseslint.configs.recommended,
  astro.configs.recommended,
  {
    // The 3D home page: drawing code in plain JavaScript around three.js.
    files: ['apps/web/src/grove/*.js', 'apps/web/public/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        [
          ...[
            'document',
            'location',
            'history',
            'innerWidth',
            'innerHeight',
            'scrollY',
            'scrollTo',
          ],
          ...[
            'devicePixelRatio',
            'matchMedia',
            'addEventListener',
            'dispatchEvent',
            'Event',
            'requestAnimationFrame',
            'navigator',
            'window',
          ],
        ].map((name) => [name, 'readonly']),
      ),
    },
    rules: { '@typescript-eslint/ban-ts-comment': 'off' },
  },
  {
    // Rules that need type information, such as unhandled promises.
    files: ['**/*.ts'],
    ignores: ['**/*.astro/*.ts'],
    extends: [tseslint.configs.recommendedTypeCheckedOnly],
    languageOptions: { parserOptions: { projectService: true } },
  },
);
