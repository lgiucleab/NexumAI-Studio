/**
 * Shared skills (Phase 4 §6.7.7): a signed-in user puts one skill's files behind a link that
 * can't be guessed; anyone with the link reads them; the user can take it back. The files are not
 * end-to-end encrypted, which the app says before sharing. Names and paths are checked here and
 * again by the app that adds the skill.
 */
import type { Env } from './env'
import { HttpError, fromB64, invalid, obj, str } from './errors'

/** Most files, and bytes of all of them, one skill may have. */
const FILES_MAX = 100
// shortcut: 1 MB, as a D1 row holds 2 MB; move the files to R2 when skills need more.
const BYTES_MAX = 1024 * 1024
/** The longest request body: the files as base64, their paths and the JSON around them. */
const BODY_MAX = 2 * BYTES_MAX - 200 * 1024
/** Most links one user may have. */
const LINKS_MAX = 50
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
/** A link's id: 16 random bytes in base64url. */
export const SHARE_ID = '[A-Za-z0-9_-]{22}'

/** One file: its path in the skill's folder, whether it may be run, its base64. */
export type SharedFile = { path: string; run: boolean; data: string }
/** What a link gives. */
export type SharedSkill = { name: string; description: string; files: SharedFile[] }

/** Refuses a path that could leave the skill's folder or that some system can't hold. */
function checkPath(path: string): void {
  const parts = path.split('/')
  // oxlint-disable-next-line no-control-regex -- control characters are what it refuses
  const bad = (p: string) => p === '' || /^\.+$|[\u0000-\u001f\\:*?"<>|]|[ .]$/.test(p)
  if (path.length > 300 || parts.length > 16 || parts.some(bad)) {
    throw invalid('bad file path')
  }
}

/** The skill in a request, checked. */
function parse(body: unknown): SharedSkill {
  const o = obj(body, 'skill')
  const name = str(o.name, 'name')
  if (!NAME.test(name)) {
    throw invalid('bad name')
  }
  if (!Array.isArray(o.files) || o.files.length > FILES_MAX) {
    throw invalid('bad files')
  }
  let bytes = 0
  const seen = new Set<string>()
  const files = o.files.map((v: unknown) => {
    const f = obj(v, 'file')
    const path = str(f.path, 'path')
    checkPath(path)
    // Two names that differ only in case are one file on macOS and Windows.
    seen.add(path.toLowerCase())
    const data = str(f.data, 'data')
    bytes += fromB64(data, 'data').length
    return { path, run: f.run === true, data }
  })
  if (bytes > BYTES_MAX || seen.size !== files.length) {
    throw invalid('bad files')
  }
  if (!files.some((f) => f.path === 'SKILL.md')) {
    throw invalid('SKILL.md is missing')
  }
  return { name, description: str(o.description, 'description').slice(0, 1024), files }
}

/** Puts the skill in `req` behind a new link of `user`. */
export async function shareSkill(req: Request, env: Env, user: string) {
  const text = await req.text()
  if (text.length > BODY_MAX) {
    throw invalid('too big')
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw invalid('body must be JSON')
  }
  const skill = parse(body)
  const random = crypto.getRandomValues(new Uint8Array(16))
  const id = btoa(String.fromCharCode(...random))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
  // Counted in the insert itself, so requests sent together can't pass the limit. Only for an
  // account that still exists: a token outlives its account by minutes, and nobody could take
  // such a link back.
  const { meta } = await env.AUTH_DB.prepare(
    `INSERT INTO "skill_share" ("id", "userId", "name", "description", "files", "createdAt")
     SELECT ?1, ?2, ?3, ?4, ?5, ?6
     WHERE (SELECT COUNT(*) FROM "skill_share" WHERE "userId" = ?2) < ?7
       AND EXISTS (SELECT 1 FROM "user" WHERE id = ?2)`
  )
    .bind(
      id,
      user,
      skill.name,
      skill.description,
      JSON.stringify(skill.files),
      Date.now(),
      LINKS_MAX
    )
    .run()
  if (meta.changes === 0) {
    if (!(await env.AUTH_DB.prepare('SELECT 1 FROM "user" WHERE id = ?').bind(user).first())) {
      throw new HttpError(401, 'account deleted')
    }
    throw new HttpError(409, 'too many links')
  }
  return { id, url: linkOf(env, id) }
}

/** The address people open and paste. */
const linkOf = (env: Env, id: string) => `${env.BASE_URL}/s/${id}`

/** The links of `user`, newest first. */
export async function skillShares(env: Env, user: string) {
  const { results } = await env.AUTH_DB.prepare(
    `SELECT "id", "name", "createdAt" FROM "skill_share" WHERE "userId" = ? ORDER BY "createdAt" DESC`
  )
    .bind(user)
    .all<{ id: string; name: string; createdAt: number }>()
  return results.map((r) => ({ ...r, url: linkOf(env, r.id) }))
}

/** Takes back `user`'s link; one already gone is fine. */
export async function unshareSkill(env: Env, user: string, id: unknown): Promise<void> {
  await env.AUTH_DB.prepare(`DELETE FROM "skill_share" WHERE "id" = ? AND "userId" = ?`)
    .bind(str(id, 'id'), user)
    .run()
}

/** What the link `id` gives, without who shared it; null when there is none (any more). */
export async function sharedSkill(env: Env, id: string): Promise<SharedSkill | null> {
  const row = await env.AUTH_DB.prepare(
    `SELECT "name", "description", "files" FROM "skill_share" WHERE "id" = ?`
  )
    .bind(id)
    .first<{ name: string; description: string; files: string }>()
  return row && { ...row, files: JSON.parse(row.files) as SharedFile[] }
}
