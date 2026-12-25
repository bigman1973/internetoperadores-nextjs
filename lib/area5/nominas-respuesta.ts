export type OperacionNominas = 'estado' | 'comprobar' | 'importar' | 'pdf';
export type TipoErrorNominas = 'bloqueo' | 'sesion' | 'permisos' | 'conexion' | 'pdf' | 'respuesta' | 'servidor';

type Objeto = Record<string, unknown>;
export function esObjetoNominas(value: unknown): value is Objeto {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const BLOQUEOS: Record<string, string> = {
  FINANCE_EXTERNAL_ACTIONS_DISABLED: 'La conexión externa de nóminas está deshabilitada en este entorno. Consulta al responsable del entorno.',
  FINANCE_STAGING_SANDBOX: 'La operación está bloqueada por el entorno de pruebas. Consulta al responsable del entorno.',
  FINANCE_PRODUCTION_READ_ONLY: 'Este entorno es de solo lectura. Consulta al responsable antes de importar nóminas.',
  FINANCE_DEPLOYMENT_READ_ONLY: 'Este despliegue es de solo lectura. Consulta al responsable antes de importar nóminas.',
  STAGING_ISOLATION_REQUIRED: 'No se ha podido verificar el aislamiento del entorno de pruebas. Consulta al responsable del entorno.',
};

const MOTIVOS_PDF: readonly [RegExp, string][] = [
  [/per[íi]odo (?:impreso|inconsistente)|per[íi]odo.*no coincide/i, 'El período del PDF no coincide con el mes seleccionado. Revisa la carpeta y el documento.'],
  [/persona en el PDF no coincide/i, 'La persona del PDF no coincide con el nombre del archivo. Revisa el recibo asociado.'],
  [/personas sin ficha|trabajador.*sin ficha/i, 'Hay personas sin ficha en Personal. Revisa las fichas antes de importar.'],
  [/Falta el recibo individual separado de David/i, 'Falta el recibo separado de David o no coincide con su ficha de Personal.'],
  [/Desde septiembre de 2026 usa|resumen aislado no incluye/i, 'Desde septiembre de 2026 usa OneDrive para incluir el recibo separado de David.'],
  [/mismo PDF aparece en dos n[óo]minas/i, 'El mismo PDF está vinculado a dos nóminas distintas. Revisa el vínculo antes de importar.'],
  [/Hay dos PDF|m[áa]s de un resumen/i, 'Hay documentos duplicados del mismo empleado o más de un resumen. Revisa los archivos antes de importar.'],
  [/PDF vigente fue sustituido/i, 'El PDF fue sustituido en OneDrive. Hace falta revisión manual antes de reemplazarlo.'],
  [/Falta el resumen|sin resumen de costes|no hay resumen autorizado/i, 'Falta el resumen de costes necesario para conciliar el mes. Revisa la carpeta de OneDrive.'],
  [/no incluye a tod[oa]s/i, 'El resumen no incluye a todas las personas que ya constan en el mes. Revisa los documentos antes de importar.'],
  [/no coincide con su clasificaci[óo]n/i, 'El contenido no corresponde al tipo de documento: nómina o liquidación. Revisa su clasificación.'],
  [/no tiene un componente correspondiente/i, 'Un recibo individual no tiene correspondencia en el resumen de costes. Revisa la conciliación.'],
  [/importes.*no (?:concuerdan|cuadran)|no coincide al c[ée]ntimo|resumen de costes no cuadra|liquidaci[óo]n no cuadra/i, 'Los importes del recibo o la liquidación no cuadran con el resumen. Revisa la conciliación con la gestoría.'],
  [/una [úu]nica persona/i, 'El recibo individual debe corresponder a una sola persona.'],
  [/no.*formato PDF|no es un PDF v[áa]lido/i, 'El archivo no tiene un formato PDF válido. Selecciona el documento original.'],
  [/no se ha podido leer|No se han podido leer l[íi]neas|No hay PDF reconocibles|No se extrajeron importes|Resumen no verificable/i, 'No se ha podido leer o verificar el contenido del PDF. Revisa el documento con la gestoría.'],
];

function motivosSeguros(data: unknown, permitirDiagnostico = false): string[] {
  if (!esObjetoNominas(data)) return [];
  const errores = [data.error, ...(Array.isArray(data.resultados) ? data.resultados.slice(0, 12).map(row => esObjetoNominas(row) ? row.error : undefined) : [])];
  const detalles = new Set<string>();
  for (const error of errores) {
    if (typeof error !== 'string' || error.length > 1200 || /[<>]|\b(?:SQLSTATE|Prisma|Postgres|SELECT|INSERT|UPDATE|DELETE|syntax error)\b/i.test(error)) continue;
    if (permitirDiagnostico && data.dryRun === true) {
      const match = /^Los importes de un PDF individual no concuerdan con el resumen de costes\. No se ha contabilizado el mes\. Fichero: (.{1,240})\. Campos: (.+)\.$/u.exec(error);
      const labels = new Set(['bruto', 'líquido', 'IRPF', 'Seguridad Social trabajador', 'Seguridad Social empresa', 'base IRPF', 'coste total empresa']);
      // Nombre convencional IO: solo el año puede contener dígitos; no copiar NIF/cifras incrustados.
      const safeName = match && /^N[ÓO]MINAS? (?:IO|INTERNET OPERADORES) (?:ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE) 20\d{2}_+[\p{L} .'-]+\.pdf$/iu.test(match[1]);
      const fields = match?.[2].split(', ') || [];
      if (safeName && fields.length > 0 && fields.length <= 7 && fields.every(field => labels.has(field))) {
        detalles.add(`${match![1]}: ${fields.join(', ')}.`);
      }
    }
    for (const [patron, mensaje] of MOTIVOS_PDF) if (patron.test(error)) detalles.add(mensaje);
  }
  return [...detalles].slice(0, 4);
}

/** Solo diagnóstico filtrado (incluido fichero autorizado), nunca cuerpos, PDF ni importes. */
export class ErrorRespuestaNominas extends Error {
  readonly name = 'ErrorRespuestaNominas';
  constructor(
    message: string,
    readonly tipo: TipoErrorNominas,
    readonly estado?: number,
    readonly codigo?: string,
    readonly referencia?: string,
    readonly detalles: readonly string[] = [],
  ) {
    super(message);
  }
}

function referenciaSegura(response?: Response): string | undefined {
  const value = response?.headers.get('x-vercel-id');
  // Ej.: mad1::iad1::abc12-1234567890123-abcdef012345. No URLs ni texto libre.
  return value && /^[a-z0-9]{2,12}(?:::[a-z0-9]{2,12})?::[a-zA-Z0-9-]{8,100}$/.test(value)
    ? value : undefined;
}

function errorNominas(response: Response | undefined, data: unknown, operacion: OperacionNominas, noJson = false): ErrorRespuestaNominas {
  const estado = response?.status;
  const objeto = esObjetoNominas(data) ? data : undefined;
  const codigo = [objeto?.codigo, objeto?.code, objeto?.error].find(value =>
    typeof value === 'string' && Object.hasOwn(BLOQUEOS, value),
  ) as string | undefined;
  let tipo: TipoErrorNominas;
  let message: string;
  if (codigo) {
    tipo = 'bloqueo'; message = BLOQUEOS[codigo];
  } else if (estado === 401) {
    tipo = 'sesion'; message = 'Tu sesión no está disponible o ha caducado. Vuelve a iniciar sesión.';
  } else if (estado === 403) {
    // Un 403 HTML puede proceder de protección del despliegue: no afirmamos que sea el ACL.
    tipo = 'permisos'; message = noJson
      ? 'El acceso fue rechazado antes de recibir una respuesta de nóminas. Revisa la sesión y el acceso al despliegue con su responsable.'
      : 'No tienes permisos para esta operación de nóminas. Consulta al administrador de accesos.';
  } else if (estado === 502) {
    tipo = 'conexion'; message = 'No se pudo conectar con el servicio de nóminas. Consulta su disponibilidad con el responsable.';
  } else if (estado === 503) {
    tipo = 'conexion'; message = 'El servicio de nóminas no está disponible. Consulta al responsable del servicio.';
  } else if (estado === 504) {
    tipo = 'conexion'; message = 'El servicio de nóminas tardó demasiado en responder. Consulta al responsable del servicio.';
  } else if (!response) {
    tipo = 'conexion'; message = 'No se pudo conectar con el servicio de nóminas. Revisa tu conexión y el acceso al despliegue.';
  } else if (estado === 422 || (!noJson && objeto?.success === false && operacion !== 'estado')) {
    tipo = 'pdf'; message = 'No se pudo validar el PDF o conciliar el mes. Revisa el motivo y vuelve a comprobarlo antes de importar.';
  } else if (estado === 413) {
    tipo = 'pdf'; message = 'El PDF supera el tamaño permitido. Selecciona un resumen de COSTES INTERNET OPERADORES de hasta 15 MB.';
  } else if (estado === 400 && operacion === 'pdf') {
    tipo = 'pdf'; message = 'El archivo o su período no es válido. Revisa el resumen de costes; desde septiembre de 2026 usa OneDrive.';
  } else if (noJson) {
    tipo = 'respuesta'; message = 'El servicio no devolvió una respuesta válida. Revisa la sesión o el acceso al despliegue con su responsable.';
  } else {
    tipo = 'servidor'; message = 'No se pudo completar la operación de nóminas. Consulta al responsable del servicio.';
  }
  if ((operacion === 'importar' || operacion === 'pdf') && ['conexion', 'respuesta', 'servidor'].includes(tipo)) {
    message = `${message.split('. ')[0]}. Comprueba el estado del mes antes de repetir la importación.`;
  }
  return new ErrorRespuestaNominas(message, tipo, estado, codigo, referenciaSegura(response), tipo === 'pdf' ? motivosSeguros(data, operacion === 'comprobar' && estado === 422) : []);
}

/** Un solo intento. Lee el cuerpo una vez; nunca muestra ni registra su contenido. */
export async function fetchRespuestaNominas<T>(
  request: () => Promise<Response>,
  opciones: { operacion: OperacionNominas; validar: (data: unknown) => data is T },
): Promise<T> {
  let response: Response;
  try {
    response = await request();
  } catch {
    throw errorNominas(undefined, undefined, opciones.operacion);
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ErrorRespuestaNominas(
      'Se interrumpió la respuesta del servicio de nóminas. Comprueba el estado del mes antes de continuar.',
      'conexion', response.status, undefined, referenciaSegura(response),
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw errorNominas(response, undefined, opciones.operacion, true);
  }
  // Un 422 con resultados, incluso success:true, sigue siendo un fallo HTTP.
  if (!response.ok || (esObjetoNominas(data) && (data.success === false || (data.error && data.success !== true)))) {
    throw errorNominas(response, data, opciones.operacion);
  }
  if (!opciones.validar(data)) {
    throw new ErrorRespuestaNominas(
      'La respuesta de nóminas está incompleta o no corresponde al mes solicitado. Actualiza el estado y vuelve a comprobar el mes antes de importar.',
      'respuesta', response.status, undefined, referenciaSegura(response),
    );
  }
  return data;
}

/** Solo se usa después de una respuesta HTTP válida: no basta con resultados[0].success. */
export function puedeImportarMes(data: unknown, anio: number, mes: number): boolean {
  if (!esObjetoNominas(data) || !esObjetoNominas(data.resumen) || !Array.isArray(data.resultados)) return false;
  return data.success === true && data.dryRun === true && data.anio === anio
    && data.resultados.length === 1 && esObjetoNominas(data.resultados[0])
    && data.resultados[0].mes === mes && data.resultados[0].success === true
    && (!(anio > 2026 || (anio === 2026 && mes >= 9)) || data.resultados[0].davidSeparadoVerificado === true)
    && data.resumen.exitosos === 1 && data.resumen.fallidos === 0;
}

export function mensajeErrorNominas(error: unknown): string {
  return error instanceof ErrorRespuestaNominas
    ? error.message
    : 'No se pudo completar la operación de nóminas. Actualiza el estado antes de continuar.';
}
