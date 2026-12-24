export const SOURCE_READ_DEADLINE_MS = 8_000
export const SOURCE_TRANSACTION_TIMEOUT_MS = 6_500

/** Request-scoped timeout, not a scheduler. Late settlement cannot replace the result.
 * Prisma 5 has no AbortSignal for queries; native transactions retain finite limits.
 */
export async function withReadDeadline<T>(read: () => Promise<T>, timeoutMs = SOURCE_READ_DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve().then(read),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('PANEL_SOURCE_TIMEOUT')), timeoutMs)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
