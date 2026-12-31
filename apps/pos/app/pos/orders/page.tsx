'use client'

import { Suspense } from 'react'
import { RestaurantOrderLine } from '@/components/pos/restaurant/order-line'
import { LoadingSkeleton } from '@/components/ui/feedback'

export default function PosOrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="p-6">
          <LoadingSkeleton rows={6} />
        </div>
      }
    >
      <RestaurantOrderLine />
    </Suspense>
  )
}
