/** Settings → Appearance's language dropdown: all of Orca's languages by native name, System, and the machine-translation hint. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import i18n, { LANGUAGES, NATIVE_NAMES } from '../../../i18n'
import en from '../../../i18n/en.json'
import fr from '../../../i18n/fr.json'
import { AppearanceSection } from './Appearance'

afterEach(async () => {
  localStorage.clear()
  await act(() => i18n.changeLanguage('en'))
})

test('the dropdown lists System and every language by its own name', async () => {
  render(<AppearanceSection />)
  fireEvent.click(screen.getByRole('combobox', { name: en.settings.language }))
  const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
  expect(options).toHaveLength(LANGUAGES.length + 1)
  expect(options[0]).toContain(en.settings.languageSystem)
  LANGUAGES.forEach((l) => expect(options).toContain(NATIVE_NAMES[l]))
})

test('choosing French switches the app and shows the machine-translation hint', async () => {
  render(<AppearanceSection />)
  expect(screen.queryByText(en.settings.machineTranslated)).toBeNull()
  fireEvent.click(screen.getByRole('combobox', { name: en.settings.language }))
  await act(async () =>
    fireEvent.click(await screen.findByRole('option', { name: NATIVE_NAMES.fr }))
  )
  await waitFor(() => expect(i18n.language).toBe('fr'))
  expect(await screen.findByText(fr.settings.machineTranslated)).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: fr.settings.language })).toHaveTextContent(
    NATIVE_NAMES.fr
  )
})
