/** Tests for the tab-group layout helpers (Orca's tab model, spec item 3.11). */
import { describe, expect, it } from 'vitest'
import type { StoredLayout } from '../lib/api'
import {
  activateTab,
  addBehind,
  allTabs,
  closeGroup,
  closeTab,
  columns,
  cycleTab,
  EMPTY_LAYOUT,
  focusedTab,
  layoutOf,
  mapTabs,
  moveTab,
  openTab,
  recentTab,
  sameThing,
  setRatio,
  splitWith,
  swapTab,
  tabKey,
  type LayoutNode,
  type ProjectLayout,
  type TabContent
} from './layout'
import { parseLayout, toStored } from './layoutStorage'

const chat = (id: string): TabContent => ({ kind: 'session', id, view: 'chat' })
const term = (id: string): TabContent => ({ kind: 'terminal', id })
const known = { sessions: new Set(['a', 'b', 'c']), commands: new Set(['k']) }

/** The tab keys of each group, in tree order. */
function shape(l: ProjectLayout): string[][] {
  const walk = (n: LayoutNode): string[][] =>
    'group' in n ? [l.groups[n.group].tabs.map(tabKey)] : [...walk(n.a), ...walk(n.b)]
  return walk(l.root)
}

describe('tabs in one group', () => {
  it('opens a tab after the active one and activates it', () => {
    let l = openTab(EMPTY_LAYOUT, chat('a'))
    l = openTab(l, chat('b'))
    l = activateTab(l, tabKey(chat('a')))
    l = openTab(l, term('t'))
    expect(shape(l)).toEqual([['session:a', 'terminal:t', 'session:b']])
    expect(focusedTab(l)).toEqual(term('t'))
  })

  it('opening something already open shows it where it is, with the new view', () => {
    let l = columns(chat('a'), chat('b'))
    l = openTab(l, { kind: 'session', id: 'b', view: 'cli' })
    expect(shape(l)).toEqual([['session:a'], ['session:b']])
    expect(focusedTab(l)).toEqual({ kind: 'session', id: 'b', view: 'cli' })
  })

  it('closing the active tab shows the one used before it', () => {
    let l = layoutOf(chat('a'), chat('b'), chat('c'))
    l = activateTab(l, 'session:c')
    l = activateTab(l, 'session:b')
    l = closeTab(l, 'session:b')
    expect(focusedTab(l)).toEqual(chat('c'))
  })

  it('closing the last tab of the only group leaves an empty group', () => {
    const l = closeTab(layoutOf(chat('a')), 'session:a')
    expect(shape(l)).toEqual([[]])
    expect(focusedTab(l)).toBeNull()
  })

  it('moves a tab to another place in its strip', () => {
    const l = layoutOf(chat('a'), chat('b'), chat('c'))
    expect(shape(moveTab(l, 'session:a', l.focus, 2))).toEqual([
      ['session:b', 'session:c', 'session:a']
    ])
  })

  it('cycles tabs, and tabs of the same kind, and goes back to the recent one', () => {
    let l = layoutOf(chat('a'), term('t'), chat('b'))
    l = cycleTab(l, 1, false)
    expect(focusedTab(l)).toEqual(term('t'))
    l = cycleTab(l, -1, false)
    expect(focusedTab(l)).toEqual(chat('a'))
    l = cycleTab(l, 1, true)
    expect(focusedTab(l)).toEqual(chat('b'))
    l = cycleTab(l, 1, false)
    expect(focusedTab(l)).toEqual(chat('a'))
    l = recentTab(l)
    expect(focusedTab(l)).toEqual(chat('b'))
  })
})

describe('splits', () => {
  it('splits right and down, nesting', () => {
    let l = layoutOf(chat('a'), chat('b'))
    const first = l.focus
    l = splitWith(l, chat('b'), first, 'right')
    expect(shape(l)).toEqual([['session:a'], ['session:b']])
    expect(l.root).toMatchObject({ dir: 'row', ratio: 0.5 })
    l = splitWith(l, term('t'), first, 'down')
    expect(shape(l)).toEqual([['session:a'], ['terminal:t'], ['session:b']])
    expect(l.root).toMatchObject({ dir: 'row', a: { dir: 'column' } })
    expect(focusedTab(l)).toEqual(term('t'))
  })

  it('splits left and up, putting the new group first', () => {
    let l = layoutOf(chat('a'))
    l = splitWith(l, chat('b'), l.focus, 'left')
    expect(shape(l)).toEqual([['session:b'], ['session:a']])
    l = splitWith(l, chat('c'), l.focus, 'up')
    expect(shape(l)).toEqual([['session:c'], ['session:b'], ['session:a']])
  })

  it('a group emptied by a move closes and its sibling takes its place', () => {
    let l = columns(chat('a'), chat('b'))
    const left = (l.root as { a: { group: string } }).a.group
    l = moveTab(l, 'session:b', left, 1)
    expect(shape(l)).toEqual([['session:a', 'session:b']])
    expect('group' in l.root).toBe(true)
  })

  it('splitting a group with its only tab changes nothing', () => {
    const l = layoutOf(chat('a'))
    expect(splitWith(l, chat('a'), l.focus, 'right')).toEqual(l)
  })

  it('closes a group with its tabs, never the last one', () => {
    let l = columns(chat('a'), chat('b'))
    const right = (l.root as { b: { group: string } }).b.group
    l = closeGroup(l, right)
    expect(shape(l)).toEqual([['session:a']])
    expect(closeGroup(l, l.focus)).toEqual(l)
  })

  it('sets a split ratio by path, kept between 10% and 90%', () => {
    let l = columns(chat('a'), chat('b'), chat('c'))
    l = setRatio(l, 'b', 0.25)
    expect(l.root).toMatchObject({ b: { ratio: 0.25 } })
    l = setRatio(l, '', 2)
    expect(l.root).toMatchObject({ ratio: 0.9 })
  })

  it('columns lays tabs out side by side in equal widths', () => {
    const l = columns(chat('a'), chat('b'), chat('c'))
    expect(shape(l)).toEqual([['session:a'], ['session:b'], ['session:c']])
    expect(l.root).toMatchObject({ dir: 'row', ratio: 1 / 3, b: { dir: 'row', ratio: 0.5 } })
  })
})

describe('mapTabs', () => {
  it('replaces and removes tabs, closing groups left empty', () => {
    const l = mapTabs(columns(chat('a'), chat('b')), (c) =>
      c.kind === 'session' && c.id === 'b' ? null : ({ ...c, view: 'cli' } as TabContent)
    )
    expect(allTabs(l)).toEqual([{ kind: 'session', id: 'a', view: 'cli' }])
    expect(shape(l)).toHaveLength(1)
  })
})

it('sameThing counts a session once in either view', () => {
  expect(sameThing(chat('a'), { kind: 'session', id: 'a', view: 'cli' })).toBe(true)
  expect(sameThing(chat('a'), null)).toBe(false)
})

describe('saving and loading', () => {
  it('round-trips, saving CLI views as chat and dropping terminals that ended and setup runs', () => {
    let l = columns(chat('a'), { kind: 'session', id: 'b', view: 'cli' })
    l = activateTab(l, 'session:b')
    l = openTab(l, term('t'))
    // A setup run ends with the app: its tab is not saved either.
    l = openTab(l, { kind: 'setup', id: 'b' })
    l = openTab(l, { kind: 'browser', id: 'w', url: 'http://localhost:5173/', title: 'App' })
    const stored = { projectId: 'p', ...toStored(l) }
    const back = parseLayout(stored, known)
    expect(shape(back)).toEqual([['session:a'], ['session:b', 'browser:w']])
    // One that went on while the app was closed keeps its tab.
    const kept = parseLayout(stored, { ...known, terminals: new Set(['t']) })
    expect(shape(kept)).toEqual([['session:a'], ['session:b', 'terminal:t', 'browser:w']])
    expect(allTabs(back)[1]).toEqual(chat('b'))
  })

  it('keeps the worktree a browser tab belongs to, and the tab when that is gone', () => {
    const page = (sessionId: string) =>
      ({
        kind: 'browser',
        id: 'w',
        url: 'https://a.com/',
        title: null,
        target: { sessionId }
      }) as const
    const back = (id: string) =>
      allTabs(parseLayout({ projectId: 'p', ...toStored(columns(page(id))) }, known))
    expect(back('a')).toEqual([page('a')])
    expect(back('gone')).toEqual([{ kind: 'browser', id: 'w', url: 'https://a.com/', title: null }])
  })

  it('drops stale, foreign and broken tabs and never throws', () => {
    const raw = {
      projectId: 'p',
      kind: 'tabs',
      panes: {
        root: { group: 'g' },
        groups: [
          {
            id: 'g',
            tabs: [
              chat('gone'),
              { kind: 'draft', projectId: 'other' },
              { kind: 'command', id: 'k' },
              { kind: 'preview', id: 'v', target: { projectId: 'p' }, path: 'README.md' },
              { kind: 'preview', id: 'x', target: { sessionId: 'gone' }, path: 'a' },
              42
            ],
            active: 'command:k'
          }
        ],
        focus: 'g'
      }
    }
    const l = parseLayout(raw as unknown as StoredLayout, known)
    expect(shape(l)).toEqual([['command:k', 'preview:v']])
    expect(focusedTab(l)).toEqual({ kind: 'command', id: 'k' })
    expect(parseLayout({ projectId: 'p', kind: 'tabs', panes: { root: 7 } }, known)).toEqual(
      EMPTY_LAYOUT
    )
    expect(parseLayout(null, known)).toEqual(EMPTY_LAYOUT)
  })

  it('a tree whose groups are all gone loads as one empty group', () => {
    const raw = {
      projectId: 'p',
      kind: 'tabs',
      panes: {
        root: { dir: 'row', ratio: 0.5, a: { group: 'g' }, b: { group: 'h' } },
        groups: [{ id: 'g', tabs: [chat('a')], active: 'session:a' }],
        focus: 'h'
      }
    }
    const l = parseLayout(raw, known)
    expect(shape(l)).toEqual([['session:a']])
    expect(focusedTab(l)).toEqual(chat('a'))
  })

  it('an old 1/2/2×2 layout becomes one group with its chats as tabs', () => {
    const raw = {
      projectId: 'p',
      kind: 'grid',
      panes: [chat('a'), null, { kind: 'command', id: 'k' }, chat('gone')]
    }
    expect(shape(parseLayout(raw, known))).toEqual([['session:a', 'command:k']])
  })
})

describe('swapping a tab in place', () => {
  const draft: TabContent = { kind: 'draft', projectId: 'p1' }
  const making: TabContent = { kind: 'creating', id: 'c1' }
  const chat: TabContent = { kind: 'session', id: 's1', view: 'chat' }
  const shell: TabContent = { kind: 'terminal', id: 't1' }

  it('keeps its place, whether it shows, and the focus', () => {
    const shown = swapTab(layoutOf(making, shell), 'creating:c1', chat)
    expect(allTabs(shown)).toEqual([chat, shell])
    expect(focusedTab(shown)).toEqual(chat)
    const hidden = swapTab(layoutOf(shell, making), 'creating:c1', chat)
    expect(allTabs(hidden)).toEqual([shell, chat])
    expect(focusedTab(hidden)).toEqual(shell)
  })

  it('goes to the tab already open instead of making a second one', () => {
    const shown = swapTab(layoutOf(making, draft), 'creating:c1', draft)
    expect(allTabs(shown)).toEqual([draft])
    expect(focusedTab(shown)).toEqual(draft)
    const hidden = swapTab(layoutOf(shell, making, draft), 'creating:c1', draft)
    expect(focusedTab(hidden)).toEqual(shell)
  })

  it('adds a tab behind another without showing it', () => {
    const l = addBehind(layoutOf(chat, shell), 'session:s1', { kind: 'setup', id: 's1' })
    expect(allTabs(l)).toEqual([chat, { kind: 'setup', id: 's1' }, shell])
    expect(focusedTab(l)).toEqual(chat)
    // No such tab: nothing to add it behind.
    expect(allTabs(addBehind(layoutOf(shell), 'session:s1', { kind: 'setup', id: 's1' }))).toEqual([
      shell
    ])
  })
})
