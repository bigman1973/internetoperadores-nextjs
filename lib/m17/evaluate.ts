import { savingSchema, cyberSchema, paidDiagnosticSchema, calculateSavings, calculateCyber, calculatePaidDiagnostic, diagnosisDraft } from './model'
import { M17_DRAFT_MAX_LENGTH, M17Error, type Submission } from './http'
import type { EvaluatedDiagnostic } from './public-handler'
/** The client never supplies the authoritative result, score, price or draft. */
export function evaluateM17(input: Submission): EvaluatedDiagnostic {
  const schema = input.kind === 'ahorro' ? savingSchema : input.kind === 'ciberseguridad' ? cyberSchema : paidDiagnosticSchema
  const parsed = schema.safeParse(input.answers)
  if (!parsed.success) throw new M17Error(400, 'Revisa las respuestas: el cuestionario debe estar completo y los importes y horas dentro de los límites indicados.')
  const answers = parsed.data
  const result = input.kind === 'ahorro'
    ? calculateSavings(answers as Parameters<typeof calculateSavings>[0])
    : input.kind === 'ciberseguridad'
      ? calculateCyber(answers as Parameters<typeof calculateCyber>[0])
      : calculatePaidDiagnostic(answers as Parameters<typeof calculatePaidDiagnostic>[0])
  const draft = diagnosisDraft(result)
  if (draft.length > M17_DRAFT_MAX_LENGTH) throw new M17Error(400, 'El borrador supera el límite permitido. Reduce los comentarios del cuestionario.')
  return { answers, result: result as unknown as EvaluatedDiagnostic['result'], draft }
}
