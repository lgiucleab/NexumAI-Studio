/**
 * Folders on SSH hosts (Phase 4 §6.8.4). The backend names one `/nexum-ssh/<host id>/home/me/code`
 * (`ssh/place.rs`), so it can never be taken for a folder of this computer.
 */

const THERE = /^[\\/]{1,2}nexum-ssh[\\/]([0-9a-f-]{36})(.*)$/

/** The host a path is on; null on this computer. */
export const hostOf = (path: string | null | undefined): string | null =>
  THERE.exec(path ?? '')?.[1] ?? null

/** A path as the computer it is on knows it, to be shown or copied. */
export const ownPath = (path: string): string => THERE.exec(path)?.[2].replaceAll('\\', '/') ?? path
