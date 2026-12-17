import { esRevisor } from './core';

/** Identidad protegida en los selectores existentes; nunca depende del rol. */
export function esLorenaPersonal(email: string | null | undefined): boolean {
  const normalizado = email?.trim().toLowerCase() || '';
  return normalizado.startsWith('lorena@') || /^lorena\.[^@]+@internetoperadores\.com$/.test(normalizado);
}

/** Proyección salarial de este listado: solo la allowlist base de David/Víctor. */
export function esRevisorPersonal(email: string | null | undefined): boolean {
  // No incorpora AREA5_REVISORES: ampliar Gastos no amplía el acceso a salarios.
  return !esLorenaPersonal(email) && esRevisor(email, '');
}

/** El detalle salarial exige identidad nativa; actuar como un revisor no delega salarios. */
export function esRevisorPersonalNativo(
  email: string | null | undefined,
  impersonation?: unknown,
): boolean {
  return impersonation == null && esRevisorPersonal(email);
}

/** Únicos campos administrativos que ya admite PATCH /empleados/[id]. */
export const camposPatchPersonalRrhh = Object.freeze(['departamento', 'categoria', 'estado'] as const);

/** Falla cerrado: no ignora salarios, relaciones ni campos adicionales en un PATCH RRHH. */
export function esPatchPersonalRrhh(body: Record<string, unknown>): boolean {
  return Object.keys(body).every(key => camposPatchPersonalRrhh.some(campo => campo === key));
}

/** Select plano: no recupera datos salariales, identificadores sensibles ni relaciones. */
export const seleccionPersonalRrhh = Object.freeze({
  id: true,
  nombreCompleto: true,
  email: true,
  departamento: true,
  categoria: true,
  estado: true,
  fechaAlta: true,
  fechaBaja: true,
} as const);

/** El coste individual solo se selecciona con decisión salarial SQL viva. */
export function seleccionPersonalProyecto(puedeVerSalarios: boolean) {
  const basica = { id: true, nombreCompleto: true, departamento: true } as const;
  return puedeVerSalarios === true ? { ...basica, costeHoraActual: true as const } : basica;
}
