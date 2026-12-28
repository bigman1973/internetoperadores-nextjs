# M11 · Informes, impresión y Excel del panel

## Qué ofrece

En staging, todas las páginas del panel tienen la barra **Imprimir / PDF**, **Descargar PDF** y **Exportar a Excel**. Cada tabla HTML visible tiene PDF y Excel junto a ella. El montaje está dentro de `ProtectedRoute`; no añade permisos, consultas, endpoints ni escrituras.

El recorte selectivo autorizado el 28/12/2026 monta el mismo componente en **Production** y **Preview**, sin simular la rama ni cambiar autenticación, ACL o la página inicial existente de main. La publicación corresponde a A4; la presencia del código en una rama no acredita despliegue. Cada Preview debe usar el perfil aislado y salidas externas desactivadas; no probar con defaults de producción. La rama de entrega selectiva M11 no genera Preview automático.

La impresión y el PDF incluyen logo Internet Operadores, título, fecha y hora de Madrid, filtros e impresor. El PDF lleva página N de total. La impresión del navegador utiliza página N en el margen inferior, cuando el navegador admite los márgenes de CSS Paged Media. El PDF descargable es la opción con paginación estable para una reunión.

El estilo reutiliza la referencia de Draxton: A4, naranja `#E87A2E`, gris, cabecera y pie repetidos y tablas alternadas. Los datos internos llevan **Confidencial · uso interno**.

## Vista actual o informe preparado

Sin adaptador, el sistema exporta exclusivamente el contenido cargado y visible de la pantalla. Incluye filas fuera del área visible por desplazamiento. No incluye otra página de una tabla, pestañas ocultas, detalles cerrados, formularios, diálogos ni datos presentes solo en el estado de la aplicación. El documento declara este alcance; no calcula totales nuevos.

Para un informe completo, el módulo registra un payload serializable ya autorizado mediante `usePanelReport`. Esto permite ordenar resumen, advertencias, secciones y tablas, y ofrecer versión cliente. El sistema común no carga información adicional. La carga completa corresponde al lector autorizado del módulo.

## Integración mínima

```tsx
'use client'

import { useMemo } from 'react'
import { usePanelReport, type PanelReportData } from '@/components/admin/m11/PanelReports'

export function InformeCliente({ datos, cargando }) {
  const informe = useMemo<PanelReportData | null>(() => {
    if (cargando || !datos) return null
    return {
      title: `Ficha de cliente · ${datos.nombre}`,
      kind: 'client-file',
      filters: [`Cliente: ${datos.nombre}`, `Periodo: ${datos.periodo}`],
      allowClientVersion: true,
      sections: [
        { title: 'Servicio', text: datos.resumenPublico, sensitivity: 'public' },
        { title: 'Seguimiento interno', text: datos.notasInternas, sensitivity: 'internal' },
      ],
      tables: [{
        title: 'Contratos',
        columns: [
          { key: 'servicio', label: 'Servicio', sensitivity: 'public' },
          { key: 'precio', label: 'Precio contratado', sensitivity: 'public' },
          { key: 'margen', label: 'Margen', sensitivity: 'internal' },
        ],
        rows: datos.contratosAutorizados,
      }],
    }
  }, [datos, cargando])

  usePanelReport(informe)
  return null
}
```

Para el botón «Informe» de M12/M13, importar `focusPanelReportActions()` del mismo módulo. Desplaza y enfoca la barra `#io-panel-report-actions`; no genera una descarga. Usarlo cuando los bloques autorizados estén completos.

Montar el hook en un único componente por página. Memoizar el payload. `null` registra que el informe está cargando y desactiva su descarga; el hook se limpia al salir. No usar un hook condicional ni devolver un payload nuevo en cada render. Si hay carga diferida, completar antes los bloques permitidos y registrar solo después.

`PanelReportData` contiene `title`, `kind?`, `filters`, `sections`, `tables` y `allowClientVersion?`. `printedBy`, `generatedAt` y `audience` los fija la barra común. Las filas admiten solamente `string | number | null`; no enviar objetos, fechas, HTML, información sin permiso ni campos de credenciales. Para una cifra desconocida, usar `null` o «Sin datos», no cero.

## Informes para reunión

| Módulo | `kind` | Contenido que prepara su lector |
| --- | --- | --- |
| M10 · Cierre del mes | `monthly-close` | Periodo, estado de revisión, resumen y advertencias del cierre autorizado. |
| Tesorería / M8 | `treasury` | Saldos y previsiones visibles, periodo, cobros/pagos y advertencias de cobertura. |
| Rentabilidad / M8 | `client-profitability` | Cliente, ingresos, costes y márgenes autorizados, indicando datos pendientes. |
| M12 · Ficha de cliente | `client-file` | Datos, contratos, facturas, renovaciones y seguimiento permitido. |
| Estado del panel | `panel-status` | Resumen, procesos y avisos del lector actual, sin ejecutar procesos. |
| M9 · Facturas proveedor / M13 · Grupos | `generic` | Listado o resumen propio; empresas y consolidado deben estar identificados. |

Las rutas existentes de estos cinco apartados reciben automáticamente el estilo común sobre la vista actual. Los módulos pueden registrar el payload preparado sin modificar sus lectores, sus permisos ni los archivos M11. M11 no sustituye el motor de cierre, tesorería, rentabilidad o agrupación.

## Versiones interna y cliente

La sensibilidad puede ser `public`, `internal` o `payroll`. La ausencia de clasificación equivale a `internal`, nunca a público.

La versión cliente aparece solo con `allowClientVersion: true`. Conserva exclusivamente secciones y columnas clasificadas `public`. Márgenes, costes, sueldos, comisiones, notas internas, Outlook y secretos se excluyen por defensa adicional, incluso ante una etiqueta pública accidental. Un título interno no se convierte automáticamente en público: usar un título comercial neutro. PDF y Excel utilizan la misma proyección segura. Una tabla capturada del DOM no habilita versión cliente.

Los módulos deben definir su allowlist pública en el backend autorizado. No enviar datos internos como públicos ni confiar en ocultarlos con CSS. El filtro M11 es una defensa adicional; no concede acceso a fuentes.

## Permisos

La barra exige `hasSurfaceAccess(path)` y `hasAreaAccess(areaCode, 'exportar')` del `RoleContext` vigente. El código de área procede del registro existente de la superficie. Una página nueva de M8–M13 necesita su registro aditivo habitual; M11 no concede permisos de exportación por pertenecer a un rol.

El modelo `buildSafeReport` exige lectura y exportación antes de generar una copia. El permiso salarial procede del servidor y se desactiva durante actuación o simulación. Un técnico que imprime Personal conserva la información permitida, sin sueldos ni comisiones. Las hojas internas se marcan como confidenciales.

`Ctrl+P` usa la misma proyección, y la hoja original del panel no se imprime. Si faltan permisos o la carga no ha terminado, solo sale el mensaje de rechazo. La cabecera y pie no utilizan el usuario real para ampliar el acceso de otro usuario efectivo.

M11 es presentación en cliente, no un nuevo control de seguridad del backend. Las APIs existentes deben continuar verificando sesión, identidad y alcance en cada lectura. No se introduce caché de informes, `localStorage`, envío de correo, ISP, Graph, Azure ni usuarios.

## Acciones junto a una tabla preparada

```tsx
import { TableExportActions } from '@/components/admin/m11/PanelReports'

<TableExportActions table={tablaAutorizada} title="Facturas · noviembre 2026" filters={filtros} />
```

Para no duplicar la acción automática, situar este componente junto a la tabla dentro del mismo contenedor. El componente marca `data-report-table-actions`. Las tablas propias sin DOM HTML pueden usarlo igualmente.

Para la captura genérica, `data-report-exclude` excluye un bloque y `data-report-sensitivity="payroll"` identifica información salarial. `data-report-summary` identifica un resumen que no utiliza `p`. `data-io-report-filter` incorpora un control de filtro explícito; las claves y contraseñas nunca son filtros.

Excel genera una hoja por tabla, con metadatos y filtros. Los nombres de hoja se limpian y deduplican. Los textos que empiezan por `=`, `+`, `-` o `@` se protegen contra fórmulas; los números mantienen su valor. No se recortan filas de forma silenciosa: el modelo rechaza un alcance excesivo y solicita reducirlo.

## Archivos y pruebas

- `components/admin/m11/PanelReports.tsx`: barra, registro, acciones de tabla y documento de impresión.
- `components/admin/m11/panel-reports.css`: escritorio, móvil e impresión A4.
- `lib/m11/dom-report.ts`: captura de la vista actual.
- `lib/m11/report-model.ts`: contrato y proyección segura.
- `lib/m11/report-pdf.tsx`: PDF multipágina, cargado solo al descargar.
- `lib/m11/report-excel.ts`: Excel con metadatos y protección de fórmulas.

```bash
pnpm exec tsx --test tests/m11-report-model.test.ts tests/m11-shell-contract.test.ts
# DOM opt-in, instalación fuera del proyecto:
npm install --prefix /tmp/m11-dom-qa --no-package-lock --ignore-scripts jsdom@26.1.0
M11_DOM_QA_PATH=/tmp/m11-dom-qa pnpm exec tsx --test tests/m11-dom-report.test.ts
# PDF real en Chromium, instalación fuera del proyecto; requiere Chromium y pdftotext:
npm install --prefix /tmp/m11-browser-qa --ignore-scripts esbuild puppeteer-core
M11_BROWSER_QA_PATH=/tmp/m11-browser-qa pnpm exec tsx --test tests/m11-browser-pdf.test.ts
pnpm build
```

El build completo del repositorio necesita una base de datos para prerenderizar páginas públicas. Para M11 se puede validar con PostgreSQL local vacío y el esquema vigente; no usar variables ni datos de producción. El navegador sintético comprueba el componente real, permisos de técnico, ocultos, 90 filas, descargas PDF/XLSX, versión cliente y ancho de 390 px.

La regresión PDF comprueba informes internos largos, versión cliente y un informe de grupos con cinco A4. Exige el pie visible y «Página N de M» en **cada página**, con coordenadas dentro del A4 y sin pérdidas de filas. Las pruebas de servidor también verifican las posiciones del pie: encontrar texto con `pdf-parse` no basta, porque puede aceptar texto dibujado fuera de la página. No añadir `lineHeight` numérico positivo a Page ni al pie dinámico: el renderer puede multiplicarlo durante los recálculos de paginación. Usar las métricas naturales del pie y el interlineado de los párrafos estáticos.

## Comprobación en staging

Abrir un apartado autorizado en escritorio y móvil de 390 px. Probar PDF, Excel y acciones de tabla. Cambiar mes, serie y cliente; verificar filtros, fecha e impresor. Comprobar un PDF largo con cabeceras repetidas y página N de total. Imprimir Personal como técnico: no deben aparecer sueldos ni comisiones. Una cuenta sin exportación no debe generar informe, tampoco con `Ctrl+P`.

En M12/M13, registrar el informe preparado y alternar interna/cliente. La versión cliente no debe contener márgenes, costes, notas internas ni Outlook. La versión interna debe mostrar la marca confidencial cuando incluye datos internos. Comprobar que otros registros, pestañas cerradas y datos ocultos no aparecen en una exportación de vista actual.

La disponibilidad se comunica a M8, M9, M10, M12 y M13 por la integradora WEB INTERNET OPERADORES. Según las normas v2, M11 desarrolla y prueba en su rama `feat/m11-informes-pdf-excel` y su Preview, con build, pruebas propias y revisión rápida. La integradora revisa conflictos y CI y fusiona el PR a staging; no se hace push directo a staging. El historial funcional se registra tras la publicación real en staging, con su SHA publicado. Producción requiere el adelante de Víctor y su procedimiento separado.

## Recorte selectivo Production · 28/12/2026

La rama `rel/m11-production-selective-20261228` parte de main `79a0781a545bc3bab05aca5a998acec151830574`. Lleva exclusivamente el sistema M11 ya publicado en staging, sus pruebas y este contrato; adapta solo su envoltura al layout vigente de main. No importa staging entero, M17/R2, lectores de consumidores, registros de superficies, cambios de permisos, migraciones ni dependencias de paquete nuevas. Conserva `DraxtonPageScopeProvider`, `AdminMobileContent`, las guardas de identidad viva y los atributos existentes de `ProtectedRoute`. Cada consumidor registra sus propios datos autorizados mediante la API de este documento, sin copiar fuentes M11.

El permiso salarial del recorte procede únicamente del propietario real ya verificado por main (`isOwner`), además de las negativas de actuación y simulación del componente. Main no contiene la política salarial específica añadida posteriormente en staging; no se importa ni se reemplaza por una inferencia de rol. **Límite conservador:** los informes de otros usuarios, incluido Gerente, omiten sueldos, aunque su pantalla pudiera mostrarlos. No se amplía la ACL para evitar esa limitación. Las demás acciones siguen exigiendo lectura de la superficie y exportación del área vigente.

No requiere variables nuevas. `VERCEL_ENV` es la variable automática existente de Vercel. El único ajuste de `vercel.json` desactiva el autodespliegue de la rama exacta de entrega, sin cambiar crons ni afectar main o la agregadora de A4; así no se crea un Preview con defaults de producción mientras está prohibido modificar variables. A4 integra el recorte en su candidato único y realiza su copia restaurable, revisión/CI y anotación del rollback. M11 no publica ni fusiona main por su cuenta.

La QA propia es sintética/local con datos de prueba; no equivale a una descarga inspeccionada en producción ni a aceptación de todos los roles. QA autenticada reservada a Víctor/Claude, sin login de agentes. El historial de staging 1364–1366 sigue cerrado; el historial nuevo literal de Production solo se registra tras READY real por A4 como único escritor.
