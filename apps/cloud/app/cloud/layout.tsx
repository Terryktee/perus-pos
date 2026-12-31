import { CloudShell } from '@/components/shell/cloud-shell'

export default function CloudLayout({ children }: { children: React.ReactNode }) {
  return <CloudShell>{children}</CloudShell>
}
