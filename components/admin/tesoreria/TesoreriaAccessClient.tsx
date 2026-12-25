'use client'

import { useRole } from '@/components/admin/RoleContext'
import TesoreriaClient from './TesoreriaClient'

/** Presentation-only restriction. Page and GET retain the live server owner guard. */
export default function TesoreriaAccessClient() {
  const { isArea4Owner, isSuperAdmin, isViewingAs, isViewingAsUser } = useRole()
  if (!isArea4Owner || !isSuperAdmin || isViewingAs || isViewingAsUser) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6" role="status">
        <h1 className="text-2xl font-semibold text-slate-950">Tesorería</h1>
        <p className="mt-3 text-sm text-slate-600">
          Disponible solo para el Superadmin autorizado, fuera de una previsualización o de «Actuar como».
        </p>
      </section>
    )
  }
  return <TesoreriaClient />
}
