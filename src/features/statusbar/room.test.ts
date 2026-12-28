/** The warnings for little disk or memory: once, and again only after it got better. */
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { useResources } from './resources'
import { warnRoom } from './room'

test('little room is told once, and again only after it got better', () => {
  const warning = vi.spyOn(toast, 'warning').mockReturnValue('')
  warnRoom({ disk: 50e9, memory: 40 })
  warnRoom({ disk: null, memory: null })
  expect(warning).not.toHaveBeenCalled()
  warnRoom({ disk: 1.6e9, memory: 40 })
  warnRoom({ disk: 1.5e9, memory: 40 })
  // A little over the limit is not better yet.
  warnRoom({ disk: 2.1e9, memory: 40 })
  warnRoom({ disk: 1.9e9, memory: 40 })
  expect(warning).toHaveBeenCalledTimes(1)
  expect(warning.mock.calls[0]![0]).toContain('1.6')
  warnRoom({ disk: 9e9, memory: 40 })
  warnRoom({ disk: 1e9, memory: 40 })
  expect(warning).toHaveBeenCalledTimes(2)
  warnRoom({ disk: 9e9, memory: 3 })
  expect(warning).toHaveBeenLastCalledWith(en.room.memory, expect.anything())
  const { action } = warning.mock.lastCall![1] as unknown as {
    action: { onClick: () => void }
  }
  action.onClick()
  expect(useResources.getState().open).toBe(true)
})
