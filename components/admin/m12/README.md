# M12 · Ficha de cliente

El frontend está contenido en `components/admin/m12/`; el backend, la API GET y las rutas están documentados en `docs/M12-FICHA-CLIENTE.md`. El núcleo visual no requiere assets, variables ni migraciones. El puente `ReportBridge.tsx` integra el sistema común M11 sin añadir endpoints de exportación.

## Integración del padre

```tsx
import CustomerRecord from '@/components/admin/m12/CustomerRecord'
import type { CustomerPanelReportData } from '@/components/admin/m12/report-data'

<CustomerRecord
  id={id}
  initialHeader={header}
  onReportData={setReportData}
  reportActions={<ReportBridge />}
/>
```

Firma de props:

```ts
type CustomerRecordProps = {
  id: string
  initialHeader?: M12Header
  reportActions?: ReactNode
  onReportData?: (data: CustomerPanelReportData | null) => void
}
```

`reportActions` se inserta junto al botón **Informe**, dentro de la cabecera y del proveedor de informes. Sólo se monta si la cabecera viva concede `permissions.exportar`. `ReportBridge.tsx` usa el contexto de esta ficha y registra datos completos en M11; su botón **Abrir informe** sólo desplaza el foco a la barra común, sin iniciar descargas.

`ReportBridge` puede importar `useCustomerRecordReport` desde `./ReportActions`. Devuelve `{ prepare, preparing, requested, report, clientReport }`. `prepare()` activa la carga de todos los bloques exportables autorizados, reutiliza los que ya están listos y mantiene la concurrencia máxima de dos peticiones. El botón Informe incluido ya llama a esta función. El slot puede llamar a `prepare()` y activar la barra global de M11 cuando `report?.data` esté listo. El callback `onReportData` entrega ese mismo payload memoizado o `null` al faltar bloques, recibirse datos parciales, desaparecer el permiso, cambiar la identidad o desmontarse la ficha. La ACL de la superficie y `hasAreaAccess(areaCode, 'exportar')` sigue siendo responsabilidad de M11 y del padre.

`CustomerPanelReportData` coincide con el esquema comunicado por M11: `{ title, kind: 'client-file', filters, sections, tables, allowClientVersion?: true }`. Las secciones y columnas sensibles llevan `sensitivity: 'internal'`; toda la información pública proviene exclusivamente de la proyección cliente por allowlist. No se serializa `header.permissions`, los IDs CRM ni IDs internos en el payload M11.

## Constructor puro de informes

```ts
buildCustomerReport(header, blocks, version: 'interna' | 'cliente')
```

`blocks` es `CustomerReportBlocks`, un mapa parcial de respuestas exitosas `{ bloque, datos, actualizado }` de la identidad y del cliente vigentes. El resultado contiene `{ version, completo, puedeExportar, faltan, parciales, avisos, cabecera, bloques, actualizadoPorBloque, data }`. `data` es **null** si falta cualquier bloque exportable autorizado, hay cobertura explícitamente parcial o no existe permiso de exportación. Los arrays del informe no se truncan. La versión cliente no necesita los bloques exclusivamente internos y nunca incluye contactos/personas de terceros, notas, costes, margen, cronología interna, Outlook, avisos libres de fuente ni identificadores internos.

La allowlist de `datos.campos` cliente contiene únicamente identificación y datos corporativos habituales (nombre, razón social, código, NIF/CIF, dirección fiscal, código postal, localidad, provincia, país, teléfono/email corporativo y web). Descripciones, responsables, datos de terceros y campos desconocidos quedan fuera. Contratos, facturas, saldo y renovaciones se proyectan campo a campo. Los periodos `REVISAR` no se presentan como impagos.

## Lectura e identidad

La API existente es `/api/admin/clientes/${encodeURIComponent(id)}/ficha?bloque=principal|datos|contratos|facturas|margen|renovaciones|actividad|correos`. Principal admite cabecera directa o envelope `{ bloque: 'principal', datos: M12Header, actualizado }`. Los demás envelopes se validan contra `lib/m12/types.ts` mediante Zod.

La semilla `initialHeader` nunca autoriza peticiones ni evita validar principal. Primero se muestra/verifica la cabecera y sus permisos. Después se montan los bloques autorizados y se cargan al acercarse mediante IntersectionObserver con `rootMargin: '150px 0px'`. Todos los fetch usan `cache: 'no-store'`, AbortController y timeout de 15 segundos. Una cola limita los bloques a dos solicitudes simultáneas.

La identidad del componente incluye id, effectiveUserId, roles/previsualización, snapshot, permisos y sesión de actuación. Una nueva identidad remonta inmediatamente el contenido, cancela peticiones anteriores y limpia el informe. A→B→A no recupera respuestas antiguas. Un snapshot pendiente o una previsualización local sin identidad efectiva verificable bloquea la ficha. Outlook se excluye durante actuación/previsualización; fuera de ellas sólo se presenta cuando `crm && contactos && correos` y la respuesta confirma `visible: true`. Nunca hay botones de conexión, activación, envío o respuesta de correo.

Puertas visuales alineadas con el backend: datos `clientes || crm`; contratos y renovaciones `clientes`; facturas `clientes && finanzas`; margen `clientes && margen`; actividad `crm`; correos `crm && contactos && correos`. Contactos y notas tienen además sus puertas de campo específicas.

## Mejora posterior solicitada por el padre

Las notas existentes son de lectura. Tras la ampliación de la delegación, se añadió `NoteComposer`: únicamente se monta si hay notas autorizadas, empresaId, escritura CRM efectiva y ausencia de actuación. Usa **sólo** el POST CRM existente `/api/admin/crm/empresas/{empresaId}` con `{ action: 'registrar_actividad', type: 'NOTA', description, clientRequestId }`. Tiene timeout/cancelación, errores visibles y conserva el identificador en reintentos del mismo borrador. Al confirmar éxito, refresca únicamente actividad; no usa `location.reload`. No se realizó ningún POST real durante la implementación o las pruebas.

La cronología combina CRM/notas permitidas y eventos derivados de fechas de facturas/actualizaciones de contratos **ya cargados**, sin nuevas consultas ni eventos de margen. Se ordena y deduplica. La pantalla muestra los últimos 20 con contador explícito sobre el total disponible; los informes conservan todos los registros cargados en sus bloques.

## Verificación local

```sh
pnpm exec tsx --test components/admin/m12/report-data.test.ts
pnpm exec tsc --pretty false -p components/admin/m12/tsconfig.check.json
```

El chequeo de tipos es acotado y no altera `tsconfig.json`. El TypeScript global del repositorio aborta por memoria antes de producir diagnósticos; no se presenta como aprobado. ESLint con la configuración global existente falla antes de analizar los archivos por una estructura circular de configuración. Las pruebas puras cubren permisos, allowlist, sensibilidad M11, respuestas incorrectas, null, cobertura parcial, Outlook no visible, no mutación, ausencia de truncación y eventos derivados sin elevar permisos.
