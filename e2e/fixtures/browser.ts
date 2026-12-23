/** The mocked backend's Browser: its engines and profiles, and a page for Design Mode. */

import type { BrowserProfile } from '../../src/lib/api'

/** The profiles. */
let profiles: BrowserProfile[] = [{ id: 'default', name: '', imported: null }]

/** The Browser's commands. */
export const browserReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  browser_profiles: () => profiles,
  browser_profile_add: ({ name }) => {
    const made = { id: `profile-${profiles.length}`, name: String(name), imported: null }
    profiles.push(made)
    return made
  },
  browser_profile_remove: ({ id }) => {
    profiles = profiles.filter((p) => p.id !== id)
    return null
  },
  browser_import_sources: () => [
    { dir: 'Default', name: 'Personal' },
    { dir: 'Profile 1', name: 'Work' }
  ],
  browser_import_sites: () => [
    { site: 'mybank.com', cookies: 22 },
    { site: 'github.com', cookies: 14 },
    { site: 'linear.app', cookies: 6 }
  ],
  browser_import: ({ profile, sites }) => {
    const to = profiles.find((p) => p.id === profile)!
    to.imported = {
      chrome: 'Default',
      name: 'Personal',
      sites: sites as string[],
      at: Date.now()
    }
    return { imported: 20, unread: 0 }
  },
  browser_engines: () => window.__engines ?? ['system'],
  // Design Mode in a page with one element picked until it is let go; its picture is all white.
  browser_design: ({ step, seen }) => {
    if (step === 'clear' || step === 'stop') {
      window.__picked = { seq: (window.__picked?.seq ?? 0) + 1, elements: [] }
    }
    const { seq, elements } = window.__picked ?? { seq: 0, elements: [] }
    return {
      url: 'https://example.com/pricing',
      seq,
      escaped: false,
      width: 800,
      height: 500,
      elements: seen === seq ? null : elements
    }
  },
  browser_picture: async () => {
    const canvas = new OffscreenCanvas(1600, 1000)
    const c = canvas.getContext('2d')!
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 1600, 1000)
    return (await canvas.convertToBlob()).arrayBuffer()
  }
}
