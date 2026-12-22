/** Settings → Terminal: the colors every terminal uses (spec 6.3.5). */
import { ROWS } from '../rows'
import { TerminalColors } from './TerminalColors'

/** The Terminal section. */
export function TerminalSection() {
  return (
    <div className={ROWS}>
      <TerminalColors />
    </div>
  )
}
