/** Tests for the feature-tip mechanism: at most one per launch, never for a feature already set up. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { FeatureTipDialog } from './FeatureTipDialog'
import { pickTip, type TipState } from './tips'

const tips = [{ id: 'one' }, { id: 'two' }]
const idle: TipState = { seen: [], completed: [], promptedThisLaunch: false, busy: false }

test('the first tip not seen and not already set up opens', () => {
  expect(pickTip(tips, idle)?.id).toBe('one')
  expect(pickTip(tips, { ...idle, seen: ['one'] })?.id).toBe('two')
  expect(pickTip(tips, { ...idle, completed: ['one'] })?.id).toBe('two')
  expect(pickTip(tips, { ...idle, seen: ['one', 'two'] })).toBeNull()
})

test('none after one this launch, or while a tour or a dialog is open', () => {
  expect(pickTip(tips, { ...idle, promptedThisLaunch: true })).toBeNull()
  expect(pickTip(tips, { ...idle, busy: true })).toBeNull()
})

test('the frame shows the Tip label, the title and Maybe later, which closes it', async () => {
  const onClose = vi.fn()
  render(
    <FeatureTipDialog
      open
      onClose={onClose}
      title="Ask two accounts at once"
      body="Compare sends one prompt to two chats."
      action={{ label: 'Try it', run: vi.fn() }}
      visual={null}
    />
  )
  expect(screen.getByRole('dialog', { name: 'Ask two accounts at once' })).toBeInTheDocument()
  expect(screen.getByText(en.tips.eyebrow)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.tips.later }))
  expect(onClose).toHaveBeenCalled()
})
