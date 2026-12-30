'use client'

import { useState } from 'react'
import { money, moneyCompact, percent } from '@/lib/format'
import type { Breakdown, SeriesPoint } from '@/lib/analytics'
import { cn } from '@/lib/utils'

const PALETTE = ['#00a99d', '#3d3bf3', '#ffb81c', '#ff5a4e', '#565a85', '#93ded7']

export function AreaLineChart({
  data,
  height = 210,
  valueFormat = money,
  className,
}: {
  data: SeriesPoint[]
  height?: number
  valueFormat?: (n: number) => string
  className?: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  if (!data.length) {
    return <div className="flex h-48 items-center justify-center text-xs text-ink-400">No data in selected period</div>
  }

  const w = 640
  const h = height
  const pad = { top: 14, right: 16, bottom: 28, left: 56 }
  const iw = w - pad.left - pad.right
  const ih = h - pad.top - pad.bottom
  const maxVal = Math.max(1, ...data.map((d) => d.value)) * 1.12
  const x = (i: number) => pad.left + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw)
  const y = (v: number) => pad.top + ih - (v / maxVal) * ih

  const line = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(' ')
  const area = `${line} L${x(data.length - 1).toFixed(1)},${(pad.top + ih).toFixed(1)} L${x(0).toFixed(1)},${(pad.top + ih).toFixed(1)} Z`

  const yTicks = [0, 0.33, 0.66, 1].map((t) => ({ v: maxVal * t, py: y(maxVal * t) }))
  const step = Math.max(1, Math.ceil(data.length / 7))

  const active = hover !== null ? data[hover] : null

  return (
    <div className={cn('relative w-full', className)}>
      {active && hover !== null && (
        <div className="pointer-events-none absolute right-2 top-0 z-10 rounded-md border border-line bg-ink-900 px-2.5 py-1.5 text-xs text-white shadow-sm">
          <div className="font-medium text-ink-200">{active.label}</div>
          <div className="font-semibold tabular">{valueFormat(active.value)}</div>
          <div className="text-[11px] text-ink-300 tabular">{active.count} transactions</div>
        </div>
      )}
      <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full overflow-visible" role="img" aria-label="Sales trend chart">
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={pad.left} x2={w - pad.right} y1={t.py} y2={t.py} stroke="#e4e6ee" strokeDasharray={i === 0 ? undefined : '3 3'} />
            <text x={pad.left - 8} y={t.py + 4} textAnchor="end" fontSize="10" fill="#7a7ea8" className="tabular">
              {moneyCompact(t.v)}
            </text>
          </g>
        ))}

        <path d={area} fill="#00a99d" fillOpacity="0.10" />
        <path d={line} fill="none" stroke="#00a99d" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />

        {hover !== null && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={pad.top}
            y2={pad.top + ih}
            stroke="#00a99d"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {data.map((d, i) => (
          <g key={d.key}>
            {(i % step === 0 || i === data.length - 1) && (
              <text x={x(i)} y={h - 6} textAnchor="middle" fontSize="10" fill="#7a7ea8">
                {d.label}
              </text>
            )}
            <circle
              cx={x(i)}
              cy={y(d.value)}
              r={hover === i ? 4.5 : data.length <= 16 ? 2.8 : 0}
              fill={hover === i ? '#14163a' : '#00a99d'}
              stroke="#ffffff"
              strokeWidth="1.5"
            />
            <rect
              x={x(i) - iw / Math.max(2, data.length * 2)}
              y={pad.top}
              width={iw / Math.max(1, data.length)}
              height={ih}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
            />
          </g>
        ))}
      </svg>
    </div>
  )
}

export function DonutChart({
  data,
  size = 148,
  valueFormat = money,
}: {
  data: Breakdown[]
  size?: number
  valueFormat?: (n: number) => string
}) {
  if (!data.length) {
    return <div className="py-8 text-center text-xs text-ink-400">No data in selected period</div>
  }
  const r = 52
  const cx = size / 2
  const cy = size / 2
  const circ = 2 * Math.PI * r
  let offset = 0
  const total = data.reduce((s, d) => s + d.value, 0)

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90" role="img" aria-label="Breakdown chart">
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="#f0f1f6" strokeWidth="18" />
          {data.map((d, i) => {
            const len = d.share * circ
            const dash = `${Math.max(0, len - 1.5)} ${circ}`
            const el = (
              <circle
                key={d.key}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={PALETTE[i % PALETTE.length]}
                strokeWidth="18"
                strokeDasharray={dash}
                strokeDashoffset={-offset}
              />
            )
            offset += len
            return el
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-medium uppercase tracking-wider text-ink-400">Total</span>
          <span className="text-sm font-semibold text-ink-900 tabular">{moneyCompact(total)}</span>
        </div>
      </div>

      <ul className="w-full flex-1 space-y-2 text-xs">
        {data.map((d, i) => (
          <li key={d.key} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2.5 w-2.5 shrink-0 rounded-xs" style={{ backgroundColor: PALETTE[i % PALETTE.length] }} />
              <span className="truncate text-ink-700">{d.label}</span>
            </span>
            <span className="shrink-0 font-medium text-ink-900 tabular">
              {valueFormat(d.value)} <span className="font-normal text-ink-400">({percent(d.share, 0)})</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function HorizontalBarList({
  data,
  limit = 6,
  valueFormat = money,
  subtitle,
}: {
  data: Breakdown[]
  limit?: number
  valueFormat?: (n: number) => string
  subtitle?: (row: Breakdown) => string
}) {
  const sliced = data.slice(0, limit)
  if (!sliced.length) {
    return <div className="py-8 text-center text-xs text-ink-400">No data in selected period</div>
  }
  const max = Math.max(1, ...sliced.map((d) => d.value))
  return (
    <div className="space-y-3">
      {sliced.map((d, i) => (
        <div key={d.key} className="space-y-1">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <div className="min-w-0">
              <span className="truncate font-medium text-ink-900">{d.label}</span>
              {subtitle && <span className="ml-2 text-ink-400">{subtitle(d)}</span>}
            </div>
            <span className="shrink-0 font-semibold text-ink-900 tabular">{valueFormat(d.value)}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-100">
            <div
              className="h-full rounded-full"
              style={{ width: `${Math.max(3, (d.value / max) * 100)}%`, backgroundColor: i === 0 ? '#00a99d' : '#14163a' }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
