/** Tests for the model lists: asked of the CLI, kept between starts, and the built-in list until then. */
import { beforeEach, expect, test, vi } from 'vitest'

const accountsModels = vi.fn()
vi.mock('../lib/api', () => ({ accountsModels: (id: string) => accountsModels(id) }))
const { loadAllModels, loadModels, modelsOf, rememberModels, toggleStar, useModels, useStars } =
  await import('./models')
const { MODELS } = await import('../features/chat/models')

beforeEach(() => {
  localStorage.clear()
  accountsModels.mockReset()
  useModels.setState({}, true)
  vi.useRealTimers()
})

test('a list the CLI gives replaces the built-in one, and is kept', async () => {
  expect(modelsOf('claude', undefined, []).main).toContain(MODELS.claude!.main[0].id)
  accountsModels.mockResolvedValue({ main: ['claude-opus-9'], more: [] })
  await loadModels({ id: 'new', client: 'claude' })
  const list = useModels.getState().new
  expect(modelsOf('claude', list, []).main).toEqual(['claude-opus-9'])
  expect(JSON.parse(localStorage.getItem('nexum.models')!).new.main).toEqual(['claude-opus-9'])
})

test('the CLI is asked again only after ten minutes, or when it failed', async () => {
  vi.useFakeTimers()
  accountsModels.mockRejectedValueOnce(new Error('no CLI')).mockResolvedValue(null)
  await loadModels({ id: 'again', client: 'codex' })
  await loadModels({ id: 'again', client: 'codex' })
  await loadModels({ id: 'again', client: 'codex' })
  expect(accountsModels).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(10 * 60_000)
  await loadModels({ id: 'again', client: 'codex' })
  expect(accountsModels).toHaveBeenCalledTimes(3)
})

test('a CLI that only says so in a chat is remembered from there', () => {
  rememberModels('g', ['gemini-5'])
  expect(modelsOf('gemini', useModels.getState().g, []).main).toEqual(['gemini-5'])
})

test('at the start every account is asked, one after the other, also after one that fails', async () => {
  accountsModels
    .mockRejectedValueOnce(new Error('no CLI'))
    .mockResolvedValue({ main: ['claude-opus-9'], more: [] })
  await loadAllModels([
    { id: 's1', client: 'claude' },
    { id: 's2', client: 'gemini' },
    { id: 's3', client: 'claude' }
  ])
  expect(accountsModels.mock.calls).toEqual([['s1'], ['s3']])
  expect(useModels.getState().s3.main).toEqual(['claude-opus-9'])
})

test('starred models come first in their order; one the CLI no longer has is left out', () => {
  for (const id of ['old', 'gone', 'b']) {
    toggleStar(id)
  }
  const stars = useStars.getState()
  expect(JSON.parse(localStorage.getItem('nexum.modelStars')!)).toEqual(['old', 'gone', 'b'])
  expect(modelsOf('claude', { main: ['a', 'b'], more: ['old', 'older'] }, stars)).toEqual({
    main: ['old', 'b', 'a'],
    more: ['older']
  })
  toggleStar('b')
  expect(useStars.getState()).toEqual(['old', 'gone'])
})
