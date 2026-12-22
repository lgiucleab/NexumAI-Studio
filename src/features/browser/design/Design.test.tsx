/** Tests for Design Mode's rows: picking, writing a note, copying and handing over. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { DesignElement, DesignStep, DesignView } from '../../../lib/api'

const element = (selector: string): DesignElement => ({
  tag: 'button',
  selector,
  name: 'Buy',
  text: 'Buy',
  html: '<button>Buy</button>',
  components: '',
  source: 'src/Pricing.tsx:42',
  styles: [],
  nearby: [],
  rect: { x: 0, y: 0, width: 100, height: 100 }
})
/** The page, as far as the backend tells: what is picked, and the steps it was asked for. */
const page = {
  seq: 0,
  url: 'https://a.com/pricing',
  escaped: false,
  picked: [] as DesignElement[],
  steps: [] as DesignStep[],
  pins: [] as string[]
}
const staged: string[] = []
vi.mock('../../../lib/api', async (real) => ({
  ...(await real<object>()),
  browserDesign: async (
    _tab: string,
    step: DesignStep,
    seen: number | null,
    pins: string[]
  ): Promise<DesignView> => {
    page.steps.push(step)
    page.pins = pins
    if (step === 'clear') {
      page.picked = []
      page.seq += 1
    }
    const { seq, url, escaped } = page
    page.escaped = false
    return {
      url,
      seq,
      escaped,
      width: 800,
      height: 600,
      elements: seen === seq ? null : page.picked
    }
  },
  browserPicture: async () => new ArrayBuffer(8),
  attachmentsStage: async (name: string) => (staged.push(name), `/staged/${name}`)
}))
vi.mock('./picture', async (real) => ({
  ...(await real<object>()),
  cropped: async (_png: unknown, _rects: unknown, _view: unknown, name: string) =>
    new File(['x'], `${name}.png`)
}))
vi.mock('../../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState } = await import('../../../stores/app')
const { session } = await import('../../panes/testing')
const { DesignRow } = await import('./DesignRow')
const { NoteEditor } = await import('./NoteEditor')
const { change, designOf, forgetDesign, useDesign } = await import('./store')

const open = vi.fn(async () => {})
const copied = vi.fn(async () => {})
/** The user clicks an element in the page. */
const pick = (...selectors: string[]) => {
  page.picked = selectors.map(element)
  page.seq += 1
}
const text = en.browser.design

beforeEach(() => {
  Object.assign(page, { seq: 0, escaped: false, picked: [], steps: [], pins: [] })
  staged.length = 0
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: copied },
    configurable: true
  })
  useApp.setState({
    ...initialState,
    open,
    activeProject: 'p1',
    sessions: { p1: [session('s1', { title: 'Fix the pricing page' })] }
  })
  useDesign.setState({ tabs: {}, details: true })
  change('b1', { on: true })
  render(
    <>
      <DesignRow tab="b1" />
      <NoteEditor tab="b1" />
    </>
  )
})
afterEach(cleanup)

/** Writes a note on what is picked. */
async function write(comment: string) {
  const box = await screen.findByRole('textbox', { name: text.what })
  await userEvent.type(box, comment)
  await userEvent.click(screen.getByRole('button', { name: text.add }))
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
}

test('a picked element gets a note, which keeps its pin in the page', async () => {
  pick('button.buy')
  expect(await screen.findByText('button.buy')).toBeInTheDocument()
  expect(screen.getByText('src/Pricing.tsx:42')).toBeInTheDocument()
  // Nothing written yet: nothing to add or send.
  expect(screen.getByRole('button', { name: text.add })).toBeDisabled()
  expect(screen.getByRole('button', { name: text.send })).toBeDisabled()
  await write('Full width')
  const [note] = designOf('b1').notes
  expect(note).toMatchObject({ comment: 'Full width', intent: 'change', url: page.url })
  expect(note.picture?.name).toBe('note-1.png')
  await waitFor(() => expect(page.pins).toEqual(['button.buy']))
  // On another page the pin goes, but the note stays.
  page.url = 'https://a.com/'
  await waitFor(() => expect(page.pins).toEqual(['']))
  expect(screen.getByRole('button', { name: 'Notes: 1' })).toBeInTheDocument()
  page.url = 'https://a.com/pricing'
})

test('the notes and their pictures go into the message box of a new chat, unsent', async () => {
  pick('button.buy')
  await write('Full width')
  await userEvent.click(screen.getByRole('button', { name: text.send }))
  await userEvent.click(await screen.findByRole('menuitem', { name: text.toNew }))
  await waitFor(() => expect(open).toHaveBeenCalledWith({ kind: 'draft', projectId: 'p1' }))
  const { prefill, prefillFiles } = useApp.getState()
  expect(prefill.p1).toContain('**Feedback:** Full width')
  expect(prefill.p1).toContain('**HTML:**')
  expect(prefillFiles.p1).toEqual(['/staged/note-1.png'])
  expect(designOf('b1')).toMatchObject({ on: false, notes: [] })
  expect(page.steps.at(-1)).toBe('stop')
})

test('Grab copies what is clicked and picks nothing', async () => {
  await userEvent.click(screen.getByRole('radio', { name: text.grab }))
  pick('button.buy')
  await waitFor(() => expect(copied).toHaveBeenCalledOnce())
  expect(copied.mock.calls[0]).toEqual([expect.stringContaining('**Selector:** `button.buy`')])
  await waitFor(() => expect(designOf('b1').picked).toEqual([]))
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('Esc in the page lets go first, then ends Design Mode', async () => {
  pick('button.buy')
  await screen.findByRole('textbox')
  page.escaped = true
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  expect(designOf('b1').on).toBe(true)
  page.escaped = true
  await waitFor(() => expect(designOf('b1').on).toBe(false))
  await waitFor(() => expect(page.steps.at(-1)).toBe('stop'))
})

test('a wider pick and another element are asked of the page', async () => {
  pick('b')
  await screen.findByRole('textbox')
  await userEvent.click(screen.getByRole('button', { name: text.parent }))
  await userEvent.click(screen.getByRole('button', { name: text.element }))
  expect(page.steps).toContain('parent')
  expect(page.steps).toContain('more')
  pick('b', 'h1')
  expect(await screen.findByText('Elements: 2')).toBeInTheDocument()
})

test('a note can be taken away, and a closed tab leaves nothing', async () => {
  pick('button.buy')
  await write('Full width')
  fireEvent.click(screen.getByRole('button', { name: 'Notes: 1' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Remove note 1' }))
  expect(designOf('b1').notes).toEqual([])
  act(() => forgetDesign(new Set(['b2'])))
  expect(useDesign.getState().tabs).toEqual({})
})
