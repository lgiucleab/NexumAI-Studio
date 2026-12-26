/**
 * The models each account's CLI offers, by account. Claude Code and Codex are asked when the app
 * starts and when the model menu opens, the others name theirs when a chat starts; both are kept, so the menu has the
 * last known list at once. Until a CLI was asked, the built-in list stands in. The models the user
 * starred come first in every list.
 */
import { create } from 'zustand'
import { MODELS } from '../features/chat/models'
import * as api from '../lib/api'
import type { Account, ClientKind, ModelList } from '../lib/api'

const KEY = 'nexum.models'
/** How long an answer counts as new, in ms. */
const FRESH = 10 * 60_000

/** The kept lists. */
function saved(): Record<string, ModelList> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

/** The lists, by account id. */
export const useModels = create<Record<string, ModelList>>()(() => saved())

const STARS = 'nexum.modelStars'

/** The ids of the starred models, in the order they were starred. */
export const useStars = create<string[]>()(() => {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(STARS) ?? '[]')
    return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
})

/** Stars a model, or takes its star off. */
export function toggleStar(id: string) {
  const now = useStars.getState()
  const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id]
  useStars.setState(next, true)
  localStorage.setItem(STARS, JSON.stringify(next))
}

/** Moves a starred model one place: `by` is -1 (up) or 1 (down). */
export function moveStar(id: string, by: -1 | 1) {
  const next = [...useStars.getState()]
  const at = next.indexOf(id)
  if (at === -1 || !(at + by in next)) {
    return
  }
  next.splice(at + by, 0, ...next.splice(at, 1))
  useStars.setState(next, true)
  localStorage.setItem(STARS, JSON.stringify(next))
}

const NAMES = 'nexum.modelNames'

/** The names the user gave models, by id. */
export const useModelNames = create<Record<string, string>>()(() => {
  try {
    const names = Object.entries(JSON.parse(localStorage.getItem(NAMES) ?? '{}') ?? {})
    return Object.fromEntries(names.filter((n): n is [string, string] => typeof n[1] === 'string'))
  } catch {
    return {}
  }
})

/** Names a model; an empty name gives back its own. */
export function renameModel(id: string, name: string) {
  const { [id]: _, ...rest } = useModelNames.getState()
  const next = name.trim() ? { ...rest, [id]: name.trim() } : rest
  useModelNames.setState(next, true)
  localStorage.setItem(NAMES, JSON.stringify(next))
}

/** When each account's CLI was last asked. */
const asked = new Map<string, number>()

/** Shows and keeps an account's list. */
function keep(accountId: string, list: ModelList) {
  useModels.setState({ [accountId]: list })
  localStorage.setItem(KEY, JSON.stringify(useModels.getState()))
}

/** Asks an account's CLI for its models, unless it was asked just now. */
export async function loadModels({ id: accountId, client }: Pick<Account, 'id' | 'client'>) {
  if (client !== 'claude' && client !== 'codex') {
    return
  }
  if (Date.now() - (asked.get(accountId) ?? -Infinity) < FRESH) {
    return
  }
  asked.set(accountId, Date.now())
  try {
    const list = await api.accountsModels(accountId)
    if (list) {
      keep(accountId, list)
    }
  } catch {
    // The last known list stays; the next look asks again.
    asked.delete(accountId)
  }
}

/** Asks every account's CLI, one after the other, so the menu is up to date before it opens. */
export async function loadAllModels(accounts: Pick<Account, 'id' | 'client'>[]) {
  for (const account of accounts) {
    await loadModels(account)
  }
}

/** Asks again now, after the CLI was updated. */
export function reloadModels(account: Pick<Account, 'id' | 'client'>) {
  asked.delete(account.id)
  return loadModels(account)
}

/** Keeps the models a chat's CLI named when it started. */
export function rememberModels(accountId: string, main: string[]) {
  keep(accountId, { main, more: [] })
}

/**
 * The list to show: the account's own, else the built-in one of its AI (empty for most). Starred
 * models come first; one its CLI no longer has is not in it.
 */
export function modelsOf(
  client: ClientKind,
  list: ModelList | undefined,
  stars: string[]
): ModelList {
  const { main, more } = list ?? {
    main: MODELS[client]?.main.map((m) => m.id) ?? [],
    more: MODELS[client]?.more.map((m) => m.id) ?? []
  }
  const first = stars.filter((id) => main.includes(id) || more.includes(id))
  const rest = (ids: string[]) => ids.filter((id) => !first.includes(id))
  return { main: [...first, ...rest(main)], more: rest(more) }
}
