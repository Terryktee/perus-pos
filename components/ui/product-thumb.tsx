import { useState } from 'react'
import type { Product } from '@/lib/types'
import { COLOR_SWATCHES } from '@/lib/mock/boutique'
import { cn } from '@/lib/utils'

function garmentShape(categoryId: string, name: string): 'dress' | 'shirt' | 'bottom' | 'outer' | 'shoe' | 'bag' | 'acc' {
  const n = name.toLowerCase()
  if (categoryId === 'bc_dresses' || n.includes('dress')) return 'dress'
  if (categoryId === 'bc_shoes' || n.includes('boot') || n.includes('sneaker')) return 'shoe'
  if (n.includes('tote') || n.includes('bag')) return 'bag'
  if (categoryId === 'bc_acc' || n.includes('scarf') || n.includes('belt')) return 'acc'
  if (categoryId === 'bc_outer' || n.includes('jacket') || n.includes('cardigan')) return 'outer'
  if (categoryId === 'bc_bottoms' || categoryId === 'bc_denim' || n.includes('jean') || n.includes('chino') || n.includes('skirt')) return 'bottom'
  return 'shirt'
}

/**
 * Crisp inline artwork thumbnail for Boutique styles (tinted with active colour swatch)
 * and clean category monogram tiles for Retail / Restaurant. Never relies on missing image URLs.
 */
export function ProductThumb({
  product,
  colorName,
  categoryColor = '#00a99d',
  size = 'md',
  className,
}: {
  product: Pick<Product, 'name' | 'categoryId' | 'colors' | 'image'>
  colorName?: string
  categoryColor?: string
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const isBoutique = product.categoryId.startsWith('bc_') || (product.colors && product.colors.length > 0)
  const [imageFailed, setImageFailed] = useState(false)
  const dims = size === 'sm' ? 'h-9 w-9 rounded-md' : size === 'lg' ? 'h-24 w-24 rounded-lg' : 'h-12 w-12 rounded-md'

  if (product.image && !imageFailed) {
    return (
      <div className={cn('flex shrink-0 items-center justify-center overflow-hidden border border-line bg-surface', dims, className)}>
        <img src={product.image} alt="" loading="lazy" onError={() => setImageFailed(true)} className="h-full w-full object-contain" />
      </div>
    )
  }

  if (!isBoutique) {
    const abbr = product.name
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('')
    return (
      <div
        aria-hidden="true"
        className={cn('flex shrink-0 items-center justify-center font-semibold text-white select-none', dims, size === 'sm' ? 'text-xs' : 'text-sm', className)}
        style={{ backgroundColor: categoryColor }}
      >
        {abbr}
      </div>
    )
  }

  const chosen = colorName ?? product.colors?.[0] ?? 'Navy'
  const fill = COLOR_SWATCHES[chosen] ?? '#1f2a4d'
  const lightFill = chosen === 'White' || chosen === 'Cream' || chosen === 'Sand' || chosen === 'Natural'
  const stroke = lightFill ? '#9ea2b8' : 'rgba(20,22,58,0.22)'
  const shape = garmentShape(product.categoryId, product.name)

  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center border border-line bg-ink-50/70 p-1.5 select-none',
        dims,
        className,
      )}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full">
        {shape === 'dress' && (
          <path
            d="M24 10 L28 16 H36 L40 10 L46 14 L42 26 L50 54 H14 L22 26 L18 14 Z"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
        {shape === 'shirt' && (
          <path
            d="M22 12 L27 16 H37 L42 12 L54 20 L48 30 L44 27 V52 H20 V27 L16 30 L10 20 Z"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
        {shape === 'outer' && (
          <>
            <path
              d="M20 11 L32 18 L44 11 L54 21 L50 52 H42 V28 L42 52 H22 V28 L22 52 H14 L10 21 Z"
              fill={fill}
              stroke={stroke}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <line x1="32" y1="18" x2="32" y2="52" stroke={stroke} strokeWidth="2" />
          </>
        )}
        {shape === 'bottom' && (
          <path
            d="M20 10 H44 L47 54 H35 L32 28 L29 54 H17 Z"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
        {shape === 'shoe' && (
          <path
            d="M16 18 H30 L34 36 L48 40 C52 41 54 44 54 48 H14 V22 Z"
            fill={fill}
            stroke={stroke}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        )}
        {shape === 'bag' && (
          <>
            <path d="M24 22 C24 13 40 13 40 22" fill="none" stroke={stroke} strokeWidth="3" />
            <path d="M16 22 H48 L45 52 H19 Z" fill={fill} stroke={stroke} strokeWidth="2" strokeLinejoin="round" />
          </>
        )}
        {shape === 'acc' && (
          <>
            <rect x="12" y="24" width="40" height="14" rx="5" fill={fill} stroke={stroke} strokeWidth="2" />
            <rect x="26" y="21" width="12" height="20" rx="2" fill="none" stroke="#b38c38" strokeWidth="2.5" />
          </>
        )}
      </svg>
    </div>
  )
}
