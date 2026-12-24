/**
 * Agents (Claude Code, Codex) update by themselves with their own update command, a little after
 * the app starts and then every few hours, when they aren't running (Settings → General).
 */
import { create } from 'zustand'
import { agentsUpdate, type ClientKind } from '../../lib/api'
import { usePolicy } from '../../lib/policy'
import { useApp } from '../../stores/app'
import { reloadModels } from '../../stores/models'
import { useSetup } from '../../stores/setup'

const KEY = 'nexum.updateAgents'
/** How long after the start the first look is, and how often after that. */
export const FIRST = 60_000
export const EVERY = 6 * 60 * 60_000

/** The choice, on this device; on until switched off. */
export const useAgentUpdates = create<{ on: boolean }>()(() => ({
  on: localStorage.getItem(KEY) !== 'off'
}))

/** Changes and saves it. */
export function setAgentUpdates(on: boolean) {
  localStorage.setItem(KEY, on ? 'on' : 'off')
  useAgentUpdates.setState({ on })
}

/** Updates the agents now, and reads the versions and models of those that changed. */
export async function updateAgents() {
  // An organization that holds updates back holds these back too.
  if (!useAgentUpdates.getState().on || (usePolicy.getState().updates ?? 'install') !== 'install') {
    return
  }
  // What failed is tried again next time.
  const changed = await agentsUpdate().catch((): ClientKind[] => [])
  if (changed.length === 0) {
    return
  }
  await useSetup.getState().loadAgents()
  for (const a of useApp.getState().accounts.filter((x) => changed.includes(x.client))) {
    void reloadModels(a)
  }
}

/** Starts the rounds; returns what stops them. */
export function startAgentUpdates() {
  const first = setTimeout(() => void updateAgents(), FIRST)
  const rounds = setInterval(() => void updateAgents(), EVERY)
  return () => {
    clearTimeout(first)
    clearInterval(rounds)
  }
}
