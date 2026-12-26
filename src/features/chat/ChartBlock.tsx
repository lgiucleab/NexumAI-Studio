/**
 * A chart in a reply (Phase 4 §6.2.12): bars or lines drawn from a ```chart block's data, the
 * values under the pointer, and Expand, which shows it large with its numbers as a table.
 */
import { Maximize2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { axis, type Chart } from './chart'
import './chart.css'

const WIDTH = 640
const TOP = 12
const BOTTOM = 24
const LEFT = 52
const RIGHT = 12
/** The widest a bar gets, and the space between touching ones. */
const BAR = 24
const GAP = 2

/** A series' colour: always the same for its place, never by its values. */
const colour = (i: number) => `var(--chart-${i + 1})`

/** A bar from the zero line to its value, round only at the value's end. */
function barPath(x: number, zero: number, y: number, width: number): string {
  const up = y <= zero
  const r = Math.min(4, width / 2, Math.abs(zero - y))
  const end = up ? y + r : y - r
  const sweep = up ? 1 : 0
  return `M${x},${zero}V${end}A${r},${r} 0 0 ${sweep} ${x + r},${y}H${x + width - r}A${r},${r} 0 0 ${sweep} ${x + width},${end}V${zero}Z`
}

/** A line's path, broken where a value is missing. */
function linePath(data: (number | null)[], at: (i: number) => number, y: (v: number) => number) {
  return data
    .map((v, i) =>
      v === null ? '' : `${i === 0 || data[i - 1] === null ? 'M' : 'L'}${at(i)},${y(v)}`
    )
    .join('')
}

/** The chart with its title and Expand. */
export function ChartBlock({ chart }: { chart: Chart }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const title = chart.title || t('chart.title')
  return (
    <figure className="chart-block rounded-lg border border-input">
      <div className="flex items-center gap-2 border-b border-border py-1 pr-1 pl-3 text-[13px] text-muted-foreground">
        <figcaption className="min-w-0 flex-1 truncate">{title}</figcaption>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t('chart.expand')}
          onClick={() => setOpen(true)}
        >
          <Maximize2 aria-hidden />
        </Button>
      </div>
      <Plot chart={chart} title={title} height={220} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="chart-block max-h-[85vh] w-[90vw] max-w-4xl overflow-auto sm:max-w-4xl">
          <DialogTitle>{title}</DialogTitle>
          <Plot chart={chart} title={title} height={320} />
          <Numbers chart={chart} />
        </DialogContent>
      </Dialog>
    </figure>
  )
}

/** The drawing, its legend and the values under the pointer. */
function Plot({ chart, title, height }: { chart: Chart; title: string; height: number }) {
  const { i18n } = useTranslation()
  const [over, setOver] = useState<number | null>(null)
  const { x, series, unit } = chart
  const bars = chart.type === 'bar'
  const values = series.flatMap((s) => s.data.filter((v) => v !== null))
  const marks = axis(values.length > 0 ? values : [0], bars)
  const [min, max] = [marks[0], marks.at(-1)!]
  const y = (v: number) => TOP + ((max - v) / (max - min)) * (height - TOP - BOTTOM)
  const band = (WIDTH - LEFT - RIGHT) / x.length
  const middle = (i: number) => LEFT + band * (i + 0.5)
  const bar = Math.max(1, Math.min(BAR, (band * 0.8) / series.length - GAP))
  // As many names as fit.
  const longest = Math.max(...x.map((s) => s.length)) * 6.5 + 12
  const every = Math.max(1, Math.ceil(longest / band))
  const short = new Intl.NumberFormat(i18n.language, {
    notation: max >= 10_000 || min <= -10_000 ? 'compact' : 'standard',
    maximumFractionDigits: 6
  })
  const full = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 6 })
  return (
    <div className="relative p-2">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={title} className="w-full">
        {marks.map((m) => (
          <g key={m}>
            <line
              x1={LEFT}
              x2={WIDTH - RIGHT}
              y1={y(m)}
              y2={y(m)}
              className="stroke-border"
              strokeWidth={1}
            />
            <text
              x={LEFT - 8}
              y={y(m) + 4}
              textAnchor="end"
              className="fill-muted-foreground text-[11px]"
            >
              {short.format(m)}
            </text>
          </g>
        ))}
        {x.map(
          (name, i) =>
            i % every === 0 && (
              <text
                key={i}
                x={middle(i)}
                y={height - 6}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px]"
              >
                {name}
              </text>
            )
        )}
        {over !== null && (
          <rect
            x={LEFT + band * over}
            y={TOP}
            width={band}
            height={height - TOP - BOTTOM}
            className="fill-foreground/5"
          />
        )}
        {series.map((s, n) =>
          bars ? (
            s.data.map(
              (v, i) =>
                v !== null && (
                  <path
                    key={`${n}-${i}`}
                    d={barPath(
                      middle(i) + (n - series.length / 2) * (bar + GAP) + GAP / 2,
                      y(0),
                      y(v),
                      bar
                    )}
                    fill={colour(n)}
                  />
                )
            )
          ) : (
            <g key={n}>
              <path
                d={linePath(s.data, middle, y)}
                fill="none"
                stroke={colour(n)}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {s.data.map(
                (v, i) =>
                  v !== null &&
                  // A lone value has no line; the others show under the pointer.
                  (i === over ||
                    ((s.data[i - 1] ?? null) === null && (s.data[i + 1] ?? null) === null)) && (
                    <circle
                      key={i}
                      cx={middle(i)}
                      cy={y(v)}
                      r={4}
                      fill={colour(n)}
                      className="stroke-background"
                      strokeWidth={2}
                    />
                  )
              )}
            </g>
          )
        )}
        {x.map((_, i) => (
          <rect
            key={i}
            x={LEFT + band * i}
            y={0}
            width={band}
            height={height}
            fill="transparent"
            onPointerEnter={() => setOver(i)}
            onPointerLeave={() => setOver(null)}
          />
        ))}
      </svg>
      {over !== null && (
        <div
          className="pointer-events-none absolute top-3 z-10 rounded-md border border-border bg-popover px-2 py-1 text-xs shadow-md"
          style={
            over < x.length / 2
              ? { left: `${((LEFT + band * (over + 1)) / WIDTH) * 100}%` }
              : { right: `${((WIDTH - LEFT - band * over) / WIDTH) * 100}%` }
          }
        >
          <div className="text-muted-foreground">{x[over]}</div>
          {series.map((s, n) => (
            <div key={n} className="flex items-center gap-1.5">
              <Swatch n={n} />
              <span className="mr-2">{s.name}</span>
              <span className="ml-auto tabular-nums">{valueText(s.data[over], unit, full)}</span>
            </div>
          ))}
        </div>
      )}
      {series.length > 1 && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 px-2 pb-1 text-xs text-muted-foreground">
          {series.map((s, n) => (
            <span key={n} className="flex items-center gap-1.5">
              <Swatch n={n} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** A value with its unit; a dash where there is none. */
function valueText(v: number | null, unit: string, format: Intl.NumberFormat): string {
  if (v === null) {
    return '–'
  }
  return unit && unit !== '%' ? [format.format(v), unit].join(' ') : `${format.format(v)}${unit}`
}

/** The square that ties a name to its series. */
function Swatch({ n }: { n: number }) {
  return <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: colour(n) }} />
}

/** The chart's numbers. */
function Numbers({ chart }: { chart: Chart }) {
  const { i18n } = useTranslation()
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 6 })
  return (
    <table className="w-full text-[13px] tabular-nums select-text">
      <thead className="text-left text-muted-foreground">
        <tr>
          <td />
          {chart.series.map((s, n) => (
            <th key={n} scope="col" className="py-1 pl-3 text-right font-medium">
              {s.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {chart.x.map((name, i) => (
          <tr key={i} className="border-t border-border">
            <th scope="row" className="py-1 text-left font-normal">
              {name}
            </th>
            {chart.series.map((s, n) => (
              <td key={n} className="py-1 pl-3 text-right">
                {valueText(s.data[i], chart.unit, format)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
