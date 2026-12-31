'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useIndustry } from '@/lib/store'

export default function PosIndexPage() {
  const router = useRouter()
  const ind = useIndustry()
  useEffect(() => {
    router.replace(ind.posHome)
  }, [ind.posHome, router])
  return null
}
