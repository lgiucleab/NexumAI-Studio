/** Tests for folders on SSH hosts. */
import { expect, test } from 'vitest'
import { hostOf, ownPath } from './place'

const ID = '0198c5a2-7c1e-7000-8000-0123456789ab'

test('a folder on a host tells the host, and its path there', () => {
  expect(hostOf(`/nexum-ssh/${ID}/home/me`)).toBe(ID)
  expect(ownPath(`/nexum-ssh/${ID}/home/me`)).toBe('/home/me')
  // As Windows writes it.
  expect(hostOf(`\\\\nexum-ssh\\${ID}\\home\\me`)).toBe(ID)
  expect(ownPath(`//nexum-ssh/${ID}/home\\me`)).toBe('/home/me')
  for (const here of ['/home/me', 'C:\\code', '']) {
    expect(hostOf(here)).toBeNull()
    expect(ownPath(here)).toBe(here)
  }
  expect(hostOf(null)).toBeNull()
})
