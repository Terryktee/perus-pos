'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './button'

export interface Column<T> {
  key: string
  header: string
  align?: 'left' | 'right' | 'center'
  /** Sort accessor; omit to disable sorting on this column */
  sortBy?: (row: T) => string | number
  render: (row: T) => ReactNode
  className?: string
  headerClassName?: string
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  pageSize = 15,
  caption,
  empty,
  compact = false,
  className,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  pageSize?: number
  caption?: string
  empty?: ReactNode
  compact?: boolean
  className?: string
}) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)
  const [page, setPage] = useState(0)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    if (!col?.sortBy) return rows
    const fn = col.sortBy
    return [...rows].sort((a, b) => {
      const av = fn(a)
      const bv = fn(b)
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [rows, sort, columns])

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const visible = useMemo(() => sorted.slice(safePage * pageSize, (safePage + 1) * pageSize), [sorted, safePage, pageSize])

  const toggleSort = (key: string) => {
    setPage(0)
    setSort((cur) => (cur?.key === key ? (cur.dir === 'asc' ? { key, dir: 'desc' } : null) : { key, dir: 'asc' }))
  }

  if (rows.length === 0 && empty) {
    return <div className={cn('rounded-lg border border-line bg-surface', className)}>{empty}</div>
  }

  return (
    <div className={cn('overflow-hidden rounded-lg border border-line bg-surface shadow-xs', className)}>
      <div tabIndex={0} role="region" aria-label={caption ?? 'Data table'} className="table-scroll scrollbar-thin">
        <table className="w-full border-collapse text-left text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="sticky top-0 z-10 border-b border-line bg-ink-50/90 backdrop-blur-xs">
            <tr>
              {columns.map((col) => {
                const active = sort?.key === col.key
                const align = col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={col.sortBy ? (active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                    className={cn(
                      'whitespace-nowrap font-medium text-ink-600',
                      compact ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-xs',
                      align,
                      col.headerClassName,
                    )}
                  >
                    {col.sortBy ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={cn(
                          'inline-flex items-center gap-1 hover:text-ink-900',
                          col.align === 'right' && 'flex-row-reverse',
                        )}
                      >
                        {col.header}
                        {active ? (
                          sort!.dir === 'asc' ? (
                            <ArrowUp className="h-3 w-3 text-brand-600" aria-hidden="true" />
                          ) : (
                            <ArrowDown className="h-3 w-3 text-brand-600" aria-hidden="true" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick ? (e) => e.key === 'Enter' && e.target === e.currentTarget && onRowClick(row) : undefined}
                className={cn(
                  'bg-surface transition-colors',
                  onRowClick && 'cursor-pointer hover:bg-ink-50/70',
                )}
              >
                {columns.map((col) => {
                  const align = col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                  return (
                    <td
                      key={col.key}
                      className={cn(
                        compact ? 'px-3 py-2 text-[13px]' : 'px-4 py-3 text-sm',
                        align,
                        col.className,
                      )}
                    >
                      {col.render(row)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-ink-50/40 px-4 py-2.5 text-xs text-ink-600">
          <span className="tabular">
            Showing {safePage * pageSize + 1}–{Math.min((safePage + 1) * pageSize, sorted.length)} of {sorted.length}
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              aria-label="Previous page"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Prev
            </Button>
            <span className="px-2 tabular">
              Page {safePage + 1} / {totalPages}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              aria-label="Next page"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
