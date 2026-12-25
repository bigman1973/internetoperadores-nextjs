import { z } from 'zod'

export class M17Error extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'M17Error' }
}
export const M17_HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' }
export const M17_CONSENT_VERSION = 'm17-2026-12-25'
// The complete task-by-task draft exceeds 40K. Public questionnaires retain 48KiB;
// authenticated edits allow bounded JSON escaping of up to 100K characters.
export const M17_DRAFT_MAX_LENGTH = 100000
export const M17_ADMIN_MAX_BYTES = 700000
const text = (max: number) => z.string().trim().max(max).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/, 'No incluyas caracteres de control.')
export const submissionSchema = z.object({
  kind: z.enum(['ahorro', 'ciberseguridad', 'diagnostico']),
  answers: z.unknown(),
  contact: z.object({ name: text(100).min(2), email: text(254).email(), company: text(160).min(2), phone: text(30).optional() }).strict(),
  consent: z.boolean(), consentVersion: z.literal(M17_CONSENT_VERSION),
  website: z.string().max(200).default(''),
  startedAt: z.number().int().safe(), requestId: z.string().uuid(),
}).strict()
export type Submission = z.infer<typeof submissionSchema>
export const revisionSchema = z.object({
  id: z.string().uuid(), version: z.number().int().min(1).max(2147483646),
  draft: text(M17_DRAFT_MAX_LENGTH).min(20), status: z.enum(['BORRADOR', 'REVISADO']),
  action: z.enum(['editar', 'revisar']).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.status === 'REVISADO' && v.action !== 'revisar') ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'La revisión exige una acción explícita.' })
  if (v.status === 'BORRADOR' && v.action === 'revisar') ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Acción y estado no coinciden.' })
})

export function assertSameOrigin(request: Request) {
  const url = new URL(request.url)
  const origin = request.headers.get('origin')
  const fetchSite = request.headers.get('sec-fetch-site')
  if (url.search || origin !== url.origin || (fetchSite !== null && fetchSite !== 'same-origin')) {
    throw new M17Error(403, 'Envía la solicitud desde esta misma página.')
  }
}
export async function readM17Json(request: Request, maximum = 49152): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) throw new M17Error(415, 'Se requiere una solicitud JSON.')
  const length = request.headers.get('content-length')
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum)) throw new M17Error(413, 'La solicitud es demasiado grande.')
  const reader = request.body?.getReader()
  if (!reader) throw new M17Error(400, 'Faltan los datos de la solicitud.')
  const chunks: Uint8Array[] = []; let size = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maximum) { await reader.cancel(); throw new M17Error(413, 'La solicitud es demasiado grande.') }
      chunks.push(chunk.value)
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new M17Error(400, 'No se pudieron leer los datos.') }
}
export function parseSubmission(value: unknown, now = Date.now()): Submission {
  const parsed = submissionSchema.safeParse(value)
  if (!parsed.success) throw new M17Error(400, 'Revisa los datos, el correo y la versión del consentimiento.')
  const v = parsed.data
  if (v.consent !== true) throw new M17Error(403, 'Solo guardamos tu solicitud con tu consentimiento explícito.')
  if (v.website !== '' || now - v.startedAt < 3000 || now - v.startedAt > 24 * 60 * 60 * 1000) throw new M17Error(400, 'No se pudo validar el envío. Reabre el formulario y vuelve a intentarlo.')
  return v
}
export function m17Failure(error: unknown): { status: number; body: { error: string }; headers: Record<string, string> } {
  if (error instanceof M17Error) return { status: error.status, body: { error: error.message }, headers: { ...M17_HEADERS, ...(error.status === 429 ? { 'Retry-After': '900' } : {}) } }
  return { status: 503, body: { error: 'No se ha podido guardar la solicitud. Conserva el resultado y vuelve a intentarlo más tarde.' }, headers: M17_HEADERS }
}
