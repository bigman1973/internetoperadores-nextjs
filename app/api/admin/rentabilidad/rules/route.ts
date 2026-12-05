import { NextRequest, NextResponse } from 'next/server';
import { RentabilidadError } from '@/lib/rentabilidad/types';
import { assertMayoristaRuntime } from '@/lib/rentabilidad/mayorista-store';
import { assertMayoristaSession, mayoristaSaveSchema } from '@/lib/rentabilidad/mayorista';
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  // Native auth/shared transitively load Prisma: prove runtime before loading either.
  try { assertMayoristaRuntime(); } catch (error) {
    return NextResponse.json({ error: 'Rentabilidad no está habilitada en este entorno.', code: error instanceof RentabilidadError ? error.code : 'RENTABILIDAD_STAGING_REQUIRED' }, { status: 404, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  }
  const { failure, readJson, reply, ruleSchema, assertRuleProduct } = await import('../_shared');
  try {
    const { requireRentabilidadAdmin } = await import('@/lib/rentabilidad/auth');
    const auth = await requireRentabilidadAdmin(); if ('error' in auth) return auth.error;
    const body = await readJson(req);
    if (body && typeof body === 'object' && 'action' in body
      && (body.action === 'INSTALACIONES_MATERIAL_SIMULAR' || body.action === 'INSTALACIONES_MATERIAL_GUARDAR')) {
      assertMayoristaSession(auth);
      const { previewInstallationMaterial, saveInstallationMaterial } = await import('@/lib/rentabilidad/instalaciones-material-store');
      return reply(body.action === 'INSTALACIONES_MATERIAL_SIMULAR'
        ? await previewInstallationMaterial(body, auth.userId)
        : await saveInstallationMaterial(body, auth.userId));
    }
    if (body && typeof body === 'object' && 'action' in body && body.action === 'MAYORISTA_GUARDAR') {
      assertMayoristaSession(auth);
      const input = mayoristaSaveSchema.parse(body);
      const { saveMayoristaOverride } = await import('@/lib/rentabilidad/mayorista-store');
      const result = await saveMayoristaOverride(input, auth.userId);
      return reply({ ok: true, current: result.current, inserted: result.inserted, unchanged: result.unchanged, requiresReload: true });
    }
    const rule = ruleSchema.parse(body); assertRuleProduct(rule);
    const { saveRule } = await import('@/lib/rentabilidad/store');
    return reply({ ok: true, result: await saveRule(rule, auth.userId), requiresRecalculation: true });
  } catch (error) { return failure(error); }
}
