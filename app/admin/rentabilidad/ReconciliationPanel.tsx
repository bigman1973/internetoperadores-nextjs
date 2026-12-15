'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { IoShell, Kpis, Panel, TopBar, Wrap, monthLabel } from '@/components/io-ui/kit';
import { PROVIDERS, RECONCILIATION_SCHEMA, reconciliationMutationSchema } from '@/lib/rentabilidad/reconciliation-types';
import * as reconciliationBrowserMath from '@/lib/rentabilidad/reconciliation-types';
import type { ReconciliationResponse, ReconciliationProvider, ReconciliationLine, ReconciliationTarget, ReconciliationAlert, ReconciliationMutation, ReconciliationMutationResult, ReconciliationRefreshResult } from '@/lib/rentabilidad/reconciliation-types';
import './reconciliation.css';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

export const RECONCILIATION_API = '/api/admin/rentabilidad/reconciliation';
export const PROVIDER_LABELS: Record<ReconciliationProvider, string> = { ZOOM: 'Zoom / WestTelco', CLOUD_101: 'Datos101 / Cloud101', ACENS: 'Acens', GOOGLE_WORKSPACE: 'Google Workspace' };
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const ORIGINS = { native: 'Línea nativa', ocr: 'OCR · revisar', header: 'Cabecera · sin desglose', manual: 'Carga manual' };
const PAGE_SIZE = 25;
type GoogleDraft = { invoiceNumber: string; invoiceDate: string; amount: string; documentReference: string; lines: Array<{ description: string; amount: string; reference: string | null; domain: string | null }> };
const emptyGoogle = (): GoogleDraft => ({ invoiceNumber: '', invoiceDate: '', amount: '', documentReference: '', lines: [{ description: '', amount: '', reference: null, domain: null }] });

export type SharedRecipient = { clientCodes: string[]; contractCode: string; provenanceContractCodes: string[]; groupKey?: string; groupName?: string };
export type SharedTarget = { kind: 'shared'; recipients: SharedRecipient[] };
type UiTarget = ReconciliationTarget | SharedTarget;
export type SharedShare = SharedRecipient & { recipientKey: string; amountCents: string; adjustmentCents: string };
type SharedPool = { key: string; amountCents: string; lineKeys: string[] };
/** The server helper is browser-safe and authoritative. No floating point or quotas in POST. */
export function sharedPreview(amountCents: string | null, value: SharedTarget): SharedShare[] | null {
  const helper = (reconciliationBrowserMath as unknown as { reconciliationSharedShares?: (amount: string, target: SharedTarget) => Array<SharedRecipient & { recipientKey?: string; logicalKey?: string; amountCents: string; adjustmentCents?: string; residualCents?: string }> }).reconciliationSharedShares;
  if (amountCents === null || !helper || !value.recipients.length) return null;
  try { return helper(amountCents, value).map(s => ({ ...s, recipientKey: s.recipientKey ?? s.logicalKey ?? '', adjustmentCents: s.adjustmentCents ?? s.residualCents ?? '0' })); } catch { return null; }
}
export function sharedRecipientsError(recipients: SharedRecipient[], contracts: ReconciliationResponse['contracts'], month: string): string {
  if (!recipients.length || recipients.length > 200) return 'Elige entre 1 y 200 destinatarios conocidos.';
  const clients = new Set<string>(), groups = new Set<string>();
  for (const recipient of recipients) {
    if (!recipient.clientCodes.length || new Set(recipient.clientCodes).size !== recipient.clientCodes.length) return 'Cada destinatario necesita miembros distintos y conocidos.';
    if (recipient.groupKey !== undefined && (!recipient.groupKey.trim() || !recipient.groupName?.trim())) return 'Completa la clave estable y el nombre del grupo explícito.';
    if (!recipient.groupKey && recipient.clientCodes.length !== 1 || !!recipient.groupKey !== !!recipient.groupName?.trim()) return 'Varios clientes requieren un grupo explícito con clave y nombre.';
    if (recipient.groupKey && groups.has(recipient.groupKey)) return 'Una clave de grupo sólo puede aparecer una vez.';
    if (recipient.groupKey) groups.add(recipient.groupKey);
    for (const code of recipient.clientCodes) {
      if (clients.has(code)) return 'Un cliente no puede recibir dos cuotas ni pertenecer a dos grupos en este reparto.';
      clients.add(code);
      if (!contracts.some(c => c.clientCode === code && c.activeMonths.includes(month))) return 'Cada miembro debe ser conocido y tener contrato vigente en el mes del destino.';
    }
    const own = contracts.filter(c => recipient.clientCodes.includes(c.clientCode) && c.activeMonths.includes(month));
    if (!own.some(c => c.contractCode === recipient.contractCode)) return 'Selecciona un principal vigente de los clientes del destinatario.';
    if (new Set(recipient.provenanceContractCodes).size !== recipient.provenanceContractCodes.length || recipient.provenanceContractCodes.some(code => code === recipient.contractCode || !own.some(c => c.contractCode === code))) return 'Procedencia: referencias distintas, vigentes y diferentes del principal.';
  }
  return '';
}

/** Decimal strings remain exact from import through confirmation and POST. Never round input. */
export function decimalCents(value: string): bigint {
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(value)) throw new Error('Importe inválido: usa punto decimal y como máximo dos decimales.');
  const negative = value.startsWith('-'), [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  return negative ? -cents : cents;
}
export function centsLabel(value: string | null): string {
  if (value === null || !/^-?\d+$/.test(value)) return 'Pendiente';
  const n = BigInt(value), absolute = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? '−' : ''}${(absolute / BigInt(100)).toLocaleString('es-ES')},${String(absolute % BigInt(100)).padStart(2, '0')} €`;
}
function sumCents(values: Array<string | null>): string | null {
  return values.some(v => v === null || !/^-?\d+$/.test(v)) ? null : values.reduce((sum, v) => sum + BigInt(v!), BigInt(0)).toString();
}
function targetLabel(target?: UiTarget | null): string {
  return !target ? 'Estructura grupo LFGD · pendiente de asignar' : target.kind === 'shared' ? `Reparto igual · ${target.recipients.map(r => `${r.groupName ?? r.clientCodes.join(', ')} · principal ${r.contractCode}${r.provenanceContractCodes.length ? ` · procedencia ${r.provenanceContractCodes.join(', ')}` : ''}`).join(' / ')}` : target.kind === 'contract' ? `Cliente · contrato ${target.contractCode}` : target.kind === 'native_sale' ? `Cliente · venta Zoom ${target.saleId}` : target.kind === 'internal' ? 'Estructura grupo LFGD' : 'Estructura grupo LFGD · sin venta';
}
/** Backwards-compatible display for DTOs saved before allocationStatus was added. */
function allocationStatus(line: ReconciliationLine): NonNullable<ReconciliationLine['allocationStatus']> {
  if (line.allocationStatus) return line.allocationStatus;
  const a = line.assignment;
  if (!a || a.stale || !line.assignable || line.amountCents === null || a.sourceHash !== line.sourceHash || a.sourceVersion !== line.sourceVersion || a.amountCents !== line.amountCents) return 'STRUCTURE_PENDING';
  if (a.target.kind === 'internal' || a.target.kind === 'no_sale') return 'STRUCTURE_ASSIGNED';
  return line.state === 'REAL' ? 'CLIENT_ASSIGNED' : 'STRUCTURE_PENDING';
}
function allocationLabel(line: ReconciliationLine): string {
  return allocationStatus(line) === 'STRUCTURE_PENDING' ? 'Estructura grupo LFGD · pendiente de asignar' : allocationStatus(line) === 'STRUCTURE_ASSIGNED' ? targetLabel(line.assignment?.target) : line.assignment?.target.kind === 'native_sale' ? `Cliente · venta ${line.sale?.number ?? line.assignment.target.saleId}` : targetLabel(line.assignment?.target);
}
function signatureEqual(a: ReconciliationLine['signature'], b: ReconciliationLine['signature']) {
  return !!a && !!b && a.provider === b.provider && a.reference === b.reference && a.domain === b.domain;
}
function nextMonth(month: string) { return month.endsWith('-12') ? '2027-01' : `${month.slice(0, 5)}${String(Number(month.slice(5)) + 1).padStart(2, '0')}`; }
function errorText(error: unknown) { return error instanceof Error ? error.message : 'No se pudo completar la operación.'; }

/** Same sorted canonical signature as the server, implemented with browser Web Crypto only. */
export async function browserRuleKey(signature: NonNullable<ReconciliationLine['signature']>) {
  const domain = signature.domain == null ? null : signature.domain.trim().toLowerCase().replace(/\.$/, '');
  const reference = signature.reference == null ? null : signature.reference.trim().toLowerCase().replace(/\s+/g, ' ') || null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ domain, provider: signature.provider, reference })));
  return `rule:${Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/** CSV is a local import of base invoice lines, not an upload of the original document. */
export function parseGoogleUpload(text: string, filename: string): Partial<GoogleDraft> {
  if (text.length > 1_000_000) throw new Error('Archivo demasiado grande (máximo 1 MB).');
  if (/\.json$/i.test(filename)) {
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('JSON: se espera un objeto con metadatos y lines.');
    const allowed = ['invoiceNumber', 'invoiceDate', 'amount', 'documentReference', 'lines'];
    if (Object.keys(value).some(k => !allowed.includes(k)) || !Array.isArray(value.lines)) throw new Error('JSON: campos no admitidos o falta lines.');
    for (const k of allowed.slice(0, 4)) if (value[k] !== undefined && typeof value[k] !== 'string') throw new Error(`JSON: ${k} debe ser texto; los importes deben conservar decimales exactos.`);
    return { ...value, lines: validateImportedLines(value.lines) };
  }
  if (!/\.csv$/i.test(filename)) throw new Error('Admitidos solo JSON y CSV.');
  const source = text.replace(/^\uFEFF/, '');
  const separator = source.slice(0, source.indexOf('\n') < 0 ? source.length : source.indexOf('\n')).includes(';') ? ';' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '"') { if (quoted && source[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (c === separator && !quoted) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) { if (c === '\r' && source[i + 1] === '\n') i++; row.push(cell); if (row.some(v => v.trim())) rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (quoted) throw new Error('CSV: comillas sin cerrar.');
  row.push(cell); if (row.some(v => v.trim())) rows.push(row);
  const header = rows.shift()?.map(v => v.trim());
  if (!header || header.length !== 4 || header.join(',') !== 'description,amount,reference,domain') throw new Error('CSV: cabecera exacta description;amount;reference;domain (también admite coma).');
  return { lines: validateImportedLines(rows.map(r => { if (r.length !== 4) throw new Error('CSV: cada línea debe contener cuatro columnas.'); return { description: r[0], amount: r[1], reference: r[2] || null, domain: r[3] || null }; })) };
}
function validateImportedLines(lines: unknown[]): GoogleDraft['lines'] {
  if (!lines.length || lines.length > 200) throw new Error('Se requieren entre 1 y 200 líneas.');
  return lines.map((line: any) => {
    if (!line || Object.keys(line).some(k => !['description', 'amount', 'reference', 'domain'].includes(k)) || typeof line.description !== 'string' || !line.description.trim() || line.description.length > 2000 || typeof line.amount !== 'string') throw new Error('Línea inválida: description y amount son texto obligatorio.');
    decimalCents(line.amount);
    for (const k of ['reference', 'domain']) if (line[k] != null && (typeof line[k] !== 'string' || !line[k].trim() || line[k].length > 240)) throw new Error(`Línea inválida: ${k}.`);
    return { description: line.description, amount: line.amount, reference: line.reference ?? null, domain: line.domain ?? null };
  });
}
export function validateGoogleDraft(draft: GoogleDraft) {
  if (decimalCents(draft.amount) !== draft.lines.reduce((n, line) => n + decimalCents(line.amount), BigInt(0))) throw new Error('La suma exacta de líneas no coincide con la base sin IVA de la factura.');
  return draft;
}

type PublishedReconciliationResponse = ReconciliationResponse & { publicationStatus?: DerivedPublicationStatus };
export type ReconciliationPanelProps = { canWrite: boolean; initialData?: PublishedReconciliationResponse[]; initialMonth?: string; initialProvider?: ReconciliationProvider };
export default function ReconciliationPanel({ canWrite, initialData, initialMonth, initialProvider }: ReconciliationPanelProps) {
  const [data, setData] = useState(initialData ?? []);
  const [provider, setProvider] = useState<ReconciliationProvider | 'ALL'>(initialProvider ?? 'ALL');
  const [month, setMonth] = useState(initialMonth && MONTHS.includes(initialMonth) ? initialMonth : 'ALL');
  const [state, setState] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unreloaded, setUnreloaded] = useState(false);
  const [presentationPending, setPresentationPending] = useState(false);
  const [editor, setEditor] = useState<{ kind: 'line'; line: ReconciliationLine } | { kind: 'alert'; alert: ReconciliationAlert } | null>(null);
  const [targetKind, setTargetKind] = useState<UiTarget['kind']>('contract');
  const [recipients, setRecipients] = useState<SharedRecipient[]>([]);
  const [contractCode, setContractCode] = useState('');
  const [saleId, setSaleId] = useState('');
  const [reason, setReason] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('2026-01');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [google, setGoogle] = useState<GoogleDraft>(emptyGoogle);
  const [googleReason, setGoogleReason] = useState('');
  const [preview, setPreview] = useState<GoogleDraft | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(true), readSequence = useRef(0), readAbort = useRef<AbortController | null>(null), writeAbort = useRef<AbortController | null>(null), lock = useRef(false);
  const publicationStatus = data.find(d => d.publicationStatus?.pending)?.publicationStatus ?? data.find(d => d.publicationStatus)?.publicationStatus;
  const publicationPending = data.some(d => d.publicationStatus?.pending);
  const writable = canWrite && data.length === PROVIDERS.length && data.every(d => d.persistenceAvailable) && !unreloaded && !presentationPending && !publicationPending;
  const disabled = !writable || busy || loading;

  async function load(): Promise<boolean> {
    const sequence = ++readSequence.current;
    readAbort.current?.abort(); const controller = new AbortController(); readAbort.current = controller;
    if (mounted.current) { setLoading(true); setError(''); }
    try {
      const responses = await Promise.all(PROVIDERS.map(async p => {
        const response = await fetch(`${RECONCILIATION_API}?provider=${p}&year=2026`, { method: 'GET', cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 403 ? 'Acceso denegado a conciliación.' : `No se pudo leer ${PROVIDER_LABELS[p]} (${response.status}).`);
        const result: PublishedReconciliationResponse = await response.json();
        if (result.schema !== RECONCILIATION_SCHEMA || result.provider !== p || result.year !== '2026' || !Array.isArray(result.lines) || !Array.isArray(result.contracts) || !Array.isArray(result.alerts) || !Array.isArray(result.history) || !Array.isArray(result.rules) || !Array.isArray(result.googleCoverage) || !result.totals) throw new Error('Contrato de respuesta incompatible; no se han sustituido los datos.');
        return result;
      }));
      const status = responses.find(d => d.publicationStatus)?.publicationStatus;
      if (status && responses.some(d => !d.publicationStatus || d.publicationStatus.servedRevision !== status.servedRevision || d.publicationStatus.sourceHash !== status.sourceHash)) throw new Error('La publicación ha cambiado durante la lectura. Recarga para consultar un único paquete coherente; no se han sustituido los datos.');
      if (!mounted.current || sequence !== readSequence.current || controller.signal.aborted) return false;
      setData(responses); setUnreloaded(false); return true;
    } catch (e) {
      if (mounted.current && sequence === readSequence.current && !controller.signal.aborted) setError(errorText(e));
      return false;
    } finally { if (mounted.current && sequence === readSequence.current) setLoading(false); }
  }
  useEffect(() => {
    mounted.current = true;
    if (!initialData) void load();
    return () => { mounted.current = false; ++readSequence.current; readAbort.current?.abort(); writeAbort.current?.abort(); };
    // An offline initial DTO never triggers HTTP. Filters are local, not effect dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(payload: ReconciliationMutation) {
    if (publicationPending) { setError('Actualiza la publicación y recarga antes de guardar nuevas decisiones o asignaciones. Las lecturas y las alertas siguen disponibles.'); return; }
    if (lock.current || disabled || !mounted.current) return;
    const parsed = reconciliationMutationSchema.safeParse(payload);
    if (!parsed.success) { setError('Revisa los campos obligatorios: motivo (3–1000 caracteres), destino y vigencia o metadatos.'); return; }
    const body = JSON.stringify(parsed.data);
    if (new TextEncoder().encode(body).byteLength > 65_536) { setError('El contenido supera los 64 KiB admitidos por la API. Reduce las líneas o descripciones antes de guardar; no se ha enviado.'); return; }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    const controller = new AbortController(); writeAbort.current = controller;
    let saved = false;
    try {
      const response = await fetch(RECONCILIATION_API, { method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body });
      if (!response.ok) throw new Error(response.status === 409 ? 'Conflicto de versión. Recarga y revisa antes de volver a guardar; no se reintenta automáticamente.' : `No se ha confirmado el guardado (${response.status}). Recarga para comprobarlo antes de repetir.`);
      const result: ReconciliationMutationResult = await response.json();
      if (result.ok !== true || result.decisionSaved !== true || !Number.isSafeInteger(result.version) || typeof result.hash !== 'string' || typeof result.presentation?.complete !== 'boolean') throw new Error('Respuesta de guardado no confirmada. Recarga antes de repetir.');
      saved = true;
      if (!mounted.current || controller.signal.aborted) return;
      setUnreloaded(true); setPresentationPending(!result.presentation.complete); setEditor(null); setReason('');
      if (payload.action === 'manual_google') { setGoogle(emptyGoogle()); setPreview(null); setConfirmed(false); setGoogleReason(''); }
      const refreshed = await load();
      if (!mounted.current) return;
      setNotice(!result.presentation.complete
        ? `Decisión guardada; presentación pendiente. Versión ${result.version} confirmada. Usa «Actualizar presentación» para recuperar la publicación; recargar no la prepara y no debes repetir la decisión.${refreshed ? '' : ' La lectura del panel también sigue pendiente de verificar.'}`
        : refreshed ? `Decisión guardada y presentación publicada. Versión ${result.version}; lectura actualizada.`
        : 'Decisión guardada y presentación publicada; lectura del panel pendiente. Actualiza la lectura sin repetir la decisión.');
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) { setError(errorText(e)); if (saved) { setUnreloaded(true); setNotice('Decisión guardada; estado de presentación sin verificar. Usa «Actualizar presentación» y actualiza la lectura del panel; no repitas la decisión.'); setPresentationPending(true); } }
    } finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  async function refreshPresentation() {
    if (!canWrite || lock.current || busy || !mounted.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    const controller = new AbortController(); writeAbort.current = controller;
    try {
      const response = await fetch(RECONCILIATION_API, { method: 'POST', cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh', year: '2026', requestId: crypto.randomUUID(), reason: 'Recuperación manual explícita de la presentación publicada.' }) });
      if (!response.ok) throw Error(`No se ha confirmado la actualización (${response.status}). No se repite ninguna decisión ni se reintenta automáticamente.`);
      const result: ReconciliationRefreshResult = await response.json();
      if (result.ok !== true || result.action !== 'refresh' || result.decisionSaved !== false || typeof result.presentation?.complete !== 'boolean') throw Error('Respuesta de presentación sin verificar. No se repite ninguna decisión.');
      if (!mounted.current || controller.signal.aborted) return;
      setPresentationPending(!result.presentation.complete);
      setNotice(result.presentation.complete ? 'Presentación publicada. No se ha repetido ni añadido ninguna decisión.' : 'Presentación pendiente. La decisión guardada se conserva; recargar no prepara la publicación. Puedes solicitar «Actualizar presentación» de nuevo explícitamente.');
      if (result.presentation.complete) await load();
    } catch (e) { if (mounted.current && !controller.signal.aborted) { setPresentationPending(true); setError(errorText(e)); } }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  }
  function base(p: ReconciliationProvider, version = 0, hash: string | null = null, why = reason) { return { provider: p, requestId: crypto.randomUUID(), expectedVersion: version, expectedHash: hash, reason: why.trim() }; }
  const contracts = useMemo(() => Array.from(new Map(data.flatMap(d => d.contracts).map(c => [c.contractCode, c])).values()), [data]);
  const allLines = data.flatMap(d => d.lines);
  const needle = search.trim().toLocaleLowerCase('es');
  const lines = allLines.filter(l => (provider === 'ALL' || l.provider === provider) && (month === 'ALL' || l.month === month || l.originalMonth === month) && (state === 'ALL' || (state === 'UNMATCHED' ? allocationStatus(l) === 'STRUCTURE_PENDING' : state === 'ASSIGNED' ? allocationStatus(l) === 'CLIENT_ASSIGNED' : state === 'STRUCTURE' ? allocationStatus(l) === 'STRUCTURE_ASSIGNED' : state === 'STALE' ? l.assignment?.stale : l.state === state)) && (!needle || [l.description, l.reference, l.domain, l.invoice.number, l.key, l.sale?.number, l.sale?.clientName, allocationLabel(l)].join(' ').toLocaleLowerCase('es').includes(needle)));
  const alerts = data.flatMap(d => d.alerts).filter(a => (provider === 'ALL' || a.provider === provider) && (month === 'ALL' || a.month === month) && (!needle || [a.message, a.contractCode, a.reason].join(' ').toLocaleLowerCase('es').includes(needle)));
  const history = data.flatMap(d => d.history).filter((h, i, all) => all.findIndex(v => v.id === h.id) === i).filter(h => !editor || (editor.kind === 'alert' ? h.key === editor.alert.key : h.key === editor.line.key || (h.kind === 'rule' && signatureEqual(h.payload.signature as ReconciliationLine['signature'], editor.line.signature)))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const selectedData = data.filter(d => provider === 'ALL' || d.provider === provider);
  const totals = (field: keyof ReconciliationResponse['totals']) => sumCents(selectedData.map(d => {
    if (d.totals[field] !== undefined) return String(d.totals[field]);
    const known = d.lines.filter(l => !l.nonAdditive && l.amountCents !== null);
    return sumCents(known.filter(l => field === 'structureCents' ? allocationStatus(l) !== 'CLIENT_ASSIGNED' : allocationStatus(l) === 'STRUCTURE_PENDING').map(l => l.amountCents));
  }));
  const unknownLines = selectedData.reduce((sum, d) => sum + d.totals.unknownLines, 0);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(lines.length / PAGE_SIZE) - 1));
  const selectedLine = editor?.kind === 'line' ? editor.line : null;
  const selectedRule = selectedLine?.signature ? data.flatMap(d => d.rules).find(r => signatureEqual(r.signature, selectedLine.signature)) : undefined;
  const nativeSales = data.find(d => d.provider === 'ZOOM')?.nativeSales ?? [];
  const selectedSale = nativeSales.find(s => s.id === saleId);
  const needsSale = selectedLine?.provider === 'ZOOM' && (targetKind === 'contract' || targetKind === 'native_sale');
  const invalidSale = needsSale && (!selectedSale || !selectedSale.clientCode || (targetKind === 'contract' && contracts.find(c => c.contractCode === contractCode)?.clientCode !== selectedSale.clientCode));
  const destinationMonth = needsSale && selectedSale ? selectedSale.month : selectedLine?.month ?? '';
  const activeContracts = contracts.filter(c => !!c.clientCode.trim() && c.activeMonths.includes(destinationMonth));
  const knownClients = Array.from(new Map(activeContracts.map(c => [c.clientCode, { code: c.clientCode, name: c.clientName }])).values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const sharedError = targetKind === 'shared' ? selectedLine?.provider === 'ZOOM' ? 'Zoom requiere su venta nativa; no admite este reparto compartido.' : sharedRecipientsError(recipients, contracts, destinationMonth) : '';
  const invalidContract = targetKind === 'contract' && !activeContracts.some(c => c.contractCode === contractCode);
  const pool = (selectedLine as (ReconciliationLine & { sharedPool?: SharedPool }) | null)?.sharedPool;
  const previewShares = targetKind === 'shared' && !sharedError ? sharedPreview(pool?.amountCents ?? selectedLine?.amountCents ?? null, { kind: 'shared', recipients }) : null;
  function updateRecipient(index: number, patch: Partial<SharedRecipient>) { setRecipients(current => current.map((r, i) => i === index ? { ...r, ...patch } : r)); }
  function openLine(line: ReconciliationLine) {
    setEditor({ kind: 'line', line }); setReason(''); setError('');
    setTargetKind(line.assignment?.target.kind ?? (line.provider === 'ZOOM' ? 'native_sale' : 'contract')); setContractCode(line.assignment?.target.kind === 'contract' ? line.assignment.target.contractCode : '');
    const previous = line.assignment?.target as UiTarget | undefined;
    setRecipients(previous?.kind === 'shared' ? previous.recipients.map(r => ({ ...r, clientCodes: [...r.clientCodes], provenanceContractCodes: [...r.provenanceContractCodes] })) : []);
    setSaleId(line.sale?.id ?? '');
    const rule = data.flatMap(d => d.rules).find(r => signatureEqual(r.signature, line.signature));
    setEffectiveFrom(rule?.effectiveFrom ?? nextMonth(line.month)); setEffectiveTo(rule?.effectiveTo ?? '');
  }
  function target(): UiTarget { return targetKind === 'shared' ? { kind: 'shared', recipients } : targetKind === 'contract' ? { kind: 'contract', contractCode } : targetKind === 'native_sale' ? { kind: 'native_sale', saleId } : { kind: targetKind }; }
  function saveAssignment() { if (!selectedLine || !selectedLine.assignable) return; if (invalidSale) { setError('Zoom requiere una venta nativa del mismo cliente que el contrato. El servidor conserva el importe y coloca el coste en su mes de venta, sin mensualizar.'); return; } if (sharedError || invalidContract) { setError(sharedError || 'Selecciona un contrato vigente del cliente.'); return; } const manual = selectedLine.assignment?.origin === 'manual' ? selectedLine.assignment : null; void save({ ...base(selectedLine.provider, manual?.version ?? 0, manual?.hash ?? null), action: 'assign', month: selectedLine.month, lineKey: selectedLine.key, sourceHash: selectedLine.sourceHash, sourceVersion: selectedLine.sourceVersion, target: target(), ...(needsSale ? { saleId } : {}) }); }
  async function saveRule(active: boolean) {
    if (!selectedLine?.signature) return;
    if (active && (sharedError || invalidContract || !selectedLine.assignable || invalidSale)) { setError(sharedError || 'Revisa el destino y su vigencia antes de guardar la regla.'); return; }
    if (effectiveTo && effectiveTo < effectiveFrom) { setError('La vigencia final no puede ser anterior a la inicial.'); return; }
    try { const key = selectedRule?.key ?? await browserRuleKey(selectedLine.signature); if (mounted.current) await save({ ...base(selectedLine.provider, selectedRule?.version ?? 0, selectedRule?.hash ?? null), action: 'rule', key, signature: selectedLine.signature, target: target(), effectiveFrom, effectiveTo: effectiveTo || null, active }); } catch (e) { if (mounted.current) setError(errorText(e)); }
  }
  function updateGoogle(next: GoogleDraft) { setGoogle(next); setPreview(null); setConfirmed(false); }
  async function upload(file?: File) {
    if (!file || disabled) return;
    try { if (file.size > 1_000_000) throw new Error('Archivo demasiado grande (máximo 1 MB).'); const imported = parseGoogleUpload(await file.text(), file.name); if (mounted.current) { updateGoogle({ ...google, ...imported }); setError(''); } } catch (e) { if (mounted.current) setError(errorText(e)); }
  }
  function prepareGoogle() {
    try {
      validateGoogleDraft(google);
      const candidate = { ...base('GOOGLE_WORKSPACE', 0, null, googleReason), action: 'manual_google' as const, ...google, confirmed: true as const };
      if (!reconciliationMutationSchema.safeParse(candidate).success) throw new Error('Completa metadatos, fecha válida, motivo y líneas antes de confirmar.');
      setPreview(JSON.parse(JSON.stringify(google))); setConfirmed(false); setError('');
    } catch (e) { setError(errorText(e)); }
  }

  return <IoShell><div className="reconciliation">
    <TopBar eyebrow="Rentabilidad · conciliación privada" controls={<a className="btn" href="/admin/rentabilidad?period=2026">Volver a Rentabilidad</a>} />
    <Wrap as="main"><div className="reconciliation-stack">
      <header><h1>Conciliación de proveedores</h1><p>Líneas de compra, clientes y Estructura grupo LFGD · enero–diciembre de 2026 · bases sin IVA. Cada línea se asigna a un cliente mediante su contrato principal o se reparte por clientes/grupos distintos explícitos. Los contratos de procedencia no reciben otra cuota. Sin cliente, queda en estructura y no se reparte a clientes ni productos. Zoom conserva el importe completo en el mes de su venta vinculada.</p></header>
      <div className="note" role="note">{canWrite ? 'Víctor: puedes registrar decisiones con motivo. El actor, fecha y versión los determina el servidor.' : 'Solo lectura. Las decisiones y la carga de Google están reservadas a Víctor.'} Los contratos incluyen todos los productos, también Red propia / 4744. Lo no asignado queda en Estructura grupo LFGD, pendiente de asignar. Elegir estructura no valida el documento ni convierte una estimación en coste REAL.</div>
      <DerivedPublicationNotice publicationStatus={publicationStatus} readOnly={!canWrite} />
      {publicationPending && <p role="status">Nuevas decisiones y asignaciones bloqueadas: actualiza la publicación y recarga antes de guardar. La lectura, los filtros, las alertas y el historial siguen disponibles.</p>}
      {data.some(d => (d as ReconciliationResponse & { testContext?: unknown }).testContext || d.lines.some(l => l.testContext)) && <div className="note" role="note">Datos declarados por Víctor / ensayo STAGING. No son facturas documentales nuevas ni decisiones auditadas ficticias. La fuente declarada y sus límites se conservan visibles; sólo una decisión explícita desde la sesión real crea una versión.</div>}
      {data.length > 0 && !data.every(d => d.persistenceAvailable) && <p role="status">Persistencia no disponible en este entorno. Escrituras bloqueadas.</p>}
      {error && <p className="note bad" role="alert">{error}</p>}
      <p role="status" aria-live="polite">{loading ? 'Leyendo los cuatro proveedores…' : busy ? 'Guardando decisión…' : notice || (data.length ? 'Lectura disponible; filtros locales.' : 'Sin lectura disponible.')}</p>
      {canWrite && <button className="btn" type="button" disabled={busy || loading} onClick={() => void refreshPresentation()}>Actualizar presentación</button>}
      {presentationPending && <p className="small" role="status">La presentación no está publicada. La recuperación es una acción explícita; una recarga solo vuelve a leer.</p>}
      <div className="row"><button type="button" className="btn" disabled={busy || loading} onClick={() => { if (!lock.current) { setEditor(null); void load(); } }}>Recargar lectura</button>{unreloaded && <strong>Guardado no recargado · nuevas escrituras bloqueadas</strong>}</div>
      <p>Compra observada · año: {data.length ? centsLabel(totals('observedCents')) : 'Pendiente'} · {unknownLines} líneas sin importe conocido. Los totales suman sólo importes conocidos; una línea sin importe no equivale a coste cero.</p>
      <Kpis items={[{ label: 'Asignado a clientes · año', value: data.length ? centsLabel(totals('assignedCents')) : 'Pendiente' }, { label: 'Estructura grupo LFGD · año', value: data.length ? centsLabel(totals('structureCents')) : 'Pendiente', sub: 'Incluye estructura confirmada y pendiente. Sin reparto a clientes ni productos.' }, { label: 'Estructura · pendiente de asignar', value: data.length ? centsLabel(totals('structurePendingCents')) : 'Pendiente', sub: 'Incluido en Estructura grupo LFGD; no se suma de nuevo.' }]} />
      <Panel title="Líneas de proveedor" help="Los totales superiores son anuales del proveedor seleccionado; los filtros no cambian la base económica.">
        <div className="row reconciliation-filters">
          <label>Proveedor<select className="f" aria-label="Proveedor" value={provider} onChange={e => { setProvider(e.target.value as typeof provider); setPage(0); }}><option value="ALL">Todos los proveedores</option>{PROVIDERS.map(p => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}</select></label>
          <label>Mes<select className="f" aria-label="Mes" value={month} onChange={e => { setMonth(e.target.value); setPage(0); }}><option value="ALL">Todo 2026</option>{MONTHS.map(m => <option key={m} value={m}>{monthLabel(m, true)}</option>)}</select></label>
          <label>Estado<select className="f" aria-label="Estado de línea" value={state} onChange={e => { setState(e.target.value); setPage(0); }}><option value="ALL">Todos</option><option value="UNMATCHED">Estructura · pendiente de asignar</option><option value="ASSIGNED">Asignada a cliente</option><option value="STRUCTURE">Estructura grupo LFGD · confirmada</option><option value="STALE">Asignación desactualizada</option>{Array.from(new Set(allLines.map(l => l.state))).sort().map(s => <option key={s} value={s}>{s}</option>)}</select></label>
          <label>Buscar<input className="search" type="search" aria-label="Buscar líneas y alertas" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} placeholder="Factura, referencia, contrato…" /></label>
        </div>
        <table className="reconciliation-table" aria-label="Líneas de conciliación de proveedores"><colgroup>{[15, 12, 23, 12, 13, 15, 10].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup><thead><tr>{['Proveedor / factura', 'Mes / fecha', 'Línea / origen', 'Base sin IVA', 'Estado', 'Asignación', 'Acción'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{lines.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(l => <tr key={l.key}>
          <th scope="row">{PROVIDER_LABELS[l.provider]}<span className="reconciliation-meta">{l.invoice.number ?? 'Sin número'} · {l.invoice.id}</span></th>
          <td>{monthLabel(l.month)}<span className="reconciliation-meta">{l.invoiceDate}{l.originalMonth && l.originalMonth !== l.month && ` · factura original ${monthLabel(l.originalMonth)}`}{l.placement && l.placement !== 'INVOICE_MONTH' && ` · colocación ${l.placement}`}{l.sale && ` · venta ${l.sale.number} (${monthLabel(l.sale.month)})`}</span></td>
          <td>{l.description}<span className="reconciliation-meta">{l.invoice.table === 'test_context' ? 'Datos de prueba STAGING · declarado Víctor' : ORIGINS[l.invoice.detailOrigin]}{l.reference && ` · ${l.reference}`}{l.domain && ` · ${l.domain}`}</span>{(l.testContext || (l as ReconciliationLine & { sourceContext?: string }).sourceContext) && <span className="reconciliation-meta">Fuente: {l.testContext ? `declarado ${l.testContext.declaredBy} · autorizado ${l.testContext.authorizedAt} · ensayo STAGING; no acredita factura documental` : `${(l as ReconciliationLine & { sourceContext?: string }).sourceContext} · procedencia publicada`}</span>}</td>
          <td className="reconciliation-money">{centsLabel(l.amountCents)}</td><td>{l.state === 'REAL' ? l.testContext ? 'Real · declarado para ensayo STAGING' : 'Real' : l.state === 'ESTIMADO' ? 'Estimado' : 'Pendiente de revisar'}<details className="reconciliation-meta"><summary>Detalle técnico</summary>{l.nativeState}{l.reasons.length > 0 && ` · ${l.reasons.join(' · ')}`}</details></td>
          <td>{allocationLabel(l)}{allocationStatus(l) === 'CLIENT_ASSIGNED' && <span className="reconciliation-meta">{l.sale?.clientName ?? contracts.find(c => l.assignment?.target.kind === 'contract' && c.contractCode === l.assignment.target.contractCode)?.clientName}</span>}{l.shares?.map((share, i) => <span className="reconciliation-meta" key={`${share.logicalKey}-${i}`}>{share.groupName ?? share.clientCodes.join(', ')} · principal {share.contractCode}: {centsLabel(share.amountCents)} · ajuste {centsLabel(share.residualCents)} · cuota incluida, no sumar de nuevo</span>)}{l.assignment && <span className="reconciliation-meta">{l.assignment.version === 0 ? l.testContext ? 'Propuesta declarada · v0, no auditada' : 'Casado previo' : `v${l.assignment.version}`} · {l.assignment.ruleKey === 'PR18_ZOOM_POLICY' ? 'Casado PR18' : l.assignment.origin === 'rule' ? 'Regla vigente' : 'Manual'}{l.assignment.stale && ` · desactualizada: revisar · destino anterior ${targetLabel(l.assignment.target)}`}</span>}</td>
          <td><button className="btn" type="button" aria-label={`Revisar línea ${l.key}`} disabled={busy || loading} onClick={() => openLine(l)}>{l.assignment ? 'Reabrir / editar' : 'Revisar'}</button></td>
        </tr>)}{!lines.length && <tr><td colSpan={7}>No hay líneas para estos filtros. La ausencia de factura no acredita coste cero.</td></tr>}</tbody></table>
        <div className="row"><span className="small">{lines.length} líneas · página {currentPage + 1} de {Math.max(1, Math.ceil(lines.length / PAGE_SIZE))}</span><button className="btn" type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button><button className="btn" type="button" disabled={(currentPage + 1) * PAGE_SIZE >= lines.length} onClick={() => setPage(currentPage + 1)}>Siguiente</button></div>
      </Panel>
      {editor && <Panel title={editor.kind === 'line' ? `Decisión · ${editor.line.invoice.number ?? editor.line.key}` : 'Decisión administrativa de alerta'}>
        <form aria-label="Decisión de conciliación" onSubmit={e => { e.preventDefault(); if (editor.kind === 'line') saveAssignment(); else void save({ ...base(editor.alert.provider, editor.alert.version, editor.alert.hash), action: editor.alert.state === 'open' ? 'resolve' : 'reopen', month: editor.alert.month, alertKey: editor.alert.key }); }}>
          <fieldset disabled={disabled}><legend>{editor.kind === 'line' ? 'Destino de esta línea, sin modificar su factura' : 'Resolver o reabrir no corrige las cifras'}</legend>
            {editor.kind === 'line' && <><p>Importe fijo {centsLabel(editor.line.amountCents)} · {editor.line.sourceVersion}. {editor.line.assignment ? `Asignación v${editor.line.assignment.version}; reabrir este editor no elimina la decisión anterior.` : 'Nueva asignación explícita.'}</p>
              {!editor.line.assignable && <p role="note">Esta fuente no es asignable. Revisa su evidencia; no se permite guardar.</p>}
              <p>Cliente + contrato existente identifica el destino de la línea. Sin cliente, registra Estructura grupo LFGD; no se asigna a un producto ni se reparte.</p>
              <label>Destino<select className="f" aria-label="Destino de asignación" value={targetKind} onChange={e => setTargetKind(e.target.value as typeof targetKind)}><option value="contract">Cliente + contrato existente</option>{selectedLine?.provider !== 'ZOOM' && <option value="shared">Clientes / grupos explícitos + principal · reparto igual</option>}{selectedLine?.provider === 'ZOOM' && <option value="native_sale">Venta Zoom del cliente final</option>}<option value="internal">Estructura grupo LFGD</option><option value="no_sale">Estructura grupo LFGD · sin venta</option></select></label>
              {targetKind === 'contract' && <label>Contrato cliente<select className="f" aria-label="Contrato cliente" value={contractCode} required onChange={e => setContractCode(e.target.value)}><option value="">Selecciona un contrato vigente</option>{activeContracts.map(c => <option key={c.contractCode} value={c.contractCode}>{c.contractCode} · {c.clientName} · {c.product} · {c.tariff}</option>)}</select></label>}
              {targetKind === 'shared' && <section aria-label="Destinatarios del coste compartido">
                <p>Una cuota por cliente distinto o grupo explícito, no por contrato, licencia ni facturación. Con un destinatario el coste completo va a su principal. El resto de contratos son procedencia, sin segunda imputación. No se fusionan fichas ni facturas.</p>
                {pool && <p className="note" role="note">Pool común {pool.key}: {centsLabel(pool.amountCents)} · {pool.lineKeys.length} líneas. El backend reparte el conjunto una sola vez; no redondear cada línea por separado.</p>}
                {recipients.map((r, index) => {
                  const own = activeContracts.filter(c => r.clientCodes.includes(c.clientCode));
                  return <fieldset className="reconciliation-recipient" key={index}><legend>Destinatario {index + 1} · {r.groupName || (r.groupKey ? 'Grupo explícito' : 'Cliente')}</legend>
                    <label>Tipo de destinatario<select aria-label={`Tipo destinatario ${index + 1}`} value={r.groupKey !== undefined ? 'group' : 'client'} onChange={e => updateRecipient(index, e.target.value === 'group' ? { groupKey: '', groupName: '' } : { groupKey: undefined, groupName: undefined, clientCodes: r.clientCodes.slice(0, 1), contractCode: '', provenanceContractCodes: [] })}><option value="client">Un cliente conocido</option><option value="group">Grupo con membresía explícita</option></select></label>
                    {r.groupKey !== undefined ? <><div className="reconciliation-fields"><label>Clave estable del grupo<input aria-label={`Clave grupo ${index + 1}`} required maxLength={240} value={r.groupKey} onChange={e => updateRecipient(index, { groupKey: e.target.value })} /></label><label>Nombre del grupo<input aria-label={`Nombre grupo ${index + 1}`} required maxLength={240} value={r.groupName ?? ''} onChange={e => updateRecipient(index, { groupName: e.target.value })} /></label></div><fieldset><legend>Miembros conocidos · selección explícita</legend><div className="reconciliation-member-grid">{knownClients.map(c => <label className="reconciliation-check" key={c.code}><input type="checkbox" aria-label={`Miembro ${c.code} destinatario ${index + 1}`} checked={r.clientCodes.includes(c.code)} onChange={e => updateRecipient(index, { clientCodes: e.target.checked ? [...r.clientCodes, c.code] : r.clientCodes.filter(code => code !== c.code), contractCode: '', provenanceContractCodes: [] })} />{c.name} · {c.code}</label>)}</div></fieldset></> : <label>Cliente conocido<select aria-label={`Cliente destinatario ${index + 1}`} required value={r.clientCodes[0] ?? ''} onChange={e => updateRecipient(index, { clientCodes: e.target.value ? [e.target.value] : [], contractCode: '', provenanceContractCodes: [] })}><option value="">Selecciona un cliente</option>{knownClients.map(c => <option key={c.code} value={c.code}>{c.name} · {c.code}</option>)}</select></label>}
                    <label>Contrato principal vigente<select aria-label={`Principal destinatario ${index + 1}`} required value={r.contractCode} onChange={e => updateRecipient(index, { contractCode: e.target.value, provenanceContractCodes: own.filter(c => c.contractCode !== e.target.value).map(c => c.contractCode) })}><option value="">Selecciona el principal</option>{own.map(c => <option key={c.contractCode} value={c.contractCode}>{c.contractCode} · {c.clientName} · {c.product} · {c.tariff}</option>)}</select></label>
                    <fieldset><legend>Procedencia · no recibe otra cuota</legend><div className="reconciliation-member-grid">{own.filter(c => c.contractCode !== r.contractCode).map(c => <label className="reconciliation-check" key={c.contractCode}><input type="checkbox" aria-label={`Procedencia ${c.contractCode} destinatario ${index + 1}`} checked={r.provenanceContractCodes.includes(c.contractCode)} onChange={e => updateRecipient(index, { provenanceContractCodes: e.target.checked ? [...r.provenanceContractCodes, c.contractCode] : r.provenanceContractCodes.filter(code => code !== c.contractCode) })} />{c.contractCode} · {c.clientName} · {c.product}</label>)}</div>{!own.length && <p>Selecciona miembros con contratos vigentes.</p>}</fieldset>
                    <button className="btn" type="button" onClick={() => setRecipients(current => current.filter((_, i) => i !== index))}>Quitar destinatario {index + 1}</button>
                  </fieldset>;
                })}
                <button className="btn" type="button" disabled={recipients.length >= 200} onClick={() => setRecipients(current => [...current, { clientCodes: [], contractCode: '', provenanceContractCodes: [] }])}>Añadir destinatario</button>
                {sharedError && <p role="status">{sharedError}</p>}
                <div aria-label="Preview exacto de reparto" aria-live="polite">{previewShares ? <><table className="reconciliation-table"><thead><tr><th scope="col">Cliente / grupo</th><th scope="col">Principal / procedencia</th><th scope="col">Cuota exacta</th><th scope="col">Ajuste céntimo</th></tr></thead><tbody>{previewShares.map(share => <tr key={share.recipientKey}><th scope="row">{share.groupName ?? share.clientCodes.join(', ')}</th><td>{share.contractCode} · {share.provenanceContractCodes.join(', ') || 'sin otras referencias'}</td><td className="reconciliation-money">{centsLabel(share.amountCents)}</td><td className="reconciliation-money">{centsLabel(share.adjustmentCents)}</td></tr>)}</tbody></table><p>Suma exacta: {centsLabel(sumCents(previewShares.map(s => s.amountCents)))} · base del reparto: {centsLabel(pool?.amountCents ?? selectedLine?.amountCents ?? null)}. El ajuste se determina por identidad estable del backend, no por el orden de selección. Las cuotas no se envían como importe editable.</p></> : <p>Preview pendiente: completa los destinatarios y el principal; se requiere importe conocido y cálculo exacto del backend.</p>}</div>
              </section>}
              {needsSale && <><label>Venta Zoom nativa<select className="f" aria-label="Venta Zoom nativa" required value={saleId} onChange={e => setSaleId(e.target.value)}><option value="">Selecciona la venta nativa</option>{nativeSales.map(s => <option key={s.id} value={s.id}>{s.number} · {s.clientName} · {monthLabel(s.month)} · {centsLabel(s.amountCents)}</option>)}</select></label><p>Debe corresponder al cliente del contrato. {selectedSale ? `Coste completo en ${monthLabel(selectedSale.month)}; factura original ${monthLabel(editor.line.originalMonth ?? editor.line.month)}.` : 'Sin venta nativa no se puede casar un contrato Zoom.'} No se divide en cuotas mensuales. {invalidSale && 'Revisa venta y cliente del contrato.'}</p></>}
            </>}
            {editor.kind === 'alert' && <p>{editor.alert.message} · {centsLabel(editor.alert.amountCents)}. La resolución administrativa no suprime el problema económico ni cambia importe o margen.</p>}
            <label>Motivo obligatorio<textarea aria-label="Motivo de decisión" required minLength={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button className="btn primary" type="submit" disabled={reason.trim().length < 3 || (editor.kind === 'line' && (!editor.line.assignable || invalidSale || invalidContract || !!sharedError))}>{editor.kind === 'line' ? 'Guardar asignación' : editor.alert.state === 'open' ? 'Resolver administrativamente' : 'Reabrir alerta'}</button>
            {editor.kind === 'line' && <fieldset><legend>Repetir en siguientes meses · decisión independiente y versionada</legend><p>Solo referencia/dominio idénticos y dentro de vigencia. No autoasigna por nombre de proveedor, no cambia producto y no reescribe facturas. Guarda la asignación y la regla por separado.</p>
              <label>Vigencia desde<input aria-label="Vigencia desde" type="month" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} /></label><label>Vigencia hasta (opcional)<input aria-label="Vigencia hasta" type="month" value={effectiveTo} onChange={e => setEffectiveTo(e.target.value)} /></label>
              <p>{selectedRule ? `Regla v${selectedRule.version} · ${selectedRule.active ? 'activa' : 'inactiva'} · ${selectedRule.effectiveFrom} → ${selectedRule.effectiveTo ?? 'sin fin'}` : 'Sin regla guardada.'}{!editor.line.signature && ' La fuente no tiene firma fiable: repetición bloqueada.'}</p>
              <button className="btn" type="button" disabled={!editor.line.assignable || !editor.line.signature || reason.trim().length < 3 || invalidContract || invalidSale || !!sharedError} onClick={() => saveRule(true)}>{selectedRule ? 'Actualizar regla de repetición' : 'Guardar regla de repetición'}</button>{selectedRule?.active && <button className="btn" type="button" disabled={reason.trim().length < 3} onClick={() => saveRule(false)}>Desactivar repetición</button>}
            </fieldset>}
          </fieldset><button className="btn" type="button" disabled={busy} onClick={() => setEditor(null)}>Cerrar revisión</button>
        </form>
      </Panel>}
      <div id="alertas"><Panel title="Alertas · estructura pendiente y clientes con margen negativo" help="Los costes sin cliente quedan en Estructura grupo LFGD y no generan margen negativo por reparto a clientes. Las alertas de cliente usan sus costes asignados; las fotos provisionales conservan su etiqueta. Resolver una alerta no cambia cifras ni asignaciones ni elimina el problema económico.">
        <table className="reconciliation-table" aria-label="Alertas económicas y resolución administrativa"><thead><tr>{['Proveedor', 'Mes', 'Cliente / contrato', 'Problema económico', 'Base / margen', 'Estado administrativo', 'Acción'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{alerts.map(a => <tr key={`${a.provider}:${a.key}`}><th scope="row">{PROVIDER_LABELS[a.provider]}</th><td>{monthLabel(a.month)}</td><td>{contracts.find(c => a.contractCode ? c.contractCode === a.contractCode : a.clientCode ? c.clientCode === a.clientCode : false)?.clientName ?? a.clientCode ?? 'Sin cliente'}<span className="reconciliation-meta">{a.contractCode ?? (a.clientCode ? `Cliente ${a.clientCode}` : 'Sin contrato')}</span></td><td>{a.message}<span className="reconciliation-meta">{a.type}</span></td><td>{centsLabel(a.amountCents)}</td><td>{a.state === 'resolved' ? 'Resuelta administrativamente · problema económico conservado' : 'Abierta'}<span className="reconciliation-meta">v{a.version}{a.reason && ` · ${a.reason}`}</span></td><td><button className="btn" type="button" aria-label={`Revisar alerta ${a.key}`} disabled={busy || loading} onClick={() => { setEditor({ kind: 'alert', alert: a }); setReason(''); }}>{a.state === 'open' ? 'Resolver' : 'Reabrir'}</button></td></tr>)}{!alerts.length && <tr><td colSpan={7}>Sin alertas en esta lectura y filtros; no acredita margen completo.</td></tr>}</tbody></table>
      </Panel></div>
      <Panel title="Zoom / WestTelco · ventas y compras en los 12 meses" help="Casado según venta nativa y asignación vigente o política PR18 del servidor. La compra conserva su fecha y mes original visibles; el coste completo se coloca en el mes de venta vinculado, sin mensualizar. No duplica ventas nativas con sus espejos de contrato.">
        <table className="reconciliation-table" aria-label="Zoom ventas y compras doce meses"><thead><tr>{['Mes', 'Venta casada', 'Venta sin casar', 'Compra asignada a cliente', 'Estructura grupo LFGD', 'Sin importe', 'Estado'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{MONTHS.map(m => {
          const zoom = data.find(d => d.provider === 'ZOOM');
          const purchases = zoom?.lines.filter(l => l.month === m) ?? [];
          const matched = purchases.filter(l => !l.nonAdditive && allocationStatus(l) === 'CLIENT_ASSIGNED');
          const saleIds = new Set(matched.map(l => l.sale?.id).filter(Boolean));
          const codes = new Set(matched.map(l => l.assignment?.target.kind === 'contract' ? l.assignment.target.contractCode : ''));
          const sales = zoom?.nativeSales !== undefined ? zoom.nativeSales.filter(s => s.month === m).map(s => ({ amountCents: s.amountCents, matched: saleIds.has(s.id) })) : (zoom?.contracts.filter(c => /zoom|west(?:elco|telco)/i.test(`${c.product} ${c.provider ?? ''}`)) ?? []).flatMap(c => c.sales.filter(s => s.month === m).map(s => ({ amountCents: s.amountCents, matched: codes.has(c.contractCode) })));
          return <tr key={m}><th scope="row">{monthLabel(m)}</th><td>{zoom ? centsLabel(sumCents(sales.filter(s => s.matched).map(s => s.amountCents))) : 'Pendiente'}</td><td>{zoom ? centsLabel(sumCents(sales.filter(s => !s.matched).map(s => s.amountCents))) : 'Pendiente'}</td><td>{zoom ? matched.length || purchases.length ? centsLabel(sumCents(matched.map(l => l.amountCents))) : 'Pendiente' : 'Pendiente'}</td><td>{zoom ? purchases.length ? centsLabel(sumCents(purchases.filter(l => !matched.includes(l)).map(l => l.amountCents))) : 'Pendiente' : 'Pendiente'}</td><td>{zoom ? purchases.filter(l => l.amountCents === null).length : '—'}</td><td>{!zoom ? 'Sin lectura' : purchases.length ? 'Compra observada; cobertura no certificada' : 'Sin factura observada · coste pendiente'}</td></tr>;
        })}</tbody></table>
      </Panel>
      <Panel title="Datos101 / Cloud101 · clientes y Estructura grupo LFGD"><p>El producto contractual se mantiene como <strong>Red propia</strong> cuando así figura en el catálogo. Una asignación manual no lo convierte en Cloud101. El coste observado de Datos101 es evidencia de componente, no el coste completo de Red propia.</p><p>Componentes observados: {data.find(d => d.provider === 'CLOUD_101') ? centsLabel(data.find(d => d.provider === 'CLOUD_101')!.totals.observedCents) : 'Pendiente'} · asignados a clientes: {data.find(d => d.provider === 'CLOUD_101') ? centsLabel(data.find(d => d.provider === 'CLOUD_101')!.totals.assignedCents) : 'Pendiente'} · estructura pendiente de asignar: {data.find(d => d.provider === 'CLOUD_101') ? centsLabel(data.find(d => d.provider === 'CLOUD_101')!.totals.structurePendingCents ?? data.find(d => d.provider === 'CLOUD_101')!.totals.residualCents) : 'Pendiente'}. Las líneas sin cliente quedan en Estructura grupo LFGD, sin reparto a clientes ni productos. Otros componentes de red no se infieren aquí.</p></Panel>
      <Panel title="Google Workspace · facturas observadas y pendientes"><ul className="reconciliation-coverage">{(data.find(d => d.provider === 'GOOGLE_WORKSPACE')?.googleCoverage ?? []).map(c => <li key={c.month}><strong>{monthLabel(c.month)}</strong> · {c.state === 'missing' ? 'Falta factura · coste pendiente' : 'Factura observada'} · {c.explanation}{c.invoiceIds.length > 0 && ` · ${c.invoiceIds.join(', ')}`}</li>)}</ul>{!data.find(d => d.provider === 'GOOGLE_WORKSPACE') && <p>Sin lectura de cobertura Google.</p>}
        {canWrite && <form aria-label="Carga de factura Google" onSubmit={e => { e.preventDefault(); if (preview && confirmed) void save({ ...base('GOOGLE_WORKSPACE', 0, null, googleReason), action: 'manual_google', ...preview, confirmed: true }); }}>
          <fieldset disabled={disabled}><legend>Cargar factura Google · solo Víctor</legend><p>Registra metadatos y líneas de base exacta sin IVA. No sube PDF ni altera factura recibida. JSON: invoiceNumber, invoiceDate, amount, documentReference, lines (importes como texto). CSV: description;amount;reference;domain; completa los metadatos aquí. La importación es local hasta confirmar y guardar.</p>
            <label>Importar JSON / CSV<input aria-label="Importar factura Google JSON o CSV" type="file" accept=".json,.csv,application/json,text/csv" onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <div className="reconciliation-fields">{([['invoiceNumber', 'Número factura'], ['invoiceDate', 'Fecha factura'], ['amount', 'Base factura sin IVA'], ['documentReference', 'Referencia documental']] as const).map(([key, label]) => <label key={key}>{label}<input aria-label={label} type={key === 'invoiceDate' ? 'date' : 'text'} inputMode={key === 'amount' ? 'decimal' : undefined} required value={google[key]} onChange={e => updateGoogle({ ...google, [key]: e.target.value })} /></label>)}</div>
            {google.lines.map((line, i) => <fieldset key={i}><legend>Línea {i + 1}</legend><div className="reconciliation-fields">{([['description', 'Descripción'], ['amount', 'Base sin IVA'], ['reference', 'Referencia'], ['domain', 'Dominio']] as const).map(([key, label]) => <label key={key}>{label}<input aria-label={`${label} Google línea ${i + 1}`} required={key === 'description' || key === 'amount'} value={line[key] ?? ''} onChange={e => updateGoogle({ ...google, lines: google.lines.map((v, n) => n === i ? { ...v, [key]: e.target.value || (key === 'reference' || key === 'domain' ? null : '') } : v) })} /></label>)}</div><button className="btn" type="button" disabled={google.lines.length === 1} onClick={() => updateGoogle({ ...google, lines: google.lines.filter((_, n) => n !== i) })}>Quitar línea {i + 1}</button></fieldset>)}
            <button className="btn" type="button" disabled={google.lines.length >= 200} onClick={() => updateGoogle({ ...google, lines: [...google.lines, { description: '', amount: '', reference: null, domain: null }] })}>Añadir línea Google</button>
            <label>Motivo de carga<textarea aria-label="Motivo de carga Google" required minLength={3} maxLength={1000} value={googleReason} onChange={e => { setGoogleReason(e.target.value); setPreview(null); setConfirmed(false); }} /></label>
            <button className="btn" type="button" onClick={prepareGoogle}>Revisar contenido antes de guardar</button>
            {preview && <div className="note" aria-label="Confirmación de contenido Google"><h3>Contenido que se guardará</h3><p>{preview.invoiceNumber} · {preview.invoiceDate} · {centsLabel(decimalCents(preview.amount).toString())} sin IVA · {preview.documentReference}</p><ul>{preview.lines.map((l, i) => <li key={i}>{l.description} · {centsLabel(decimalCents(l.amount).toString())} · {l.reference ?? 'sin referencia'} · {l.domain ?? 'sin dominio'}</li>)}</ul><p>Motivo: {googleReason}</p><label><input aria-label="Confirmo contenido factura Google" type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Confirmo los metadatos, las líneas y la suma exacta sin IVA.</label><button className="btn primary" type="submit" disabled={!confirmed}>Guardar factura Google confirmada</button></div>}
          </fieldset>
        </form>}
      </Panel>
      <Panel title={editor ? 'Historial de la decisión seleccionada' : 'Historial · versiones, actor y fecha del servidor'} help="Registro administrativo separado de las cifras económicas. No expone payloads ni costes personales."><table className="reconciliation-table" aria-label="Historial versionado de conciliación"><thead><tr>{['Tipo', 'Clave', 'Versión', 'Actor servidor', 'Fecha servidor', 'Motivo', 'Huella'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{history.slice(0, 100).map(h => <tr key={h.id}><th scope="row">{h.kind}</th><td>{h.key}</td><td>v{h.version}</td><td>{h.actorId}</td><td><time dateTime={h.createdAt}>{h.createdAt}</time></td><td>{h.reason}</td><td><details><summary>Ver huella</summary><code>{h.hash}</code></details></td></tr>)}{!history.length && <tr><td colSpan={7}>Sin versiones en esta lectura.</td></tr>}</tbody></table>{history.length > 100 && <p>Se muestran las 100 versiones más recientes de esta lectura.</p>}</Panel>
      {data.flatMap(d => d.notes.map((note, i) => <p className="small" key={`${d.provider}-${i}`}>{PROVIDER_LABELS[d.provider]}: {note}</p>))}
    </div></Wrap>
  </div></IoShell>;
}
