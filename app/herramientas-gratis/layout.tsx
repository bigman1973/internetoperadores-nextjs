import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import Header from '@/components/Header'
import EmpresaFooter from '@/components/EmpresaFooter'
import { m17Enabled } from '@/lib/m17/environment'
import '@/components/m17/public.css'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const metadata: Metadata = {
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
}

export default function ToolsLayout({ children }: { children: ReactNode }) {
  if (!m17Enabled()) notFound()
  return <>
    <a className="m17-skip" href="#m17-content">Saltar a la herramienta</a>
    <Header />
    <main id="m17-content" className="m17-surface">{children}</main>
    <EmpresaFooter />
  </>
}
