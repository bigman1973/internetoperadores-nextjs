import { assertSameOrigin, M17Error, parseSubmission, readM17Json, type Submission } from './http'
export type EvaluatedDiagnostic = { answers: unknown; result: { kind: string; score: number; summary: string; [key: string]: unknown }; draft: string }
export type PublicDependencies = {
  enabled: () => boolean
  evaluate: (submission: Submission) => EvaluatedDiagnostic
  reserve: (request: Request) => Promise<void>
  persist: (request: Request, submission: Submission, value: EvaluatedDiagnostic) => Promise<{ repeated: boolean }>
  now?: () => number
}
/** A denied/invalid/unconsented submission cannot reach either write dependency. */
export async function handlePublicM17(request: Request, dependencies: PublicDependencies) {
  if (!dependencies.enabled()) throw new M17Error(404, 'No disponible.')
  assertSameOrigin(request)
  const submission = parseSubmission(await readM17Json(request), dependencies.now?.() ?? Date.now())
  const evaluated = dependencies.evaluate(submission)
  await dependencies.reserve(request)
  const saved = await dependencies.persist(request, submission, evaluated)
  return { ok: true, repeated: saved.repeated }
}
