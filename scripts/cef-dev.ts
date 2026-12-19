/**
 * Runs the app with the Browser's Chromium engine on macOS (spec step 2.22, beta).
 *
 * CEF only runs from an app bundle: the framework sits in `Contents/Frameworks`,
 * beside five helper apps that CEF starts for its renderer, GPU and other child
 * processes. This script builds the `cef` feature, assembles that bundle beside
 * the debug binary and runs it against the Vite dev server.
 *
 * Usage: `CEF_PATH=<exported CEF folder> bun run dev:cef` (see docs/RELEASING.md).
 */
import { cpSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** The kinds of helper CEF looks for, as `<exe> <kind>.app`. */
export const HELPER_KINDS = [
  'Helper',
  'Helper (Alerts)',
  'Helper (GPU)',
  'Helper (Plugin)',
  'Helper (Renderer)'
] as const

/** The framework folder's name, inside a CEF export and inside the bundle. */
const FRAMEWORK = 'Chromium Embedded Framework.framework'

/** The helper app names for the main executable `exe`. */
export function helperNames(exe: string): string[] {
  return HELPER_KINDS.map((kind) => `${exe} ${kind}`)
}

/** An Info.plist for a bundle running `exe`; helpers stay out of the Dock. */
export function infoPlist(exe: string, identifier: string, helper: boolean): string {
  const entries: [string, string][] = [
    ['CFBundleExecutable', exe],
    ['CFBundleIdentifier', identifier],
    ['CFBundleName', exe],
    ['CFBundlePackageType', 'APPL'],
    ['CFBundleInfoDictionaryVersion', '6.0'],
    ['NSHighResolutionCapable', 'true']
  ]
  if (helper) {
    entries.push(['LSUIElement', '1'])
  }
  const body = entries
    .map(([key, value]) =>
      value === 'true' ? `<key>${key}</key><true/>` : `<key>${key}</key><string>${value}</string>`
    )
    .join('\n  ')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  ${body}
</dict>
</plist>
`
}

/** Writes one `.app` under `parent` that runs a copy of `binary` named `exe`. */
function makeApp(parent: string, exe: string, binary: string, identifier: string, helper: boolean) {
  const contents = join(parent, `${exe}.app`, 'Contents')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  writeFileSync(join(contents, 'Info.plist'), infoPlist(exe, identifier, helper))
  copyFileSync(binary, join(contents, 'MacOS', exe))
  return contents
}

/** Builds, bundles and runs the app with CEF; returns the app's exit code. */
async function main(): Promise<number> {
  const cef = process.env.CEF_PATH
  if (process.platform !== 'darwin' || !cef || !existsSync(join(cef, FRAMEWORK))) {
    console.error('dev:cef runs on macOS with CEF_PATH set to an exported CEF folder.')
    return 1
  }
  const tauri = join(import.meta.dir, '..', 'src-tauri')
  const build = Bun.spawnSync(
    ['cargo', 'build', '--features', 'cef', '--bin', 'nexum', '--bin', 'nexum-cef-helper'],
    { cwd: tauri, stdio: ['inherit', 'inherit', 'inherit'] }
  )
  if (build.exitCode !== 0) {
    return build.exitCode ?? 1
  }

  const debug = join(tauri, 'target', 'debug')
  const out = join(debug, 'cef-dev')
  rmSync(out, { recursive: true, force: true })
  const contents = makeApp(
    out,
    'nexum',
    join(debug, 'nexum'),
    'io.github.lgiucleab.nexum.dev',
    false
  )
  const frameworks = join(contents, 'Frameworks')
  cpSync(join(cef, FRAMEWORK), join(frameworks, FRAMEWORK), { recursive: true })
  for (const name of helperNames('nexum')) {
    makeApp(
      frameworks,
      name,
      join(debug, 'nexum-cef-helper'),
      'io.github.lgiucleab.nexum.dev.helper',
      true
    )
  }

  const vite = Bun.spawn(['bun', 'run', 'dev'], { stdio: ['ignore', 'inherit', 'inherit'] })
  const app = Bun.spawn([join(contents, 'MacOS', 'nexum')], {
    stdio: ['ignore', 'inherit', 'inherit']
  })
  const code = await app.exited
  vite.kill()
  return code
}

if (import.meta.main) {
  process.exit(await main())
}
