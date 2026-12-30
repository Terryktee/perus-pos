import type { ReactNode } from 'react'
import { CloudShell } from '@/components/shell/cloud-shell'

export default function CloudLayout({ children }: { children: ReactNode }) {
  return <CloudShell>{children}</CloudShell>
}
