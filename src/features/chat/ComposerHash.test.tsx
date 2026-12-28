/** Tests for the composer's `#` menu and for files that stay where they are. */
import { render as mount, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { expect, test, vi } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import en from '../../i18n/en.json'
import * as api from '../../lib/api'
import { account } from '../panes/testing'
import { Composer, type ComposerProps } from './Composer'

/** Renders inside the tooltips' provider, as the app does. */
const render = (ui: ReactElement) => mount(ui, { wrapper: TooltipProvider })

/** Composer props for an idle session, with overrides. */
const props = (extra: Partial<ComposerProps>): ComposerProps => ({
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
  ...extra
})

test('# offers chats and pull requests; a chat goes with how to read it', async () => {
  const onSend = vi.fn(async (_text: string) => true)
  const hash = [
    { label: 'Faster search', insert: '#Faster search', detail: '2 hours ago', chat: 'c9' },
    { label: '#45 Easier chats', insert: 'https://x/pull/45', detail: 'Open' }
  ]
  render(<Composer {...props({ onSend, hash })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'As in #')
  expect(screen.getAllByRole('option')).toHaveLength(2)
  expect(screen.getByText(en.chat.mention.prs)).toBeInTheDocument()
  await userEvent.type(box, '45{Enter}and #fas{Enter}')
  expect(box).toHaveValue('As in https://x/pull/45 and #Faster search ')
  // Nothing matches: no menu, and Enter sends.
  await userEvent.type(box, '#fff')
  expect(screen.queryByRole('option')).toBeNull()
  await userEvent.type(box, '{Enter}')
  expect(onSend.mock.calls[0][0]).toBe(
    'As in https://x/pull/45 and #Faster search #fff\n\n#Faster search: nexum chat read c9'
  )
})

test('a file the agent opens where it is says so', async () => {
  vi.spyOn(api, 'attachmentsInPlace').mockImplementation(async (p) => p.endsWith('.xlsx'))
  render(<Composer {...props({ initialFiles: ['/u/report.xlsx', '/u/a.csv'] })} />)
  expect(await screen.findAllByText(en.chat.attach.inPlace)).toHaveLength(1)
})

test('/goal needs a goal and goes to an agent that can work towards one', async () => {
  const onSend = vi.fn(async (_text: string) => true)
  render(<Composer {...props({ onSend, goals: true })} />)
  const box = screen.getByRole('textbox')
  await userEvent.type(box, '/go{Enter}')
  expect(box).toHaveValue('/goal ')
  await userEvent.type(box, '{Enter}')
  expect(onSend).not.toHaveBeenCalled()
  await userEvent.type(box, 'all green{Enter}')
  expect(onSend.mock.calls[0][0]).toBe('/goal all green')
})
