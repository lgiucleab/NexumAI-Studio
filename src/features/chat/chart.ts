/**
 * The data of a chart in a reply (Phase 4 §6.2.12): a fenced ```chart block with JSON. It is only
 * data, checked here and drawn by Nexum (ChartBlock.tsx), so nothing in it can run.
 * The same shape is told to Claude in `src-tauri/src/adapters/claude.rs` (CHART_NOTE).
 */
import { z } from 'zod'

const chart = z
  .object({
    type: z.enum(['bar', 'line']),
    title: z.string().default(''),
    /** Written after each value: "ms", "%". */
    unit: z.string().default(''),
    x: z
      .array(z.union([z.string(), z.number()]).transform(String))
      .min(1)
      .max(500),
    // Eight: the colours that can be told apart.
    series: z
      .array(z.object({ name: z.string(), data: z.array(z.number().nullable()) }))
      .min(1)
      .max(8)
  })
  .refine((c) => c.series.every((s) => s.data.length === c.x.length))

/** A chart: the values of each series along `x`; null = no value there. */
export type Chart = z.infer<typeof chart>

/** The chart in a block's text; null when it is not one, and the block stays code. */
export function parseChart(text: string): Chart | null {
  try {
    return chart.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

/** The axis marks around `values`: about five, a round step apart. */
export function axis(values: number[], fromZero: boolean): number[] {
  const min = Math.min(...values, ...(fromZero ? [0] : []))
  const max = Math.max(...values, ...(fromZero ? [0] : []))
  const rough = (max - min || Math.abs(max) || 5) / 5
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough * 0.999)!
  const from = Math.floor(min / step + 1e-9)
  const to = Math.max(Math.ceil(max / step - 1e-9), from + 1)
  // Rounded: 3 * 0.1 is not 0.3.
  return Array.from({ length: to - from + 1 }, (_, i) =>
    Number(((from + i) * step).toPrecision(12))
  )
}
