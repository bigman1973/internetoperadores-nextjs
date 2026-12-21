'use client'

import { createContext, useContext } from 'react'

const DraxtonPageScopeContext = createContext(false)

/** Presentation seed only. Every route/API resolves the live marker and ACL again. */
export function DraxtonPageScopeProvider({ restricted, children }: { restricted: boolean; children: React.ReactNode }) {
  return <DraxtonPageScopeContext.Provider value={restricted}>{children}</DraxtonPageScopeContext.Provider>
}

export function useDraxtonPageScope(): boolean {
  return useContext(DraxtonPageScopeContext)
}
