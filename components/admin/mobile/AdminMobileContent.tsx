'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'

// Sólo grupos de búsqueda/filtros identificados. Nunca formularios de alta/edición.
const FILTER_GROUPS = [
  '.fac #v-facturas .row:has(> input.search):has(> select[aria-label="Mes"])',
  '.reconciliation-filters',
  'section[aria-label="Filtros de actuaciones"] > .grid',
  '[data-io-mobile-filter-group]',
].join(', ')

function FilterToggle({ container }: { container: HTMLElement }) {
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    const previous = container.getAttribute('data-io-mobile-filters')
    const value = expanded ? 'open' : 'closed'
    container.setAttribute('data-io-mobile-filters', value)
    return () => {
      if (container.getAttribute('data-io-mobile-filters') !== value) return
      if (previous === null) container.removeAttribute('data-io-mobile-filters')
      else container.setAttribute('data-io-mobile-filters', previous)
    }
  }, [container, expanded])
  return createPortal(<button type="button" className="io-mobile-filter-toggle" aria-expanded={expanded}
    onClick={() => setExpanded(value => !value)}>
    <span>Buscar y filtrar</span><span aria-hidden="true">{expanded ? '−' : '+'}</span>
    <span className="sr-only">{expanded ? 'Ocultar filtros' : 'Mostrar filtros'}</span>
  </button>, container)
}

/** Presentación exclusivamente: sin sesión, permisos, fetch ni cambios de valores. */
export default function AdminMobileContent({ children }: { children: ReactNode }) {
  const pathname = usePathname() || ''
  const root = useRef<HTMLDivElement>(null)
  const filterIds = useRef(new WeakMap<HTMLElement, number>())
  const nextFilterId = useRef(0)
  const [filterGroups, setFilterGroups] = useState<HTMLElement[]>([])

  useEffect(() => {
    const content = root.current
    if (!content) return
    const owned = new Map<HTMLElement, Map<string, string>>()
    const addAttribute = (element: HTMLElement, name: string, value: string) => {
      if (element.hasAttribute(name) && !owned.get(element)?.has(name)) return
      const attributes = owned.get(element) ?? new Map<string, string>()
      attributes.set(name, value); owned.set(element, attributes)
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
    const removeAttribute = (element: HTMLElement, name: string) => {
      const attributes = owned.get(element)
      if (!attributes?.has(name)) return
      if (element.getAttribute(name) === attributes.get(name)) element.removeAttribute(name)
      attributes.delete(name)
      if (!attributes.size) owned.delete(element)
    }
    const observed = new Set<Element>()
    let scheduled = false
    let cancelled = false
    const schedule = () => {
      if (!scheduled && !cancelled) { scheduled = true; queueMicrotask(update) }
    }
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
    const observe = (element: Element) => {
      if (!observed.has(element)) { observed.add(element); resize?.observe(element) }
    }
    const update = () => {
      scheduled = false
      if (cancelled) return
      // Las tablas-tarjeta de CRM conservan su estructura y orden de tabulación.
      for (const table of content.querySelectorAll<HTMLTableElement>('table:not(.block)')) {
        const existing = table.closest<HTMLElement>('.tablewrap, .overflow-x-auto, .contract-table-wrap, .invoice-table-scroll, .compact-summary')
        // Si la tabla es el único hijo, su contenedor ya existente puede hacer scroll.
        // No se envuelven ni mueven nodos administrados por React.
        const parent = table.parentElement
        const scroller = existing ?? (parent && parent !== content && parent.children.length === 1 ? parent : table)
        if (!existing && scroller !== table) addAttribute(scroller, 'data-admin-table-scroll', '')
        observe(scroller); observe(table)
        const overflowing = scroller.scrollWidth > scroller.clientWidth + 2
        if (!overflowing) {
          for (const name of ['tabindex', 'role', 'aria-label']) removeAttribute(scroller, name)
          continue
        }
        addAttribute(scroller, 'tabindex', '0')
        if (scroller !== table) addAttribute(scroller, 'role', 'region')
        const title = table.caption?.textContent?.trim()
          || Array.from(table.querySelectorAll('thead th')).slice(0, 3).map(cell => cell.textContent?.trim()).filter(Boolean).join(', ')
          || 'Datos de la tabla'
        if (!scroller.hasAttribute('aria-labelledby')) addAttribute(scroller, 'aria-label', `${title}. Desplaza horizontalmente para ver más columnas.`)
      }
      const groups = Array.from(content.querySelectorAll<HTMLElement>(FILTER_GROUPS)).filter(group =>
        !group.closest('[role="dialog"]') && !group.querySelector('button[type="submit"], input[type="submit"]'),
      )
      // Los dos lectores operativos de Draxton tienen el mismo grupo de filtros.
      if (/\/draxton\/(actualizaciones|contrato-guardias)$/.test(pathname)) {
        for (const search of content.querySelectorAll<HTMLInputElement>('input[type="search"]')) {
          const group = search.closest('label')?.parentElement
          if (group?.classList.contains('grid') && group.querySelector('select') && !group.closest('form') && !groups.includes(group)) groups.push(group)
        }
      }
      for (const group of groups) {
        if (!filterIds.current.has(group)) filterIds.current.set(group, ++nextFilterId.current)
      }
      setFilterGroups(previous => previous.length === groups.length && previous.every((group, index) => group === groups[index]) ? previous : groups)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(content, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    update()
    return () => {
      cancelled = true
      observer.disconnect(); resize?.disconnect()
      window.removeEventListener('resize', schedule)
      for (const [element, attributes] of owned) {
        for (const [name, value] of attributes) if (element.getAttribute(name) === value) element.removeAttribute(name)
      }
    }
  }, [pathname])

  return <div ref={root} data-admin-mobile data-admin-route={pathname}>
    {children}
    {filterGroups.filter(group => group.isConnected).map(container => <FilterToggle key={`${pathname}:${filterIds.current.get(container)}`} container={container} />)}
  </div>
}
