// Sólo códigos y causas cerradas: nunca registra mensaje, pregunta, SQL ni argumentos.
export function diagnosticoAuditoriaM16(error:unknown,etapa:'PREGUNTA'|'RESPUESTA') {
  const e=error && typeof error==='object'?error as Record<string,unknown>:{}
  const meta=e.meta && typeof e.meta==='object'?e.meta as Record<string,unknown>:{}
  const codigoPrisma=typeof e.code==='string' && /^P\d{4}$/.test(e.code)?e.code:null
  const sqlState=typeof meta.code==='string' && ['25006','42P01','42501','23505','23514','57014','55P03'].includes(meta.code)?meta.code:null
  const voidResult=typeof meta.message==='string' && meta.message.includes("type 'void'")
  const causa=voidResult?'RETORNO_VOID_NO_DESERIALIZABLE'
    :sqlState==='25006'?'TRANSACCION_SOLO_LECTURA'
    :sqlState==='42P01'?'TABLA_NO_VISIBLE_EN_ESTA_CONEXION'
    :sqlState==='42501'?'PERMISO_SQL_DENEGADO'
    :e.message==='M16_STAGING_REQUIRED'?'IDENTIDAD_STAGING_NO_VALIDA'
    :'ERROR_AUDITORIA_NO_CLASIFICADO'
  return {etapa,codigoPrisma,sqlState,causa}
}
