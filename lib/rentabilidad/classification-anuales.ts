/** Item 7 only. Pure, non-additive metadata; never an engine input or a financial projector.
 * Latest Sheetgo business declaration supersedes the earlier 414.04/472.42 stop.
 * Source observations retain their original identity/date/currency and are not new documents.
 */
export type AnnualContractCode = '4922' | '2975' | '5225' | '4066' | '4067';
export type AnnualClassificationScope = 'annual_registry_non_additive' | 'out_of_scope';
export type AnnualProduct = 'Dacast' | 'Sheetgo' | 'Panda AntiRansomware' | 'Wildix Borges';
export type AnnualCurrency = 'EUR' | 'USD' | null;
export interface AnnualDeclaredAmount {
  readonly amountCents: number;
  readonly currency: 'EUR';
  readonly state: 'ACCEPTED_DECLARATION' | 'CONFIRMED_DECLARATION';
  readonly nativeInvoiceCertified: false;
}
export interface AnnualDeclaredWindow {
  readonly start: string;
  readonly end: string;
  readonly boundary: 'DECLARED_DATES_NO_DEVENGO';
}
export interface AnnualDocumentDeclaration {
  readonly number: string;
  readonly date: string | null;
  readonly purchaseMonth: string | null;
  readonly originalAmountCents: number | null;
  readonly originalCurrency: AnnualCurrency;
  readonly listAmountCents: number | null;
  readonly distributionDiscountPercent: number | null;
  readonly precisionPolicy: 'PRESERVE_ORIGINAL_DOCUMENT_NO_RECALCULATION';
  readonly provenance: 'ACCEPTED_BUSINESS_DECLARATION';
}
export interface AnnualNativeDocumentObservation {
  readonly documentId: string;
  readonly number: string;
  readonly date: string;
  readonly originalAmountCents: number;
  readonly originalCurrency: AnnualCurrency;
  readonly state: string;
  readonly financialTreatment: 'EXCLUDED_NOT_PAID' | 'PRESERVE_NATIVE_DOCUMENT';
  readonly provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE';
}
export interface AnnualExactPurchaseReference {
  readonly sourceKey: string;
  readonly documentId: string;
  readonly lineIndex: number;
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  readonly originalAmountCents: number;
  readonly originalCurrency: AnnualCurrency;
  readonly state: string;
  readonly currentPlacement: 'GROUP_STRUCTURE' | 'LEGACY_PRODUCT_ESTIMATE';
  readonly consumption: 'PARENT_EXACT_NATIVE_SOURCE_ONCE_ONLY';
  readonly provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE';
}
export interface AnnualBankDeclaration {
  readonly operationDate: string;
  readonly merchant: string;
  readonly bank: string;
  readonly cardLast4: string;
  readonly amountCents: number;
  readonly vat: 'NO_VAT_DECLARED';
  readonly provenance: 'ACCEPTED_BANK_DECLARATION';
  readonly matchCreated: false;
}
export interface AnnualRegistryRecord {
  readonly id: string;
  readonly contractCode: AnnualContractCode;
  readonly declarationYear: 2026;
  readonly customer: 'Borges' | 'Castillo';
  readonly product: AnnualProduct;
  readonly nativeProduct: 'Dacast' | 'Sheetgo' | 'Acens' | 'Wildix Borges';
  readonly nativeDescription: string | null;
  readonly annualCost: AnnualDeclaredAmount | null;
  readonly annualSale: AnnualDeclaredAmount | null;
  readonly quantity: number | null;
  readonly amountsAreTotals: true;
  readonly window: AnnualDeclaredWindow | null;
  readonly documentDeclaration: AnnualDocumentDeclaration | null;
  readonly nativeDocumentObservations: readonly AnnualNativeDocumentObservation[];
  readonly bankDeclarations: readonly AnnualBankDeclaration[];
  readonly exactPurchaseReference: AnnualExactPurchaseReference | null;
  readonly excludedDocumentNumbers: readonly string[];
  readonly labels: readonly string[];
  readonly reason: string;
}
export interface ClassificationAnualesPolicy {
  readonly version: 'CLASSIFICATION_ANUALES_7_20261216_V1';
  readonly itemId: 7;
  readonly scope: 'annual_registry_non_additive';
  readonly defaultRuntimeMonth: '2026-11';
  readonly records: readonly AnnualRegistryRecord[];
  readonly ownDomains: readonly string[];
  readonly workerDomain: 'joelbenet.com';
  readonly controls: {
    readonly additive: false;
    readonly noMonthlySpread: true;
    readonly preserveBilledIncome: true;
    readonly noDocumentOverwrite: true;
    readonly noBankMatch: true;
    readonly noFxInference: true;
    readonly noQuantityMultiplication: true;
    readonly noGlobalProductAlias: true;
    readonly noFinancialMutation: true;
    readonly financialEvidence: false;
  };
}

function immutable<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(immutable);
    Object.freeze(value);
  }
  return value;
}
function declared(amountCents: number, confirmed = false): AnnualDeclaredAmount {
  return { amountCents, currency: 'EUR', state: confirmed ? 'CONFIRMED_DECLARATION' : 'ACCEPTED_DECLARATION', nativeInvoiceCertified: false };
}
function documentDeclaration(number: string, purchaseMonth: string, extra: Partial<AnnualDocumentDeclaration> = {}): AnnualDocumentDeclaration {
  return {
    number, date: null, purchaseMonth, originalAmountCents: null, originalCurrency: null,
    listAmountCents: null, distributionDiscountPercent: null,
    precisionPolicy: 'PRESERVE_ORIGINAL_DOCUMENT_NO_RECALCULATION',
    provenance: 'ACCEPTED_BUSINESS_DECLARATION', ...extra,
  };
}
const recordDefaults = {
  declarationYear: 2026 as const, annualSale: null, quantity: null, amountsAreTotals: true as const,
  nativeDescription: null, window: null, documentDeclaration: null,
  nativeDocumentObservations: [], bankDeclarations: [], exactPurchaseReference: null,
  excludedDocumentNumbers: [],
};

export const CLASSIFICATION_ANUALES_POLICY: ClassificationAnualesPolicy = immutable({
  version: 'CLASSIFICATION_ANUALES_7_20261216_V1', itemId: 7,
  scope: 'annual_registry_non_additive', defaultRuntimeMonth: '2026-11',
  records: [
    {
      ...recordDefaults, id: 'annual:7:4922:2026', contractCode: '4922', customer: 'Borges',
      product: 'Dacast', nativeProduct: 'Dacast', annualCost: declared(183458, true),
      window: { start: '2026-10-26', end: '2027-10-26', boundary: 'DECLARED_DATES_NO_DEVENGO' },
      documentDeclaration: documentDeclaration('231328', '2026-10', { date: '2026-10-26', originalAmountCents: 198000, originalCurrency: 'USD' }),
      nativeDocumentObservations: [{
        documentId: 'f1f5324b-5624-469c-8b44-bcc6567766a1', number: '231001', date: '2026-10-08',
        originalAmountCents: 198000, originalCurrency: null, state: 'PENDIENTE',
        financialTreatment: 'EXCLUDED_NOT_PAID', provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE',
      }],
      excludedDocumentNumbers: ['231001'], labels: ['anual', 'coste confirmado', 'no aditivo'],
      reason: 'Coste anual confirmado de 1834,58 EUR; referencia 231328 separada. 231001 no pagada queda excluida de imputación; conservarla como documento nativo. La proyección Dacast existente no se suma otra vez; no se declara una venta nueva.',
    },
    {
      ...recordDefaults, id: 'annual:7:2975:2026', contractCode: '2975', customer: 'Castillo',
      product: 'Sheetgo', nativeProduct: 'Sheetgo', nativeDescription: 'BUSINESS PLAN 1550 TRANSFERS',
      annualCost: declared(41404), annualSale: declared(90890),
      documentDeclaration: documentDeclaration('72299D68-0006', '2026-07', {
        originalAmountCents: 47242, originalCurrency: 'USD', listAmountCents: 94485, distributionDiscountPercent: 50,
      }),
      nativeDocumentObservations: [{
        documentId: '6580952b-c711-48f4-adc3-bf2886850207', number: '72299D68-0006', date: '2026-07-13',
        originalAmountCents: 47242, originalCurrency: null, state: 'PENDIENTE_REVISION',
        financialTreatment: 'PRESERVE_NATIVE_DOCUMENT', provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE',
      }],
      bankDeclarations: [{
        operationDate: '2026-07-09', merchant: 'SHEETGO.COM', bank: 'Caixa Guissona', cardLast4: '4108',
        amountCents: 41404, vat: 'NO_VAT_DECLARED', provenance: 'ACCEPTED_BANK_DECLARATION', matchCreated: false,
      }],
      exactPurchaseReference: {
        sourceKey: 'factura:6580952b-c711-48f4-adc3-bf2886850207:linea:0',
        documentId: '6580952b-c711-48f4-adc3-bf2886850207', lineIndex: 0,
        invoiceNumber: '72299D68-0006', invoiceDate: '2026-07-13', originalAmountCents: 47242,
        originalCurrency: null, state: 'ESTIMADO', currentPlacement: 'LEGACY_PRODUCT_ESTIMATE',
        consumption: 'PARENT_EXACT_NATIVE_SOURCE_ONCE_ONLY', provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE',
      },
      labels: ['anual', 'declaración comercial aceptada', 'sin IVA declarado', 'no aditivo'],
      reason: 'Venta 908,90 EUR y coste 414,04 EUR aceptados. Original 472,42 USD, lista 944,85 USD y descuento de distribución 50%; preservar el redondeo del documento sin recalcular. Factura nativa del 13/07 y banco declarado del 09/07 separados; sin FX, cambio de fecha ni conciliación. Compra de julio no fija mes de venta. Conservar descripción nativa 1550 y compra 1500 transfers.',
    },
    {
      ...recordDefaults, id: 'annual:7:5225:2026', contractCode: '5225', customer: 'Castillo',
      product: 'Panda AntiRansomware', nativeProduct: 'Acens', nativeDescription: 'PANDA ADAPTATIVE DEFENSE 360 ANUAL',
      annualCost: declared(100464), annualSale: declared(125580), quantity: 28,
      window: { start: '2026-07-21', end: '2027-07-20', boundary: 'DECLARED_DATES_NO_DEVENGO' },
      documentDeclaration: documentDeclaration('TSOLAUTO/1942200', '2026-07'),
      exactPurchaseReference: {
        sourceKey: 'factura:26284fff-b453-49ff-956b-2f6bb29f62e1:linea:0',
        documentId: '26284fff-b453-49ff-956b-2f6bb29f62e1', lineIndex: 0,
        invoiceNumber: 'TSOLAUTO/1942200', invoiceDate: '2026-07-21', originalAmountCents: 100464,
        originalCurrency: 'EUR', state: 'PENDIENTE', currentPlacement: 'GROUP_STRUCTURE',
        consumption: 'PARENT_EXACT_NATIVE_SOURCE_ONCE_ONLY', provenance: 'AUDITED_OUTPUT_ONLY_REFERENCE',
      },
      labels: ['anual', '28 licencias', 'no aditivo'],
      reason: '1004,64 EUR de coste y 1255,80 EUR de venta son totales anuales para 28 licencias, sin multiplicarlos. La compra exacta ya está pendiente en estructura: el parent debe consumir esa representación una vez antes de cualquier sustitución financiera. Acens y los nombres nativos se preservan; sin alias global.',
    },
    ...(['4066', '4067'] as const).map((contractCode): AnnualRegistryRecord => ({
      ...recordDefaults, id: `annual:7:${contractCode}:2026`, contractCode, customer: 'Borges',
      product: 'Wildix Borges', nativeProduct: 'Wildix Borges', annualCost: null,
      labels: ['anual', 'coste anual desconocido', 'conservar ingreso facturado', 'no aditivo'],
      reason: 'Coste anual y atribución desconocidos. Las porciones estimadas de noviembre 354,07 EUR no son un total anual: no multiplicar por doce ni repartir por ingresos entre 4066/4067. Preservar billedIncome y sus facturas existentes.',
    })),
  ],
  ownDomains: ['internetoperadores.com', 'internetoperadores.es', 'vola.global', 'excomcloud.es', 'traspas.com', 'traspas.es', 'traspas.cat'],
  workerDomain: 'joelbenet.com',
  controls: {
    additive: false, noMonthlySpread: true, preserveBilledIncome: true, noDocumentOverwrite: true,
    noBankMatch: true, noFxInference: true, noQuantityMultiplication: true, noGlobalProductAlias: true,
    noFinancialMutation: true, financialEvidence: false,
  },
});

export interface AnnualClassificationInput { readonly contractCode: string; readonly month: string }
export interface AnnualClassificationResolution {
  readonly scope: AnnualClassificationScope;
  readonly eligible: boolean;
  readonly targetProduct?: AnnualProduct;
  readonly excludedComponents: readonly string[];
  readonly labels: readonly string[];
  readonly reason: string;
  readonly record: AnnualRegistryRecord | null;
  readonly activation: 'AUTHORIZED_RUNTIME_MONTH' | 'EXPLICIT_ANNUAL_WINDOW' | 'NONE';
}
function validMonth(month: string): boolean {
  return month.length === 7 && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && Number(month.slice(0, 4)) >= 1;
}
function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}
/** Classification only. excludedComponents deliberately stays empty: metadata must not erase costs. */
export function resolveClassificationAnuales(input: AnnualClassificationInput): AnnualClassificationResolution {
  const record = CLASSIFICATION_ANUALES_POLICY.records.find(r => r.contractCode === input.contractCode);
  const inactive = (reason: string): AnnualClassificationResolution => immutable({
    scope: 'out_of_scope', eligible: false, excludedComponents: [], labels: [], reason, record: null, activation: 'NONE',
  });
  if (!validMonth(input.month)) return inactive('Mes inválido; se requiere YYYY-MM.');
  if (!record) return inactive('Código de contrato fuera de la allowlist exacta del punto 7.');
  const inWindow = record.window !== null && input.month >= record.window.start.slice(0, 7) && input.month <= record.window.end.slice(0, 7);
  if (input.month !== CLASSIFICATION_ANUALES_POLICY.defaultRuntimeMonth && !inWindow) {
    return inactive('Sin autorización runtime para este mes ni ventana anual explícita aplicable; no activar retroactivamente.');
  }
  return immutable({
    scope: 'annual_registry_non_additive', eligible: true, targetProduct: record.product,
    excludedComponents: [], labels: [...record.labels], reason: record.reason, record,
    activation: input.month === CLASSIFICATION_ANUALES_POLICY.defaultRuntimeMonth ? 'AUTHORIZED_RUNTIME_MONTH' : 'EXPLICIT_ANNUAL_WINDOW',
  });
}

export interface AnnualYearView {
  readonly version: ClassificationAnualesPolicy['version'];
  readonly scope: 'annual_registry_non_additive';
  readonly year: number;
  readonly records: readonly AnnualRegistryRecord[];
  /** Window-only references have no amounts; extending into 2027 never renews a 2026 declaration. */
  readonly activeWindows: readonly { readonly recordId: string; readonly contractCode: AnnualContractCode; readonly window: AnnualDeclaredWindow }[];
  readonly controls: ClassificationAnualesPolicy['controls'];
}
/** Each declaration appears once, in its declaration year, independently of monthly DTOs. No sums. */
export function buildAnnualYearView(input: { readonly year: number }): AnnualYearView {
  if (!Number.isInteger(input.year) || input.year < 1 || input.year > 9999) throw new Error('CLASSIFICATION_ANUALES_YEAR_INVALID');
  return immutable({
    version: CLASSIFICATION_ANUALES_POLICY.version, scope: 'annual_registry_non_additive', year: input.year,
    records: CLASSIFICATION_ANUALES_POLICY.records.filter(r => r.declarationYear === input.year),
    activeWindows: CLASSIFICATION_ANUALES_POLICY.records.filter(r => r.window !== null && Number(r.window.start.slice(0, 4)) <= input.year && Number(r.window.end.slice(0, 4)) >= input.year)
      .map(r => ({ recordId: r.id, contractCode: r.contractCode, window: r.window! })),
    controls: CLASSIFICATION_ANUALES_POLICY.controls,
  });
}

export interface NominaliaPurchaseLineEvidence {
  readonly sourceKey: string;
  readonly documentId: string;
  readonly lineIndex: number;
  readonly sourceHash: string;
  readonly invoiceNumber: string;
  readonly invoiceDate: string;
  readonly amountCents: number;
  readonly currency: Exclude<AnnualCurrency, null>;
  readonly state: string;
}
export interface NominaliaPurchaseClassificationInput {
  readonly recordKind: 'PURCHASE_LINE' | 'ISP_CONTRACT';
  readonly provider: string;
  readonly domains: readonly string[];
  readonly purchaseLine?: NominaliaPurchaseLineEvidence | null;
}
export interface NominaliaPurchaseClassification {
  readonly authorizedDomain: string | null;
  readonly scope: 'group_structure' | 'worker_account' | 'out_of_scope';
  readonly labels: readonly string[];
  readonly reason: string;
  readonly status: 'CLASSIFIED_PURCHASE_REFERENCE' | 'PENDING_EXACT_PURCHASE_LINE' | 'NOT_PURCHASE_LINE' | 'NOT_AUTHORIZED' | 'AMBIGUOUS_DOMAINS';
  readonly purchaseReference: NominaliaPurchaseLineEvidence | null;
  readonly noFinancialMutation: true;
  readonly preserveBilledIncome: true;
}
function normalizedDomain(domain: string): string { return domain.trim().toLowerCase().replace(/\.$/, ''); }
function completePurchaseLine(line: NominaliaPurchaseLineEvidence | null | undefined): line is NominaliaPurchaseLineEvidence {
  return !!line && typeof line.documentId === 'string' && /^[^:\s]+$/.test(line.documentId)
    && Number.isSafeInteger(line.lineIndex) && line.lineIndex >= 0
    && line.sourceKey === `factura:${line.documentId}:linea:${line.lineIndex}`
    && typeof line.sourceHash === 'string' && line.sourceHash.length === 64 && /^[a-f0-9]{64}$/.test(line.sourceHash)
    && typeof line.invoiceNumber === 'string' && line.invoiceNumber.trim().length > 0
    && typeof line.invoiceDate === 'string' && validDate(line.invoiceDate)
    && Number.isSafeInteger(line.amountCents) && (line.currency === 'EUR' || line.currency === 'USD')
    && typeof line.state === 'string' && line.state.trim().length > 0;
}
/** Exact domains on Nominalia PURCHASE lines only; no contract/description/provider-wide alias. */
export function classifyNominaliaPurchaseLine(input: NominaliaPurchaseClassificationInput): NominaliaPurchaseClassification {
  const reject = (status: NominaliaPurchaseClassification['status'], reason: string): NominaliaPurchaseClassification => immutable({
    authorizedDomain: null, scope: 'out_of_scope', labels: [], reason, status, purchaseReference: null,
    noFinancialMutation: true, preserveBilledIncome: true,
  });
  if (input.recordKind !== 'PURCHASE_LINE') return reject('NOT_PURCHASE_LINE', 'La autorización se refiere a compras Nominalia, nunca al contrato ISP 5111 ni a contratos por descripción.');
  if (input.provider.trim().toLowerCase() !== 'nominalia') return reject('NOT_AUTHORIZED', 'Proveedor fuera del alcance exacto Nominalia.');
  if (input.domains.length !== 1) return reject('AMBIGUOUS_DOMAINS', 'Se requiere un único dominio exacto por línea; no dividir importes multidominio.');
  const domain = normalizedDomain(input.domains[0]);
  const own = CLASSIFICATION_ANUALES_POLICY.ownDomains.includes(domain);
  const worker = domain === CLASSIFICATION_ANUALES_POLICY.workerDomain;
  if (!own && !worker) return reject('NOT_AUTHORIZED', 'Dominio fuera de la allowlist; sin wildcard, subdominios ni coincidencias de texto.');
  const complete = completePurchaseLine(input.purchaseLine);
  return immutable({
    authorizedDomain: domain, scope: worker ? 'worker_account' : 'group_structure',
    labels: worker ? ['estructura', 'a cuenta Joel'] : ['estructura grupo'],
    reason: complete ? 'Referencia de compra exacta conservada; el parent integra su consumo único sin crear contratos ni alterar facturas/ingresos.' : 'Destino autorizado conocido; faltan campos de la compra nativa exacta. No crear compra, importe, factura, fecha ni asignación.',
    status: complete ? 'CLASSIFIED_PURCHASE_REFERENCE' : 'PENDING_EXACT_PURCHASE_LINE',
    purchaseReference: complete ? { ...input.purchaseLine! } : null,
    noFinancialMutation: true, preserveBilledIncome: true,
  });
}
