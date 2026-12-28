/** Tests for the message composer. */
import { act, fireEvent, render as mount, screen, within } from '@testing-library/react'
import type { RenderOptions } from '@testing-library/react'
import type { ReactElement } from 'react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { Account, FollowUp } from '../../lib/api'
import { TooltipProvider } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import { Composer, type ComposerProps } from './Composer'
import { ConvertError } from './image-convert/convert'
import type * as Convert from './image-convert/convert'

// Workers don't run in happy-dom (e2e/viewers.spec.ts decodes a real TIFF): the converter is swapped.
let convertBytes: (bytes: ArrayBuffer) => Promise<ArrayBuffer> = async () =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer
vi.mock('./image-convert/convert', async (orig) => {
  const real = await orig<typeof Convert>()
  return { ...real, convertForAgent: (f: File) => real.convertForAgent(f, (b) => convertBytes(b)) }
})

/** Renders inside the tooltips' provider, as the app does. */
const render = (ui: ReactElement, options: RenderOptions = {}) =>
  mount(ui, { wrapper: TooltipProvider, ...options })

const account: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}
/** The model window's row for `name`. */
const modelRow = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}`) })

/** Composer props for an idle session, with overrides. */
const props = (extra: Partial<ComposerProps> = {}): ComposerProps => ({
  account,
  accounts: [account],
  isDraft: false,
  running: false,
  options: { model: null, effort: null, permissionMode: null },
  context: null,
  onSend: vi.fn(async () => true),
  onStop: vi.fn(),
  onOptions: vi.fn(),
  onAccount: vi.fn(),
  stageFile: vi.fn(async (name: string) => `/staged/${name}`),
  ...extra
})

test('composer sends on Enter and keeps Shift+Enter as newline', async () => {
  const p = props()
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'line one{Shift>}{Enter}{/Shift}line two')
  expect(p.onSend).not.toHaveBeenCalled()
  await userEvent.type(box, '{Enter}')
  expect(p.onSend).toHaveBeenCalledWith('line one\nline two', [])
  expect(box).toHaveValue('')
})

test('composer keeps the text when sending fails', async () => {
  const p = props({ onSend: vi.fn(async () => false) })
  render(<Composer {...p} />)
  await userEvent.type(screen.getByRole('textbox'), 'hello{Enter}')
  expect(screen.getByRole('textbox')).toHaveValue('hello')
})

test('composer shows Stop while the session is running', async () => {
  const p = props({ running: true })
  render(<Composer {...p} />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.stop }))
  expect(p.onStop).toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: en.chat.send })).toBeNull()
})

test('draft cannot send until an account is chosen', async () => {
  const p = props({ isDraft: true, account: undefined })
  render(<Composer {...p} />)
  await userEvent.type(screen.getByRole('textbox'), 'hi{Enter}')
  expect(p.onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: en.chat.send })).toBeDisabled()
  expect(screen.getByRole('button', { name: en.chat.pickAccount })).toBeInTheDocument()
})

test('context use is shown as a ring labelled with the percentage', () => {
  render(
    <TooltipProvider>
      <Composer {...props({ context: { used: 220000, total: 1000000 } })} />
    </TooltipProvider>
  )
  expect(screen.getByRole('button', { name: '22% context' })).toBeInTheDocument()
})

test('the model button shows the reported model and effort; the menu sets both', async () => {
  const p = props({ options: { model: null, effort: 'high', permissionMode: null } })
  render(<Composer {...p} reportedModel="claude-opus-5-5" />)
  const button = screen.getByRole('button', { name: /^Default \(Opus 5\.5\)\s*High$/ })
  await userEvent.click(button)
  // The newest model of each family, by exact name.
  for (const name of ['Opus 5.6', 'Sonnet 5.6', 'Fable 5.2', 'Haiku 5.5']) {
    expect(modelRow(name)).toBeInTheDocument()
  }
  await userEvent.click(modelRow('Sonnet 5.6'))
  expect(p.onOptions).toHaveBeenCalledWith({ model: 'claude-sonnet-5-6' })
  await userEvent.click(button)
  const slider = screen.getByRole('slider')
  slider.focus()
  fireEvent.keyDown(slider, { key: 'ArrowRight' })
  expect(p.onOptions).toHaveBeenCalledWith({ effort: 'xhigh' })
})

test('while the chat is handed off the model button says so', () => {
  render(<Composer {...props()} handingOff />)
  expect(screen.getByRole('button', { name: en.chat.handOff.working })).toBeDisabled()
})

test('the send-later menu lists the windows and disables one with no reading', async () => {
  const p = props({
    queue: {
      windows: [
        { window: 'five_hour', resetsAt: Date.now() + 3_600_000 },
        { window: 'seven_day', resetsAt: null }
      ],
      onQueue: vi.fn(async () => true)
    }
  })
  render(<Composer {...p} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'later' } })
  await userEvent.click(screen.getByRole('button', { name: en.queue.sendLater }))
  const items = screen.getAllByRole('menuitem')
  expect(items[0]).toHaveTextContent(en.queue.fiveHour)
  expect(items[0]).not.toHaveAttribute('aria-disabled')
  expect(items[1]).toHaveTextContent(en.queue.noReading)
  expect(items[1]).toHaveAttribute('aria-disabled', 'true')
})

test('the message box says which account answers, and Send later only with something to send', () => {
  const p = props({ queue: { windows: [], onQueue: vi.fn() } })
  render(<Composer {...p} />)
  expect(screen.getByRole('button', { name: 'Claude · Work' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.queue.sendLater })).toBeNull()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'later' } })
  expect(screen.getByRole('button', { name: en.queue.sendLater })).toHaveTextContent(
    en.queue.sendLater
  )
})

test('queuing hands over the text and reset time, then clears the box', async () => {
  const at = Date.now() + 3_600_000
  const onQueue = vi.fn(async () => true)
  render(
    <Composer
      {...props({ queue: { windows: [{ window: 'five_hour', resetsAt: at }], onQueue } })}
    />
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'later' } })
  await userEvent.click(screen.getByRole('button', { name: en.queue.sendLater }))
  await userEvent.click(screen.getByRole('menuitem'))
  expect(onQueue).toHaveBeenCalledWith('later', 'five_hour', at)
  expect(screen.getByRole('textbox')).toHaveValue('')
})

test('a reset already past is disabled', async () => {
  const p = props({
    queue: { windows: [{ window: 'five_hour', resetsAt: Date.now() - 1000 }], onQueue: vi.fn() }
  })
  render(<Composer {...p} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'later' } })
  await userEvent.click(screen.getByRole('button', { name: en.queue.sendLater }))
  expect(screen.getByRole('menuitem')).toHaveAttribute('aria-disabled', 'true')
})

test('@ lists project files; Enter inserts the path instead of sending', async () => {
  const files = vi.fn(async () => ['src/main.rs', 'docs/readme.md'])
  const p = props({ files })
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'fix @mai')
  expect(await screen.findByRole('option', { name: 'src/main.rs' })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'docs/readme.md' })).not.toBeInTheDocument()
  await userEvent.type(box, '{Enter}')
  expect(box).toHaveValue('fix @src/main.rs ')
  expect(p.onSend).not.toHaveBeenCalled()
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(files).toHaveBeenCalledTimes(1)
})

test("/ lists the account's commands, marks skills, and arrows move the choice", async () => {
  const p = props({ commands: { names: ['recap', 'sp:review'], skills: ['sp:review'] } })
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '/')
  expect(screen.getByRole('option', { name: /sp:review/ })).toHaveTextContent(en.chat.mention.skill)
  // Nexum's own /plan comes first.
  await userEvent.type(box, '{ArrowDown}{ArrowDown}{Tab}')
  expect(box).toHaveValue('/sp:review ')
})

test('/ without a command list says when commands appear; Esc closes the menu', async () => {
  render(<Composer {...props({ commands: null })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '/')
  expect(screen.getByText(en.chat.mention.noCommands)).toBeInTheDocument()
  await userEvent.type(box, '{Escape}')
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})

test('while files load the menu says so, and Enter neither sends nor inserts', async () => {
  let done: (f: string[]) => void = () => {}
  const p = props({ files: () => new Promise((r) => (done = r)) })
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '@ma')
  expect(screen.getByText(en.chat.mention.loading)).toBeInTheDocument()
  await userEvent.type(box, '{Enter}')
  expect(p.onSend).not.toHaveBeenCalled()
  expect(box).toHaveValue('@ma')
  done(['src/main.rs'])
  expect(await screen.findByRole('option', { name: 'src/main.rs' })).toBeInTheDocument()
})

test('moving the caret into an @ word without typing still loads the files', async () => {
  const files = vi.fn(async () => ['src/main.rs'])
  render(<Composer {...props({ files, initialText: 'see @ma later' })} />)
  const box = screen.getByRole('textbox') as HTMLTextAreaElement
  // No menu until the box has focus.
  expect(screen.queryByText(en.chat.mention.files)).not.toBeInTheDocument()
  box.focus()
  box.setSelectionRange(7, 7)
  fireEvent.select(box)
  expect(await screen.findByRole('option', { name: 'src/main.rs' })).toBeInTheDocument()
})

test('no / menu where neither the CLI nor Nexum has commands', async () => {
  // Without modes there is no plan mode either.
  const pi: Account = { ...account, client: 'pi' }
  render(<Composer {...props({ account: pi, accounts: [pi], commands: undefined })} />)
  await userEvent.type(screen.getByRole('textbox'), '/')
  expect(screen.queryByText(en.chat.mention.commands)).not.toBeInTheDocument()
})

test('a file sent from the Files tab is added as @path, only to its own composer', async () => {
  const { mention } = await import('./mentions')
  render(<Composer {...props({ id: 's1' })} />)
  const box = screen.getByRole('textbox') as HTMLTextAreaElement
  await userEvent.type(box, 'look at')
  act(() => mention('s2', 'other.ts'))
  expect(box.value).toBe('look at')
  act(() => mention('s1', 'src/my file.ts'))
  expect(box.value).toBe('look at @"src/my file.ts" ')
})

test('text put in a composer from elsewhere is added to its box, focused, and never sent', async () => {
  const { fillComposer } = await import('./mentions')
  const onSend = vi.fn(async () => true)
  render(<Composer {...props({ id: 's1', onSend })} />)
  const box = screen.getByRole('textbox') as HTMLTextAreaElement
  await userEvent.type(box, 'Hi')
  box.blur()
  expect(fillComposer('s2', 'no')).toBe(false)
  let received = false
  act(() => {
    received = fillComposer('s1', 'An answer.')
  })
  expect(received).toBe(true)
  expect(box.value).toBe('Hi\n\nAn answer.')
  expect(box).toHaveFocus()
  // Empty text only moves the focus.
  box.blur()
  act(() => void fillComposer('s1', ''))
  expect(box.value).toBe('Hi\n\nAn answer.')
  expect(box).toHaveFocus()
  expect(onSend).not.toHaveBeenCalled()
})

test('an OpenCode account offers its own models and modes, and no effort', async () => {
  const opencode: Account = { ...account, client: 'open_code' }
  const p = props({
    account: opencode,
    accounts: [opencode],
    cliOptions: { models: ['opencode/big-pickle', 'opencode/beam-free'], modes: ['build', 'plan'] }
  })
  render(<Composer {...p} />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.options.modelDefault }))
  expect(screen.queryByRole('slider')).toBeNull()
  expect(modelRow('big-pickle')).toBeInTheDocument()
  await userEvent.click(modelRow('beam-free'))
  expect(p.onOptions).toHaveBeenCalledWith({ model: 'opencode/beam-free' })
  await userEvent.click(screen.getByRole('button', { name: en.chat.options.build }))
  await userEvent.click(
    screen.getByRole('menuitemradio', { name: new RegExp(en.chat.options.plan) })
  )
  expect(p.onOptions).toHaveBeenCalledWith({ permissionMode: 'plan' })
  expect(
    screen.queryByRole('menuitemradio', { name: new RegExp(en.chat.options.acceptEdits) })
  ).toBeNull()
})

test("an OpenCode pill shows the default for a value OpenCode doesn't offer", () => {
  // A draft switched over from a Claude account keeps Claude's choices; OpenCode ignores them.
  const opencode: Account = { ...account, client: 'open_code' }
  render(
    <Composer
      {...props({
        account: opencode,
        accounts: [opencode],
        options: { model: 'opus', effort: null, permissionMode: 'acceptEdits' },
        cliOptions: { models: ['opencode/big-pickle'], modes: ['build', 'plan'] }
      })}
    />
  )
  expect(screen.getByRole('button', { name: en.chat.options.modelDefault })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.chat.options.build })).toBeInTheDocument()
})

test('an agent that reports no modes has no mode pill, and modes that skip questions are left out', async () => {
  const pi: Account = { ...account, client: 'pi' }
  const { unmount } = render(
    <Composer
      {...props({ account: pi, accounts: [pi], cliOptions: { models: ['m'], modes: [] } })}
    />
  )
  expect(screen.getAllByRole('button', { name: en.chat.options.modelDefault })).toHaveLength(1)
  unmount()
  const qwen: Account = { ...account, client: 'qwen' }
  const url = 'https://agentclientprotocol.com/protocol/session-modes#agent'
  const p = props({
    account: qwen,
    accounts: [qwen],
    cliOptions: { models: [], modes: ['plan', 'yolo', url] }
  })
  render(<Composer {...p} />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.options.defaultModel }))
  expect(screen.queryByRole('menuitem', { name: /yolo/ })).toBeNull()
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'agent' }))
  expect(p.onOptions).toHaveBeenCalledWith({ permissionMode: url })
})

/** A file of `size` bytes whose contents start with `head`. */
const file = (name: string, type: string, size: number, head = '\x89PNG') =>
  new File([head, new Uint8Array(Math.max(0, size - head.length))], name, { type })

/** Pastes files into the composer's text box. */
const paste = (files: File[]) =>
  act(async () => {
    fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files, getData: () => '' } })
  })

test('a pasted image becomes a chip that can be removed', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  render(<Composer {...props()} />)
  await paste([file('shot.png', 'image/png', 10)])
  const remove = await screen.findByRole('button', { name: 'Remove shot.png' })
  await userEvent.click(remove)
  expect(screen.queryByRole('button', { name: 'Remove shot.png' })).toBeNull()
})

test('too big and unsupported files are refused with the reason', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  render(<Composer {...props()} />)
  await paste([file('big.png', 'image/png', 6 * 1024 * 1024)])
  expect(await screen.findByText('big.png is larger than 5 MB')).toBeInTheDocument()
  await paste([file('a.docx', 'application/msword', 2 * 1024 * 1024)])
  expect(await screen.findByText(en.chat.attach.type)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
})

/** Pastes text into the composer's text box; whether the box is left to insert it itself. */
const pasteText = async (said: string) => {
  let normal = false
  await act(async () => {
    const clipboardData = { files: [], getData: () => said }
    normal = fireEvent.paste(screen.getByRole('textbox'), { clipboardData })
  })
  return normal
}

test('a long pasted text becomes a file; a short one, or ⇧ with the keys, stays text', async () => {
  const p = props()
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  const long = 'é'.repeat(16 * 1024)
  expect(await pasteText(long.slice(1))).toBe(true)
  fireEvent.keyDown(box, { key: 'V', shiftKey: true, metaKey: true })
  expect(await pasteText(long)).toBe(true)
  // Over what a file may hold.
  fireEvent.keyDown(box, { key: 'v', metaKey: true })
  expect(await pasteText('x'.repeat(1024 * 1024 + 1))).toBe(true)
  expect(p.stageFile).not.toHaveBeenCalled()
  expect(await pasteText(long)).toBe(false)
  expect(await screen.findByRole('button', { name: 'Remove Pasted text' })).toBeInTheDocument()
  expect(box).toHaveValue('')
})

test('a long pasted text that cannot be a file goes where the caret was', async () => {
  const p = props({ stageFile: vi.fn(() => Promise.reject(new Error('full'))) })
  render(<Composer {...p} />)
  const box = screen.getByRole<HTMLTextAreaElement>('textbox')
  await userEvent.type(box, 'ab')
  box.setSelectionRange(1, 1)
  const long = 'x'.repeat(32 * 1024)
  await pasteText(long)
  await vi.waitFor(() => expect(box).toHaveValue(`a${long}b`))
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
})

test('the pasted text opens from its chip and goes back in the message', async () => {
  render(<Composer {...props()} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'Look:')
  const long = 'x'.repeat(32 * 1024)
  await pasteText(long)
  vi.spyOn(api, 'attachmentsRead').mockResolvedValue(new TextEncoder().encode(long).buffer)
  await userEvent.click(await screen.findByRole('button', { name: /^Pasted text 33 kB$/ }))
  await userEvent.click(await screen.findByRole('button', { name: en.chat.pasted.use }))
  expect(box).toHaveValue(`Look:\n\n${long}`)
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
})

test('each permission mode says what it does, and the one in use is marked', async () => {
  render(<Composer {...props()} />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.options.ask }))
  const about = en.chat.options.about.claude
  for (const text of [about.own, about.acceptEdits, about.plan]) {
    expect(screen.getByText(text)).toBeInTheDocument()
  }
  const marked = screen.getAllByRole('menuitemradio', { checked: true })
  expect(marked.map((x) => x.textContent)).toEqual([en.chat.options.ask + about.own])
})

test('back on the default, the model picked before is not called the default', async () => {
  const at = (model: string | null) =>
    props({
      options: { model, effort: null, permissionMode: null },
      reportedModel: 'claude-haiku-5-5'
    })
  const { rerender } = render(<Composer {...at('claude-haiku-5-5')} />)
  await userEvent.click(screen.getByRole('button', { name: /^Haiku 5\.5/ }))
  await userEvent.click(modelRow(en.chat.options.modelDefault))
  rerender(<Composer {...at(null)} />)
  expect(screen.getByRole('button', { name: /^Default model/ })).toBeInTheDocument()
})

test('a pasted TIFF attaches as a JPEG; a multi-page one is refused with the reason', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  const p = props()
  render(<Composer {...p} />)
  await paste([file('scan.tiff', 'image/tiff', 20, 'II*\x00')])
  expect(await screen.findByRole('button', { name: 'Remove scan.jpg' })).toBeInTheDocument()
  expect(p.stageFile).toHaveBeenCalledWith('scan.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))
  convertBytes = async () => {
    throw new ConvertError('pages')
  }
  await paste([file('pages.tif', 'image/tiff', 20, 'II*\x00')])
  expect(
    await screen.findByText(en.chat.attach.pages.replace('{{name}}', 'pages.tif'))
  ).toBeInTheDocument()
})

test('sending passes the attachments and clears them; a failed send keeps them', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  const onSend = vi.fn(async () => false)
  const pickFiles = vi.fn(async () => ['/home/u/notes.md'])
  render(
    <TooltipProvider>
      <Composer {...props({ onSend, pickFiles })} />
    </TooltipProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: en.chat.attach.button }))
  await paste([file('shot.png', 'image/png', 10)])
  await userEvent.type(screen.getByRole('textbox'), 'look{Enter}')
  const sent = onSend.mock.calls[0] as unknown as [string, unknown[]]
  expect(sent[0]).toBe('look')
  expect(sent[1]).toEqual([{ path: '/home/u/notes.md' }, { path: '/staged/shot.png' }])
  expect(screen.getByRole('button', { name: 'Remove notes.md' })).toBeInTheDocument()
  onSend.mockResolvedValue(true)
  await userEvent.type(screen.getByRole('textbox'), '{Enter}')
  expect(screen.queryByRole('button', { name: 'Remove notes.md' })).toBeNull()
})

test('files past the limit are refused with the reason', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  render(<Composer {...props()} />)
  await paste(Array.from({ length: 98 }, (_, i) => file(`${i}.png`, 'image/png', 10)))
  await paste(Array.from({ length: 4 }, (_, i) => file(`x${i}.png`, 'image/png', 10)))
  expect(await screen.findByText(en.chat.attach.tooMany)).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(8)
  await userEvent.click(screen.getByRole('button', { name: 'and 92 more' }))
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(100)
})

test('attachments can be sent without text', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  const p = props()
  render(<Composer {...p} />)
  await paste([file('shot.png', 'image/png', 10)])
  await userEvent.type(screen.getByRole('textbox'), '{Enter}')
  expect(p.onSend).toHaveBeenCalledWith('', [{ path: '/staged/shot.png' }])
})

/** Drags the open effort slider from the middle to `fraction` of its width and releases it. */
function dragSlider(fraction: number) {
  // The track takes the pointer; the role=slider thumb inside it is Radix's focusable handle.
  const slider = document.querySelector<HTMLElement>('[data-slot="effort-slider-track"]')!
  slider.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 200, height: 20, right: 200, bottom: 20, x: 0, y: 0 }) as DOMRect
  slider.setPointerCapture = () => {}
  slider.hasPointerCapture = () => false
  slider.releasePointerCapture = () => {}
  const at = { pointerId: 1, button: 0, clientY: 10 }
  fireEvent.pointerDown(slider, { ...at, clientX: 100, buttons: 1 })
  fireEvent.pointerMove(slider, { ...at, clientX: 200 * fraction, buttons: 1 })
  fireEvent.pointerUp(slider, { ...at, clientX: 200 * fraction, buttons: 0 })
}

test('dragging the effort slider to a level saves it on release', async () => {
  const p = props({ options: { model: null, effort: 'high', permissionMode: null } })
  render(<Composer {...p} />)
  await userEvent.click(screen.getByRole('button', { name: /High/ }))
  dragSlider(0)
  expect(p.onOptions).toHaveBeenCalledWith({ effort: 'low' })
})

test.each([
  ['claude', '#d97757'],
  ['codex', '#7a9dff']
] as const)("the effort slider's top-level glow takes the %s colour", async (client, color) => {
  render(
    <Composer {...props({ account: { ...account, client }, accounts: [{ ...account, client }] })} />
  )
  await userEvent.click(screen.getByRole('button', { name: /Default.*Medium/ }))
  const slider = document.querySelector<HTMLElement>('[data-slot="effort-slider"]')
  expect(slider?.style.getPropertyValue('--color-primary')).toBe(color)
})

test('composer shows the new placeholder and a round send button', () => {
  render(<Composer {...props()} />)
  expect(
    screen.getByPlaceholderText('Ask anything, @ to mention files, / for commands')
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.chat.send })).toHaveClass('rounded-full')
  expect(screen.queryByRole('button', { name: /mic|voice|micr/i })).toBeNull()
})

test('the composer lines up with the centred message column', () => {
  const { container } = render(<Composer {...props()} />)
  expect(container.firstElementChild).toHaveClass('mx-auto', 'max-w-(--chat-content-max-width)')
})

test('the message box has an accessible name', () => {
  render(<Composer {...props()} />)
  expect(screen.getByRole('textbox', { name: en.chat.placeholder })).toBeInTheDocument()
})

test("footer, as Orca's: attach, the account and the permission pill left, the model pill and a round send right", () => {
  render(
    <TooltipProvider>
      <Composer {...props({ pickFiles: vi.fn(async () => []) })} />
    </TooltipProvider>
  )
  expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', en.chat.placeholder)
  const box = screen.getByRole('textbox').closest<HTMLElement>('[data-composer-box]')!
  const buttons = within(box).getAllByRole('button')
  expect(buttons[0]).toHaveAccessibleName(en.chat.attach.button)
  expect(buttons[1]).toHaveTextContent('Claude · Work')
  expect(buttons[2]).toHaveTextContent(en.chat.options.ask)
  const send = buttons.at(-1)!
  expect(send).toHaveAccessibleName(en.chat.send)
  expect(send).toHaveClass('size-8', 'rounded-full')
})

test('under the box: the folder (a click copies its path) and the branch', async () => {
  const writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(
    <TooltipProvider>
      <Composer {...props({ place: { path: '/repo/demo-app', branch: 'nexum/login-fix' } })} />
    </TooltipProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: 'demo-app' }))
  expect(writeText).toHaveBeenCalledWith('/repo/demo-app')
  expect(screen.getByText('nexum/login-fix')).toBeInTheDocument()
})

test('a new worktree with a setup script offers a Run setup script box', async () => {
  const onToggle = vi.fn()
  const p = props({ isDraft: true, setup: { on: true, onToggle } })
  render(<Composer {...p} />)
  const box = screen.getByRole('checkbox', { name: en.hooks.runSetup })
  expect(box).toBeChecked()
  await userEvent.click(box)
  expect(onToggle).toHaveBeenCalled()
  render(<Composer {...props({ isDraft: true })} />)
  expect(screen.getAllByRole('checkbox', { name: en.hooks.runSetup })).toHaveLength(1)
})

/** What a saved chat's composer gets for its queue, with overrides. */
const followUps = (extra: Partial<NonNullable<ComposerProps['followUps']>> = {}) => ({
  queues: true,
  steers: true,
  editing: null,
  onQueue: vi.fn(async () => true),
  onSave: vi.fn(async () => true),
  onCancelEdit: vi.fn(),
  onSteerFirst: vi.fn(),
  ...extra
})

test('while the agent works Enter queues, ⌘Enter steers, and both steer the first with nothing typed', async () => {
  const f = followUps()
  const p = props({ running: true, followUps: f })
  render(<Composer {...p} />)
  const box = screen.getByPlaceholderText(en.followUps.placeholder)
  await userEvent.type(box, 'later{Enter}')
  expect(f.onQueue).toHaveBeenCalledWith('later', [])
  expect(box).toHaveValue('')
  fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, metaKey: true })
  expect(f.onSteerFirst).toHaveBeenCalledOnce()
  await userEvent.type(box, 'now')
  fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, metaKey: true })
  expect(p.onSend).toHaveBeenCalledWith('now', [])
  expect(f.onQueue).toHaveBeenCalledOnce()
})

test('with queueing off, Enter steers and ⌘Enter queues', async () => {
  const f = followUps({ queues: false })
  const p = props({ running: true, followUps: f })
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'now{Enter}')
  expect(p.onSend).toHaveBeenCalledWith('now', [])
  await userEvent.type(box, 'later')
  fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true, metaKey: true })
  expect(f.onQueue).toHaveBeenCalledWith('later', [])
})

test('an idle chat sends with Enter whatever the setting', async () => {
  const f = followUps()
  const p = props({ followUps: f })
  render(<Composer {...p} />)
  await userEvent.type(screen.getByRole('textbox'), 'hi{Enter}')
  expect(p.onSend).toHaveBeenCalledWith('hi', [])
  expect(f.onQueue).not.toHaveBeenCalled()
})

test('what is unsent is told as it is typed, without a waiting message being edited', async () => {
  const onUnsent = vi.fn()
  const waiting = { id: 'f1', text: 'waits', attachments: [] } as unknown as FollowUp
  const p = props({ onUnsent })
  const { rerender } = render(<Composer {...p} />)
  await userEvent.type(screen.getByRole('textbox'), 'hi')
  expect(onUnsent).toHaveBeenLastCalledWith('hi', [])
  rerender(<Composer {...p} followUps={followUps({ editing: waiting })} />)
  expect(screen.getByRole('textbox')).toHaveValue('waits')
  await userEvent.type(screen.getByRole('textbox'), '!')
  expect(onUnsent).toHaveBeenLastCalledWith('hi', [])
})

test('editing a queued message borrows the box and gives back what was typed', async () => {
  const editing = {
    id: 'f1',
    sessionId: 's1',
    text: 'queued',
    attachments: [{ name: 'a.png', mime: 'image/png', path: '/a.png' }],
    paused: false
  }
  const { rerender } = render(<Composer {...props({ running: true, followUps: followUps() })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'my draft')
  const f = followUps({ editing })
  const p = props({ running: true, followUps: f })
  rerender(<Composer {...p} />)
  expect(box).toHaveValue('queued')
  expect(screen.getByText('a.png')).toBeInTheDocument()
  await userEvent.type(box, ' twice{Enter}')
  expect(f.onSave).toHaveBeenCalledWith('f1', 'queued twice', [{ path: '/a.png' }])
  expect(f.onQueue).not.toHaveBeenCalled()
  await userEvent.type(box, '{Escape}')
  expect(f.onCancelEdit).toHaveBeenCalled()
  rerender(<Composer {...props({ running: true, followUps: followUps() })} />)
  expect(box).toHaveValue('my draft')
  expect(screen.queryByText('a.png')).toBeNull()
})

test('/plan turns plan mode on and keeps the prompt; the chip goes back to the mode before', async () => {
  const p = props({ options: { model: null, effort: null, permissionMode: 'acceptEdits' } })
  const { rerender } = render(<Composer {...p} />, { wrapper: TooltipProvider })
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '/plan Add a cache')
  expect(p.onOptions).toHaveBeenCalledExactlyOnceWith({ permissionMode: 'plan' })
  expect(box).toHaveValue('Add a cache')
  rerender(<Composer {...p} options={{ ...p.options, permissionMode: 'plan' }} />)
  // The permission pill keeps the mode that is waiting.
  expect(screen.getByRole('button', { name: en.chat.options.acceptEdits })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.chat.own.planOff }))
  expect(p.onOptions).toHaveBeenLastCalledWith({ permissionMode: 'acceptEdits' })
})

test('/btw sends to a side chat until its chip is closed; the chat gets nothing', async () => {
  const onSide = vi.fn(async () => true)
  const p = props({ onSide, running: true, commands: null })
  render(<Composer {...p} />, { wrapper: TooltipProvider })
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '/bt{Enter}')
  expect(box).toHaveValue('')
  expect(screen.getByText(en.chat.own.sideChip)).toBeInTheDocument()
  await userEvent.type(box, 'Why?{Enter}')
  expect(onSide).toHaveBeenCalledWith('Why?', [])
  expect(p.onSend).not.toHaveBeenCalled()
  expect(box).toHaveValue('')
  expect(screen.queryByText(en.chat.own.sideChip)).toBeNull()
  await userEvent.type(box, '/side ')
  await userEvent.click(screen.getByRole('button', { name: en.chat.own.sideOff }))
  await userEvent.type(box, '/side {Backspace}Go{Enter}')
  expect(p.onSend).toHaveBeenCalledWith('Go', [])
})

test('/fork forks; where it cannot, it is the agent’s own', async () => {
  const onFork = vi.fn()
  const p = props({ onFork })
  const { unmount } = render(<Composer {...p} />, { wrapper: TooltipProvider })
  await userEvent.type(screen.getByRole('textbox'), '/fork{Enter}{Enter}')
  expect(onFork).toHaveBeenCalledOnce()
  expect(p.onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('')
  unmount()
  const q = props()
  render(<Composer {...q} />, { wrapper: TooltipProvider })
  await userEvent.type(screen.getByRole('textbox'), '/fork{Enter}')
  expect(q.onSend).toHaveBeenCalledWith('/fork', [])
})

test('/mcp shows the servers instead of being sent', async () => {
  const onMcp = vi.fn()
  const p = props({ onMcp })
  render(<Composer {...p} />, { wrapper: TooltipProvider })
  await userEvent.type(screen.getByRole('textbox'), '/mcp{Enter}{Enter}')
  expect(onMcp).toHaveBeenCalledOnce()
  expect(p.onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('')
})

test('Up brings back earlier messages in an empty box, Down goes on to empty', async () => {
  render(<Composer {...props({ sent: ['one', 'two', 'two', ''] })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '{ArrowUp}')
  expect(box).toHaveValue('two')
  await userEvent.type(box, '{ArrowUp}{ArrowUp}')
  expect(box).toHaveValue('one')
  await userEvent.type(box, '{ArrowDown}{ArrowDown}')
  expect(box).toHaveValue('')
  // Text of the user's own is never replaced.
  await userEvent.type(box, 'mine{ArrowUp}')
  expect(box).toHaveValue('mine')
})

test('a reply shows what it answers, sends its quote, and Esc gives it up', async () => {
  const onReplyDone = vi.fn()
  const reply = { agent: 'Claude', text: '**The limiter** is in place' }
  const p = props({ reply, onReplyDone, commands: { names: ['compact'], skills: [] } })
  render(<Composer {...p} />)
  const box = screen.getByRole('textbox')
  expect(screen.getByText(/is in place/)).toBeInTheDocument()
  await userEvent.type(box, 'Why?{Enter}')
  expect(p.onSend).toHaveBeenCalledWith(
    '> Replying to the earlier message from Claude:\n> The limiter is in place\n\nWhy?',
    []
  )
  expect(onReplyDone).toHaveBeenCalledTimes(1)
  // A CLI command must stay the first word.
  await userEvent.type(box, '/compact now{Enter}')
  expect(p.onSend).toHaveBeenLastCalledWith('/compact now', [])
  await userEvent.type(box, '{Escape}')
  expect(onReplyDone).toHaveBeenCalledTimes(3)
})

test('opening the model menu asks the CLI, and a new model appears by itself', async () => {
  const ask = vi
    .spyOn(api, 'accountsModels')
    .mockResolvedValue({ main: ['claude-opus-9-1'], more: ['claude-opus-5-5'] })
  render(
    <Composer
      {...props({
        isDraft: true,
        account: { ...account, id: 'fresh' },
        accounts: [{ ...account, id: 'fresh' }]
      })}
      reportedModel="claude-opus-5-5"
    />
  )
  await userEvent.click(screen.getByRole('button', { name: /^Default \(Opus 5\.5/ }))
  expect(await screen.findByRole('button', { name: /^Opus 9\.1/ })).toBeInTheDocument()
  expect(ask).toHaveBeenCalledWith('fresh')
})

/** An `onSend` whose answer the test gives. */
const later = () => {
  const answers: ((ok: boolean) => void)[] = []
  const onSend = vi.fn(() => new Promise<boolean>((r) => answers.push(r)))
  return { onSend, answer: (ok: boolean, n = 0) => act(async () => answers[n](ok)) }
}

test('the box is empty at once: a second Enter sends nothing, and what is typed next stays', async () => {
  const { onSend, answer } = later()
  render(<Composer {...props({ onSend })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'first{Enter}')
  expect(box).toHaveValue('')
  await userEvent.type(box, '{Enter}next')
  expect(onSend).toHaveBeenCalledOnce()
  await answer(true)
  expect(box).toHaveValue('next')
})

test('a failed send comes back before what was typed since, its picture still shown', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  const { onSend, answer } = later()
  const { unmount } = render(<Composer {...props({ onSend })} />)
  const box = screen.getByRole('textbox')
  await paste([file('shot.png', 'image/png', 10)])
  await userEvent.type(box, 'first{Enter}')
  expect(screen.queryByAltText('shot.png')).toBeNull()
  await userEvent.type(box, 'next')
  await answer(false)
  expect(box).toHaveValue('first\n\nnext')
  expect(screen.getByAltText('shot.png')).toHaveAttribute('src', 'blob:x')
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  // Sent this time: the picture is let go.
  await userEvent.type(box, '{Enter}')
  await answer(true, 1)
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:x')
  await paste([file('two.png', 'image/png', 10)])
  unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
})

test('a new chat is made once, however often Enter is pressed', async () => {
  const { onSend, answer } = later()
  const link = { current: { url: 'u', title: 'Bug' } as never, onPaste: () => false, onRemove() {} }
  render(<Composer {...props({ onSend, isDraft: true, link })} />)
  await userEvent.type(screen.getByRole('textbox'), 'go{Enter}{Enter}')
  expect(onSend).toHaveBeenCalledOnce()
  await answer(false)
  expect(screen.getByRole('textbox')).toHaveValue('go')
})

test('a message that fails while a waiting one is edited goes to the box, not into that one', async () => {
  const { onSend, answer } = later()
  const waiting = { id: 'f1', text: 'waiting', attachments: [] } as unknown as FollowUp
  const p = props({ onSend })
  const { rerender } = render(<Composer {...p} />)
  await userEvent.type(screen.getByRole('textbox'), 'mine{Enter}')
  rerender(<Composer {...p} followUps={followUps({ editing: waiting })} />)
  await answer(false)
  expect(screen.getByRole('textbox')).toHaveValue('waiting')
  rerender(<Composer {...p} followUps={followUps()} />)
  expect(screen.getByRole('textbox')).toHaveValue('mine')
})

test('/clear has the agent forget the chat instead of being sent', async () => {
  const onClear = vi.fn()
  const p = props({ onClear })
  render(<Composer {...p} />, { wrapper: TooltipProvider })
  await userEvent.type(screen.getByRole('textbox'), '/clear{Enter}{Enter}')
  expect(onClear).toHaveBeenCalledOnce()
  expect(p.onSend).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox')).toHaveValue('')
})
