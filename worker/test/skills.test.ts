/** Shared skills (Phase 4 §6.7.7): a signed-in user shares, anyone with the link reads, only its owner takes it back. */
import { env, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { token, v1 } from './helpers'

const file = (path: string, text: string, run = false) => ({ path, run, data: btoa(text) })
const SKILL = {
  name: 'release-notes',
  description: 'Writes <b>release</b> notes',
  files: [file('SKILL.md', '# Notes <script>alert(1)</script>'), file('scripts/run.sh', 'ls', true)]
}
type Shared = { id: string; url: string }

/** Shares `body` as `sub`, who has an account, and returns the reply. */
const share = async (sub: string, body: unknown = SKILL) => {
  await env.AUTH_DB.prepare(
    'INSERT OR IGNORE INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES (?1, ?1, ?2, 1, 0, 0)'
  )
    .bind(sub, `${sub}@example.test`)
    .run()
  return v1('skill_share', body, await token({ sub }))
}
/** What anyone with the link gets. */
const read = (id: string) => SELF.fetch(`${env.BASE_URL}/v1/skill/${id}`)

describe('shared skills', () => {
  it('needs a sign-in to share, but not Pro, and none to read', async () => {
    expect((await v1('skill_share', SKILL)).status).toBe(401)
    const r = await share('no-pro')
    expect(r.status).toBe(200)
    const { id, url } = (await r.json()) as Shared
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(url).toBe(`${env.BASE_URL}/s/${id}`)
    const got = await read(id)
    expect(got.status).toBe(200)
    // Nothing says who shared it.
    expect(await got.json()).toEqual(SKILL)
  })

  it('lists and takes back only the caller’s own', async () => {
    const { id } = (await (await share('skill-a')).json()) as Shared
    const mine = await v1('skill_shares', {}, await token({ sub: 'skill-a' }))
    expect(await mine.json()).toMatchObject([{ id, name: 'release-notes' }])
    const other = await token({ sub: 'skill-b' })
    expect(await (await v1('skill_shares', {}, other)).json()).toEqual([])
    await v1('skill_unshare', { id }, other)
    expect((await read(id)).status).toBe(200)
    const back = await v1('skill_unshare', { id }, await token({ sub: 'skill-a' }))
    expect(back.status).toBe(200)
    expect((await read(id)).status).toBe(404)
    expect((await SELF.fetch(`${env.BASE_URL}/s/${id}`)).status).toBe(404)
  })

  it('refuses paths that leave the folder, a missing SKILL.md and too much', async () => {
    const skill = file('SKILL.md', 'x')
    for (const files of [
      [],
      [file('README.md', 'x')],
      [skill, file('../a', 'x')],
      [skill, file('/a', 'x')],
      [skill, file('a\\b', 'x')],
      [skill, file('a//b', 'x')],
      [skill, file('C:x', 'x')],
      [skill, file('skill.md', 'x')],
      [skill, { path: 'a', run: false, data: 'not base64!' }],
      [skill, file('big', 'x'.repeat(1024 * 1024))],
      Array.from({ length: 101 }, (_, i) => file(i ? `f${i}` : 'SKILL.md', 'x'))
    ]) {
      expect((await share('skill-c', { ...SKILL, files })).status).toBe(400)
    }
    expect((await share('skill-c', { ...SKILL, name: '../up' })).status).toBe(400)
  })

  it('keeps at most 50 links per person', async () => {
    for (let i = 0; i < 50; i++) {
      expect((await share('skill-d')).status).toBe(200)
    }
    expect((await share('skill-d')).status).toBe(409)
  })

  it('the page shows the files as text only and stays out of search engines', async () => {
    const { id } = (await (await share('skill-e')).json()) as Shared
    const r = await SELF.fetch(`${env.BASE_URL}/s/${id}`)
    const page = await r.text()
    expect(r.headers.get('x-robots-tag')).toBe('noindex')
    expect(page).toContain('release-notes')
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(page).not.toContain('<script>alert')
    expect(page).not.toContain('<b>release')
  })

  it('go away with the account', async () => {
    const { id } = (await (await share('skill-gone')).json()) as Shared
    const r = await v1('account_delete', {}, await token({ sub: 'skill-gone' }))
    expect(r.status).toBe(204)
    expect((await read(id)).status).toBe(404)
    // Another computer's token still works for some minutes: no link nobody could take back.
    const late = await v1('skill_share', SKILL, await token({ sub: 'skill-gone' }))
    expect(late.status).toBe(401)
    expect(await late.json()).toEqual({ message: 'account deleted' })
  })
})
