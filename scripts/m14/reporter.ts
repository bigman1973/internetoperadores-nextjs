import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { screens } from '../../tests/m14/contracts';
import { PROFILE_KEYS } from './safety.mjs';

const explanations: Record<string, string> = {
  M14_ACCESO_STAGING_PROTEGIDO: 'Staging pide acceso previo; no se ha llegado al panel.',
  M14_DESBORDE_HORIZONTAL: 'La página desborda el ancho de la pantalla.',
  M14_ENLACE_PRIVADO_EN_MENU: 'El menú incluye un enlace que este rol no debe ver.',
  M14_RUTA_PRIVADA_VISIBLE: 'Una pantalla privada no ha sido denegada.',
  M14_MARGEN_VISIBLE: 'Se muestra un bloque de margen a una persona sin permiso.',
  M14_DATOS_SENSIBLES_EN_RED: 'Una respuesta contiene campos de sueldos o márgenes sin permiso.',
  M14_ERRORES_DE_CARGA: 'Hay errores de carga, JavaScript o servidor.',
  M14_ERROR_CONSOLA: 'La página registra errores en la consola.',
  M14_INTENTO_DE_ESCRITURA: 'La página intentó escribir; M14 bloqueó la petición.',
  M14_NOMINA_AJENA_O_FIXTURE_AUSENTE: 'No se ha comprobado una nómina propia o aparece una ajena.',
};

export default class M14Reporter implements Reporter {
  private rows: { name: string; project: string; status: string; code: string; durationMs: number; warnings: string[]; metrics: unknown[] }[] = [];
  constructor(private options: { output: string; mode: string }) {}
  onTestEnd(test: TestCase, result: TestResult) {
    const errors = result.errors.map(error => error.message?.match(/M14_[A-Z_]+/)?.[0] || 'M14_COMPROBACION_FALLIDA');
    const metrics = result.attachments.filter(a => a.name === 'tiempo-caliente').flatMap(a => {
      try { return a.body ? [JSON.parse(a.body.toString())] : []; } catch { return []; }
    });
    this.rows.push({ name: test.title, project: test.parent.project()?.name || '', status: result.status,
      code: errors.join(', '), durationMs: result.duration,
      warnings: test.annotations.filter(a => a.type === 'aviso-rendimiento').map(a => a.description || ''), metrics });
  }
  onEnd(result: FullResult) {
    mkdirSync(this.options.output, { recursive: true, mode: 0o700 });
    const passed = this.rows.filter(r => r.status === 'passed').length;
    const skipped = this.rows.filter(r => r.status === 'skipped').length;
    const full = this.options.mode === 'full';
    const expectedFullCases = 2 * (PROFILE_KEYS.length * (screens.length + 2) + 1 + 4);
    const complete = !full || this.rows.length === expectedFullCases;
    const ok = result.status === 'passed' && skipped === 0 && this.rows.length > 0 && passed === this.rows.length && complete;
    const summary = {
      schema: 'io.m14.e2e-report.v1', mode: this.options.mode, capturedAt: new Date().toISOString(),
      commit: process.env.M14_COMMIT || null, result: result.status, ok, total: this.rows.length, passed, skipped,
      failed: this.rows.length - passed - skipped,
      ...(full ? { expectedTotal: expectedFullCases, coverageComplete: complete } : {}),
      publishAllowed: full && ok,
      limitations: full ? ['Solo staging y perfil sintético declarado; no se ejecuta login ni inicio/fin de actuación.'] : ['No acredita permisos de servidor ni permite producción.'],
      rows: this.rows,
    };
    const clean = (text: string) => text.replace(/[|\r\n]/g, ' ');
    const lines = [
      '# M14 · Pruebas antes de publicar', '',
      `**Resultado: ${ok ? 'CORRECTO' : 'BLOQUEADO'}.** Modo: ${this.options.mode}.`,
      `Casos: ${passed}/${this.rows.length} correctos; ${skipped} omitidos.`,
      `Producción: **${summary.publishAllowed ? 'M14 validado; sigue siendo necesaria la autorización de Víctor por Claude y el gate de Áreas' : 'NO AUTORIZADA por este informe'}**.`, '',
      ...(!complete ? [`**Matriz incompleta:** se requieren ${expectedFullCases} casos; se ejecutaron ${this.rows.length}.`, ''] : []),
      'Escritorio: 1440 px. Móvil: 390 px. Objetivo de carga en caliente: menos de 2 s (aviso, no fallo funcional).', '',
      ...summary.limitations.map(l => `> ${l}`), '',
      '| Pantalla / comprobación | Vista | Estado | Detalle |', '|---|---|---|---|',
      ...this.rows.map(r => `| ${clean(r.name)} | ${r.project} | ${r.status === 'passed' ? 'Correcto' : r.status === 'skipped' ? 'Omitido: bloquea' : r.code === 'M14_ACCESO_STAGING_PROTEGIDO' ? 'Bloqueado por acceso' : 'Fallo'} | ${clean((explanations[r.code] ? explanations[r.code] + ' ' : '') + (r.code || r.warnings.join('; ') || '—'))} |`), '',
      'No se guardan cookies, HTML de páginas privadas, trazas, nombres reales ni respuestas de nóminas. Las capturas solo se permiten en la fixture local sintética.', '',
    ];
    writeFileSync(resolve(this.options.output, 'resumen.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
    writeFileSync(resolve(this.options.output, 'INFORME-M14.md'), lines.join('\n'), { mode: 0o600 });
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
  }
}
