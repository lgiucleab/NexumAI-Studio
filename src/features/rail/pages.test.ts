/** Tests for the rail's pages (spec 4.5): their order, which are pinned to the rail, and opening one. */
import { beforeEach, expect, test } from 'vitest'
import { initialState, useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { isRailPage, openRailPage, pinnedPages, RAIL_PAGES, setPinned } from './pages'

beforeEach(() => {
  localStorage.clear()
  useApp.setState({ ...initialState, ready: 'ok' })
})

test("Nexum's pages in the spec's order; Activity, Tasks, Automations, Compare and Teams pinned at first", () => {
  expect(RAIL_PAGES).toEqual([
    'activity',
    'tasks',
    'automations',
    'compare',
    'teams',
    'bots',
    'usage',
    'plugins',
    'skills',
    'phone'
  ])
  expect(pinnedPages()).toEqual(['activity', 'tasks', 'automations', 'compare', 'teams'])
})

test('pinning keeps the rail order and is saved on this device', () => {
  setPinned('skills', true)
  setPinned('tasks', false)
  expect(pinnedPages()).toEqual(['activity', 'automations', 'compare', 'teams', 'skills'])
  expect(JSON.parse(localStorage.getItem('nexum.railPinned')!)).toEqual([
    'activity',
    'automations',
    'compare',
    'teams',
    'skills'
  ])
})

test('A page joins pins saved before it existed, until it is unpinned', () => {
  localStorage.setItem('nexum.railPinned', JSON.stringify(['teams']))
  expect(pinnedPages()).toEqual(['activity', 'automations', 'teams'])
  setPinned('activity', false)
  expect(pinnedPages()).toEqual(['automations', 'teams'])
  setPinned('automations', false)
  expect(pinnedPages()).toEqual(['teams'])
  // Known when Activity was, before automations existed.
  localStorage.removeItem('nexum.railAutomationsKnown')
  expect(pinnedPages()).toEqual(['automations', 'teams'])
})

test('opening a page closes Settings and shows the page', () => {
  useSettings.setState({ open: true })
  openRailPage('teams')
  expect(useSettings.getState().open).toBe(false)
  expect(useApp.getState().screen).toBe('teams')
  expect(isRailPage('teams')).toBe(true)
  expect(isRailPage('work')).toBe(false)
})
