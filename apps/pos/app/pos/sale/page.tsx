'use client'

import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useApp } from '@/lib/store'
import { RetailPos } from '@/components/pos/retail/retail-pos'
import { BoutiquePos } from '@/components/pos/boutique/boutique-pos'

function PosSaleContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const industry = useApp((s) => s.industry)
  const resume = searchParams.get('resume') ?? undefined

  useEffect(() => {
    if (industry === 'restaurant') {
      router.replace('/pos/orders')
    }
  }, [industry, router])

  if (industry === 'restaurant') return null
  if (industry === 'boutique') return <BoutiquePos resumeHeldId={resume} />
  return <RetailPos resumeHeldId={resume} />
}

export default function PosSalePage() {
  return (
    <Suspense fallback={<div className="h-full bg-canvas" />}>
      <PosSaleContent />
    </Suspense>
  )
}
