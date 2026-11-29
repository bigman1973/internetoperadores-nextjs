'use client'

import { useEffect, useRef } from 'react'
import { XMarkIcon } from '@heroicons/react/24/outline'
import CrmCompanyForm, { type CompanyFormFields } from './CrmCompanyForm'

export type CompanyEditorData = CompanyFormFields & { id: string; version: number }

/** Modal compartido por la ficha nueva y el workspace de enlaces antiguos. */
export default function CrmCompanyEditModal({ company, close }: { company: CompanyEditorData; close: () => void }) {
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialog.current?.focus()
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); close(); return }
      if (event.key !== 'Tab') return
      const controls = dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')
      if (!controls?.length) { event.preventDefault(); return }
      const first = controls[0], last = controls[controls.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); previous?.focus() }
  }, [close])
  return <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4">
    <section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Editar empresa" className="max-h-[95vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:max-h-[90vh] sm:rounded-2xl sm:p-6">
      <div className="mb-5 flex items-center justify-between">
        <div><h2 className="text-xl font-bold text-slate-950">Editar empresa</h2><p className="text-xs text-slate-500">Los cambios locales no se perderán en futuras importaciones.</p></div>
        <button type="button" aria-label="Cerrar" onClick={close} className="rounded-lg p-2 hover:bg-slate-100"><XMarkIcon className="h-5 w-5" /></button>
      </div>
      <CrmCompanyForm key={`${company.id}-${company.version}`} initial={company} companyId={company.id} version={company.version} close={close} />
    </section>
  </div>
}
