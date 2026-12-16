/**
 * Item 3: ajuste analítico autorizado para Hotel Mont Romies / TRENCALOS.
 * Registro y decisión puros: no modifica contratos, importes ni fuentes.
 * El código ISP exacto es la identidad; cliente y tarifa son contexto, no aliases.
 */
export type Classification5022Component = 'COGENT' | 'RIPE' | 'TEMPLUS' | 'XOC';
export type Classification5022Scope = 'STAGING_ONLY_NO_PUBLICATION';
export type Classification5022Status =
  | 'APPLY'
  | 'NO_MATCH'
  | 'INVALID_MONTH'
  | 'OUTSIDE_AUTHORIZED_MONTH';

export interface Classification5022Policy {
  readonly itemId: 3;
  readonly ruleId: 'CLASSIFICATION_5022_V1';
  readonly authorizationRef: 'CLASSIFICATION_AUTHORIZED_20261216_ITEM_3';
  readonly scope: Classification5022Scope;
  readonly contractCodes: readonly ['5022'];
  readonly authorizedMonths: readonly ['2026-11'];
  readonly client: 'Hotel Mont Romies';
  readonly tariff: 'TRENCALOS';
  readonly identityBasis: 'EXACT_ISP_CONTRACT_CODE';
  readonly adjustmentKind: 'BETWEEN_ANALYTIC_PRODUCTS';
  readonly targetProduct: 'Telefónica';
  readonly excludedComponents: readonly Classification5022Component[];
  readonly labels: readonly string[];
  readonly documentarySources: 'PRESERVE_ORIGINAL';
  readonly knownCost: 'KEEP_SEPARATE_UNTIL_EXACT_SOURCE_CONSUMPTION';
  readonly telefonicaCost: 'DO_NOT_INFER_OR_SYNTHESIZE';
  readonly mutateISP: false;
  readonly mutateIdentity: false;
  readonly mutateContractedIncome: false;
  readonly globalTariffAlias: false;
  readonly annualWindow: null;
}

/** No import financiero ni precios: esta política no acredita coste o cobertura. */
export const POLICY_5022: Classification5022Policy = Object.freeze({
  itemId: 3,
  ruleId: 'CLASSIFICATION_5022_V1',
  authorizationRef: 'CLASSIFICATION_AUTHORIZED_20261216_ITEM_3',
  scope: 'STAGING_ONLY_NO_PUBLICATION',
  contractCodes: Object.freeze(['5022'] as const),
  authorizedMonths: Object.freeze(['2026-11'] as const),
  client: 'Hotel Mont Romies',
  tariff: 'TRENCALOS',
  identityBasis: 'EXACT_ISP_CONTRACT_CODE',
  adjustmentKind: 'BETWEEN_ANALYTIC_PRODUCTS',
  targetProduct: 'Telefónica',
  excludedComponents: Object.freeze(['COGENT', 'RIPE', 'TEMPLUS', 'XOC'] as const),
  labels: Object.freeze([
    'RECLASIFICACION_ANALITICA_5022',
    'EXCLUIR_TODOS_COMPONENTES_RED',
    'COSTE_CONOCIDO_SEPARADO_HASTA_CONSUMO_EXACTO',
  ]),
  documentarySources: 'PRESERVE_ORIGINAL',
  knownCost: 'KEEP_SEPARATE_UNTIL_EXACT_SOURCE_CONSUMPTION',
  telefonicaCost: 'DO_NOT_INFER_OR_SYNTHESIZE',
  mutateISP: false,
  mutateIdentity: false,
  mutateContractedIncome: false,
  globalTariffAlias: false,
  annualWindow: null,
});

export interface Classification5022Input {
  readonly contractCode: string;
  readonly month: string;
}

interface Classification5022DecisionBase {
  readonly ruleId: Classification5022Policy['ruleId'];
  readonly scope: Classification5022Scope;
  readonly excludedComponents: readonly Classification5022Component[];
  readonly labels: readonly string[];
  readonly reason: string;
}

export type Classification5022Decision = Classification5022DecisionBase & (
  | { readonly status: 'APPLY'; readonly targetProduct: 'Telefónica' }
  | {
    readonly status: Exclude<Classification5022Status, 'APPLY'>;
    readonly targetProduct?: never;
  }
);

const EMPTY_COMPONENTS: readonly Classification5022Component[] = Object.freeze([]);
const EMPTY_LABELS: readonly string[] = Object.freeze([]);

function validMonth(month: unknown): month is string {
  return typeof month === 'string'
    && month.length === 7
    && /^(?!0000)[0-9]{4}-(?:0[1-9]|1[0-2])$/.test(month);
}

function noChange(
  status: Exclude<Classification5022Status, 'APPLY'>,
  reason: string,
): Classification5022Decision {
  return Object.freeze({
    ruleId: POLICY_5022.ruleId,
    scope: POLICY_5022.scope,
    status,
    excludedComponents: EMPTY_COMPONENTS,
    labels: EMPTY_LABELS,
    reason,
  });
}

/**
 * No IO, reloj, normalización de IDs, alias por tarifa o proyección financiera.
 * No se extiende noviembre a otros meses ni acepta una ventana anual implícita.
 * APPLY describe una instrucción para el consumidor, no un cambio ya realizado.
 * Excluir elegibilidad futura de red no borra sus fuentes históricas ni convierte
 * knownCost en coste nativo Telefónica. El consumidor debe resolver el consumo
 * exacto y la cobertura sobre inputs nativos, nunca sobre un DTO runtime de salida.
 */
export function resolveClassification5022(
  input: Classification5022Input,
): Classification5022Decision {
  if (!validMonth(input?.month)) {
    return noChange('INVALID_MONTH', 'Mes inválido: se requiere YYYY-MM con año y mes válidos.');
  }
  if (input.contractCode !== POLICY_5022.contractCodes[0]) {
    return noChange('NO_MATCH', 'Código ISP fuera de la autorización exacta del ítem 3.');
  }
  if (input.month !== POLICY_5022.authorizedMonths[0]) {
    return noChange('OUTSIDE_AUTHORIZED_MONTH', 'Sólo noviembre de 2026; no hay ventana anual autorizada para 5022.');
  }
  return Object.freeze({
    ruleId: POLICY_5022.ruleId,
    scope: POLICY_5022.scope,
    status: 'APPLY',
    targetProduct: POLICY_5022.targetProduct,
    excludedComponents: POLICY_5022.excludedComponents,
    labels: POLICY_5022.labels,
    reason: 'Ajuste analítico exclusivo de 5022 a Telefónica y exclusión de todos los componentes de red. Conservar documentos y coste conocido separado hasta consumo exacto; sin alterar ISP, identidad o cuota ni inventar coste Telefónica.',
  });
}
