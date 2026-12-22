/** Tests for matching imports to files. */
import { expect, test } from 'vitest'
import { importMatch, importSpecifierAt, moduleFile } from './imports'

const files = [
  'src/lib/api.ts',
  'src/lib/ui/index.ts',
  'worker/src/api.ts',
  'src/theme.css',
  'app/models/user.py',
  'crates/core/src/net/mod.rs'
]

test('a relative path is followed exactly', () => {
  expect(moduleFile('../lib/api', 'src/pages/home.tsx', files)).toBe('src/lib/api.ts')
  expect(moduleFile('../lib/api.js', 'src/pages/home.tsx', files)).toBe('src/lib/api.ts')
  expect(moduleFile('../lib/ui', 'src/pages/home.tsx', files)).toBe('src/lib/ui/index.ts')
  expect(moduleFile('../theme.css', 'src/pages/home.tsx', files)).toBe('src/theme.css')
  expect(moduleFile('./api', 'src/pages/home.tsx', files)).toBeNull()
  expect(moduleFile('../../../x', 'src/a.ts', files)).toBeNull()
})

test('an alias is found by its end; a package or an unclear one is not', () => {
  expect(moduleFile('@/lib/api', 'src/pages/home.tsx', files)).toBe('src/lib/api.ts')
  expect(moduleFile('zustand', 'src/pages/home.tsx', files)).toBeNull()
  expect(moduleFile('api', 'src/pages/home.tsx', files)).toBeNull()
})

test("other languages' imports match by their parts", () => {
  const from = 'app/main.py'
  expect(importMatch(['from app.models.user import User'], from, 'app/models/user.py')).toBe(3)
  expect(importMatch(['from app.models.user import User'], from, 'app/views/user.py')).toBe(0)
  const rust = 'crates/core/src/lib.rs'
  expect(importMatch(['use crate::net::Client;'], rust, 'crates/core/src/net/mod.rs')).toBe(1)
  expect(importMatch(['use crate::net::Client;'], rust, 'crates/core/src/io.rs')).toBe(0)
  expect(importMatch(['import com.shop.Cart;'], 'A.java', 'src/com/shop/Cart.java')).toBe(3)
})

test('the string under the cursor on an import line', () => {
  const line = "import { a } from './b'"
  expect(importSpecifierAt(line, 21)).toBe('./b')
  expect(importSpecifierAt(line, 10)).toBeNull()
  expect(importSpecifierAt("const x = './b'", 13)).toBeNull()
  expect(importSpecifierAt('#include "net/io.h"', 14)).toBe('net/io.h')
})
