/**
 * The models each account's CLI offers, by account. Claude Code and Codex are asked when the app
 * starts and when the model menu opens, the others name theirs when a chat starts; both are kept, so the menu has the
 * last known list at once. Until a CLI was asked, the built-in list stands in.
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

/** The list to show: the account's own, else the built-in one of its AI (empty for most). */
export function modelsOf(client: ClientKind, list: ModelList | undefined): ModelList {
  return (
    list ?? {
      main: MODELS[client]?.main.map((m) => m.id) ?? [],
      more: MODELS[client]?.more.map((m) => m.id) ?? []
    }
  )
}
