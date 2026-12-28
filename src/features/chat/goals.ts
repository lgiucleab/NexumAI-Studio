/**
 * The goals agents work towards by themselves (`/goal`, Codex), as they last told them. Kept only
 * while the app runs: the agent tells its goal again when it starts.
 */
import { create } from 'zustand'
import type { Goal } from '../../lib/bindings'

/** Each chat's goal, by session id; a chat without one is absent. */
export const useGoals = create<Record<string, Goal>>(() => ({}))

/** Notes what a chat's goal is now; null = it has none any more. */
export function noteGoal(sessionId: string, goal: Goal | null) {
  const { [sessionId]: _, ...rest } = useGoals.getState()
  useGoals.setState(goal ? { ...rest, [sessionId]: goal } : rest, true)
}

/** Whether the chat's agent goes on by itself when its turn ends. */
export const pursues = (sessionId: string) => useGoals.getState()[sessionId]?.status === 'active'
