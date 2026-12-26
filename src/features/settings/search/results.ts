/** Settings search results: every section and searchable row, ranked for a query. */
import type { TFunction } from 'i18next'
import { SETTING_ENTRIES, type SearchableSection, type SettingEntry } from './entries'
import { SECTION_KEYWORDS } from './keywords'
import { rank, type SearchEntry } from './search'

/** Enough to scan; past this the query is too broad to be useful (Orca's cap). */
export const RESULT_LIMIT = 50

/** One result: a section (`id` null, opens at the top) or a row in it. */
export type SettingsResult = {
  key: string
  section: SearchableSection
  id: string | null
  title: string
}

/** The results for `query` over `sections`, best first, and how many more were cut. */
export function settingsResults(
  query: string,
  t: TFunction,
  sections: readonly SearchableSection[]
): { shown: SettingsResult[]; hidden: number } {
  const items: { result: SettingsResult; entry: SearchEntry }[] = sections.flatMap((section) => {
    const title = t(`settings.sections.${section}`)
    const pane = {
      result: { key: section, section, id: null, title },
      entry: { title, keywords: SECTION_KEYWORDS[section], pane: true }
    }
    const rows = (SETTING_ENTRIES[section] ?? []).map((e: SettingEntry) => {
      const rowTitle = t(e.title)
      return {
        result: { key: `${section}/${e.id}`, section, id: e.id, title: rowTitle },
        entry: {
          title: rowTitle,
          description: e.description && t(e.description),
          keywords: e.keywords
        }
      }
    })
    return [pane, ...rows]
  })
  const ranked = rank(query, items, (i) => i.entry).map((r) => r.item.result)
  return { shown: ranked.slice(0, RESULT_LIMIT), hidden: Math.max(0, ranked.length - RESULT_LIMIT) }
}
