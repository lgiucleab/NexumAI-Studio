/** Tests for the installed list: a long group is windowed inside its scroller. */
import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, test } from 'vitest'
import '../../i18n'
import type { MarketItem } from '../../lib/api'
import { mockLayout } from '../../test/layout'
import { InstalledList } from './InstalledList'

/** 5,000 installed skills, made once so the list sees stable rows. */
const many = Array.from(
  { length: 5000 },
  (_, i) =>
    ({
      id: `skill-${i}`,
      name: `Skill ${i}`,
      kinds: {},
      verbs: [],
      installed: true
    }) as unknown as MarketItem
)

/** The list inside a scroller, as the Plugins screen holds it. */
function InScroller() {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  return (
    <div ref={setEl} style={{ overflow: 'auto' }}>
      <InstalledList
        items={many}
        elsewhere={[]}
        busy={false}
        onOpen={() => {}}
        onToggle={() => {}}
        onRemove={() => {}}
        onInstall={() => {}}
        scrollElement={el}
      />
    </div>
  )
}

test('5,000 installed skills mount only a window of rows', () => {
  mockLayout({ row: 60 })
  render(<InScroller />)
  const rows = screen.getAllByText(/^Skill \d+$/).length
  expect(rows).toBeGreaterThan(0)
  expect(rows).toBeLessThan(100)
})
