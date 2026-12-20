/**
 * The port scan's results and cadence (Orca's `WorkspacePortScanner`): every
 * 30 s while the window shows (4× slower while it is in the background,
 * paused while hidden), at once when it shows again, and on opening the Ports
 * popover when the last scan is older than 30 s. A failed scan keeps the
 * last good rows and says why.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import { portsScan, type PortScan } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useBar } from './prefs'

/** Orca's interval, and how fresh a scan must be to skip another. */
const INTERVAL = 30_000
/** Orca's slowdown while the window is not focused. */
const UNFOCUSED_SLOWDOWN = 4

/** The last scan, when it ended, and whether one is running. */
export type Ports = { scan: PortScan | null; at: number; busy: boolean }

/** The port scan's store. */
export const usePorts = create<Ports>()(() => ({ scan: null, at: 0, busy: false }))

/** Scans unless one is running or (unless `force`) the last is under 30 s old. */
export async function scanPorts(force = false): Promise<void> {
  const s = usePorts.getState()
  if (s.busy || (!force && Date.now() - s.at < INTERVAL)) {
    return
  }
  usePorts.setState({ busy: true })
  const next: PortScan = await portsScan().catch(() => ({ ports: [], unavailable: 'failed' }))
  usePorts.setState((prev) => ({
    busy: false,
    at: Date.now(),
    // A failure keeps what the last good scan found, with the reason shown above it.
    scan:
      next.unavailable && prev.scan?.ports.length
        ? { ports: prev.scan.ports, unavailable: next.unavailable }
        : next
  }))
}

/** Whether polling is worth it: the Ports item shows and there is a project. */
const wanted = () =>
  useBar.getState().visible &&
  useBar.getState().items.includes('ports') &&
  useApp.getState().projects.length > 0

/** Starts the background scans; returns the stop. */
export function startPorts(): () => void {
  /** One tick: scans when due for the window's state. */
  const tick = () => {
    if (document.visibilityState !== 'visible' || !wanted()) {
      return
    }
    const due = document.hasFocus() ? INTERVAL : INTERVAL * UNFOCUSED_SLOWDOWN
    if (Date.now() - usePorts.getState().at >= due) {
      void scanPorts(true)
    }
  }
  const timer = setInterval(tick, INTERVAL)
  const onShow = () => document.visibilityState === 'visible' && tick()
  document.addEventListener('visibilitychange', onShow)
  window.addEventListener('focus', tick)
  tick()
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onShow)
    window.removeEventListener('focus', tick)
  }
}
