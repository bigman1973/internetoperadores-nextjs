/** Regla ISP manda, decisión Víctor 30/11/2026. DTO puro; no autoriza operaciones. */
export type IspMandaCliente = {
  id: string; ispClienteId: string; codigo: string; nombre: string; nombreComercial: string | null
  cif: string | null; nif: string | null; docNormalizado: string | null
  segmentoCrm: string; personaFisica: boolean; clienteWebId: number | null; crmEmpresaId: string | null; crmContactoId: string | null
  presenteEnUltimoFichero: boolean; fechaFin: string | null; baneado: boolean; huella: string; updatedAt: string
  email?: string | null; emails?: string[]; telefono?: string | null; movil?: string | null
  domicilio?: string | null; numero?: string | null; piso?: string | null; puerta?: string | null
  codigoPostal?: string | null; municipio?: string | null; provincia?: string | null; pais?: string | null
  estadoMarketing?: string; bajaMarketingMotivo?: string | null
}
export type IspMandaDestino = {
  id: string; nombre: string | null; nombreComercial: string | null; nif: string | null; docNormalizado: string | null
  segmentoCrm: string | null; activo: boolean; updatedAt: string
  ispClienteId?: string | null; codigo?: string | null; clienteWebId?: number | null
  /** Sólo documento personal local acreditado, nunca CIF de la empresa en propiedades HubSpot. */
  documentoPersonal?: string | null
}
export type IspMandaPropuesta = {
  id: string; ispClienteRowId: string; tipo: string; destinoId: string; motivo: string; confianza: string; estado: string; updatedAt: string
}
export type IspMandaSnapshot = {
  clientes: IspMandaCliente[]; empresas: IspMandaDestino[]; contactos: IspMandaDestino[]; web: IspMandaDestino[]
  propuestas: IspMandaPropuesta[]; empresaWeb: Array<{ empresaId: string; clienteId: number }>; fechaReferencia: string
}
export type IspMandaAccion = {
  key: string; ispClienteRowId: string; codigoIsp: string; nombreIsp: string
  categoria: 'EMPRESA' | 'CONTACTO' | 'WEB'; accion: 'CREAR' | 'ENLAZAR' | 'CONSERVAR'
  destinoId: string | null; propuestaId: string | null; motivos: string[]
}
export type IspMandaDecision = { id: string; accion: 'CONFIRMAR' | 'DESCARTAR'; motivo: string }
export type IspMandaPlan = {
  version: 'isp-manda-v1'; hash: string; acciones: IspMandaAccion[]; decisiones: IspMandaDecision[]
  resumen: { propuestasPendientes: number; cuentasIsp: number; crearEmpresas: number; crearContactos: number; fichasCrear: number
    enlazarEmpresas: number; enlazarContactos: number; enlazarWeb: number; enlaces: number; conservarEnlaces: number
    propuestasConfirmar: number; propuestasDescartar: number; titularesAutonomosCrear: number }
  avisos: string[]
}
