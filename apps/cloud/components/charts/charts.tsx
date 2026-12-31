'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { money, moneyCompact } from '@/lib/format'

/** One series, one colour: these charts compare sizes, not kinds. */
const HUE = '#00a99d'
const GRID = '#e4e6ee'
const INK = '#565a85'

export interface Point { key: string; label: string; value: number; note?: string; low?: number; high?: number; estimate?: boolean }

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  // Usually before the first drawing, but not always: `max-w-full` on the drawing keeps it in its place until then.
  useLayoutEffect(() => {
    const el = ref.current!
    const measure = () => setWidth(Math.max(260, el.clientWidth))
    measure()
    const o = new ResizeObserver(measure)
    o.observe(el)
    return () => o.disconnect()
  }, [])
  return [ref, width] as const
}
/** Round steps that cover the range */
function ticks(low: number, high: number) {
  const span = high - low || 1
  const raw = span / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!
  const out = []
  for (let v = Math.floor(low / step) * step; v < high + step * 0.999; v += step) out.push(v)
  return out
}

/** Change over time. Estimated points are dashed, with the range they may fall in. */
export function Trend({ data, height = 220, format = money, axis = moneyCompact, name }: { data: Point[]; height?: number; format?: (n: number) => string; axis?: (n: number) => string; name: string }) {
  const [ref, w] = useWidth()
  const [at, setAt] = useState<number>()
  const pad = { top: 12, right: 12, bottom: 24, left: 52 }
  const iw = w - pad.left - pad.right
  const ih = height - pad.top - pad.bottom
  const scale = ticks(Math.min(0, ...data.map((d) => d.low ?? d.value)), Math.max(1, ...data.map((d) => d.high ?? d.value)))
  const [bottom, top] = [scale[0]!, scale.at(-1)!]
  const x = (i: number) => pad.left + (data.length < 2 ? iw / 2 : (i / (data.length - 1)) * iw)
  const y = (v: number) => pad.top + ih - ((v - bottom) / (top - bottom)) * ih
  const path = (points: [number, number][]) => points.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join('')
  const split = data.findIndex((d) => d.estimate)
  const known = split < 0 ? data : data.slice(0, split)
  const guess = split < 0 ? [] : data.slice(split)
  const line = (points: Point[], from: number) => path(points.map((d, i) => [x(from + i), y(d.value)]))
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 72))))
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    setAt(Math.min(data.length - 1, Math.max(0, Math.round(((px - pad.left) / iw) * (data.length - 1)))))
  }
  const here = at === undefined ? undefined : data[at]
  return (
    <figure className="m-0 min-w-0">
      <div ref={ref} className="relative">
        <svg
          width={w}
          height={height}
          role="img"
          aria-label={`${name}. Use the arrow keys to read the values.`}
          tabIndex={0}
          onPointerMove={move}
          onPointerLeave={() => setAt(undefined)}
          onBlur={() => setAt(undefined)}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
            if (by) setAt((i) => Math.min(data.length - 1, Math.max(0, (i ?? (by > 0 ? -1 : data.length)) + by)))
          }}
          className="block max-w-full"
        >
          {scale.map((v) => (
            <g key={v}>
              <line x1={pad.left} x2={w - pad.right} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#c8cbdc' : GRID} />
              <text x={pad.left - 8} y={y(v) + 3.5} textAnchor="end" fontSize="11" fill={INK} className="tabular">
                {axis(v)}
              </text>
            </g>
          ))}
          {data.map((d, i) => i % every === 0 && (
            <text key={d.key} x={x(i)} y={height - 6} textAnchor={data.length < 2 ? 'middle' : i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="11" fill={INK}>
              {d.label}
            </text>
          ))}
          {known.length > 1 && <path d={`${line(known, 0)}L${x(known.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill={HUE} fillOpacity="0.08" />}
          {guess.some((d) => d.high !== undefined) && (
            <path d={`${path(guess.map((d, i) => [x(split + i), y(d.high ?? d.value)]))}${path(guess.map((d, i): [number, number] => [x(split + i), y(d.low ?? d.value)]).reverse()).replace('M', 'L')}Z`} fill={HUE} fillOpacity="0.14" />
          )}
          <path d={line(known, 0)} fill="none" stroke={HUE} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {guess.length > 0 && <path d={line(data.slice(Math.max(0, split - 1)), Math.max(0, split - 1))} fill="none" stroke={HUE} strokeWidth="2" strokeDasharray="5 4" strokeLinejoin="round" />}
          {data.length === 1 && <circle cx={x(0)} cy={y(data[0]!.value)} r="4" fill={HUE} />}
          {here && (
            <>
              <line x1={x(at!)} x2={x(at!)} y1={pad.top} y2={pad.top + ih} stroke="#8a8db0" />
              <circle cx={x(at!)} cy={y(here.value)} r="4.5" fill={HUE} stroke="#fff" strokeWidth="2" />
            </>
          )}
        </svg>
        {here && (
          <div role="status" className="pointer-events-none absolute top-1 z-10 whitespace-nowrap rounded-md bg-ink-900 px-2.5 py-1.5 text-xs text-white shadow-lg" style={x(at!) > w / 2 ? { right: w - x(at!) + 10 } : { left: x(at!) + 10 }}>
            <strong className="block text-sm tabular">{format(here.value)}</strong>
            <span className="text-ink-200">
              {here.label}
              {here.estimate && ' · estimate'}
            </span>
            {here.low !== undefined && here.high !== undefined && (
              <span className="block text-ink-200 tabular">
                {format(here.low)} to {format(here.high)}
              </span>
            )}
            {here.note && <span className="block text-ink-200">{here.note}</span>}
          </div>
        )}
      </div>
      <Numbers name={name} rows={data.map((d) => [d.label + (d.estimate ? ' (estimate)' : ''), format(d.value)])} />
    </figure>
  )
}

/** Compares sizes, largest first */
export function Bars({ data, format = money, name, limit = 8 }: { data: Point[]; format?: (n: number) => string; name: string; limit?: number }) {
  const rows = data.slice(0, limit)
  if (!rows.length) return <p className="py-10 text-center text-xs text-ink-500">Nothing sold in this period.</p>
  const max = Math.max(...rows.map((d) => Math.abs(d.value)), 0.01)
  return (
    <ul aria-label={name} className="space-y-3">
      {rows.map((d) => (
        <li key={d.key} title={`${d.label}: ${format(d.value)}${d.note ? ` · ${d.note}` : ''}`} className="text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate font-medium text-ink-900">{d.label}</span>
            <span className="shrink-0 font-semibold text-ink-900 tabular">{format(d.value)}</span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="h-2 flex-1">
              <span className="block h-2 rounded-r-sm" style={{ width: `${d.value ? Math.max(0.5, (Math.abs(d.value) / max) * 100) : 0}%`, background: d.value < 0 ? '#d64545' : HUE }} />
            </span>
            {d.note && <span className="w-24 shrink-0 text-right text-ink-500 tabular">{d.note}</span>}
          </div>
        </li>
      ))}
    </ul>
  )
}

function Numbers({ name, rows }: { name: string; rows: [string, string][] }) {
  return (
    <details className="mt-1 text-xs text-ink-500">
      <summary className="cursor-pointer select-none hover:text-ink-800">Show the numbers</summary>
      <div className="mt-2 max-h-56 overflow-y-auto scrollbar-thin">
        <table className="w-full">
          <caption className="sr-only">{name}</caption>
          <tbody>
            {rows.map(([k, v], i) => (
              <tr key={i} className="border-t border-line">
                <th scope="row" className="py-1 text-left font-normal">
                  {k}
                </th>
                <td className="py-1 text-right text-ink-900 tabular">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
