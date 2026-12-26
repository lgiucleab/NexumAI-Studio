/**
 * Which line of the graph each commit is on, and the lines that pass it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { GraphCommit } from '../../lib/api'

/** A line going down to commit `id`; `color` is a place in the palette. */
export type Lane = { id: string; color: number }

/** A commit with the lines that come in from above and go out below. */
export type Row = { commit: GraphCommit; input: Lane[]; output: Lane[]; at: number; color: number }

/** The rows of `commits` (children first). The first line has color 0. */
export function lanes(commits: GraphCommit[]): Row[] {
  let colors = 0
  let frontier: Lane[] = []
  return commits.map((commit) => {
    const input = frontier
    const output: Lane[] = []
    const [first, ...others] = commit.parents
    const found = input.findIndex((l) => l.id === commit.id)
    const at = found === -1 ? input.length : found
    const color = input[found]?.color ?? colors++
    for (const [i, lane] of input.entries()) {
      if (lane.id !== commit.id) {
        output.push(lane)
      } else if (i === found && first) {
        output.push({ id: first, color })
      }
    }
    if (found === -1 && first) {
      output.push({ id: first, color })
    }
    for (const id of others) {
      output.push({ id, color: colors++ })
    }
    frontier = output
    return { commit, input, output, at, color }
  })
}
