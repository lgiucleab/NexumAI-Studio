/**
 * Builds `nexum-helper` for a release and puts it where Tauri's `externalBin` looks for it
 * (`src-tauri/binaries/nexum-helper-<target>`): the app ships it to keep terminals and agents
 * running while it is closed. Usage: `bun scripts/sidecar.ts [target]`; without a target it
 * builds for this computer. `universal-apple-darwin` makes both Mac builds and joins them.
 */
import { $ } from 'bun'
import { copyFileSync, mkdirSync } from 'node:fs'

const TAURI = `${import.meta.dir}/../src-tauri`
const host = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1]
const target = process.argv[2] ?? host
if (!target) {
  throw new Error('no target')
}
const exe = target.includes('windows') ? '.exe' : ''
/** Where the helper for a target goes. */
const placed = (triple: string) => `${TAURI}/binaries/nexum-helper-${triple}${exe}`

mkdirSync(`${TAURI}/binaries`, { recursive: true })
const universal = target === 'universal-apple-darwin'
const targets = universal ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [target]
for (const triple of targets) {
  await $`cargo build --locked --release -p nexum-helper --target ${triple}`.cwd(TAURI)
  copyFileSync(`${TAURI}/target/${triple}/release/nexum-helper${exe}`, placed(triple))
}
if (universal) {
  await $`lipo -create -output ${placed(target)} ${targets.map(placed)}`
}
