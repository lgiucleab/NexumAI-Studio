/** Tests for the Avatar: the fallback shows until a photo has loaded. */
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Avatar, AvatarFallback, AvatarImage } from './avatar'

test('shows the initials while there is no loaded photo', () => {
  render(
    <Avatar>
      <AvatarImage src="https://example.invalid/me.png" alt="" />
      <AvatarFallback>LB</AvatarFallback>
    </Avatar>
  )
  expect(screen.getByText('LB')).toHaveAttribute('data-slot', 'avatar-fallback')
  // Radix renders the image only once it has loaded, which never happens here.
  expect(document.querySelector('img')).toBeNull()
})
