/**
 * Guards the translation files and the language choice: every language has
 * English's keys (plural forms may differ by language), no value is empty, only
 * English and Spanish are marked reviewed, and a chosen language loads on demand.
 */
import { afterEach, expect, test } from 'vitest'
import i18n, {
  LANGUAGES,
  NATIVE_NAMES,
  detectLanguage,
  isMachineTranslated,
  languageChoice,
  setLanguage
} from '.'
import en from './en.json'

/** Every translation file, by language code. */
const files = import.meta.glob<{ default: Record<string, unknown> }>('./*.json', { eager: true })
/** A file's contents by language code. */
const file = (lng: string) => files[`./${lng}.json`]!.default

/** Flattens a nested translation object (arrays included) into dotted key paths. */
const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' ? keys(v as object, `${p}${k}.`) : [`${p}${k}`]
  )

/** Collects every leaf value of a nested translation object. */
const values = (o: object): unknown[] =>
  Object.values(o).flatMap((v) => (typeof v === 'object' ? values(v as object) : [v]))

/** A key without its plural suffix, so languages with more plural forms still match. */
const base = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '')

afterEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage('en')
})

test("Orca's eleven languages, each with a file", () => {
  expect([...LANGUAGES]).toEqual([
    'en',
    'zh',
    'zh-Hant',
    'ko',
    'ja',
    'es',
    'fr',
    'pt',
    'ru',
    'tr',
    'de'
  ])
  expect(Object.keys(files).sort()).toEqual(LANGUAGES.map((l) => `./${l}.json`).sort())
  expect(NATIVE_NAMES.ja).toBe('日本語')
})

test.each(LANGUAGES.filter((l) => l !== 'en'))(
  '%s has every English key and no stray ones',
  (lng) => {
    const want = new Set(keys(en).map(base))
    const got = new Set(keys(file(lng)).map(base))
    expect([...want].filter((k) => !got.has(k))).toEqual([])
    expect([...got].filter((k) => !want.has(k))).toEqual([])
  }
)

test('no empty translations', () => {
  LANGUAGES.forEach((l) => values(file(l)).forEach((v) => expect(v).not.toBe('')))
})

test('only English and Spanish are reviewed', () => {
  const reviewed = LANGUAGES.filter((l) => (file(l)._meta as { reviewed: boolean }).reviewed)
  expect(reviewed).toEqual(['en', 'es'])
})

test('the OS locale picks the closest language, else English', () => {
  expect(detectLanguage('es-MX')).toBe('es')
  expect(detectLanguage('pt-PT')).toBe('pt')
  expect(detectLanguage('zh-CN')).toBe('zh')
  expect(detectLanguage('zh-TW')).toBe('zh-Hant')
  expect(detectLanguage('zh-Hant-HK')).toBe('zh-Hant')
  expect(detectLanguage('de')).toBe('de')
  expect(detectLanguage('nl-NL')).toBe('en')
})

test('choosing a language loads it, remembers it, and flags machine translation', async () => {
  expect(languageChoice()).toBe('system')
  await setLanguage('fr')
  expect(languageChoice()).toBe('fr')
  expect(i18n.language).toBe('fr')
  expect(i18n.t('settings.machineTranslated')).toBe(
    file('fr').settings && (file('fr').settings as Record<string, string>).machineTranslated
  )
  expect(isMachineTranslated('fr')).toBe(true)
  await setLanguage('es')
  expect(isMachineTranslated('es')).toBe(false)
})

test('System follows the OS locale', async () => {
  await setLanguage('system')
  expect(languageChoice()).toBe('system')
  expect(i18n.language).toBe(detectLanguage())
})
