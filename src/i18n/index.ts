/**
 * i18n setup. Every user-visible string in Nexum comes from these JSON files
 * (rule 5). English and Spanish are reviewed; the other languages (Orca's set)
 * are machine translations, marked `_meta.reviewed: false` in their file.
 * English ships in the main bundle; every other language loads when chosen.
 * The language is the user's choice in settings, else the OS locale ("System").
 */
import i18n, { type BackendModule } from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './en.json'

/** The interface languages, in Orca's order. */
export const LANGUAGES = [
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
] as const

/** One interface language. */
export type Language = (typeof LANGUAGES)[number]

/** What the user picked: a language, or the OS's. */
export type LanguageChoice = Language | 'system'

/** Each language's own name, shown untranslated so anyone can find theirs (Orca's names). */
export const NATIVE_NAMES: Record<Language, string> = {
  en: 'English',
  zh: '中文（简体）',
  'zh-Hant': '繁體中文（台灣）',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  pt: 'Português (Brasil)',
  ru: 'Русский',
  tr: 'Türkçe',
  de: 'Deutsch'
}

/** Every language file but English, each its own chunk. */
const LOADERS = import.meta.glob<{ default: object }>(['./*.json', '!./en.json'])

/** Loads a language's strings when i18next first needs them. */
const backend: BackendModule = {
  type: 'backend',
  init() {},
  read(lng, _ns, done) {
    const load = LOADERS[`./${lng}.json`]
    if (!load) {
      done(null, {})
      return
    }
    load().then(
      (m) => done(null, m.default),
      (e: Error) => done(e, null)
    )
  }
}

/** Picks the language closest to a locale (zh-TW and zh-HK read Traditional Chinese), else English. */
export function detectLanguage(locale: string = navigator.language): Language {
  const l = locale.toLowerCase()
  if (/^zh-(hant|tw|hk|mo)\b/.test(l)) {
    return 'zh-Hant'
  }
  return LANGUAGES.find((x) => l === x.toLowerCase() || l.startsWith(`${x.toLowerCase()}-`)) ?? 'en'
}

/** Where the user's language choice is kept between launches. */
const STORAGE_KEY = 'nexum.language'

/** The user's choice; "system" when none (or an unknown one) is stored. */
export function languageChoice(): LanguageChoice {
  const saved = localStorage.getItem(STORAGE_KEY)
  return LANGUAGES.find((l) => l === saved) ?? 'system'
}

/** The language a choice shows. */
function resolve(choice: LanguageChoice): Language {
  return choice === 'system' ? detectLanguage() : choice
}

/** Switches the interface language (loading it first) and remembers the choice. */
export function setLanguage(choice: LanguageChoice) {
  localStorage.setItem(STORAGE_KEY, choice)
  return i18n.changeLanguage(resolve(choice))
}

/** Whether a loaded language is a machine translation nobody has reviewed yet. */
export function isMachineTranslated(lng: string): boolean {
  const meta = (i18n.getResourceBundle(lng, 'translation') as { _meta?: { reviewed?: boolean } })
    ?._meta
  return meta?.reviewed === false
}

// Awaited so the first render already has the chosen language's strings.
await i18n
  .use(backend)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    // English is bundled above; the backend fetches the rest.
    partialBundledLanguages: true,
    lng: resolve(languageChoice()),
    fallbackLng: 'en',
    // React already escapes rendered text, so i18next must not double-escape it.
    interpolation: { escapeValue: false }
  })

export default i18n
