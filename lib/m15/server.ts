import prisma from '@/lib/prisma'
import { readM15BackupStatusWithClient } from './reader'

/** Sólo consulta el registro propio en el Prisma existente. No crea copias ni restaura. */
export async function readM15BackupStatus() {
  return readM15BackupStatusWithClient(prisma)
}
