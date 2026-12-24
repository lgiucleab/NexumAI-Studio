/**
 * Adds to a release's update feed (`latest.json`) which background programs its app goes on with,
 * so a copy that updates knows whether that would end what runs there
 * (`src/features/updates/store.ts`). Run as `bun scripts/release-info.ts <latest.json>`.
 */
import { readFileSync, writeFileSync } from 'node:fs'

/** `feed` with the versions that the source of `proto.rs` has. */
export function withBackground(feed: string, proto: string): string {
  const constant = (name: string) => {
    const found = new RegExp(`^pub const ${name}: u32 = (\\d+);$`, 'm').exec(proto)
    if (!found) {
      throw new Error(`No ${name} in src-tauri/helper/src/proto.rs`)
    }
    return Number(found[1])
  }
  const background = { version: constant('VERSION'), oldest: constant('OLDEST') }
  return JSON.stringify({ ...(JSON.parse(feed) as object), background }, null, 2)
}

if (import.meta.main) {
  const file = process.argv[2]
  const proto = readFileSync('src-tauri/helper/src/proto.rs', 'utf8')
  writeFileSync(file, withBackground(readFileSync(file, 'utf8'), proto))
}
