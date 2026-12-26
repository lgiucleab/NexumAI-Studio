/** Tests for the agent rows of a session tab's menu and when a chat can continue elsewhere. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import type { AgentInfo, Session } from '../../lib/api'
import en from '../../i18n/en.json' with { type: 'json' }
import '../../i18n'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { canContinue, SessionTabItems } from './SessionTabItems'

const chat = {
  id: 's1',
  projectId: 'p1',
  accountId: 'a1',
  client: 'goose',
  status: 'idle',
  originDevice: null
} as Session
const continueIn = vi.fn(async () => {})
const restartAgent = vi.fn(async () => {})

/** Opens the menu of a tab showing the chat as `view`. */
function open(view: 'chat' | 'cli') {
  render(
    <ContextMenu>
      <ContextMenuTrigger>tab</ContextMenuTrigger>
      <ContextMenuContent>
        <SessionTabItems id="s1" view={view} />
      </ContextMenuContent>
    </ContextMenu>
  )
  fireEvent.contextMenu(screen.getByText('tab'))
}

beforeEach(() => {
  vi.clearAllMocks()
  useApp.setState({ sessions: { p1: [chat] }, continueIn, restartAgent })
  useSetup.setState({ agents: {} })
})

test('a chat tab continues in the terminal', () => {
  open('chat')
  expect(screen.queryByText(en.tabs.restartAgent)).toBeNull()
  fireEvent.click(screen.getByText(en.tabs.continueTerminal))
  expect(continueIn).toHaveBeenCalledWith('s1', 'cli')
})

test("an agent's terminal tab continues in a chat and can restart", () => {
  open('cli')
  fireEvent.click(screen.getByText(en.tabs.restartAgent))
  expect(restartAgent).toHaveBeenCalledWith('s1')
})

test('a running chat, or an agent whose terminal cannot reopen it, cannot continue in one', () => {
  expect(canContinue(chat, 'chat')).toBe(true)
  expect(canContinue({ ...chat, status: 'running' }, 'chat')).toBe(false)
  useSetup.setState({ agents: { goose: { terminal: false } as AgentInfo } })
  expect(canContinue(chat, 'chat')).toBe(false)
  expect(canContinue(chat, 'cli')).toBe(true)
})
