/** Tests for the Jump palette's project filter: a long project list is windowed (Orca does it). */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import '../../i18n'
import type { Project } from '../../lib/api'
import { mockLayout } from '../../test/layout'
import { FilterMenu } from './JumpFilter'

test('a long project list renders only a window of options', () => {
  mockLayout()
  const projects = Array.from(
    { length: 300 },
    (_, i) => ({ id: `p${i}`, name: `project ${i}`, path: `/p${i}`, createdAt: 0 }) as Project
  )
  render(
    <FilterMenu projects={projects} filter={[]} setFilter={() => {}} open setOpen={() => {}} />
  )
  const shown = screen.getAllByRole('menuitemcheckbox').length
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(100)
})
