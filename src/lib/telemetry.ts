/**
 * Usage events the interface sees (spec step 2.19). The backend sends them only
 * when the user turned "Share anonymous usage data" on; a failure is dropped,
 * because usage data must never get in the way.
 */
import { telemetryTrack, type TelemetryEvent } from './api'

/** Records `event` for anonymous usage data. */
export function track(event: TelemetryEvent) {
  telemetryTrack(event).catch(() => {})
}
