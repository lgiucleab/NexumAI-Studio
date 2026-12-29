/** Tests for which chats stay on the phone. */
import { expect, test } from 'vitest'
import { keepChat } from './computer'
import type { Keep } from './keep'

test('the last 20 opened chats stay', async () => {
  const map = new Map<string, unknown>()
  const keep = {
    get: async (k: string) => map.get(k) ?? null,
    put: async (k: string, v: unknown) => void map.set(k, v),
    drop: async (k: string) => void map.delete(k)
  } as Keep
  const chat = { events: [], at: 1 }
  for (let i = 0; i < 20; i++) {
    await keepChat(keep, `c${i}`, chat)
  }
  // Opened again, so it is not the oldest any more.
  await keepChat(keep, 'c0', chat)
  await keepChat(keep, 'c20', chat)
  expect(map.has('chat:c0')).toBe(true)
  expect(map.has('chat:c1')).toBe(false)
  expect([...map.keys()].filter((k) => k.startsWith('chat:'))).toHaveLength(20)
})
