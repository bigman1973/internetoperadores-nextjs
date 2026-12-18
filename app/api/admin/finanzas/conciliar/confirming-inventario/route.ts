import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { assertPrototypeStaging, PrototypeStagingError } from '@/lib/finanzas/prototype-staging'
import { privateJson, requireB4FinanceAccess } from '@/lib/finanzas/reconciliation-auth'
import { CARPETAS, FACTURAS_BASE_PATH, downloadFile } from '@/lib/finanzas/microsoft-graph'
import { listConfirmingFolderFiles, listConfirmingBankBills } from '@/lib/finanzas/confirming-folders'
import { extractConfirmingPdf, readConfirmingWorkbook } from '@/lib/finanzas/confirming-parser'
import * as XLSX from 'xlsx'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 180
export const preferredRegion = 'sfo1'

/** Revisión documental solicitada por Dirección: sólo lectura y sólo staging.
 * Nunca se llama al abrir Conciliar, ni importa, vincula o cobra.
 * La consulta de contenido sólo extrae texto y posiciones para revisar originales.
 * El archivo se resuelve por una lista positiva del directorio fijo; no se
 * aceptan URL, drive, ruta ni itemId elegidos por el navegador. */
export async function GET(request: NextRequest) {
  try {
    await assertPrototypeStaging()
    const access = await requireB4FinanceAccess('lectura', await getServerSession(authOptions))
    if ('response' in access) return access.response
    const entries = [...request.nextUrl.searchParams.entries()]
    if (request.nextUrl.search.length > 256 || entries.length > 1 || entries.some(([key]) => key !== 'archivo' && key !== 'contenido')) return privateJson({ error: 'Consulta documental no válida.' }, 400)
    const archivo = request.nextUrl.searchParams.get('archivo')
    const contenido = request.nextUrl.searchParams.get('contenido')
    const selected = archivo ?? contenido
    if (selected !== null && !/^[a-f0-9]{24}$/.test(selected)) return privateJson({ error: 'Archivo documental no válido.' }, 400)
    const { library, files: items, folders } = await listConfirmingFolderFiles()
    const root = `${FACTURAS_BASE_PATH}/${CARPETAS.CONFIRMING_DRAXTON}`
    const files = items.filter(item => !item.folder && /\.(pdf|xls|xlsx)$/i.test(item.name)).sort((a, b) => a.fullPath.localeCompare(b.fullPath, 'es'))
    if (files.length > 200) return privateJson({ error: 'El inventario documental supera el límite de esta revisión.' }, 409)
    const catalog = files.map(item => ({
      key: createHash('sha256').update(`CONFIRMING_REVIEW_V1:${library.driveId}:${item.id}`).digest('hex').slice(0, 24),
      nombre: item.name,
      ruta: item.fullPath,
      grupo: item.fullPath.includes('/2027/') ? '2027' : item.folderPath === root ? 'RAIZ' : item.folderPath === `${root}/1. Confirmings BBVA Draxton 2026` ? 'BBVA' : item.folderPath === `${root}/2. Confirmings Caixabank Draxton 2026` ? 'CAIXABANK' : 'OTRA',
      extension: item.name.toLowerCase().split('.').pop(),
      size: item.size,
    }))
    if (selected !== null) {
      const index = catalog.findIndex(item => item.key === selected)
      if (index < 0) return privateJson({ error: 'El archivo no pertenece al inventario documental autorizado.' }, 404)
      const maxBytes = contenido !== null ? 4 * 1024 * 1024 : 20 * 1024 * 1024
      if (Number(files[index].size) > maxBytes) return privateJson({ error: 'El archivo supera el límite de lectura.' }, 409)
      const bytes = await downloadFile(library.driveId, files[index].id)
      if (bytes.length > maxBytes) return privateJson({ error: 'El archivo supera el límite de lectura.' }, 409)
      const extension = catalog[index].extension
      if (extension === 'pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return privateJson({ error: 'El PDF no se pudo verificar.' }, 409)
      if (contenido !== null) {
        let texto: string
        let paginas: Awaited<ReturnType<typeof extractConfirmingPdf>>['pages'] = []
        if (extension === 'pdf') {
          const pdf = await extractConfirmingPdf(bytes)
          texto = pdf.text
          paginas = pdf.pages
        } else {
          const workbook = readConfirmingWorkbook(bytes)
          texto = workbook.SheetNames.map(name => XLSX.utils.sheet_to_csv(workbook.Sheets[name])).join('\n')
        }
        const result = { archivo: catalog[index], texto, paginas, imports: 0, businessWrites: 0 }
        if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 1024 * 1024) return privateJson({ error: 'El contenido supera el límite de esta revisión.' }, 409)
        return privateJson(result)
      }
      return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': extension === 'pdf' ? 'application/pdf' : extension === 'xls' ? 'application/vnd.ms-excel' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="confirming.${extension}"`, 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' } })
    }
    const bankBills = await listConfirmingBankBills(library)
    return privateJson({ inventoryComplete: true, siteVerified: true, readAt: new Date().toISOString(), folders, files: catalog, facturasBancarias: bankBills.map(item => ({ nombre: item.name, ruta: item.fullPath })), notaFacturasBancarias: 'Soportes de gastos financieros Draxton. No se suman de nuevo a las deducciones de su liquidación.', imports: 0, businessWrites: 0 })
  } catch (error) {
    if (error instanceof PrototypeStagingError) return privateJson({ error: error.message, codigo: error.code }, error.status)
    return privateJson({ error: 'No se pudo completar la lectura documental. No se ha importado ni confirmado ningún cobro.', codigo: 'CONFIRMING_INVENTORY_READ_FAILED' }, 503)
  }
}

export async function POST() { return privateJson({ error: 'Esta revisión sólo admite lectura.' }, 405) }
