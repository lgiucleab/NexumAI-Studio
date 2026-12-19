/** Tests for the pet: its mood from the agents, dragging, and the status-bar menu (spec 4.6). */
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Session } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const { useApp, initialState } = await import('../../stores/app')
const { petMood } = await import('./mood')
const { POSITION_KEY, setPet } = await import('./settings')
const { Pet, PetStatusSegment } = await import('./Pet')

const session = (id: string, extra: Partial<Session> = {}) =>
  ({ id, projectId: 'p1', status: 'stopped', unread: false, ...extra }) as Session
/** A permission question left open in `id`'s transcript. */
const asking = (id: string) => ({
  [id]: [{ at: 1, event: { type: 'permission_request', id: 'q', tool: 'Bash', input: {} } }]
})

beforeEach(() => {
  localStorage.clear()
  useApp.setState({ ...initialState })
  setPet({ enabled: false, hidden: false, size: 120 })
  localStorage.clear()
})

test('the mood: waiting beats running beats review beats idle', () => {
  const s = (sessions: Session[], events = {}) =>
    petMood({ ...useApp.getState(), sessions: { p1: sessions }, events } as never)
  expect(s([])).toBe('idle')
  expect(s([session('a', { unread: true })])).toBe('review')
  expect(s([session('a', { unread: true }), session('b', { status: 'running' })])).toBe('running')
  expect(s([session('b', { status: 'running' })], asking('b'))).toBe('waiting')
})

test('off by default; on, it shows its mood and a drag moves it and is kept', () => {
  const { rerender } = render(<Pet />)
  expect(screen.queryByRole('img', { name: en.pet.label })).toBeNull()
  act(() => setPet({ enabled: true }))
  rerender(<Pet />)
  const pet = screen.getByRole('img', { name: en.pet.label })
  expect(pet).toHaveAttribute('data-mood', 'idle')
  const box = pet.parentElement!
  const start = { x: Number.parseFloat(box.style.left), y: Number.parseFloat(box.style.top) }
  // A press that moves less than 4 px is a click: nothing moves.
  fireEvent.pointerDown(pet, { button: 0, clientX: 100, clientY: 100, pointerId: 1 })
  fireEvent.pointerMove(pet, { clientX: 102, clientY: 101, pointerId: 1 })
  fireEvent.pointerUp(pet, { clientX: 102, clientY: 101, pointerId: 1 })
  expect(localStorage.getItem(POSITION_KEY)).toBeNull()
  fireEvent.pointerDown(pet, { button: 0, clientX: 100, clientY: 100, pointerId: 1 })
  fireEvent.pointerMove(pet, { clientX: 60, clientY: 80, pointerId: 1 })
  fireEvent.pointerUp(pet, { clientX: 60, clientY: 80, pointerId: 1 })
  const saved = JSON.parse(localStorage.getItem(POSITION_KEY)!)
  expect(saved).toEqual({ x: start.x - 40, y: start.y - 20 })
})

test("the status bar's menu hides it and sizes it", async () => {
  act(() => setPet({ enabled: true }))
  render(
    <>
      <PetStatusSegment />
      <Pet />
    </>
  )
  await userEvent.click(screen.getByRole('button', { name: en.pet.menu }))
  await userEvent.click(screen.getByRole('menuitem', { name: en.pet.hide }))
  expect(screen.queryByRole('img', { name: en.pet.label })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: en.pet.menu }))
  expect(screen.getByRole('slider', { name: en.pet.size, hidden: true })).toHaveAttribute(
    'aria-valuenow',
    '120'
  )
  await userEvent.click(screen.getByRole('menuitem', { name: en.pet.show }))
  expect(screen.getByRole('img', { name: en.pet.label })).toBeInTheDocument()
})
