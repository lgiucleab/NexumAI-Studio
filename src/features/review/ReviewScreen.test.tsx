/** Tests for the Review screen: files, chunks, keep/undo, comparing, folding, comments. */
import { fireEvent, render as draw, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { ConflictFile, FileDiff } from '../../lib/api'
import { ensurePierreHighlightsLoaded } from '../../lib/syntax/pierre-loader'
import { initialState, useApp } from '../../stores/app'
import { servePierreWasm } from '../../test/pierre'
import { TooltipProvider } from '../../components/ui/tooltip'
import { ReviewScreen } from './ReviewScreen'
import { commentsOf, useComments, type ReviewComment } from './comments'
import { setReviewView } from './view'

const api = vi.hoisted(() => ({
  reviewText: vi.fn(async (): Promise<string | null> => null),
  reviewRefs: vi.fn(async () => [
    { full: 'refs/remotes/origin/main', name: 'origin/main', kind: 'branch', subject: '' }
  ])
}))
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), ...api }))

/** The reviewed folder. */
const target = { projectId: 'p1' }

/** A comment on the removed line. */
const why: ReviewComment = {
  id: 'c1',
  path: 'src/a.rs',
  side: 'old',
  line: 9,
  code: 'old();',
  around: [null, null],
  text: 'Why?'
}

/** Draws it where tooltips can show. */
const render = (ui: React.ReactElement) => draw(ui, { wrapper: TooltipProvider })

const diff: FileDiff = {
  path: 'src/a.rs',
  binary: false,
  untracked: false,
  hunks: [
    {
      header: '@@ -1,2 +1,2 @@',
      kept: true,
      patch: 'KEPT',
      lines: [{ kind: ' ', old: 1, new: 1, text: 'use x;' }]
    },
    {
      header: '@@ -9,2 +9,2 @@',
      kept: false,
      patch: 'OPEN',
      lines: [
        { kind: '-', old: 9, new: null, text: 'old();' },
        { kind: '+', old: null, new: 9, text: 'new();' }
      ]
    }
  ]
}

const actions = {
  reviewChunk: vi.fn(async () => {}),
  reviewWholeFile: vi.fn(async () => {}),
  selectReviewFile: vi.fn(async () => {}),
  reloadReview: vi.fn(async () => {})
}

beforeAll(async () => {
  servePierreWasm()
  await ensurePierreHighlightsLoaded()
})

/** The chunks' diffs (@pierre/diffs draws each in a shadow root), once their rows are drawn. */
async function chunkDiffs() {
  // The first one also loads the highlighter, slow on a busy computer.
  return waitFor(
    () => {
      const roots = [...document.querySelectorAll('diffs-container')].map((d) => d.shadowRoot!)
      expect(roots).toHaveLength(2)
      roots.forEach((r) => expect(r.querySelector('[data-line]')).not.toBeNull())
      return roots
    },
    { timeout: 5000 }
  )
}

/** A button of the change that isn't kept yet (the file has a Keep of its own). */
const part = (name: string) =>
  within(document.querySelectorAll<HTMLElement>('[data-change]')[1]!).getByRole('button', { name })

/** Clicks line `n`'s number on one side of a drawn diff, as a pointer would. */
function clickLineNumber(root: ShadowRoot, n: number, type: 'change-addition' | 'change-deletion') {
  const cell = root.querySelector(`[data-column-number="${n}"][data-line-type="${type}"]`)!
  for (const e of ['pointerdown', 'pointerup']) {
    cell.dispatchEvent(new PointerEvent(e, { bubbles: true, composed: true, button: 0 }))
  }
  cell.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 }))
}

beforeEach(() => {
  vi.clearAllMocks()
  useComments.setState({ all: {} })
  setReviewView({
    spaces: false,
    ignoreSpace: false,
    fold: true,
    split: false,
    hideTests: false
  })
  useApp.setState({
    ...initialState,
    ...actions,
    screen: 'review',
    review: { target: { projectId: 'p1' }, path: 'src/a.rs', diff, conflict: null },
    git: {
      'p:p1': {
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        hasCommits: true,
        merging: null,
        files: [
          { path: 'src/a.rs', code: 'M', staged: true, unstaged: true },
          { path: 'src/done.rs', code: 'M', staged: true, unstaged: false }
        ]
      }
    }
  })
})

test('lists the files, marks a fully kept one, and shows the chunks', async () => {
  render(<ReviewScreen />)
  const [, open] = await chunkDiffs()
  expect(open!.textContent).toContain('new();')
  expect(
    within(screen.getByText('done.rs').closest('button')!).getByText(en.review.kept)
  ).toBeInTheDocument()
  expect(screen.getAllByText(en.review.kept)).toHaveLength(2)
  // One line says how far it is, and each file how it stands.
  expect(screen.getByText('2 files, 1 left to check')).toBeInTheDocument()
  expect(
    within(screen.getByRole('navigation')).getByRole('button', { name: /^a\.rs/ })
  ).toHaveTextContent('To check')
  // The file's own buttons are beside its name.
  const head = screen.getByRole('group', { name: 'src/a.rs' })
  expect(head).toHaveTextContent('+1')
  await userEvent.click(within(head).getByRole('button', { name: en.review.keepFile }))
  expect(actions.reviewWholeFile).toHaveBeenCalledWith(false)
})

test('Keep stages a chunk; Undo asks first, then reverts it', async () => {
  render(<ReviewScreen />)
  await userEvent.click(part(en.review.keep))
  expect(actions.reviewChunk).toHaveBeenCalledWith('OPEN', 'keep')
  await userEvent.click(part(en.review.undo))
  expect(actions.reviewChunk).toHaveBeenCalledTimes(1)
  // The confirm button shares the "Undo" label, so look inside the question.
  await userEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: en.review.undoConfirm })
  )
  expect(actions.reviewChunk).toHaveBeenCalledWith('OPEN', 'undo')
})

test('the lines between the changes are folded, and open on a click', async () => {
  api.reviewText.mockImplementation(async () => 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8\nnew();\n')
  render(<ReviewScreen />)
  // Eight before the open change; the text is the same for the kept one, which leaves eight after.
  const folds = await screen.findAllByRole('button', { name: 'Unchanged lines: 8' })
  expect(folds).toHaveLength(2)
  expect(folds[1]).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(folds[1]!)
  expect(folds[1]).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('button', { name: 'Comment on line 8' })).toHaveLength(1)
})

test('F7 goes round the changes', async () => {
  render(<ReviewScreen />)
  await chunkDiffs()
  const change = (i: number) => document.querySelectorAll('[data-change]')[i]
  fireEvent.keyDown(window, { key: 'F7' })
  expect(change(0)).toHaveFocus()
  fireEvent.keyDown(window, { key: 'F7' })
  expect(change(1)).toHaveFocus()
  fireEvent.keyDown(window, { key: 'F7' })
  expect(change(0)).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: en.review.previousChange }))
  expect(change(1)).toHaveFocus()
})

test('comparing with a branch is read-only and lists what differs', async () => {
  const compareReview = vi.fn(async () => {})
  useApp.setState({ compareReview })
  const { rerender } = render(<ReviewScreen />)
  await userEvent.click(screen.getByRole('button', { name: /^Compare with/ }))
  await userEvent.click(await screen.findByText('origin/main'))
  expect(compareReview).toHaveBeenCalledWith(expect.objectContaining({ name: 'origin/main' }))
  const files = [{ path: 'src/other.rs', code: 'A' }]
  useApp.setState((s) => ({
    review: { ...s.review!, compare: { base: 'abc', name: 'origin/main', files } }
  }))
  rerender(<ReviewScreen />)
  expect(screen.getByRole('button', { name: 'Compare with: origin/main' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /other\.rs/ })).toBeInTheDocument()
  expect(screen.queryByText('done.rs')).toBeNull()
  for (const name of [en.review.keep, en.review.undo, en.review.keepFile, en.review.undoFile]) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
})

test('only the last reply of a chat can be looked at', async () => {
  const compareReview = vi.fn(async () => {})
  useApp.setState({ compareReview })
  const { unmount } = render(<ReviewScreen />)
  await userEvent.click(screen.getByRole('button', { name: /^Compare with/ }))
  // A project's own folder has no replies.
  expect(screen.queryByText(en.review.lastReply)).toBeNull()
  unmount()
  const { git, review } = useApp.getState()
  useApp.setState({
    git: { 's:s1': git['p:p1']! },
    review: { ...review!, target: { sessionId: 's1' } }
  })
  render(<ReviewScreen />)
  await userEvent.click(screen.getByRole('button', { name: /^Compare with/ }))
  await userEvent.click(await screen.findByText(en.review.lastReply))
  expect(compareReview).toHaveBeenCalledWith('reply')
})

test('the comments go from the top line, and can be copied or deleted from its menu', async () => {
  const { unmount } = render(<ReviewScreen />)
  expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull()
  unmount()
  useComments.setState({ all: { 'p:p1': [why, { ...why, id: 'c2' }] } })
  render(<ReviewScreen />)
  expect(
    within(screen.getByRole('navigation')).getByRole('button', { name: /^a\.rs/ })
  ).toHaveTextContent('2 comments')
  expect(screen.getByRole('button', { name: 'Send 2 comments' })).toBeEnabled()
  await userEvent.click(screen.getByRole('button', { name: en.review.viewOptions }))
  expect(screen.getByRole('menuitem', { name: en.review.copy })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: en.review.discard }))
  expect(commentsOf(target)).toEqual([])
})

test('without space changes a chunk has no Keep, and the screen says why', async () => {
  setReviewView({ ignoreSpace: true })
  render(<ReviewScreen />)
  expect(screen.queryByRole('button', { name: en.review.undo })).toBeNull()
  expect(screen.getByText(en.review.spacesIgnored)).toBeInTheDocument()
  // The whole file still can be.
  expect(screen.getByRole('button', { name: en.review.keepFile })).toBeEnabled()
})

test('a chunk without a patch (another text encoding) has no Keep, and the screen says why', () => {
  useApp.setState((s) => {
    const hunks = diff.hunks.map((h) => ({ ...h, patch: '' }))
    return { review: { ...s.review!, diff: { ...diff, hunks } } }
  })
  render(<ReviewScreen />)
  for (const name of [en.review.keep, en.review.unkeep, en.review.undo]) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
  expect(screen.getByText(en.review.oddText)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.review.keepFile })).toBeEnabled()
  expect(screen.getByRole('button', { name: en.review.undoFile })).toBeEnabled()
})

test('spaces and tabs can be shown', async () => {
  setReviewView({ spaces: true })
  useApp.setState((s) => {
    const [kept, open] = s.review!.diff!.hunks
    const lines = open!.lines.map((l) => ({ ...l, text: `\t${l.text}` }))
    return {
      review: { ...s.review!, diff: { ...diff, hunks: [kept!, { ...open!, lines }] } }
    }
  })
  render(<ReviewScreen />)
  const [, open] = await chunkDiffs()
  expect(open!.querySelector('[data-ws="→"]')).not.toBeNull()
})

test('a line number opens a comment box that adds the comment with its code', async () => {
  render(<ReviewScreen />)
  const [, open] = await chunkDiffs()
  // Line 9 is both the removed and the added line: click the added one.
  clickLineNumber(open!, 9, 'change-addition')
  await userEvent.type(
    await screen.findByPlaceholderText(en.review.commentPlaceholder),
    'Rename it'
  )
  await userEvent.click(screen.getByRole('button', { name: en.review.addComment }))
  expect(commentsOf(target)).toMatchObject([
    { path: 'src/a.rs', side: 'new', line: 9, code: 'new();', text: 'Rename it' }
  ])
})

test('from the keyboard, Tab reaches each line of a chunk and Enter opens its comment box', async () => {
  render(<ReviewScreen />)
  await chunkDiffs()
  // Line 9 is both the removed and the added line: the added one comes second.
  const added = screen.getAllByRole('button', { name: 'Comment on line 9' })[1]!
  added.focus()
  await userEvent.keyboard('{Enter}')
  await userEvent.type(
    await screen.findByPlaceholderText(en.review.commentPlaceholder),
    'Rename it{Enter}'
  )
  expect(commentsOf(target)).toMatchObject([
    { path: 'src/a.rs', side: 'new', line: 9, code: 'new();', text: 'Rename it' }
  ])
})

test('from the keyboard, Shift with Enter on a second line comments on all from the first', async () => {
  useApp.setState((s) => {
    const [kept, open] = s.review!.diff!.hunks
    const lines = [{ kind: ' ', old: 8, new: 8, text: 'fn run() {' }, ...open!.lines]
    return {
      review: { ...s.review!, diff: { ...diff, hunks: [kept!, { ...open!, lines }] } }
    }
  })
  render(<ReviewScreen />)
  await chunkDiffs()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Comment on line 8' }))
  await screen.findByPlaceholderText(en.review.commentPlaceholder)
  await user.keyboard('{Shift>}')
  await user.click(screen.getAllByRole('button', { name: 'Comment on line 9' })[1]!)
  await user.keyboard('{/Shift}')
  // The change's own heading, and the box's.
  await waitFor(() => expect(screen.getAllByText('Lines 8–9')).toHaveLength(2))
  await user.type(screen.getByPlaceholderText(en.review.commentPlaceholder), 'Rename it{Enter}')
  expect(commentsOf(target)).toMatchObject([{ from: 8, line: 9, side: 'new', text: 'Rename it' }])
  expect(await screen.findByText('Your comment · lines 8–9')).toBeInTheDocument()
})

test('a comment shows under its line, can be changed, and goes when deleted', async () => {
  useComments.setState({ all: { 'p:p1': [why] } })
  render(<ReviewScreen />)
  await chunkDiffs()
  // Slotted into the diff, under the removed line it is about.
  const note = await screen.findByText('Why?')
  expect(note.closest('[slot]')).not.toBeNull()
  await userEvent.click(screen.getByRole('button', { name: en.review.edit }))
  const box = await screen.findByDisplayValue('Why?')
  await userEvent.type(box, ' Say it{Enter}')
  expect(await screen.findByText('Why? Say it')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.review.delete }))
  expect(commentsOf(target)).toEqual([])
})

test('a comment whose line is gone stays under the file and says so', async () => {
  useComments.setState({ all: { 'p:p1': [{ ...why, code: 'other();' }] } })
  render(<ReviewScreen />)
  expect(await screen.findByText(en.review.lineGone)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Send 1 comment' })).toBeInTheDocument()
})

test('C comments on the line picked with a click', async () => {
  render(<ReviewScreen />)
  const [, open] = await chunkDiffs()
  const line = open!.querySelector('[data-line="9"][data-line-type="change-addition"]')!
  for (const e of ['pointerdown', 'pointerup']) {
    line.dispatchEvent(new PointerEvent(e, { bubbles: true, composed: true, button: 0 }))
  }
  line.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 }))
  // Drawn as picked first.
  await waitFor(() => expect(open!.querySelector('[data-selected-line]')).not.toBeNull())
  fireEvent.keyDown(document.body, { key: 'c' })
  await userEvent.type(
    await screen.findByPlaceholderText(en.review.commentPlaceholder),
    'Rename it{Enter}'
  )
  expect(commentsOf(target)).toMatchObject([{ line: 9, side: 'new' }])
})

test("a failed action shows git's error on the screen", () => {
  useApp.setState({
    gitOutput: { 'p:p1': { code: 'git.failed', message: 'error: patch does not apply' } }
  })
  render(<ReviewScreen />)
  expect(screen.getByText('error: patch does not apply')).toBeInTheDocument()
})

test('chunk buttons are disabled while an action runs', async () => {
  let finish = () => {}
  actions.reviewChunk.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)))
  render(<ReviewScreen />)
  await userEvent.click(part(en.review.keep))
  expect(part(en.review.keep)).toBeDisabled()
  finish()
  await vi.waitFor(() => expect(part(en.review.keep)).toBeEnabled())
})

/** The project folder mid-merge: a.txt conflicted, b.txt merged cleanly. */
const midMerge = (conflict: ConflictFile) => {
  const resolveConflict = vi.fn(async () => {})
  const endMerge = vi.fn(async () => {})
  useApp.setState({
    resolveConflict,
    endMerge,
    review: { target: { projectId: 'p1' }, path: 'a.txt', diff: null, conflict },
    git: {
      'p:p1': {
        branch: 'main',
        upstream: null,
        ahead: 0,
        behind: 0,
        hasCommits: true,
        merging: 'nexum/x',
        files: [
          { path: 'b.txt', code: 'A', staged: true, unstaged: false },
          { path: 'a.txt', code: 'U', staged: true, unstaged: true }
        ]
      }
    }
  })
  return { resolveConflict, endMerge }
}

test('a conflict shows both sides and the base, and a side resolves it', async () => {
  const { resolveConflict } = midMerge({
    path: 'a.txt',
    segments: [
      { kind: 'text', lines: ['a'] },
      { kind: 'conflict', ours: ['mine'], base: ['old'], theirs: ['yours'] }
    ]
  })
  render(<ReviewScreen />)
  expect(screen.getByText('Merging nexum/x into main')).toBeInTheDocument()
  expect(screen.getByText('mine')).toBeInTheDocument()
  expect(screen.getByText('old')).toBeInTheDocument()
  expect(screen.getByText('yours')).toBeInTheDocument()
  // Conflicted files come first in the list.
  const names = screen.getAllByRole('button', { name: /\.txt/ }).map((b) => b.textContent)
  expect(names[0]).toContain('a.txt')
  await userEvent.click(screen.getByRole('button', { name: 'Use nexum/x' }))
  expect(resolveConflict).toHaveBeenCalledWith(0, 'theirs')
  // Finish waits until no file is conflicted.
  expect(screen.getByRole('button', { name: 'Finish merge' })).toBeDisabled()
})

test('a file without markers resolves whole', async () => {
  const { resolveConflict } = midMerge({ path: 'a.txt', segments: [] })
  render(<ReviewScreen />)
  await userEvent.click(screen.getByRole('button', { name: 'Use main' }))
  expect(resolveConflict).toHaveBeenCalledWith(null, 'ours')
})

test('a conflicted file can be marked resolved as it is', async () => {
  midMerge({ path: 'a.txt', segments: [] })
  const markResolved = vi.fn(async () => {})
  useApp.setState({ markResolved })
  render(<ReviewScreen />)
  await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
  expect(markResolved).toHaveBeenCalled()
})

test('the list counts the comments of a file; those of files without changes stay in sight', () => {
  useComments.setState({ all: { 'p:p1': [why, { ...why, id: 'c2', path: 'src/gone.rs' }] } })
  render(<ReviewScreen />)
  const row = screen
    .getAllByText('a.rs')
    .map((x) => x.closest('button'))
    .find(Boolean)!
  expect(within(row).getByText('1 comment')).toBeInTheDocument()
  const rest = screen.getByRole('region', { name: 'src/gone.rs' })
  expect(within(rest).getByText('Why?')).toBeInTheDocument()
})

test('test files can be hidden, and the list says how many are', async () => {
  const git = useApp.getState().git['p:p1'] as { files: object[] }
  const more = ['src/a.test.ts', 'tests/b.rs', 'src/latest.ts'].map((path) => ({
    path,
    code: 'M',
    staged: false,
    unstaged: true
  }))
  useApp.setState({ git: { 'p:p1': { ...git, files: [...git.files, ...more] } as never } })
  render(<ReviewScreen />)
  const list = within(screen.getByRole('navigation', { name: en.review.files }))
  expect(list.getByText('a.test.ts')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.review.viewOptions }))
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: en.review.hideTests }))
  expect(list.queryByText('a.test.ts')).toBeNull()
  expect(list.queryByText('b.rs')).toBeNull()
  expect(list.getByText('latest.ts')).toBeInTheDocument()
  expect(list.getByText('2 test files hidden')).toBeInTheDocument()
})

test('search counts the hits in the changes and steps round them', async () => {
  render(<ReviewScreen />)
  const field = screen.getByRole('textbox', { name: en.review.search })
  fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
  expect(field).toHaveFocus()
  // "use x;" is unchanged but part of a change; "old();" and "new();" are the change.
  await userEvent.type(field, ';')
  expect(screen.getByText('1 / 3')).toBeInTheDocument()
  await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
  expect(screen.getByText('3 / 3')).toBeInTheDocument()
  await userEvent.clear(field)
  await userEvent.type(field, 'nothing like it')
  expect(screen.getByText(en.chat.find.none)).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(field).toHaveValue('')
})

test('side by side, an unchanged line takes a comment from the left too', async () => {
  setReviewView({ split: true })
  render(<ReviewScreen />)
  const [first] = await chunkDiffs()
  const cell = first!.querySelector('[data-deletions] [data-column-number="1"]')!
  for (const e of ['pointerdown', 'pointerup']) {
    cell.dispatchEvent(new PointerEvent(e, { bubbles: true, composed: true, button: 0 }))
  }
  cell.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 }))
  expect(await screen.findByLabelText(en.review.commentPlaceholder)).toBeInTheDocument()
})
