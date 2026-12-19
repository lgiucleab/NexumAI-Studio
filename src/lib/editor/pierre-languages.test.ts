/** Tests for the pierre token provider that colours Monaco's extra languages (Zig, CMake, …). */
import { beforeAll, expect, test } from 'vitest'
import { servePierreWasm } from '../../test/pierre'
import { createPierreTokensProvider } from './pierre-token-provider'
import { PIERRE_LANGUAGES } from './pierre-languages'

beforeAll(servePierreWasm)

test('Orca registers its seven pierre-only languages', () => {
  expect(PIERRE_LANGUAGES.map((l) => l.language.id).toSorted()).toEqual([
    'cmake',
    'groovy',
    'lean',
    'makefile',
    'nim',
    'typst',
    'zig'
  ])
})

test('a Zig file gets Monaco tokens with keyword and string scopes', async () => {
  const provider = await createPierreTokensProvider('zig')
  let state = provider.getInitialState()
  const scopes: string[] = []
  for (const line of ['const std = @import("std");', 'pub fn main() void {}']) {
    const r = provider.tokenize(line, state)
    scopes.push(...r.tokens.map((t) => t.scopes))
    state = r.endState
  }
  expect(scopes).toContain('keyword.zig')
  expect(scopes).toContain('string.zig')
})
