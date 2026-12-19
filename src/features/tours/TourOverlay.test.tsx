/** Tests for the tour popover: dots and "1 of 3", Back / Next / Finish, ✕ and Esc skip, seen is kept. */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import { SEEN_KEY, useTours } from './store'
import { TourOverlay } from './TourOverlay'

/** The rail's buttons the rail tour points at. */
function Rail() {
  return (
    <nav>
      <button type="button" data-rail-item="work">
        W
      </button>
      <button type="button" data-rail-item="tasks">
        T
      </button>
      <button type="button" data-rail-item="more">
        M
      </button>
    </nav>
  )
}

beforeEach(() => {
  // happy-dom lays nothing out: give every element a box, as a browser would a shown one.
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 28, 28)
  localStorage.clear()
  useTours.setState(useTours.getInitialState())
})

test('the rail tour steps through three callouts and is kept as seen', async () => {
  render(
    <>
      <Rail />
      <TourOverlay />
    </>
  )
  act(() => useTours.getState().request('rail', { force: true }))
  const r = en.tours.rail
  expect(await screen.findByRole('dialog', { name: r.workspaces.title })).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toHaveAccessibleName(
    en.tours.stepAria.replace('{{current}}', '1').replace('{{total}}', '3')
  )
  expect(screen.getByText('1 of 3')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.tours.back })).toBeNull()
  // Seen as soon as it shows, so a crash never repeats it.
  expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')).toEqual(['rail'])

  await userEvent.click(screen.getByRole('button', { name: en.tours.next }))
  expect(screen.getByRole('dialog', { name: r.pages.title })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.tours.back }))
  expect(screen.getByRole('dialog', { name: r.workspaces.title })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.tours.next }))
  await userEvent.click(screen.getByRole('button', { name: en.tours.next }))
  expect(screen.getByText('3 of 3')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.tours.finish }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Esc skips the tour', async () => {
  render(
    <>
      <Rail />
      <TourOverlay />
    </>
  )
  act(() => useTours.getState().request('rail', { force: true }))
  await screen.findByRole('dialog')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(useTours.getState().active).toBeNull()
})

test('the ✕ skips it', async () => {
  render(
    <>
      <Rail />
      <TourOverlay />
    </>
  )
  act(() => useTours.getState().request('rail', { force: true }))
  await userEvent.click(await screen.findByRole('button', { name: en.tours.skip }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
