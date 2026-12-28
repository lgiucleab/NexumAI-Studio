/** Tests for the messages put aside with ⌘S, from the message box. */
import { fireEvent, render as mount, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import { TooltipProvider } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import { Composer, type ComposerProps } from './Composer'

const account: api.Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}
/** The box of a chat of project `p1`. */
const renderBox = (extra: Partial<ComposerProps> = {}) =>
  mount(
    <Composer
      account={account}
      accounts={[account]}
      isDraft={false}
      running={false}
      options={{ model: null, effort: null, permissionMode: null }}
      context={null}
      onSend={vi.fn(async () => true)}
      onStop={vi.fn()}
      onOptions={vi.fn()}
      onAccount={vi.fn()}
      draftsFor="p1"
      {...extra}
    />,
    { wrapper: TooltipProvider }
  )

/** The saved drafts, in place of the backend's. */
function mockDrafts(full = false) {
  let kept: api.KeptDraft[] = []
  vi.spyOn(api, 'draftsKept').mockImplementation(async () => kept)
  vi.spyOn(api, 'draftsKeep').mockImplementation(async (projectId, text, files) => {
    if (full) {
      throw { code: 'drafts.full', message: '' }
    }
    kept = [{ id: kept.length + 1, projectId, text, files, savedAt: 1 }, ...kept]
  })
  vi.spyOn(api, 'draftsForget').mockImplementation(async (id) => {
    kept = kept.filter((d) => d.id !== id)
  })
  return () => kept.map((d) => d.text)
}

test('⌘S puts the message aside; using it saves what the box holds first', async () => {
  const kept = mockDrafts()
  renderBox({ initialFiles: ['/a.png'] })
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'one')
  fireEvent.keyDown(box, { key: 's', code: 'KeyS', ctrlKey: true })
  await vi.waitFor(() => expect(box).toHaveValue(''))
  expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
  await userEvent.type(box, 'two')
  await userEvent.click(screen.getByRole('button', { name: 'Drafts 1' }))
  await userEvent.click(screen.getByRole('button', { name: /^one/ }))
  await vi.waitFor(() => expect(box).toHaveValue('one'))
  expect(await screen.findByRole('button', { name: 'Remove a.png' })).toBeInTheDocument()
  await vi.waitFor(() => expect(kept()).toEqual(['two']))
})

test('a message that cannot be put aside stays in the box', async () => {
  mockDrafts(true)
  renderBox()
  const box = screen.getByRole('textbox')
  await userEvent.type(box, 'one')
  fireEvent.keyDown(box, { key: 's', code: 'KeyS', ctrlKey: true })
  await vi.waitFor(() => expect(api.draftsKeep).toHaveBeenCalled())
  expect(box).toHaveValue('one')
})
