/** Tests for the Alert: its role, its parts and the warning look. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Alert, AlertDescription, AlertTitle } from './alert'

test('an alert announces its title and description', () => {
  render(
    <Alert variant="warning">
      <AlertTitle>Merging</AlertTitle>
      <AlertDescription>2 files have conflicts</AlertDescription>
    </Alert>
  )
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('Merging2 files have conflicts')
  expect(alert).toHaveAttribute('data-slot', 'alert')
  expect(alert.className).toContain('bg-warn-bg')
})
