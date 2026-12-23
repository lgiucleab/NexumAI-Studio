/** Mocked shared skills (Phase 4 §6.7.7). */
import type { SkillLink, SkillPreview } from '../../src/lib/api'

const NOTES: SkillPreview = {
  name: 'release-notes',
  description: 'Writes the release notes from the commits',
  files: [
    {
      path: 'SKILL.md',
      script: false,
      text: '# Release notes\nRead the commits since the last tag.'
    },
    { path: 'logo.png', script: false, text: null },
    { path: 'scripts/collect.sh', script: true, text: 'git log --oneline' }
  ],
  digest: 'd1'
}
const URL = 'https://sync.nexumai.dev/s/'
let links: SkillLink[] = [
  { id: 'old', name: 'code-review', url: `${URL}old`, createdAt: Date.UTC(2026, 10, 3) }
]
/** Refuses with a code. */
const refuse = (code: string) => Promise.reject({ code, message: code })

/** What the backend answers. */
export const skillReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  skill_preview: () => NOTES,
  skill_share: ({ digest }) => {
    if (digest !== NOTES.digest) {
      return refuse('skills.changed')
    }
    const link = { id: 'new', name: NOTES.name, url: `${URL}new`, createdAt: Date.now() }
    links = [link, ...links]
    return link
  },
  skill_links: () => links,
  skill_unshare: ({ id }) => {
    links = links.filter((l) => l.id !== id)
  },
  skill_link_read: ({ link }) => (link === `${URL}new` ? NOTES : refuse('skills.gone')),
  skill_link_add: ({ digest }) => (digest === NOTES.digest ? undefined : refuse('skills.changed'))
}
