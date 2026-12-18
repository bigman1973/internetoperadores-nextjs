import { AREA4_ACTIONS } from './section-registry'
import type { SectionAssignmentDraft, SectionAssignmentPending, SectionRoleSelection } from './section-assignments'

/** Propuesta visible, nunca una asignación ni una autorización de personas. */
export const AREA4_SECTION_RECOMMENDATION_VERSION = 'area4-propuesta-20261218-v1'
const roles = ['superadmin', 'gerente', 'contabilidad', 'comercial', 'draxton', 'empleado'] as const
const selection = (values: Partial<SectionRoleSelection>): SectionRoleSelection =>
  Object.fromEntries(roles.map(role => [role, values[role] ?? ''])) as SectionRoleSelection

// Solo las nueve claves revisadas. Un apartado futuro permanece sin selección.
// Rentabilidad sigue exclusiva del propietario; Gerente se propone por separado.
const RECOMMENDED: Readonly<Record<string, SectionRoleSelection>> = {
  conciliacion: selection({ superadmin: 'VE', gerente: 'VE', contabilidad: 'VE' }),
  crm: selection({ superadmin: 'VECX' }),
  'crm-isp': selection({ superadmin: 'VECX', gerente: 'V' }),
  'crm.contactos': selection({ superadmin: 'VE', gerente: 'VE', comercial: 'VE' }),
  'crm.empresas': selection({ superadmin: 'VE', gerente: 'VE', comercial: 'VE' }),
  'draxton-actuaciones-facturables': selection({ superadmin: 'VECX', gerente: 'VX', contabilidad: 'VX' }),
  rentabilidad: selection({ superadmin: 'VEC' }),
  'finanzas.analitica_costes': selection({ superadmin: 'VEC', gerente: 'V' }),
  'finanzas-facturas': selection({ superadmin: 'VEC', gerente: 'V', contabilidad: 'VE' }),
}

export function recommendedSectionDrafts(pending: readonly SectionAssignmentPending[]): SectionAssignmentDraft[] {
  return pending.map(section => {
    const proposed = RECOMMENDED[section.sectionKey] ?? selection({})
    const supported = new Set(section.surfaces.flatMap(surface => surface.actions))
    const selected = Object.fromEntries(roles.map(role => {
      const actions = AREA4_ACTIONS.filter(action => supported.has(action.letter) && proposed[role].includes(action.letter))
        .map(action => action.letter).join('')
      return [role, actions.includes('V') ? actions : '']
    })) as SectionRoleSelection
    return { sectionKey: section.sectionKey, roles: selected }
  }).sort((a, b) => a.sectionKey.localeCompare(b.sectionKey))
}

export const AREA4_RECOMMENDATION_NOTES = [
  'Solo se asignan plantillas de estos apartados. No cambian las cuentas ni sus permisos actuales; las restricciones de cada módulo siguen vigentes.',
  'CRM, Microsoft 365 e importaciones conservan sus controles y confirmaciones. No se ejecuta ninguna operación al revisar o asignar plantillas.',
  'Los técnicos conservan sus ocho apartados de Draxton. Actuaciones facturables no se añade a sus permisos.',
] as const

/** Decisiones solicitadas que NO forman parte de los nueve apartados pendientes. */
export const AREA4_SEPARATE_ACCESS_PROPOSALS = [
  { label: 'Rentabilidad', proposal: 'Superadmin y Gerente: consultar.', limit: 'Gerente requiere una adaptación separada del módulo. Esta propuesta no abre su acceso actual.' },
  { label: 'Facturas cobradas', proposal: 'Superadmin y Gerente: consultar y exportar; Contabilidad: solo este informe.', limit: 'Está registrado aparte de Facturas recibidas. Restringir Contabilidad a este informe requiere una adaptación separada.' },
  { label: 'Gastos propios', proposal: 'Cada trabajador activo vinculado a su empleado: consultar y subir solo sus gastos.', limit: 'No concede revisión ni acceso administrativo general.' },
  { label: 'Aprobar gastos', proposal: 'Solo David y Víctor, sin aprobar su propio gasto.', limit: 'La lista fija requiere verificar los revisores efectivos del módulo; asignar un menú no la garantiza.' },
  { label: 'RRHH y nóminas', proposal: 'RRHH administrativo sin salario; gestión salarial solo Víctor y la persona de RRHH que se autorice. Lorena queda excluida.', limit: 'La persona con capacidad salarial está por decidir. Hoy se conserva la autorización vigente de David y Víctor y la consulta de cada trabajador a su propia nómina.' },
] as const
