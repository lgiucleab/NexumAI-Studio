/** Tests for what the chat reads out of a command's output: test runs and failures. */
import { expect, test } from 'vitest'
import { outputText, parseStack, parseTests } from './output'

const VITEST = ` ❯ src/a.test.ts (3 tests | 1 failed | 1 skipped) 3ms
   ❯ sign in (3)
     × keeps the session 3ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/a.test.ts > sign in > keeps the session
AssertionError: expected 3600 to be 7200 // Object.is equality

 ❯ src/a.test.ts:3:48

 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 3 passed | 1 skipped (5)
   Duration  89ms (transform 63%)`

const CARGO = `     Running unittests src/lib.rs (target/debug/build/c/out/c-28)

running 3 tests
test slow ... ignored
test adds ... ok
test keeps_the_session ... FAILED

failures:

---- keeps_the_session stdout ----

thread 'keeps_the_session' (3674053) panicked at src/lib.rs:2:34:
assertion \`left == right\` failed
  left: 3600
 right: 7200

test result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s

     Running tests/api.rs (target/debug/build/c/out/api-1)

running 2 tests
test a ... ok
test b ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s`

const JEST = `PASS src/b.test.js
FAIL src/a.test.js
  ● sign in › keeps the session

    expect(received).toBe(expected)

Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 1 skipped, 40 passed, 42 total
Time:        1.2 s`

const PYTEST = `tests/test_a.py ..F.s                                    [ 80%]
tests/test_b.py .                                        [100%]
FAILED tests/test_a.py::test_keeps - assert 3600 == 7200
=================== 1 failed, 4 passed, 1 skipped in 0.12s ====================`

test('Vitest: the counts, the failed file and its failed test', () => {
  expect(parseTests(VITEST)).toEqual({
    total: 5,
    failed: 1,
    skipped: 1,
    files: [
      {
        name: 'src/a.test.ts',
        failed: true,
        failures: [
          {
            name: 'sign in > keeps the session',
            error: 'AssertionError: expected 3600 to be 7200 // Object.is equality'
          }
        ]
      }
    ]
  })
})

test('cargo: every part is added up', () => {
  const run = parseTests(CARGO)
  expect(run).toMatchObject({ total: 5, failed: 1, skipped: 1 })
  expect(run?.files).toEqual([
    {
      name: 'src/lib.rs',
      failed: true,
      failures: [{ name: 'keeps_the_session', error: 'assertion `left == right` failed' }]
    },
    { name: 'tests/api.rs', failed: false, failures: [] }
  ])
})

test('Jest and pytest', () => {
  expect(parseTests(JEST)).toMatchObject({
    total: 42,
    failed: 1,
    skipped: 1,
    files: [
      { name: 'src/b.test.js', failed: false },
      {
        name: 'src/a.test.js',
        failures: [
          { name: 'sign in › keeps the session', error: 'expect(received).toBe(expected)' }
        ]
      }
    ]
  })
  expect(parseTests(PYTEST)).toMatchObject({
    total: 6,
    failed: 1,
    skipped: 1,
    files: [
      { name: 'tests/test_a.py', failures: [{ name: 'test_keeps', error: 'assert 3600 == 7200' }] },
      { name: 'tests/test_b.py', failed: false }
    ]
  })
})

test('colours do not hide a run, and only the last lines still give the counts', () => {
  const coloured =
    '\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m3 passed\x1b[39m\x1b[22m\x1b[90m (3)\x1b[39m'
  expect(parseTests(`Test Files  1 passed (1)\n${coloured}`)).toEqual({
    total: 3,
    failed: 0,
    skipped: 0,
    files: []
  })
  expect(parseTests('Tests are important (3)')).toBeNull()
  expect(parseTests('all good')).toBeNull()
})

test('a JavaScript failure: its error and its frames, those of libraries apart', () => {
  const stack = `/p/src/auth.ts:48
TypeError: session is undefined
    at refreshToken (/p/src/auth/session.ts:48:12)
    at async Promise.all (index 0)
    at file:///p/src/main.ts:3:1
    at runTest (/p/node_modules/vitest/dist/runner.js:781:11)
    at processTicksAndRejections (node:internal/process/task_queues:105:5)`
  expect(parseStack(stack)).toEqual({
    error: 'TypeError: session is undefined',
    frames: [
      { path: '/p/src/auth/session.ts', line: 48, name: 'refreshToken', own: true },
      { path: '/p/src/main.ts', line: 3, name: '', own: true },
      { path: '/p/node_modules/vitest/dist/runner.js', line: 781, name: 'runTest', own: false },
      {
        path: 'node:internal/process/task_queues',
        line: 105,
        name: 'processTicksAndRejections',
        own: false
      }
    ]
  })
})

test('Python and Rust failures', () => {
  const python = `Traceback (most recent call last):
  File "/p/app.py", line 3, in <module>
    run()
  File "/usr/lib/python3.12/json/__init__.py", line 9, in loads
ValueError: bad value`
  expect(parseStack(python)).toMatchObject({
    error: 'ValueError: bad value',
    frames: [
      { path: '/p/app.py', line: 3, own: true },
      { name: 'loads', own: false }
    ]
  })
  const rust = "thread 'main' panicked at src/main.rs:2:5:\nindex out of bounds"
  expect(parseStack(rust)).toMatchObject({
    error: 'index out of bounds',
    frames: [{ path: 'src/main.rs', line: 2, own: true }]
  })
  expect(parseStack('make: *** No rule')).toBeNull()
})

test('the text of an output that came as content blocks', () => {
  expect(outputText('plain')).toBe('plain')
  expect(outputText(null)).toBe('')
  expect(outputText('[{"type":"text","text":"a"},{"type":"text","text":"b"}]')).toBe('a\nb')
  expect(outputText('[{"type":"content","content":{"type":"text","text":"c"}}]')).toBe('c')
  expect(outputText('[1, 2]')).toBe('[1, 2]')
})
