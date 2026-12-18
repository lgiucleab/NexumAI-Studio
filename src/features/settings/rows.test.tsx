/** Settings rows: the segmented picker is Orca's Radix toggle group, still a radio group. */
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Segmented } from './rows'

const options = [
  { value: 'system', label: 'Match system' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
]

test('the segmented picker is a toggle group of radios with the value checked', () => {
  render(<Segmented label="Theme" value="dark" options={options} onChange={() => {}} />)
  const group = screen.getByRole('radiogroup', { name: 'Theme' })
  expect(group).toHaveAttribute('data-slot', 'toggle-group')
  expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'false')
})

test('picking another option reports it; picking the current one keeps it', () => {
  const onChange = vi.fn()
  render(<Segmented label="Theme" value="dark" options={options} onChange={onChange} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
  expect(onChange).toHaveBeenCalledWith('light')
  onChange.mockClear()
  // Radix would clear a single toggle group on a second click; a picker always has a value.
  fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
  expect(onChange).not.toHaveBeenCalled()
})
