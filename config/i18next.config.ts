/**
 * i18next-cli extraction (spec step 2.16): finds every key the code uses and
 * checks it is in src/i18n/en.json. Run with `--ci`, it fails when a key is
 * missing, so a string can't ship untranslated. Other languages are checked
 * against English by src/i18n/i18n.test.ts.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { defineConfig } from 'i18next-cli'

export default defineConfig({
  locales: ['en'],
  extract: {
    input: ['src/**/*.{ts,tsx}'],
    ignore: ['**/*.test.*', '**/*.spec.*', 'src/test/**'],
    output: 'src/i18n/{{language}}.json',
    defaultNS: false,
    functions: ['t', '*.t'],
    useTranslationNames: ['useTranslation'],
    // Keys built at runtime (t(`settings.${v}`)) are invisible to extraction, so nothing is removed.
    removeUnusedKeys: false,
    sort: false,
    indentation: 2
  }
})
