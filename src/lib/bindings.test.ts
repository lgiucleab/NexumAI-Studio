/**
 * Keeps `bindings.zod.ts` in step with `bindings.ts` (spec step 2.17). The cargo test
 * `bindings_match_the_rust_types` keeps `bindings.ts` in step with Rust; this closes the chain.
 * After changing a Rust type: `NEXUM_BLESS=1 cargo test --lib bindings`, then `bun run gen:schemas`.
 */
import { readFileSync } from 'node:fs'
import { generate } from 'ts-to-zod'
import { expect, test } from 'vitest'

test('the zod schemas match the generated types', () => {
  const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
  const fresh = generate({ sourceText: read('./bindings.ts') }).getZodSchemasFile('./bindings')
  expect(fresh === read('./bindings.zod.ts'), 'run `bun run gen:schemas`').toBe(true)
}, 30_000)
