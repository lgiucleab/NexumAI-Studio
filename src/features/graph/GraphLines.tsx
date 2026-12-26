/**
 * One row's piece of the graph: the lines passing by, the ones that join or start, and the dot.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Lane, Row } from './lanes'

/** A row's height, a line's width and how round its turns are. */
export const ROW = 26
const LANE = 14
const TURN = 6
const MID = ROW / 2

/** The palette's CSS colors: the brand's for the first line, then the charts'. */
const COLORS = [
  '--accent',
  '--chart-2',
  '--chart-1',
  '--chart-5',
  '--chart-4',
  '--chart-7',
  '--chart-6'
]

/** The CSS color of place `n` in the palette. */
export const laneColor = (n: number) => `var(${COLORS[n % COLORS.length]})`

/** Where line `i` is. */
const x = (i: number) => LANE * (i + 1)

/** Line `from` above going to place `to` below, turning on the way. */
function shift(from: number, to: number): string {
  const [a, b] = [x(from), x(to)]
  const way = b < a ? -1 : 1
  const sweep = b < a ? [1, 0] : [0, 1]
  return [
    `M ${a} 0 V ${MID - TURN}`,
    `A ${TURN} ${TURN} 0 0 ${sweep[0]} ${a + way * TURN} ${MID}`,
    `H ${b - way * TURN}`,
    `A ${TURN} ${TURN} 0 0 ${sweep[1]} ${b} ${MID + TURN} V ${ROW}`
  ].join(' ')
}

/** The lines of one row. */
function paths({ commit, input, output, at, color }: Row): { d: string; color: number }[] {
  const all: { d: string; color: number }[] = []
  const passed = new Set<Lane>()
  for (const [i, lane] of input.entries()) {
    if (lane.id === commit.id) {
      // Into the dot, from above or from a line that ends here.
      const d =
        i === at
          ? `M ${x(at)} 0 V ${MID}`
          : `M ${x(i)} 0 V ${MID - TURN} A ${TURN} ${TURN} 0 0 1 ${x(i) - TURN} ${MID} H ${x(at)}`
      all.push({ d, color: lane.color })
      continue
    }
    const to = output.indexOf(lane)
    passed.add(lane)
    all.push({ d: to === i ? `M ${x(i)} 0 V ${ROW}` : shift(i, to), color: lane.color })
  }
  // Out of the dot: straight down to the first parent, and across to a merge's others.
  for (const [i, lane] of output.entries()) {
    if (passed.has(lane)) {
      continue
    }
    const d =
      i === at
        ? `M ${x(at)} ${MID} V ${ROW}`
        : `M ${x(at)} ${MID} H ${x(i) - Math.sign(i - at) * TURN} A ${TURN} ${TURN} 0 0 ${i > at ? 1 : 0} ${x(i)} ${MID + TURN} V ${ROW}`
    all.push({ d, color: i === at ? color : lane.color })
  }
  return all
}

/** The drawing; `head` marks the commit checked out. */
export function GraphLines({ row, head }: { row: Row; head: boolean }) {
  const width = LANE * (Math.max(row.input.length, row.output.length, row.at + 1) + 1)
  const dot = { cx: x(row.at), cy: MID }
  const color = laneColor(row.color)
  return (
    <svg aria-hidden="true" width={width} height={ROW} className="shrink-0">
      {paths(row).map((p, i) => (
        <path key={i} d={p.d} fill="none" stroke={laneColor(p.color)} strokeWidth={2} />
      ))}
      {head ? (
        <>
          <circle {...dot} r={5.5} fill={color} />
          <circle {...dot} r={2.5} fill="var(--background)" />
        </>
      ) : (
        <circle {...dot} r={4} fill={color} />
      )}
    </svg>
  )
}
