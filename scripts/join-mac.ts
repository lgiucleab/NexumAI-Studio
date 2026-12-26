/**
 * Runs before Tauri packs a release. A universal Mac build joins only the app's main program, but
 * packs `nexum-cli` too, so its Intel and Apple builds are joined here. Other builds need nothing.
 */
import { $ } from 'bun'

const target = `${import.meta.dir}/../src-tauri/target`
if (process.env.TAURI_ENV_TARGET_TRIPLE === 'universal-apple-darwin') {
  const kind = process.env.TAURI_ENV_DEBUG === 'true' ? 'debug' : 'release'
  const built = (triple: string) => `${target}/${triple}/${kind}/nexum-cli`
  await $`lipo -create -output ${built('universal-apple-darwin')} ${built('aarch64-apple-darwin')} ${built('x86_64-apple-darwin')}`
}
