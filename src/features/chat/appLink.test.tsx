/** Tests for links that open the app with a message: it waits in the box and is never sent. */
import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import * as api from '../../lib/api'
import { useApp } from '../../stores/app'
import { project } from '../panes/testing'
import { forgetLink, takeLink } from './appLink'
import { LinkBand } from './LinkBand'

const open = vi.fn(async () => {})
const send = vi.fn(async () => true)
const link = (x: Partial<api.AppLink>) =>
  vi.spyOn(api, 'linkTake').mockResolvedValue({
    prompt: 'Fix the test',
    removed: 0,
    repo: null,
    projectId: null,
    ...x
  })

beforeEach(() => {
  vi.clearAllMocks()
  forgetLink('p1')
  forgetLink('p2')
  useApp.setState({
    projects: [project, { ...project, id: 'p2' }],
    activeProject: 'p1',
    prefill: {},
    open,
    send
  } as never)
})

test('the text waits in a new chat of the project it names, with a band; Clear takes it out', async () => {
  link({ projectId: 'p2', repo: 'a/b', removed: 3 })
  useApp.setState({ prefill: { p2: 'my own words' } })
  await takeLink()
  expect(open).toHaveBeenCalledWith({ kind: 'draft', projectId: 'p2' })
  expect(useApp.getState().prefill.p2).toBe('my own words\n\nFix the test')
  expect(send).not.toHaveBeenCalled()
  render(<LinkBand projectId="p2" />)
  expect(screen.getByText(en.chat.link.title)).toBeInTheDocument()
  expect(screen.getByText(/3 hidden characters were removed/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.chat.link.clear }))
  expect(useApp.getState().prefill.p2).toBe('my own words')
  expect(screen.queryByText(en.chat.link.title)).toBeNull()
})

test('an unknown repository is said; a second link takes the place of the first', async () => {
  link({ repo: 'x/y' })
  await takeLink()
  render(<LinkBand projectId="p1" />)
  expect(screen.getByText(/No project here is x\/y/)).toBeInTheDocument()
  link({ prompt: 'Another' })
  await takeLink()
  expect(useApp.getState().prefill.p1).toBe('Another')
})

test('nothing waits, a bad link, or no project: no chat opens', async () => {
  const error = vi.spyOn(toast, 'error')
  vi.spyOn(api, 'linkTake').mockResolvedValue(null)
  await takeLink()
  expect(error).not.toHaveBeenCalled()
  vi.spyOn(api, 'linkTake').mockRejectedValue({ code: 'link.too_long', message: '' })
  await takeLink()
  expect(error.mock.calls[0]?.[0]).toBe(en.errors.link.too_long)
  useApp.setState({ projects: [] })
  link({})
  await takeLink()
  expect(error.mock.calls[1]?.[0]).toBe(en.chat.link.noProject)
  expect(open).not.toHaveBeenCalled()
})
