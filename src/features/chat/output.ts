/**
 * What the chat reads out of a command's output: a test run of Vitest, Jest, cargo or pytest, and
 * the error and frames of a failure. Anything it does not know is null, and shows as plain output.
 */
import { ANSI } from '../browser/urls'

/** One test that failed. */
type Failure = { name: string; error: string }
/** One test file; `name` is "" when the output does not say which. */
type TestFile = { name: string; failed: boolean; failures: Failure[] }
/** A test run, with the files its output names. */
export type TestRun = { total: number; failed: number; skipped: number; files: TestFile[] }
/** One line of a failure's way through the code; `own`: not a library's. */
export type Frame = { path: string; line: number; name: string; own: boolean }

/** The text of a tool's output, which some CLIs send as content blocks. */
export function outputText(output: string | null): string {
  let text = output ?? ''
  if (text.startsWith('[{')) {
    try {
      const parts = (JSON.parse(text) as { text?: unknown; content?: { text?: unknown } }[])
        .map((b) => b.text ?? b.content?.text)
        .filter((x) => typeof x === 'string')
      text = parts.length ? parts.join('\n') : text
    } catch {
      // Not blocks: text that only begins like them.
    }
  }
  return text.replace(ANSI, '')
}

/** Adds up "1 failed", "3 passed"… of a summary line. */
function counts(summary: string) {
  const n = (words: string) =>
    [...summary.matchAll(new RegExp(`(\\d+) (?:${words})\\b`, 'g'))].reduce((a, m) => a + +m[1], 0)
  const failed = n('failed|errors?')
  const skipped = n('skipped|todo|ignored|xfailed|pending')
  return { total: failed + skipped + n('passed|xpassed'), failed, skipped }
}

/** Collects files and failures in the order they are first named. */
function collector() {
  const files = new Map<string, TestFile>()
  const file = (name: string): TestFile => {
    const known = files.get(name) ?? { name, failed: false, failures: [] }
    files.set(name, known)
    return known
  }
  const fail = (name: string, failure: Failure) => {
    const f = file(name)
    f.failed = true
    f.failures.push(failure)
  }
  return { files, file, fail }
}

/** The first line with words after `from`. */
const lineAfter = (lines: string[], from: number) =>
  lines
    .slice(from + 1)
    .find((l) => l.trim())
    ?.trim() ?? ''

/** A test run in `output`, or null. */
export function parseTests(output: string): TestRun | null {
  const text = output.replace(ANSI, '')
  const lines = text.split('\n')
  const { files, file, fail } = collector()
  const done = (summary: string): TestRun => ({ ...counts(summary), files: [...files.values()] })

  const vitest = /^ *Tests +(\d+ (?:failed|passed|skipped|todo).*)$/m.exec(text)
  if (vitest && /^ *Test Files +\d/m.test(text)) {
    lines.forEach((line, i) => {
      const seen = /^ *([✓❯]) (?:\|.+?\| )?(\S+\.\w+) \(\d+ tests?.*\)/.exec(line)
      const failed = /^ *FAIL +(?:\|.+?\| )?(\S+) > (.+)$/.exec(line)
      if (seen) {
        file(seen[2]).failed ||= seen[1] === '❯'
      } else if (failed) {
        fail(failed[1], { name: failed[2], error: lineAfter(lines, i) })
      }
    })
    return done(vitest[1])
  }

  const jest = /^Tests: +(\d.*), \d+ total$/m.exec(text)
  if (jest) {
    let now = ''
    lines.forEach((line, i) => {
      const seen = /^(PASS|FAIL) +(\S+)/.exec(line)
      const failed = /^ +● (.+)$/.exec(line)
      if (seen) {
        now = seen[2]
        file(now).failed ||= seen[1] === 'FAIL'
      } else if (failed && file(now).failures.every((f) => f.name !== failed[1])) {
        fail(now, { name: failed[1], error: lineAfter(lines, i) })
      }
    })
    return done(jest[1])
  }

  const cargo = [...text.matchAll(/^test result: \w+\. (.*)$/gm)]
  if (cargo.length) {
    let now = ''
    lines.forEach((line, i) => {
      const seen = /^ +(?:Running(?: unittests)?|Doc-tests) (\S+)/.exec(line)
      const failed = /^test (.+) \.\.\. FAILED$/.exec(line)
      const why = /^thread '(.+)' .*panicked at /.exec(line)
      if (seen) {
        now = seen[1]
        file(now)
      } else if (failed) {
        fail(now, { name: failed[1], error: '' })
      } else if (why) {
        const failure = files.get(now)?.failures.find((f) => f.name === why[1])
        if (failure) {
          failure.error ||= lineAfter(lines, i)
        }
      }
    })
    return done(cargo.map((m) => m[1]).join(' '))
  }

  const pytest =
    /^=* ?(\d+ (?:failed|passed|skipped|errors?|xfailed|xpassed)\b.*) in [\d.]+s/m.exec(text)
  if (pytest) {
    for (const line of lines) {
      const seen = /^(\S+\.py) [.FEsxX]+(?: |$)/.exec(line)
      const failed = /^(?:FAILED|ERROR) (\S+?\.py)::(\S+)(?: - (.*))?$/.exec(line)
      if (seen) {
        file(seen[1])
      } else if (failed) {
        fail(failed[1], { name: failed[2], error: failed[3] ?? '' })
      }
    }
    return done(pytest[1])
  }
  return null
}

/** Paths that belong to a language or a library, not to the user's project. */
const LIBRARY =
  /^node:|node_modules|site-packages|dist-packages|[\\/]lib[\\/]python|^\/rustc\/|[\\/]\.cargo[\\/]|^<frozen/

/** The shapes of a frame: JavaScript with and without a name, Python, and where Rust panicked. */
const FRAMES = [
  /^\s*at (?:async )?(?<name>[^(]+?) \((?<path>.+?):(?<line>\d+)(?::\d+)?\)$/,
  /^\s*at (?:async )?(?<path>\S+?):(?<line>\d+):\d+$/,
  /^\s*File "(?<path>.+?)", line (?<line>\d+)(?:, in (?<name>.+))?$/,
  /panicked at (?<path>\S+?):(?<line>\d+):\d+:?$/
]

/** The error of a failure and its frames, or null when `output` tells of none. */
export function parseStack(output: string): { error: string; frames: Frame[] } | null {
  const lines = output.replace(ANSI, '').split('\n')
  const frames: Frame[] = []
  let error = ''
  lines.forEach((raw, i) => {
    const line = raw.trimEnd()
    const at = FRAMES.map((f) => f.exec(line)?.groups).find(Boolean)
    if (at) {
      const path = at.path.replace(/^file:\/\//, '')
      frames.push({ path, line: +at.line, name: at.name ?? '', own: !LIBRARY.test(path) })
      if (line.includes('panicked at')) {
        error ||= lineAfter(lines, i)
      }
    } else if (/^\s*(?:Uncaught )?[\w$.]*(?:Error|Exception)\b[^:]{0,40}:/.test(line)) {
      error ||= line.trim()
    }
  })
  return error && frames.length ? { error, frames } : null
}
