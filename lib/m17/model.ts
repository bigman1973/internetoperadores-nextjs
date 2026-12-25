import { z } from 'zod'
import { buildSafeReport, ReportError, type ReportDocument, type ReportSection, type ReportTable } from '../m11/report-model'

// M17 is a local deterministic rules model. No AI, network, storage or internal source reads.
export type SectorId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7' | 'S8' | 'S9' | 'S10'
export type ScenarioId = 'pru' | 'pro' | 'opt'
type ProfileId = 'ADM' | 'ATC' | 'CON' | 'COM' | 'MKT' | 'TEC' | 'GER'
type Automation = 'sin-ia' | 'con-ia' | 'mixta' | 'no-se'
const sectorSchema = z.enum(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'])
const bounded = (min: number, max: number) => z.number().finite().min(min).max(max)
const label = (max: number) => z.string().trim().min(1).max(max).refine(value => !/[\u0000-\u001f\u007f]/.test(value), 'No introduzcas caracteres de control.')
const unique = <T,>(values: T[]) => new Set(values).size === values.length
const informationSchema = z.array(z.enum(['Excel', 'Correo', 'Papel', 'Varios programas', 'Programas conectados'])).max(5).refine(unique, 'No repitas un origen de información.')
const programSchema = z.object({
  category: z.enum(['CRM', 'ERP', 'Facturación', 'Contabilidad', 'RR. HH.', 'Soporte', 'Otros']),
  name: label(120), users: bounded(1, 10000).int(), monthlyFee: bounded(0, 100000),
  usage: z.enum(['alto', 'medio', 'bajo']),
}).strict()
export const savingSchema = z.object({
  country: z.literal('ES'), sector: sectorSchema, employees: bounded(1, 250).int(),
  intensity: bounded(0.5, 1.5), suite: z.enum(['M365', 'GWS', 'none']), copilotPaid: z.boolean(),
  budgetYear1: bounded(0, 1000000).nullable(),
  timeDestinations: z.array(z.enum(['capacity', 'overtime', 'hiring', 'service', 'unknown'])).min(1).max(5).refine(unique, 'No repitas el destino de las horas.'),
  start: z.enum(['quarter', '3-6m', '6-12m', 'exploring']),
  processes: z.array(z.object({ taskId: bounded(0, 7).int(), hoursPerMonth: bounded(0, 10000), information: informationSchema, automation: z.enum(['sin-ia', 'con-ia', 'mixta', 'no-se']) }).strict()).max(8),
  programs: z.array(programSchema).max(20).optional(),
  advanced: z.object({
    implementation: z.enum(['ext', 'mixto', 'guiado']), hourlyValue: bounded(10, 150).nullable(),
    consultantRate: bounded(10, 300).nullable(), captureMax: bounded(0, 1).nullable(),
    paidOvertimeAnnual: bounded(0, 1000000).nullable(), avoidedHireAnnual: bounded(0, 1000000).nullable(),
  }).strict(),
}).strict().superRefine((input, ctx) => {
  if (!unique(input.processes.map(process => process.taskId))) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['processes'], message: 'Cada tarea debe aparecer una sola vez para no duplicar horas.' })
  const total = input.processes.reduce((sum, process) => sum + process.hoursPerMonth, 0)
  if (total > input.employees * 40 * 4.33 + 1e-8) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['processes'], message: 'La suma de horas mensuales supera la capacidad de la plantilla (personas × 40 horas/semana × 4,33). Revisa duplicados y no uses la semana pico como media.' })
  if (input.timeDestinations.includes('unknown') && input.timeDestinations.length > 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['timeDestinations'], message: 'Elige «no lo sé» solo o indica los destinos conocidos.' })
})
export type SavingsInput = z.infer<typeof savingSchema>
export const cyberSchema = z.object({ answers: z.array(z.enum(['si', 'parcial', 'no', 'no-se'])).length(15, 'Responde exactamente las 15 preguntas; «no sé» es una respuesta válida.') }).strict()
export type CyberInput = z.infer<typeof cyberSchema>
export const paidDiagnosticSchema = z.object({
  savings: savingSchema, maturity: z.array(bounded(0, 4).int().nullable()).length(18), blockers: z.array(z.boolean()).length(4),
  sectorAnswers: z.array(z.object({ id: label(20), answer: label(2000) }).strict()).max(12),
  billing: z.enum(['fixed', 'hourly', 'project', 'commission', 'mixed']), goal: label(1000),
  maxPaybackMonths: z.union([z.literal(6), z.literal(12), z.literal(18), z.literal(24), z.literal(36)]),
  dataTypes: z.array(z.enum(['public', 'customer', 'financial', 'health', 'minors', 'other-sensitive', 'unknown'])).min(1).max(7).refine(unique),
  humanReview: z.boolean(), aiPolicy: z.boolean(), ownerAssigned: z.boolean(), reversible: z.boolean(),
}).strict().superRefine((input, ctx) => {
  const validIds = new Set(PAID_SECTOR_QUESTIONS[input.savings.sector].map(question => question.id))
  if (!unique(input.sectorAnswers.map(answer => answer.id)) || input.sectorAnswers.some(answer => !validIds.has(answer.id))) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sectorAnswers'], message: 'Las respuestas sectoriales deben ser únicas y corresponder al sector elegido.' })
})
export type PaidDiagnosticInput = z.infer<typeof paidDiagnosticSchema>

export type TaskResult = { id: number; name: string; profile: string; hourlyCost: number; hoursWeekly: number; hoursMonthly: number; technicalRate: number; hoursFreedMonthly: number; hoursUsefulMonthly: number; timeValueMonthly: number; selected: boolean; initiativeId: string; automation: Automation; information: string[]; priority: 'alta' | 'media' | 'baja'; withoutAI: string; withAI: string }
export type InitiativeResult = { id: string; name: string; tool: string; phase: number; investmentYear1: number; valueCostRatio36: number; selected: boolean; recommended: boolean }
export type MaturityResult = { score: number; complete: boolean; band: string; dimensions: { id: string; name: string; score: number | null; answered: number; recommendation: string }[] }
export type SavingsScenario = {
  id: ScenarioId; name: string; investmentYear1: number; timeValueYear1: number; cashYear1: number; netYear1: number; net36: number;
  roi12: number | null; roi36: number | null; payback: number | null; paybackCash: number | null;
  hoursMonthly: number; hoursFreedMonthly: number; adoption: number; capture: number; cashShare: number;
  cascade: { label: string; value: number; type: 'base' | 'delta' }[];
  curve: { month: number; value: number; cost: number; net: number; cumulative: number; cash: number; cashCumulative: number }[];
  tasks: TaskResult[];
}
export type SavingsResult = {
  kind: 'ahorro'; annualConservative: number; annualLikely: number; softwareConservative: number; softwareLikely: number;
  hoursConservative: number; hoursLikely: number; timeValueConservative: number; timeValueLikely: number;
  candidates: string[]; steps: string[]; assumptions: string[]; score: number; summary: string;
  sector: { id: SectorId; name: string; cases: string[]; risk: string }; scenarios: Record<ScenarioId, SavingsScenario>;
  tasks: TaskResult[]; initiatives: InitiativeResult[]; selected: string[]; recommended: string[];
  belowThreshold: boolean; budgetKnown: boolean; missingData: string[]; pricesAsOf: '2026-11-25'; financialStatus: 'reference-simulation'; maturity: MaturityResult;
  usesTypicalProcesses: boolean;
}
export type SavingsRange = { conservative: number; likely: number }
export type SavingsQuickSummary = {
  repetitiveHoursMonthly: number;
  technicalHoursMonthly: SavingsRange;
  hoursMonthly: SavingsRange;
  reusableHoursMonthly: SavingsRange;
  hoursYear1: SavingsRange;
  averageHoursMonthlyYear1: SavingsRange;
  hoursMonth6: SavingsRange;
  hoursMonth12: SavingsRange;
  regimeFromMonth: SavingsRange;
  annualRegimeTimeValue: SavingsRange;
  annualTimeValue: SavingsRange;
  planHoursMonthly: SavingsRange;
  planAnnualTimeValue: SavingsRange;
  startingProcesses: { id: string; name: string }[];
  firstStep: string;
  usesTypicalProcesses: boolean;
}
export type CyberResult = { kind: 'ciberseguridad'; score: number; risk: 'bajo' | 'medio' | 'alto' | 'critico'; steps: string[]; assumptions: string[]; summary: string }
export type PaidDiagnosticResult = { kind: 'diagnostico'; score: number; summary: string; steps: string[]; assumptions: string[]; savings: SavingsResult; maturity: MaturityResult; phases: { phase: 1 | 2 | 3; title: string; actions: string[] }[]; risks: string[]; stopCriteria: string[]; missingData: string[]; status: 'borrador-sin-cobro' }
export type DiagnosticResult = SavingsResult | CyberResult | PaidDiagnosticResult

export function createSavingsInput(sector: SectorId = 'S2'): SavingsInput {
  return savingSchema.parse({ country: 'ES', sector, employees: 10, intensity: 1, suite: 'M365', copilotPaid: false, budgetYear1: null, timeDestinations: ['capacity'], start: 'exploring', processes: [], programs: [], advanced: { implementation: 'ext', hourlyValue: null, consultantRate: null, captureMax: null, paidOvertimeAnnual: null, avoidedHireAnnual: null } })
}

type ReferenceTask = { i: number; name: string; h: number; pct: number[]; prof: ProfileId; init: string; var: number; q: string; unit: string; vol: number; min: number }
type ReferenceInitiative = { id: string; type: string; tasks: number[]; name: string; tool: string; pkgH: number; trainH: number; maintH: number; fixUSD: number; perUserUSD: number; userShare: number; oneoffUSD: number; phase: number; stable: string }
type ReferenceSector = { name: string; short: string; risk: string; cases: string[]; tasks: ReferenceTask[]; inits: ReferenceInitiative[] }
type ReferenceModel = {
  global: { weeksMonth: number; changeMgmt: number; contingency: number; respH: number; govH: number; phaseStart: Record<string, number>; readinessDefault: number; readinessSlope: number; ratioRecommend: number; eurUsd: number; date: string; implModes: Record<string, { name: string; ext: number }>; internalSlow: number; suites: Record<string, { name: string; asisTool: string | null }> };
  scen: Record<ScenarioId, { name: string; pctIdx: number; adopt: number; capture: number; K: number; overrun: number; cash: number }>;
  country: { costH: Record<ProfileId, number>; consultLocal: number; fxUSD: number; hours: number };
  profiles: { id: string; name: string }[];
  sectors: Record<SectorId, ReferenceSector>;
  dimensions: { id: string; name: string; q: { id: string; q: string }[]; fix: string }[];
  blockers: string[];
  sectorQuestions: Partial<Record<SectorId, { q: string; type: string; use: string }[]>>;
}

// Supplied prototype snapshot, 25-11-2026. Historical reference, NOT verified current prices.
const ORIGINAL: ReferenceModel = {
  "global": {
    "weeksMonth": 4.33,
    "changeMgmt": 0.2,
    "contingency": 0.15,
    "respH": 6,
    "govH": 1,
    "phaseStart": {
      "1": 1,
      "2": 4,
      "3": 7
    },
    "readinessDefault": 50,
    "readinessSlope": 0.5,
    "ratioRecommend": 1.2,
    "eurUsd": 1.0963,
    "date": "25-11-2026",
    "implModes": {
      "ext": {
        "name": "Con apoyo externo",
        "ext": 1
      },
      "mixto": {
        "name": "Mixto (externo + equipo interno)",
        "ext": 0.5
      },
      "guiado": {
        "name": "Autoimplantación guiada",
        "ext": 0.25
      }
    },
    "internalSlow": 1.5,
    "suites": {
      "none": {
        "name": "Ninguna / otra",
        "asisTool": null
      },
      "M365": {
        "name": "Microsoft 365 Business",
        "asisTool": "Microsoft 365 Copilot Chat (incluido con licencia elegible de Microsoft 365, protección de datos empresariales) + plantillas IO"
      },
      "GWS": {
        "name": "Google Workspace",
        "asisTool": "Gemini incluido en Google Workspace Business Standard/Plus (14–22 USD ya pagados) + plantillas IO"
      }
    }
  },
  "scen": {
    "pru": {
      "name": "Prudente",
      "pctIdx": 0,
      "adopt": 0.35,
      "capture": 0.25,
      "K": 10,
      "overrun": 0.25,
      "cash": 0.05
    },
    "pro": {
      "name": "Probable",
      "pctIdx": 1,
      "adopt": 0.6,
      "capture": 0.5,
      "K": 6,
      "overrun": 0,
      "cash": 0.2
    },
    "opt": {
      "name": "Optimista",
      "pctIdx": 2,
      "adopt": 0.8,
      "capture": 0.7,
      "K": 4,
      "overrun": 0,
      "cash": 0.45
    }
  },
  "country": {
    "costH": {
      "ADM": 19.221818,
      "ATC": 17.62,
      "CON": 22.425455,
      "COM": 24.922121,
      "MKT": 23.226364,
      "TEC": 22.824242,
      "GER": 40.045455
    },
    "consultLocal": 60,
    "fxUSD": 0.9121590805436468,
    "hours": 1650
  },
  "profiles": [
    {
      "id": "ADM",
      "name": "Administrativo/a"
    },
    {
      "id": "ATC",
      "name": "Atención al cliente / recepción"
    },
    {
      "id": "CON",
      "name": "Contable / técnico administrativo-financiero"
    },
    {
      "id": "COM",
      "name": "Comercial / gestor de cuentas"
    },
    {
      "id": "MKT",
      "name": "Marketing / contenidos"
    },
    {
      "id": "TEC",
      "name": "Técnico / profesional especializado"
    },
    {
      "id": "GER",
      "name": "Gerente / dirección"
    }
  ],
  "sectors": {
    "S2": {
      "name": "Asesorías y despachos (fiscal, laboral, contable, jurídico)",
      "short": "Asesorías y despachos",
      "risk": "Secreto profesional y datos fiscales: cuentas empresariales sin entrenamiento, minimización y revisión humana de todo lo que se presenta.",
      "cases": [
        "Hutchinson & Company (Calgary, Canadá) con Dext: 42.000 $/año declarados al evitar un puesto de captura (proveedor; divisa no aclarada)",
        "Rupp Pfalzgraf (EE. UU.) con Lexis+ AI: +10 % de asuntos por abogado (proveedor)",
        "Ensayo Choi, Monahan y Schwarcz (2024): más velocidad en tareas jurídicas, calidad no uniforme"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Captura de facturas, tickets y justificantes con propuesta de codificación",
          "h": 50,
          "pct": [
            0.2,
            0.4,
            0.6
          ],
          "prof": "CON",
          "init": "C",
          "var": 0.4,
          "q": "¿Cuántas facturas, tickets y justificantes se procesan por semana?",
          "unit": "documentos/sem",
          "vol": 1000,
          "min": 3
        },
        {
          "i": 1,
          "name": "Extractos bancarios, conciliación y detección de documentos faltantes",
          "h": 20,
          "pct": [
            0.05,
            0.2,
            0.35
          ],
          "prof": "CON",
          "init": "C",
          "var": 0.64,
          "q": "¿Cuántos movimientos o excepciones de conciliación se revisan por semana?",
          "unit": "movimientos/sem",
          "vol": 400,
          "min": 3
        },
        {
          "i": 2,
          "name": "Clasificar correo y pedir información pendiente a clientes",
          "h": 15,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos correos o solicitudes de documentación se gestionan por semana?",
          "unit": "mensajes/sem",
          "vol": 300,
          "min": 3
        },
        {
          "i": 3,
          "name": "Resúmenes de reuniones y listas de obligaciones",
          "h": 12,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ADM",
          "init": "B",
          "var": 0,
          "q": "¿Cuántas reuniones o llamadas con cliente necesitan resumen por semana?",
          "unit": "reuniones/sem",
          "vol": 24,
          "min": 30
        },
        {
          "i": 4,
          "name": "Primer borrador de informes fiscales/laborales y comunicaciones",
          "h": 30,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "CON",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos informes o comunicaciones explicativas se redactan por semana?",
          "unit": "borradores/sem",
          "vol": 60,
          "min": 30
        },
        {
          "i": 5,
          "name": "Revisión y comparación de contratos",
          "h": 20,
          "pct": [
            0.05,
            0.2,
            0.35
          ],
          "prof": "CON",
          "init": "D",
          "var": 0,
          "q": "¿Cuántos contratos se revisan o comparan por semana?",
          "unit": "contratos/sem",
          "vol": 10,
          "min": 120
        },
        {
          "i": 6,
          "name": "Búsqueda de legislación/jurisprudencia y borrador de fundamentación",
          "h": 10,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "CON",
          "init": "D",
          "var": 0,
          "q": "¿Cuántas consultas jurídicas con búsqueda de fuentes se resuelven por semana?",
          "unit": "consultas/sem",
          "vol": 10,
          "min": 60
        },
        {
          "i": 7,
          "name": "Propuestas, cartas de encargo y FAQ no confidenciales",
          "h": 4,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas propuestas o cartas de encargo se preparan por semana?",
          "unit": "piezas/sem",
          "vol": 8,
          "min": 30
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            2,
            4,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ACTAS",
          "tasks": [
            3
          ],
          "name": "Transcripción, resúmenes y actas de reuniones",
          "tool": "Fireflies Pro (10 USD/usuario/mes, anual) o Fathom Free",
          "pkgH": 8,
          "trainH": 2,
          "maintH": 0,
          "fixUSD": 0,
          "perUserUSD": 10,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1 mes"
        },
        {
          "id": "C",
          "type": "OCR",
          "tasks": [
            0,
            1
          ],
          "name": "Captura de facturas y extractos a contabilidad con cola de excepciones",
          "tool": "Azure Document Intelligence prebuilt (10 USD/1.000 páginas) o Google Document AI (0,10 USD/documento) + n8n Cloud (20 USD/mes)",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 3,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        },
        {
          "id": "D",
          "type": "LEGAL",
          "tasks": [
            5,
            6
          ],
          "name": "Asistente jurídico especializado con fuentes verificables",
          "tool": "vLex Vincent AI (6.780 €/año ≈ 619 USD/mes)",
          "pkgH": 12,
          "trainH": 6,
          "maintH": 0,
          "fixUSD": 619.41,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "2–3 meses"
        }
      ]
    },
    "S9": {
      "name": "Agencias de marketing/comunicación y servicios profesionales B2B",
      "short": "Agencias y servicios B2B",
      "risk": "Propiedad intelectual, confidencialidad del cliente y derechos de imagen/voz; «generado» no es «publicable».",
      "cases": [
        "Mongoose Media (EE. UU.) con Jasper: 240 h de redacción declaradas en seis meses (proveedor)",
        "Experimento HBS/BCG (758 consultores): 25,1 % más rápido y 12,2 % más tareas dentro de la frontera; peor fuera de ella",
        "Noy y Zhang (Science, 2023): −40 % de tiempo en redacción profesional"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Primer borrador de artículos, newsletters y variantes de anuncios",
          "h": 24,
          "pct": [
            0.15,
            0.3,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas piezas de contenido se entregan por semana?",
          "unit": "piezas/sem",
          "vol": 12,
          "min": 120
        },
        {
          "i": 1,
          "name": "Propuestas B2B, alcance y credenciales desde plantillas",
          "h": 18,
          "pct": [
            0.1,
            0.25,
            0.35
          ],
          "prof": "COM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas propuestas se envían por semana?",
          "unit": "propuestas/sem",
          "vol": 3,
          "min": 360
        },
        {
          "i": 2,
          "name": "Informes de resultados desde tablas ya conciliadas",
          "h": 16,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "MKT",
          "init": "C",
          "var": 0,
          "q": "¿Cuántos informes de resultados se entregan por semana?",
          "unit": "informes/sem",
          "vol": 8,
          "min": 120
        },
        {
          "i": 3,
          "name": "Investigación inicial de cliente y competidores con citas",
          "h": 16,
          "pct": [
            0.05,
            0.2,
            0.25
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos dossiers de investigación se preparan por semana?",
          "unit": "dossiers/sem",
          "vol": 4,
          "min": 240
        },
        {
          "i": 4,
          "name": "Briefing y comentarios del cliente → lista de cambios y tareas",
          "h": 12,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "MKT",
          "init": "D",
          "var": 0,
          "q": "¿Cuántos briefings o rondas de comentarios se procesan por semana?",
          "unit": "briefings/sem",
          "vol": 12,
          "min": 60
        },
        {
          "i": 5,
          "name": "Transcripción, resumen y acta de reuniones",
          "h": 12,
          "pct": [
            0.2,
            0.4,
            0.5
          ],
          "prof": "MKT",
          "init": "B",
          "var": 0,
          "q": "¿Cuántas reuniones necesitan acta por semana?",
          "unit": "reuniones/sem",
          "vol": 24,
          "min": 30
        },
        {
          "i": 6,
          "name": "Clasificar hilos y redactar correos rutinarios a clientes",
          "h": 14,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0,
          "q": "¿Cuántos hilos o correos rutinarios se resuelven por semana?",
          "unit": "hilos/sem",
          "vol": 140,
          "min": 6
        },
        {
          "i": 7,
          "name": "Prelectura de RFP/pliegos y matriz de requisitos",
          "h": 8,
          "pct": [
            0.05,
            0.2,
            0.25
          ],
          "prof": "COM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos pliegos o RFP se analizan por semana?",
          "unit": "expedientes/sem",
          "vol": 2,
          "min": 240
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            0,
            1,
            3,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ACTAS",
          "tasks": [
            5
          ],
          "name": "Transcripción, resúmenes y actas de reuniones",
          "tool": "Fireflies Pro (10 USD/usuario/mes, anual) o Fathom Free",
          "pkgH": 8,
          "trainH": 2,
          "maintH": 0,
          "fixUSD": 0,
          "perUserUSD": 10,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1 mes"
        },
        {
          "id": "C",
          "type": "COPILOT",
          "tasks": [
            2,
            6
          ],
          "name": "Copilot en Outlook, Excel y PowerPoint",
          "tool": "Microsoft 365 Copilot Business (21 USD/usuario/mes, anual; requiere M365 Business)",
          "pkgH": 16,
          "trainH": 6,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 21,
          "userShare": 0.4,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "1–2 meses"
        },
        {
          "id": "D",
          "type": "AUTO",
          "tasks": [
            4
          ],
          "name": "Automatizar briefing → tareas en el gestor de proyectos",
          "tool": "n8n Cloud Starter (20 USD/mes) o Zapier Professional (19,99 USD/mes) + consumo de API",
          "pkgH": 30,
          "trainH": 3,
          "maintH": 2,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–3 meses"
        }
      ]
    },
    "S10": {
      "name": "Corredurías y agencias de seguros; mediadores financieros",
      "short": "Corredurías de seguros",
      "risk": "Datos de salud y financieros en pólizas; IDD/distribución: la IA no asesora ni decide coberturas; trazabilidad de la idoneidad.",
      "cases": [
        "Ausband Chapman (EE. UU.) con Quandri: renovaciones proactivas del 10 % al 95 % (proveedor)",
        "Vienneau Insurance (Canadá) con Quandri: 6.000 h/año declaradas (proveedor)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Recepción de solicitudes: clasificar ramo, faltantes y acuse",
          "h": 20,
          "pct": [
            0.1,
            0.25,
            0.35
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0.2,
          "q": "¿Cuántas solicitudes de clientes entran por semana?",
          "unit": "solicitudes/sem",
          "vol": 200,
          "min": 6
        },
        {
          "i": 1,
          "name": "Extraer campos de pólizas, recibos y solicitudes escaneadas",
          "h": 24,
          "pct": [
            0.2,
            0.4,
            0.5
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0.75,
          "q": "¿Cuántos documentos (pólizas, recibos, solicitudes) se procesan por semana?",
          "unit": "documentos/sem",
          "vol": 120,
          "min": 12
        },
        {
          "i": 2,
          "name": "Precomparar ofertas/pólizas con referencia al texto original",
          "h": 18,
          "pct": [
            0.05,
            0.2,
            0.3
          ],
          "prof": "COM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas comparaciones de ofertas o pólizas se hacen por semana?",
          "unit": "comparaciones/sem",
          "vol": 36,
          "min": 30
        },
        {
          "i": 3,
          "name": "Comunicación personalizada de renovación",
          "h": 20,
          "pct": [
            0.1,
            0.3,
            0.4
          ],
          "prof": "COM",
          "init": "D",
          "var": 0,
          "q": "¿Cuántas renovaciones con comunicación personalizada se preparan por semana?",
          "unit": "renovaciones/sem",
          "vol": 60,
          "min": 20
        },
        {
          "i": 4,
          "name": "Consultas rutinarias de estado, documentación y recibos",
          "h": 24,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ATC",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas consultas rutinarias se atienden por semana?",
          "unit": "consultas/sem",
          "vol": 240,
          "min": 6
        },
        {
          "i": 5,
          "name": "Actas y tareas de llamadas/reuniones comerciales",
          "h": 12,
          "pct": [
            0.2,
            0.4,
            0.5
          ],
          "prof": "COM",
          "init": "B",
          "var": 0,
          "q": "¿Cuántas conversaciones comerciales se documentan por semana?",
          "unit": "conversaciones/sem",
          "vol": 24,
          "min": 30
        },
        {
          "i": 6,
          "name": "Checklist de expediente, necesidades y documentación de cumplimiento",
          "h": 10,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos expedientes de cumplimiento se preparan por semana?",
          "unit": "expedientes/sem",
          "vol": 20,
          "min": 30
        },
        {
          "i": 7,
          "name": "Discrepancias de recibos/comisiones y solicitudes de aclaración",
          "h": 12,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "CON",
          "init": "C",
          "var": 0,
          "q": "¿Cuántas líneas o discrepancias de comisiones se revisan por semana?",
          "unit": "líneas/sem",
          "vol": 120,
          "min": 6
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            2,
            4,
            6
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ACTAS",
          "tasks": [
            5
          ],
          "name": "Transcripción, resúmenes y actas de reuniones",
          "tool": "Fireflies Pro (10 USD/usuario/mes, anual) o Fathom Free",
          "pkgH": 8,
          "trainH": 2,
          "maintH": 0,
          "fixUSD": 0,
          "perUserUSD": 10,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1 mes"
        },
        {
          "id": "C",
          "type": "OCR",
          "tasks": [
            0,
            1,
            7
          ],
          "name": "Recepción de solicitudes y extracción de pólizas y recibos",
          "tool": "Azure Document Intelligence (30 USD/1.000 páginas) + Zapier/n8n",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 3,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        },
        {
          "id": "D",
          "type": "CRM",
          "tasks": [
            3
          ],
          "name": "Campañas de renovación personalizadas desde CRM",
          "tool": "Pipedrive Growth (39 USD/plaza/mes, anual) o HubSpot Starter",
          "pkgH": 100,
          "trainH": 12,
          "maintH": 4,
          "fixUSD": 0,
          "perUserUSD": 39,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "3–6 meses"
        }
      ]
    },
    "S3": {
      "name": "Inmobiliarias, agencias y administración de fincas",
      "short": "Inmobiliarias y fincas",
      "risk": "Datos de interesados e inquilinos, fotografías con derechos; no inventar superficies, cargas ni condiciones; urgencias (agua, gas) siempre a humano.",
      "cases": [
        "Student Quarters (EE. UU.) con EliseAI: 533 h y 27.624 USD declarados (proveedor)",
        "RPM Living (EE. UU.): ~7 h/semana por comunidad gestionada (proveedor)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Responder a interesados, recoger presupuesto/zona y primera respuesta",
          "h": 32,
          "pct": [
            0.1,
            0.2,
            0.35
          ],
          "prof": "COM",
          "init": "C",
          "var": 0.3,
          "q": "¿Cuántos contactos de interesados recibís por semana?",
          "unit": "contactos/sem",
          "vol": 96,
          "min": 20
        },
        {
          "i": 1,
          "name": "Resumir llamadas/visitas y redactar seguimiento para el CRM",
          "h": 8,
          "pct": [
            0.15,
            0.25,
            0.4
          ],
          "prof": "COM",
          "init": "B",
          "var": 0,
          "q": "¿Cuántas llamadas o visitas comerciales se documentan por semana?",
          "unit": "interacciones/sem",
          "vol": 40,
          "min": 12
        },
        {
          "i": 2,
          "name": "Descripciones de inmuebles para portales e idiomas",
          "h": 10,
          "pct": [
            0.2,
            0.3,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas fichas de inmueble se crean o actualizan por semana?",
          "unit": "fichas/sem",
          "vol": 40,
          "min": 15
        },
        {
          "i": 3,
          "name": "Checklist y extracción de datos de documentación del inmueble",
          "h": 12,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos documentos de inmuebles se revisan por semana?",
          "unit": "documentos/sem",
          "vol": 60,
          "min": 12
        },
        {
          "i": 4,
          "name": "Clasificar incidencias de residentes y avisar a proveedor/propietario",
          "h": 14,
          "pct": [
            0.1,
            0.2,
            0.35
          ],
          "prof": "ATC",
          "init": "C",
          "var": 0.3,
          "q": "¿Cuántas incidencias de residentes se gestionan por semana?",
          "unit": "incidencias/sem",
          "vol": 84,
          "min": 10
        },
        {
          "i": 5,
          "name": "Borradores de actas, convocatorias y acuerdos de juntas",
          "h": 8,
          "pct": [
            0.15,
            0.3,
            0.4
          ],
          "prof": "ADM",
          "init": "B",
          "var": 0,
          "q": "¿Cuántas juntas o reuniones con acta se celebran por semana?",
          "unit": "juntas/sem",
          "vol": 4,
          "min": 120
        },
        {
          "i": 6,
          "name": "Facturas/presupuestos por comunidad y conciliación",
          "h": 10,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "CON",
          "init": "D",
          "var": 0.2,
          "q": "¿Cuántas facturas o presupuestos de comunidades se procesan por semana?",
          "unit": "entradas/sem",
          "vol": 100,
          "min": 6
        },
        {
          "i": 7,
          "name": "Informes de cartera y respuestas estándar a propietarios",
          "h": 6,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "¿Cuántos informes a propietarios se preparan por semana?",
          "unit": "informes/sem",
          "vol": 6,
          "min": 60
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            2,
            3,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes) + descripciones IA del CRM (Witei Premium 45 €/mes)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 49.33,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ACTAS",
          "tasks": [
            1,
            5
          ],
          "name": "Transcripción, resúmenes y actas de reuniones",
          "tool": "Fathom Free / Fireflies Pro (10 USD/usuario/mes)",
          "pkgH": 8,
          "trainH": 2,
          "maintH": 0,
          "fixUSD": 0,
          "perUserUSD": 10,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1 mes"
        },
        {
          "id": "C",
          "type": "CHAT",
          "tasks": [
            0,
            4
          ],
          "name": "Asistente de mensajería web/WhatsApp con derivación humana",
          "tool": "Respond.io Growth (159 USD/mes, 10 usuarios) o Tidio Lyro; mensajes de WhatsApp aparte",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 4,
          "fixUSD": 159,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–3 meses"
        },
        {
          "id": "D",
          "type": "OCR",
          "tasks": [
            6
          ],
          "name": "Facturas de comunidades a conciliación",
          "tool": "Azure Document Intelligence prebuilt (10 USD/1.000 páginas) o Google Document AI (0,10 USD/documento) + n8n Cloud (20 USD/mes)",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 3,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        }
      ]
    },
    "S4": {
      "name": "Comercio minorista y e-commerce",
      "short": "Comercio y e-commerce",
      "risk": "Margen bajo: el ahorro debe superar el coste de plataforma; devoluciones y reembolsos con reglas; no fabricar reseñas.",
      "cases": [
        "PcComponentes con Aunoa: 67 % de conversaciones automatizadas, CSAT 6,6 frente a 9,2 humano (proveedor)",
        "Guaw con Oct8ne: 70,9 % de consultas resueltas sin humano (proveedor)",
        "Brynjolfsson, Li y Raymond (QJE 2025): +15 % de resoluciones por hora en atención al cliente"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "FAQ de disponibilidad, tallas, horarios y condiciones",
          "h": 36,
          "pct": [
            0.1,
            0.2,
            0.35
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0.3,
          "q": "¿Cuántas consultas de clientes recibís por semana (web, WhatsApp, redes)?",
          "unit": "consultas/sem",
          "vol": 270,
          "min": 8
        },
        {
          "i": 1,
          "name": "Estado de pedido, datos faltantes y gestión de devoluciones",
          "h": 16,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0.3,
          "q": "¿Cuántas gestiones de pedidos o devoluciones se hacen por semana?",
          "unit": "gestiones/sem",
          "vol": 120,
          "min": 8
        },
        {
          "i": 2,
          "name": "Fichas de catálogo y anuncios de marketplace",
          "h": 14,
          "pct": [
            0.2,
            0.3,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas fichas de producto se crean o actualizan por semana?",
          "unit": "fichas/sem",
          "vol": 56,
          "min": 15
        },
        {
          "i": 3,
          "name": "Edición de imágenes de catálogo y borradores de creatividad",
          "h": 8,
          "pct": [
            0.15,
            0.25,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas imágenes se editan por semana?",
          "unit": "imágenes/sem",
          "vol": 48,
          "min": 10
        },
        {
          "i": 4,
          "name": "Correos, publicaciones y variantes de campaña",
          "h": 12,
          "pct": [
            0.15,
            0.3,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas piezas de marketing se preparan por semana?",
          "unit": "piezas/sem",
          "vol": 24,
          "min": 30
        },
        {
          "i": 5,
          "name": "Revisión de ventas e inventario y propuesta de reposición",
          "h": 10,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0,
          "q": "¿Cuántas revisiones de stock o reposición se hacen por semana?",
          "unit": "revisiones/sem",
          "vol": 5,
          "min": 120
        },
        {
          "i": 6,
          "name": "Facturas y conciliación de cobros, gastos y marketplaces",
          "h": 10,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "CON",
          "init": "C",
          "var": 0.2,
          "q": "¿Cuántas facturas o liquidaciones concilíais por semana?",
          "unit": "entradas/sem",
          "vol": 100,
          "min": 6
        },
        {
          "i": 7,
          "name": "Resumen de reseñas y motivos de devolución",
          "h": 6,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "¿Cuántas reseñas o devoluciones se analizan por semana?",
          "unit": "entradas/sem",
          "vol": 120,
          "min": 3
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            2,
            3,
            4,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "CHAT",
          "tasks": [
            0,
            1
          ],
          "name": "Asistente de mensajería web/WhatsApp con derivación humana",
          "tool": "Tidio Lyro o Respond.io Growth (159 USD/mes) + integración con pedidos",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 4,
          "fixUSD": 159,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–3 meses"
        },
        {
          "id": "C",
          "type": "OCR",
          "tasks": [
            5,
            6
          ],
          "name": "Conciliación de cobros/marketplaces y propuesta de reposición",
          "tool": "Azure Document Intelligence prebuilt (10 USD/1.000 páginas) o Google Document AI (0,10 USD/documento) + n8n Cloud (20 USD/mes)",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 3,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        }
      ]
    },
    "S8": {
      "name": "Educación privada, academias y formación",
      "short": "Academias y formación",
      "risk": "Menores, derechos de imagen y evaluación de alto impacto (AI Act anexo III).",
      "cases": [
        "Ensayo NFER/EEF (Inglaterra): −31 % de tiempo de preparación con ChatGPT",
        "Aila (Oak National Academy): −24 %",
        "Mundo Estudiante (España) con Singular Beacon: chatbot de captación, mejoras estimadas sin muestra (integrador)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Secuencias de clase y adaptación de material",
          "h": 18,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 1,
          "name": "Variantes de ejercicios y cuestionarios",
          "h": 8,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 2,
          "name": "Feedback formativo con rúbrica",
          "h": 12,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 3,
          "name": "Traducción/adaptación de fichas y glosarios",
          "h": 6,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "TEC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 4,
          "name": "Consultas de horarios, matrícula y precios",
          "h": 10,
          "pct": [
            0.05,
            0.12,
            0.2
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 5,
          "name": "Solicitudes de matrícula y seguimiento",
          "h": 8,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ADM",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 6,
          "name": "Cambios de tutorías y disponibilidad docente",
          "h": 6,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ADM",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 7,
          "name": "Informes de avance para familias o empresas",
          "h": 4,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "TEC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "DOCENTE",
          "tasks": [
            0,
            1,
            2
          ],
          "name": "Asistente docente (secuencias, ejercicios, feedback)",
          "tool": "MagicSchool Plus (8,33 USD/usuario/mes, anual)",
          "pkgH": 16,
          "trainH": 6,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 8.33,
          "userShare": 0.6,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ASIS",
          "tasks": [
            3,
            4,
            5,
            6,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        }
      ]
    },
    "S1": {
      "name": "Clínicas privadas pequeñas (dental, fisioterapia, estética, veterinaria)",
      "short": "Clínicas privadas",
      "risk": "Datos de salud (art. 9 RGPD): exige contrato de encargado, EIPD y revisión clínica; el simulador no debe recoger datos de pacientes.",
      "cases": [
        "The Forbury Clinic (Reino Unido) con Heidi: nota de consulta de 10 a 5 min (proveedor)",
        "Ensayo UCLA con Nabla: −9,5 % de tiempo de escritura",
        "Nourish: 6.064 min en 12 semanas (proveedor)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Llamadas de agenda, horarios y reprogramación",
          "h": 18,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ATC",
          "init": "D",
          "var": 5.4,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 1,
          "name": "Respuestas a correo/mensajería sobre citas y precios",
          "h": 8,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ATC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 2,
          "name": "Notas clínicas tras consulta",
          "h": 30,
          "pct": [
            0,
            0.1,
            0.2
          ],
          "prof": "TEC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 3,
          "name": "Informes y borradores de instrucciones decididas por el clínico",
          "h": 10,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "TEC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 4,
          "name": "Lectura fácil y traducción de instrucciones",
          "h": 4,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ATC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 5,
          "name": "Facturas de proveedores y tickets",
          "h": 8,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0.3,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 6,
          "name": "Contenido informativo y respuesta a reseñas",
          "h": 4,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 7,
          "name": "Resumen de reuniones internas",
          "h": 3,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            1,
            4,
            6,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ESCRIBA",
          "tasks": [
            2,
            3
          ],
          "name": "Escriba clínico ambiental (con contrato de encargado y revisión clínica)",
          "tool": "Heidi (plan gratuito; planes de pago a cotizar)",
          "pkgH": 24,
          "trainH": 4,
          "maintH": 1,
          "fixUSD": 0,
          "perUserUSD": 0,
          "userShare": 0.4,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–3 meses"
        },
        {
          "id": "C",
          "type": "OCR",
          "tasks": [
            5
          ],
          "name": "Facturas de proveedores a contabilidad",
          "tool": "Azure Document Intelligence prebuilt (10 USD/1.000 páginas) o Google Document AI (0,10 USD/documento) + n8n Cloud (20 USD/mes)",
          "pkgH": 60,
          "trainH": 8,
          "maintH": 3,
          "fixUSD": 20,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        },
        {
          "id": "D",
          "type": "VOZ",
          "tasks": [
            0
          ],
          "name": "Recepcionista de voz para agenda y reprogramación",
          "tool": "Retell (0,07–0,31 USD/min) + número (2 USD/mes)",
          "pkgH": 90,
          "trainH": 9,
          "maintH": 6,
          "fixUSD": 2,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "2–4 meses"
        }
      ]
    },
    "S6": {
      "name": "Logística, transporte de mercancías y distribución",
      "short": "Logística y distribución",
      "risk": "Datos de geolocalización de conductores; cambios de última hora; no etiquetar toda optimización como IA generativa.",
      "cases": [
        "Manantial/CCU (Chile) con SimpliRoute: planificación de 8 h a 2 h/día (proveedor)",
        "Uber Freight (EE. UU., MIT Sloan 2024): millas en vacío del ~30 % al 10–15 % (declaración del CEO, no ensayo)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Importar pedidos y preparar rutas",
          "h": 12,
          "pct": [
            0.2,
            0.35,
            0.5
          ],
          "prof": "ADM",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 1,
          "name": "«¿Dónde está mi entrega?» y avisos de retraso",
          "h": 10,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 2,
          "name": "Lectura de pedidos, cartas de porte y albaranes",
          "h": 8,
          "pct": [
            0.15,
            0.3,
            0.45
          ],
          "prof": "ADM",
          "init": "C",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 3,
          "name": "Cotejo de POD, servicio y factura",
          "h": 6,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "CON",
          "init": "C",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 4,
          "name": "Presupuestos y correos de clientes",
          "h": 5,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "COM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 5,
          "name": "Informe de puntualidad, incidencias y costes",
          "h": 4,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 6,
          "name": "Averías y órdenes de taller",
          "h": 3,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 7,
          "name": "Discrepancias de inventario y devoluciones",
          "h": 4,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            4,
            5,
            6,
            7
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "RUTAS",
          "tasks": [
            0,
            1
          ],
          "name": "Optimización de rutas y avisos de entrega",
          "tool": "SimpliRoute (≈40 USD/vehículo/mes)",
          "pkgH": 70,
          "trainH": 9,
          "maintH": 3,
          "fixUSD": 0,
          "perUserUSD": 40,
          "userShare": 0.4,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses"
        },
        {
          "id": "C",
          "type": "DOCOCR",
          "tasks": [
            2,
            3
          ],
          "name": "Lectura de albaranes, POD y facturas de proveedor",
          "tool": "Nanonets Starter (100 USD/mes, 100 créditos)",
          "pkgH": 50,
          "trainH": 6,
          "maintH": 3,
          "fixUSD": 100,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "2–4 meses"
        }
      ]
    },
    "S5": {
      "name": "Hostelería, alojamientos turísticos y restauración",
      "short": "Hostelería y alojamientos",
      "risk": "Estacionalidad: juzgar resultados tras una temporada comparable; datos de huéspedes y registro de viajeros.",
      "cases": [
        "Hotel Gran Bilbao con HiJiffy: 90 % de conversaciones automatizadas; check-in online del 20 % a >60 % (proveedor)",
        "H10 Hotels con Winnow: −35 % de desperdicio alimentario (proveedor)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Consultas de horarios, acceso, disponibilidad y condiciones",
          "h": 20,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 1,
          "name": "Mensajes de llegada/salida y check-in",
          "h": 8,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ATC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 2,
          "name": "Reseñas: agrupar quejas y responder",
          "h": 3,
          "pct": [
            0.15,
            0.25,
            0.35
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 3,
          "name": "Promociones, fichas, cartas y traducciones",
          "h": 4,
          "pct": [
            0.2,
            0.3,
            0.4
          ],
          "prof": "MKT",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 4,
          "name": "Facturas de proveedores y conciliación de albaranes",
          "h": 5,
          "pct": [
            0.15,
            0.3,
            0.45
          ],
          "prof": "ADM",
          "init": "D",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 5,
          "name": "Borrador de turnos e incidencias",
          "h": 3,
          "pct": [
            0,
            0.1,
            0.2
          ],
          "prof": "GER",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 6,
          "name": "Lista de compra, escandallos y desperdicio",
          "h": 4,
          "pct": [
            0,
            0.1,
            0.2
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 7,
          "name": "Tarifas y mínimos de estancia",
          "h": 3,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "GER",
          "init": "C",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            2,
            3,
            5,
            6
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "HOTBOT",
          "tasks": [
            0,
            1
          ],
          "name": "Asistente conversacional del hotel (web, WhatsApp, check-in)",
          "tool": "HiJiffy Pro (159–170 €/mes + 399 € de alta)",
          "pkgH": 40,
          "trainH": 6,
          "maintH": 2,
          "fixUSD": 180.89,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 437.42,
          "phase": 2,
          "stable": "2–3 meses"
        },
        {
          "id": "C",
          "type": "RMS",
          "tasks": [
            7
          ],
          "name": "Precios dinámicos de alojamiento",
          "tool": "PriceLabs (19,99 USD/anuncio/mes; 3 anuncios)",
          "pkgH": 30,
          "trainH": 8,
          "maintH": 1,
          "fixUSD": 59.97,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 2,
          "stable": "2–4 meses + 1 temporada"
        },
        {
          "id": "D",
          "type": "DOCOCR",
          "tasks": [
            4
          ],
          "name": "Facturas y albaranes de proveedores",
          "tool": "Nanonets Starter (100 USD/mes, 100 créditos)",
          "pkgH": 50,
          "trainH": 6,
          "maintH": 3,
          "fixUSD": 100,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "2–4 meses"
        }
      ]
    },
    "S7": {
      "name": "Construcción, reformas, instalaciones y servicios técnicos",
      "short": "Instalaciones y servicios técnicos",
      "risk": "Seguridad de instalaciones: la IA no certifica ni decide reparaciones peligrosas; trabajo en campo con poca cobertura.",
      "cases": [
        "Coastal Construction (Florida) con Togal: 14,5 h declaradas por juego de planos (proveedor)",
        "NCC (Suecia) con Buildots: entre −34 % y −70 % de reporting manual, cifras contradictorias (proveedor)"
      ],
      "tasks": [
        {
          "i": 0,
          "name": "Presupuestos desde notas de visita y tarifas",
          "h": 8,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 1,
          "name": "Mediciones en planos y comparación de revisiones",
          "h": 8,
          "pct": [
            0.1,
            0.25,
            0.4
          ],
          "prof": "TEC",
          "init": "C",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 2,
          "name": "Consultas de avería, estado de visita y disponibilidad",
          "h": 10,
          "pct": [
            0.05,
            0.12,
            0.2
          ],
          "prof": "ATC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 3,
          "name": "Referencias de piezas/materiales y listas de proveedor",
          "h": 6,
          "pct": [
            0.1,
            0.25,
            0.35
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 4,
          "name": "Borradores de factura y conciliación de partes",
          "h": 6,
          "pct": [
            0.1,
            0.2,
            0.3
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 5,
          "name": "Procedimientos y checklists de mantenimiento",
          "h": 6,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "TEC",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 6,
          "name": "Coordinación de visitas y cambios de agenda",
          "h": 5,
          "pct": [
            0.05,
            0.15,
            0.25
          ],
          "prof": "ADM",
          "init": "A",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        },
        {
          "i": 7,
          "name": "Dictado de partes y resumen al cliente",
          "h": 5,
          "pct": [
            0.15,
            0.3,
            0.45
          ],
          "prof": "TEC",
          "init": "B",
          "var": 0,
          "q": "",
          "unit": "",
          "vol": 0,
          "min": 0
        }
      ],
      "inits": [
        {
          "id": "A",
          "type": "ASIS",
          "tasks": [
            0,
            2,
            3,
            4,
            5,
            6
          ],
          "name": "Asistente IA corporativo con plantillas y política de uso",
          "tool": "ChatGPT Business (20 USD/usuario/mes, pago anual) o Microsoft 365 Copilot Business (21 USD)",
          "pkgH": 18,
          "trainH": 5,
          "maintH": 0.5,
          "fixUSD": 0,
          "perUserUSD": 20,
          "userShare": 0.5,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1–2 meses"
        },
        {
          "id": "B",
          "type": "ACTAS",
          "tasks": [
            7
          ],
          "name": "Dictado de partes de trabajo y resumen al cliente",
          "tool": "Fireflies Pro (10 USD/usuario/mes, anual) o Fathom Free",
          "pkgH": 8,
          "trainH": 2,
          "maintH": 0,
          "fixUSD": 0,
          "perUserUSD": 10,
          "userShare": 0.3,
          "oneoffUSD": 0,
          "phase": 1,
          "stable": "1 mes"
        },
        {
          "id": "C",
          "type": "TOGAL",
          "tasks": [
            1
          ],
          "name": "Mediciones asistidas sobre planos",
          "tool": "Togal Growth (299 USD/usuario/mes, anual)",
          "pkgH": 24,
          "trainH": 8,
          "maintH": 0.5,
          "fixUSD": 299,
          "perUserUSD": 0,
          "userShare": 0,
          "oneoffUSD": 0,
          "phase": 3,
          "stable": "2–3 meses"
        }
      ]
    }
  },
  "dimensions": [
    {
      "id": "D",
      "name": "Datos",
      "q": [
        {
          "id": "m1",
          "q": "¿La información que entra en estas tareas (facturas, correos, fichas, pólizas…) está digitalizada y se puede localizar y exportar?"
        },
        {
          "id": "m2",
          "q": "¿Hay alguien responsable de corregir la calidad, los duplicados y la actualización de esos datos?"
        },
        {
          "id": "m3",
          "q": "¿Se podría reunir una muestra representativa de casos normales y de excepciones para comprobar resultados?"
        }
      ],
      "fix": "Inventario y limpieza; empezar con un conjunto pequeño y representativo."
    },
    {
      "id": "P",
      "name": "Procesos",
      "q": [
        {
          "id": "m4",
          "q": "¿Está definido cómo empieza y termina cada tarea y quién la hace?"
        },
        {
          "id": "m5",
          "q": "¿Se conocen volumen, tiempo y frecuencia de la tarea con algún registro (aunque sea aproximado)?"
        },
        {
          "id": "m6",
          "q": "¿Hay reglas para excepciones, revisión humana y vuelta al trabajo manual?"
        }
      ],
      "fix": "Simplificar y medir antes de automatizar; probar en modo recomendación."
    },
    {
      "id": "E",
      "name": "Personas",
      "q": [
        {
          "id": "m7",
          "q": "¿Hay una persona de negocio responsable y alguien que pueda mantener el uso en el día a día?"
        },
        {
          "id": "m8",
          "q": "¿El equipo sabe usar IA, reconocer errores y no introducir información prohibida?"
        },
        {
          "id": "m9",
          "q": "¿Hay tiempo y aceptación para aprender, revisar y cambiar la forma de trabajar?"
        }
      ],
      "fix": "Formación breve ligada a la tarea; nombrar propietario; no ocultar el tiempo de adaptación."
    },
    {
      "id": "T",
      "name": "Tecnología",
      "q": [
        {
          "id": "m10",
          "q": "¿Los programas de la empresa permiten exportar datos o integrarse con permisos adecuados?"
        },
        {
          "id": "m11",
          "q": "¿Hay conectividad estable, cuentas empresariales, control de accesos y copias de seguridad?"
        },
        {
          "id": "m12",
          "q": "¿Se puede consultar el uso y los costes, y parar o revertir una automatización?"
        }
      ],
      "fix": "Evitar integraciones complejas al inicio; usar lo ya contratado; reforzar accesos, copias y conectividad."
    },
    {
      "id": "G",
      "name": "Gobernanza y riesgo",
      "q": [
        {
          "id": "m13",
          "q": "¿Se ha identificado qué datos personales o confidenciales tocaría la IA y las condiciones del proveedor?"
        },
        {
          "id": "m14",
          "q": "¿Está claro quién responde de un error y qué decisiones quedan siempre en manos de una persona?"
        },
        {
          "id": "m15",
          "q": "¿Existen reglas de uso, control de proveedores y registro de incidencias?"
        }
      ],
      "fix": "No desplegar con datos sensibles sin revisión competente; limitar permisos y acciones irreversibles."
    },
    {
      "id": "S",
      "name": "Estrategia",
      "q": [
        {
          "id": "m16",
          "q": "¿El problema tiene un objetivo medible y una línea base (no solo «poner IA»)?"
        },
        {
          "id": "m17",
          "q": "¿Hay presupuesto inicial y recurrente y un beneficio que se pueda materializar de verdad?"
        },
        {
          "id": "m18",
          "q": "¿Se han comparado IA, automatización convencional, funciones del software actual y no hacer nada?"
        }
      ],
      "fix": "Elegir un problema de valor; fijar límite de inversión y criterio de continuar/parar."
    }
  ],
  "blockers": [
    "Datos sensibles (salud, menores, financieros) sin autorización ni revisión adecuada",
    "Ningún responsable del proceso",
    "Imposibilidad de revisar resultados con consecuencias relevantes",
    "Sin recuperación ante cambios irreversibles (copias, vuelta a manual)"
  ],
  "sectorQuestions": {
    "S2": [
      {
        "q": "¿Qué servicio presta la empresa, en qué país y con qué modalidad de cobro?",
        "type": "Multiselección: fiscal-contable / laboral / gestoría administrativa / jurídico; país; cuota / hora / precio por asunto / mixto.",
        "use": "Activa tareas pertinentes y evita tratar horas liberadas como ingresos si se factura por hora."
      },
      {
        "q": "¿Cuál es la plantilla efectiva por rol y su jornada?",
        "type": "Tabla numérica: contable, laboral, abogado, administración, socio; personas y horas/semana.",
        "use": "Calcula jornadas equivalentes y coste por rol."
      },
      {
        "q": "¿Cuántos clientes recurrentes y asuntos activos hay?",
        "type": "Enteros separados; clientes por país y complejidad baja/media/alta.",
        "use": "Dimensiona volumen y licencias multiempresa sin asumir un asiento por cliente."
      },
      {
        "q": "¿Cuántas facturas y justificantes procesa al mes y en qué formato llegan?",
        "type": "Entero; % XML/factura electrónica / PDF / foto / papel; minutos de captura.",
        "use": "Estima base de extracción y evita añadir OCR a documentos ya estructurados."
      },
      {
        "q": "¿Qué porcentaje de extracción exige corrección y cuánto tarda revisar?",
        "type": "% 0–100, minutos/documento; ya usa OCR sí/no.",
        "use": "Determina ahorro incremental neto y coste del error."
      },
      {
        "q": "¿Cuántos extractos o movimientos requieren conciliación manual?",
        "type": "Documentos/mes, movimientos/mes, minutos y % excepciones.",
        "use": "Separa extracción de conciliación y coste por consumo de Dext."
      },
      {
        "q": "¿Cuántos mensajes dedica a solicitar documentos o responder preguntas repetidas?",
        "type": "Contactos/semana, minutos; fiscal / laboral / estado de expediente / logística.",
        "use": "Calcula base de comunicación y porcentaje elegible para plantillas supervisadas."
      },
      {
        "q": "¿Cuántos informes, contratos y escritos hace y cuánto tarda cada fase?",
        "type": "Tabla por documento: volumen/mes, borrador, investigación, revisión final en minutos.",
        "use": "Evita doble conteo y no automatiza la firma profesional ni el razonamiento final."
      },
      {
        "q": "¿Qué software y bases usa, y qué derechos de integración dispone?",
        "type": "Texto de productos; API / exportación / integración cerrada / no sabe; número de entidades y usuarios.",
        "use": "Calcula coste incremental y posibilidad real de implantar."
      },
      {
        "q": "¿Qué información confidencial necesita cargar y qué garantías tiene aprobadas?",
        "type": "Multiselección: expedientes / nóminas / salud-sindicación / solo público; contrato proveedor, permisos cliente, alojamiento, registro revisión, ninguna/no sabe.",
        "use": "Limita implantación por riesgo; no imputa ahorro de usos prohibidos o no autorizados."
      },
      {
        "q": "¿Cuánto tiempo se dedica al pico fiscal o procesal y cómo se cubre?",
        "type": "Horas/mes normal y de pico; extras pagadas / refuerzo temporal / retraso / socio / ninguno.",
        "use": "Distingue media anual de semana pico y detecta ahorro de caja realmente sustituible."
      },
      {
        "q": "¿Qué capacidad podría vender y cuánto costaría la solución completa?",
        "type": "Nuevos clientes/asuntos posibles, ingreso neto, coste variable; gasto software actual, cotización IA, implantación, mantenimiento y formación.",
        "use": "Calcula margen de contribución, TCO y retorno neto; no suma ahorro laboral e ingreso de la misma hora."
      }
    ],
    "S3": [
      {
        "q": "¿Qué parte de su actividad es compraventa, alquiler gestionado o administración de comunidades?",
        "type": "Multiselección y porcentajes que sumen 100; otras / no sé.",
        "use": "Activa sólo tareas pertinentes y evita sumar un arquetipo mixto inexistente."
      },
      {
        "q": "¿Cuántas personas trabajan realmente en estas tareas, con qué jornada y cuántas son agentes externos?",
        "type": "Repetidor numérico: empleados, propietario, autónomos; horas/semana por grupo.",
        "use": "Techo de capacidad y coste; no valorar como ahorro de nómina las horas de un externo pagado por comisión."
      },
      {
        "q": "¿Cuántas consultas nuevas reciben por semana y cuántos minutos humanos requiere cada una, sin incluir visita?",
        "type": "Número de consultas y minutos; canal: portales / web / WhatsApp / teléfono / otros.",
        "use": "Base de tarea 1 y presupuesto por conversaciones; separar contactos duplicados."
      },
      {
        "q": "¿Qué porcentaje de consultas podría responderse con datos estables y cuál necesita negociación o criterio?",
        "type": "Porcentaje 0–100; no sé.",
        "use": "Fracción automatizable; reduce escenarios si falta información estable."
      },
      {
        "q": "¿Qué CRM y programa de fincas usan, y pueden exportar fichas, incidencias y facturas?",
        "type": "Selección: Witei / Tokko / otro con nombre / Excel / ninguno; exportación CSV / API / no / no sé.",
        "use": "Coste de integración y aplicabilidad; no imputar ahorro IA a funciones ya automatizadas por el CRM."
      },
      {
        "q": "¿Cuántas fichas publican o actualizan semanalmente y cuánto tardan en redactarlas y revisarlas?",
        "type": "Dos números; idiomas multiselección.",
        "use": "Base de tarea 3; comprueba cupo de descripciones y tiempo real de revisión."
      },
      {
        "q": "¿Cuántos documentos de propiedades revisan a la semana y qué tiempo consume sólo su clasificación y extracción?",
        "type": "Número y minutos; tipos: registro / contratos / certificados / identidad / otros.",
        "use": "Base de tarea 4; excluye asesoramiento legal y marca datos sensibles."
      },
      {
        "q": "¿Cuántas incidencias de residentes gestionan semanalmente y cuántas son urgentes?",
        "type": "Número, minutos/gestión y porcentaje urgente; agua / gas / ascensor / cobros / otras.",
        "use": "Base de tarea 5; urgentes quedan fuera de respuesta autónoma."
      },
      {
        "q": "¿Cuántas juntas celebran al mes y cuánto tiempo adicional invierten en convocatoria, borrador y validación del acta?",
        "type": "Número y horas por fase; grabación autorizada sí / no / no sé.",
        "use": "Convierte frecuencia mensual a semanal; limita tarea 6 sin permisos o si el borrador requiere gran revisión."
      },
      {
        "q": "¿Cuántas facturas/presupuestos se registran y concilian por semana, y qué parte ya procesa el programa?",
        "type": "Número, minutos y porcentaje ya automático.",
        "use": "Base de tarea 7; evita atribuir al LLM ahorro de OCR o reglas ya presentes."
      },
      {
        "q": "¿Qué ingresa de media por venta cerrada y por comunidad/propiedad gestionada al mes, después de pagar colaboradores?",
        "type": "Importes, moneda EUR / MXN / COP / ARS / CLP / PEN / USD / otra; separado por modalidad.",
        "use": "Ticket retenido y capacidad de pago; ingresos recurrentes no se mezclan con valor del inmueble."
      },
      {
        "q": "¿Qué cuesta una hora de trabajo, cuánto gastan en software y qué ahorro quieren materializar?",
        "type": "Importe/hora y gasto/mes; objetivo: capacidad / menos horas extra / contratación evitada / caja; presupuesto y plazo de retorno abiertos.",
        "use": "Convierte horas en valor, resta costes incrementales y no presenta capacidad como ahorro monetario efectivo."
      }
    ],
    "S4": [
      {
        "q": "¿Qué porcentaje de ventas procede de tienda física, web propia, WhatsApp y marketplaces?",
        "type": "Porcentajes que sumen 100; marketplace: Amazon / Mercado Libre / otro / ninguno.",
        "use": "Activa tareas por canal y evita contar online como otra empresa o todas las horas del local como automatizables."
      },
      {
        "q": "¿Qué plataforma, TPV y programa de inventario usan, y qué datos pueden exportar?",
        "type": "Multiselección: Shopify / WooCommerce / PrestaShop / otro / Excel / ninguno; CSV / API / no / no sé.",
        "use": "Factibilidad, costes de integración y descuento de automatizaciones ya existentes."
      },
      {
        "q": "¿Cuántos pedidos y tickets se procesan al mes, en cuántas temporadas distintas y con cuántas personas?",
        "type": "Pedidos/mes, consultas/semana, personas y jornada; normal / temporada alta / promoción.",
        "use": "Base de volumen; evita anualizar la semana más intensa como si fuera normal."
      },
      {
        "q": "¿Cuántas consultas son FAQ y cuántas requieren gestionar pedido, devolución o reclamación?",
        "type": "Recuento por categoría y minutos actuales; no sé.",
        "use": "Separa filas 1 y 2, sin doble contabilización, y ajusta ahorro por complejidad."
      },
      {
        "q": "¿Qué porcentaje de consultas tiene respuesta documentada y cuántas requieren intervención de un experto?",
        "type": "Dos porcentajes; documentación completa / parcial / ninguna.",
        "use": "Proporción elegible y riesgo; no adoptar tasas del bot de Guaw sin una base comparable."
      },
      {
        "q": "¿Cuántas fichas nuevas o actualizadas crean por semana y cuánto tardan en texto y comprobación?",
        "type": "Número y minutos por fase; idiomas y marketplaces multiselección.",
        "use": "Base de tarea 3 y revisión; excluye cambios automáticos de plantilla ya existentes."
      },
      {
        "q": "¿Cuántas imágenes propias editan por semana y qué operaciones realizan?",
        "type": "Número y minutos; fondo / recorte / tamaño / creatividad / ninguna.",
        "use": "Base de tarea 4; fotografía, diseño avanzado y aprobación se separan del tiempo elegible."
      },
      {
        "q": "¿Cuántas piezas de marketing producen y cuánto tiempo invierten en borrador, revisión y envío?",
        "type": "Número/semana y minutos por fase; email / redes / anuncios / otros.",
        "use": "Base de tarea 5; evita valorar gasto publicitario como horas ahorradas o atribuir ventas a texto sin test."
      },
      {
        "q": "¿Con qué frecuencia revisan stock y compras, y cuántas horas ocupa cada revisión?",
        "type": "Frecuencia diaria / semanal / mensual / nunca; horas, datos completos sí / no / parcial.",
        "use": "Base de tarea 6 y descuento si datos no fiables; no añade picking ni reposición física."
      },
      {
        "q": "¿Cuántas facturas y liquidaciones de marketplace concilian por semana y qué parte ya es automática?",
        "type": "Número, minutos y porcentaje automático; incidencias recurrentes texto libre.",
        "use": "Base de tarea 7 y coste de errores; no vuelve a contar devoluciones de 4."
      },
      {
        "q": "¿Cuál es su ticket, margen bruto y margen después de envío, marketplace, publicidad y devoluciones?",
        "type": "Importes/porcentajes, moneda local; datos reales / estimados / no sé.",
        "use": "Capacidad de pago y valor de resultados; no usa el promedio CNMC ni NYU como dato de la tienda."
      },
      {
        "q": "¿Cuánto gastan en apps y atención, cuánto cuesta una hora y qué presupuesto aprobarían para implantar?",
        "type": "Gastos/mes, coste/hora y presupuesto; objetivo capacidad / horas extra / contratación evitada / caja; retorno máximo en meses.",
        "use": "Resta licencias, uso e implantación; decide si el diagnóstico de 100 puede producir valor y distingue horas liberadas de dinero efectivo."
      }
    ],
    "S9": [
      {
        "q": "¿Qué porcentaje de la facturación procede de marketing/contenido, diseño, consultoría y servicios técnicos?",
        "type": "Matriz porcentual, cuatro categorías, total 100%; opción mixto/no sé.",
        "use": "Activa/desactiva tareas: no asignar ahorro de posts a una ingeniería ni ahorro técnico sin evidencia."
      },
      {
        "q": "¿Cuántas personas trabajan y cuántas horas semanales dedica cada rol a entrega, cuentas/comercial y administración?",
        "type": "Tabla numérica, personas/FTE y h/semana por rol; propietario incluido sí/no.",
        "use": "Define capacidad y coste por rol; evita multiplicar horas de equipo por diez otra vez."
      },
      {
        "q": "¿Cuántas piezas de contenido se entregan por semana y cuánto tarda el primer borrador y la revisión de cada una?",
        "type": "Nº piezas + minutos borrador + minutos revisión; 0 permitido.",
        "use": "Base de la fila de contenidos y coste residual de revisión; separa producción de estrategia."
      },
      {
        "q": "¿Cuántas propuestas se envían al mes y cuántas horas consume una propuesta desde el briefing aprobado?",
        "type": "Nº/mes + h/propuesta; reutilización de plantilla: <25%, 25-75%, >75%.",
        "use": "Volumen × duración; plantilla determina cobertura y porcentaje prudente."
      },
      {
        "q": "¿Cuántos informes repetibles se entregan al mes y qué parte del tiempo se usa en recopilar datos, conciliarlos y escribir?",
        "type": "Nº/mes + minutos por tres fases; fuente: exportación/API/Excel/manual.",
        "use": "Solo atribuye a IA narrativa y fases efectivamente automatizadas; evita doble conteo con investigación."
      },
      {
        "q": "¿Cuántas horas semanales se dedican a preparar dossiers y localizar documentación, sin contar redacción de propuestas?",
        "type": "Numérico h/equipo/semana; acceso: repositorio organizado/carpetas dispersas/papel.",
        "use": "Base de investigación; limpieza y recuperación documental condicionan la cobertura."
      },
      {
        "q": "¿Cuántas reuniones necesitan acta por semana y cuánto tarda preparar/validar el acta después?",
        "type": "Nº/semana + minutos por acta; permiso de grabación: sí/no/depende.",
        "use": "Ahorro solo sobre elaboración del acta; sin permiso elimina transcripción de esas reuniones."
      },
      {
        "q": "¿Cuántos hilos o correos rutinarios a clientes se resuelven por semana y cuánto tiempo requieren?",
        "type": "Nº/semana + min/hilo; % ya cubierto por plantillas/IA.",
        "use": "Base de correo; descuenta automatización existente y excluye propuestas/actas."
      },
      {
        "q": "¿Qué herramientas se usan y permiten exportar datos o conectarse por API?",
        "type": "Multiselección M365/Google Workspace/CRM/gestor proyectos/CAD-BIM/Excel/ninguna + API sí/no/no sé.",
        "use": "Coste incremental de licencias e integración; evita recomendar sustituir software ya pagado."
      },
      {
        "q": "¿Cómo se cobra y cuál es el ticket mediano sin IVA ni inversión en medios repercutida?",
        "type": "Selección horas/proyecto/retainer/resultados/mixto + importe/moneda/periodicidad; horas vendidas.",
        "use": "Distingue ahorro de coste, capacidad disponible y pérdida de facturación por reducción de horas."
      },
      {
        "q": "¿Qué porcentaje de entregables requiere revisión técnica o legal y cuántos minutos consume esa validación?",
        "type": "% + min/entregable; datos sensibles sí/no; restricciones contractuales sí/no.",
        "use": "Reduce cobertura automatizable y añade control humano; bloquea cálculo de seguridad autónomo."
      },
      {
        "q": "¿Qué IA se usa ya, cuánto se paga y qué proporción del tiempo liberado se puede reutilizar en trabajo vendible?",
        "type": "Uso nunca/ocasional/semanal/integrado; gasto mensual/moneda; reutilización 0/25/50/75/100%; presupuesto y responsable.",
        "use": "Calcula ahorro incremental, neto y realizable; prueba disposición a pagar sin darla por demostrada."
      }
    ],
    "S10": [
      {
        "q": "¿Qué actividad autorizada se realiza y qué productos se median?",
        "type": "Multiselección corredor/agente exclusivo/agente vinculado/ajustador/mediador crédito/asesor inversión/otro; ramos auto/hogar/comercial/vida/salud/inversión/hipotecas.",
        "use": "Delimita tareas y regulación; impide aplicar una plantilla de seguros a crédito/inversión."
      },
      {
        "q": "¿Cuántas personas trabajan en servicio, administración, comerciales/asesores y dirección, y con qué jornada?",
        "type": "Tabla personas/FTE + h/semana por rol; incluye propietario sí/no.",
        "use": "Capacidad total y coste; no multiplicar horas-persona por empleados otra vez."
      },
      {
        "q": "¿Cuántas pólizas activas y clientes hay, y cuántas renovaciones/operaciones se gestionan al mes?",
        "type": "Nº pólizas + clientes + renovaciones/mes; operaciones financieras en campo separado.",
        "use": "Repetición y estacionalidad; pólizas y clientes no son intercambiables."
      },
      {
        "q": "¿Cuántas solicitudes entran por semana, por qué canal y cuántos minutos tarda clasificarlas y pedir faltantes?",
        "type": "Nº + min/solicitud; email/WhatsApp/teléfono/portal/papel; % rutinarias.",
        "use": "Base de intake; separa clasificación de asesoramiento y extracción posterior."
      },
      {
        "q": "¿Cuántos documentos/páginas se procesan por semana y qué porcentaje es PDF legible, escaneado o papel?",
        "type": "Nº documentos/páginas + matriz % por formato; min/documento + tasa error crítica.",
        "use": "Calcula OCR, consumo por página, cobertura y validación; no atribuye a IA trabajo ya estructurado."
      },
      {
        "q": "¿Cuántas ofertas o pólizas se comparan al mes, cuántas versiones y cuánto tarda la prelectura y revisión final?",
        "type": "Nº comparaciones + documentos/caso + min prelectura/revisión; RAMO.",
        "use": "Base comparación, coste de control y sensibilidad de cobertura; revisión nunca igual a cero por defecto."
      },
      {
        "q": "¿Cuántas renovaciones reciben comunicación personalizada y cuánto tarda prepararla desde datos validados?",
        "type": "Nº/mes + min/renovación + % contactadas; incluye llamadas sí/no.",
        "use": "Distingue tiempo ahorrado del incremento de cobertura de clientes; evita doble conteo con extracción/servicio."
      },
      {
        "q": "¿Cuántas consultas rutinarias se atienden cada semana y cuántas requieren consejo, siniestro o decisión?",
        "type": "Nº + min/consulta; % rutina/asesoramiento/siniestro; escalado humano sí/no.",
        "use": "Porcentaje elegible; bloquea decisiones autónomas y preserva atención compleja."
      },
      {
        "q": "¿Qué sistema de cartera/CRM se usa y con cuántas aseguradoras o entidades se puede conectar/exportar?",
        "type": "Texto sistema + nº entidades; API/EIAC/exportación/manual; permisos de lectura/escritura.",
        "use": "Coste de integración y cobertura real; portales sin API no tienen ahorro garantizado."
      },
      {
        "q": "¿Cuánto tiempo se dedican a checklist, registro de necesidades e idoneidad y documentación de llamadas?",
        "type": "h/equipo/semana por dos actividades; permiso grabación sí/no/depende; revisor asignado sí/no.",
        "use": "Base administrativa y actas sin duplicar; costes de consentimiento, archivo y revisión."
      },
      {
        "q": "¿Cuál es el ingreso anual propio por cliente/póliza y el gasto mensual de software e IA?",
        "type": "Comisión/honorario/otros por separado, importe/moneda; prima intermediada en campo separado; gasto fijo y variable.",
        "use": "ROI con ingreso propio, no primas; coste incremental y conciliación de comisiones."
      },
      {
        "q": "¿Qué controles de IA existen y qué proporción del tiempo liberado se puede reutilizar realmente?",
        "type": "Política escrita/no; cuenta empresarial/no; revisión 100%/muestra/no; datos salud sí/no; uso actual nunca/ocasional/semanal/integrado; reutilización 0/25/50/75/100%; presupuesto/moneda.",
        "use": "Riesgo, adopción incremental y ahorro realizable; si controles insuficientes, solo piloto restringido, no promesa de producción."
      }
    ]
  }
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze) }
  return value
}
freeze(ORIGINAL)
// Explicit workload hypothesis, NOT an observed Spanish sector average. Keep the frozen snapshot unchanged.
const TYPICAL_REPETITIVE_SHARE = 0.2
const TYPICAL_PROCESSES_NOTICE = 'Ejemplo con datos típicos de tu sector; añade tus procesos para afinar'
const CONVENTIONAL_NOTICE = 'Ahorro convencional pendiente de medición; no se ha cuantificado. Cero en el escenario de IA no implica ausencia de ahorro sin IA.'
function typicalTeamHoursWeekly(sector: ReferenceSector, employees: number, intensity: number): number[] {
  const totalWeight = sector.tasks.reduce((value, task) => value + task.h, 0)
  const repetitiveWeekly = employees * 40 * Math.min(1, TYPICAL_REPETITIVE_SHARE * intensity)
  return sector.tasks.map(task => totalWeight > 0 ? repetitiveWeekly * task.h / totalWeight : 0)
}
/** Estimated team hours/month, not a measurement. UI may show/edit this reference without submitting it automatically. */
export function typicalTaskHours(input: Pick<SavingsInput, 'sector' | 'employees' | 'intensity'>, taskId: number): number {
  const sector = ORIGINAL.sectors[input.sector]
  const index = sector.tasks.findIndex(task => task.i === taskId)
  return index < 0 ? 0 : typicalTeamHoursWeekly(sector, input.employees, input.intensity)[index] * ORIGINAL.global.weeksMonth
}
export const SECTORS = freeze((Object.keys(ORIGINAL.sectors) as SectorId[]).map(id => {
  const sector = ORIGINAL.sectors[id]
  const weekly = typicalTeamHoursWeekly(sector, 10, 1)
  return { id, name: sector.name, short: sector.short, cases: sector.cases.slice(), risk: sector.risk, tasks: sector.tasks.map((task, index) => ({ id: task.i, name: task.name, hoursPerWeek: weekly[index], question: task.q || `¿Cuántas horas mensuales dedica el equipo a ${task.name.toLowerCase()}?`, unit: task.unit || 'horas/mes', typicalVolume: task.h > 0 ? task.vol * weekly[index] / task.h : 0, minutesPerUnit: task.min })) }
}))
export const MATURITY_DIMENSIONS = freeze(ORIGINAL.dimensions.map(dimension => ({ id: dimension.id, name: dimension.name, questions: dimension.q.map(question => ({ id: question.id, text: question.q })), recommendation: dimension.fix })))
export const PAID_BLOCKERS = freeze(ORIGINAL.blockers.slice())
export const PAID_SECTOR_QUESTIONS = freeze(Object.fromEntries(SECTORS.map(sector => {
  const supplied = ORIGINAL.sectorQuestions[sector.id]
  const questions = supplied ? supplied.map((question, index) => ({ id: `s${index + 1}`, text: question.q, type: question.type, use: question.use })) : sector.tasks.map((task, index) => ({ id: `s${index + 1}`, text: task.question, type: `${task.unit}; minutos por unidad y horas mensuales medias, sin datos de personas.`, use: 'Pregunta de tarea del prototipo original. Contrastar volumen real, revisión y excepciones antes de estimar; no sustituye un cuestionario sectorial ampliado.' }))
  return [sector.id, questions]
})) as Record<SectorId, { id: string; text: string; type: string; use: string }[]>)
export const REFERENCE_SOURCES = freeze([
  { title: 'Snapshot del prototipo y Modelo_calculo_Simulador_IA.xlsx: Escenarios, Tareas, Iniciativas, Coste_hora y Validación', asOf: '2026-11-25', source: 'Documentos facilitados; precios y casos no revalidados para contratación actual.' },
  { title: 'Microsoft Copilot: enlace consignado en el informe de referencia', asOf: '2026-11-25', source: 'https://www.microsoft.com/en-us/copilot/pricing/business' },
  { title: 'Google Workspace: enlace consignado en el informe de referencia', asOf: '2026-11-25', source: 'https://workspace.google.com/pricing/' },
  { title: 'ChatGPT Business: enlace consignado en el informe de referencia', asOf: '2026-11-25', source: 'https://help.openai.com/en/articles/8792828-chatgpt-business-overview' },
])
export const CALIBRATION_SOURCES = freeze([
  { title: 'Humlum y Vestergaard · Large Language Models, Small Labor Market Effects', asOf: '2025-05', source: 'https://www.nber.org/system/files/working_papers/w33777/revisions/w33777.rev0.pdf', note: 'Encuestas en Dinamarca: ahorro declarado medio del 2,8 % de la jornada entre usuarios, con diferencias por ocupación y apoyo empresarial. No es una media de pymes españolas ni un porcentaje de tareas repetitivas.' },
  { title: 'Bick, Blandin y Deming · The State of Generative AI Adoption in 2025', asOf: '2025-11-13', source: 'https://www.stlouisfed.org/on-the-economy/2025/nov/state-generative-ai-adoption-2025', note: 'Encuestas estadounidenses de 2025: ahorro declarado del 1,6 % de todas las horas, incluyendo no usuarios. Su denominador ya incorpora adopción; no se multiplica otra vez ni se usa como coeficiente de cada tarea.' },
  { title: 'Government Digital Service · Microsoft 365 Copilot Experiment', asOf: '2025-06', source: 'https://assets.publishing.service.gov.uk/media/683db42bd23a62e5d32680d0/M365_Copilot_Experiment_Findings_Report.pdf', note: 'Piloto británico con 20.000 empleados públicos y 7.115 respuestas: 26 minutos diarios declarados. No determina cómo se reutilizó el tiempo ni demuestra ahorro de caja o resultados transferibles a una pyme española.' },
])
const SCENARIOS: ScenarioId[] = ['pru', 'pro', 'opt']
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const money = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(value)
const number = (value: number) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value)
const ramp = (month: number, duration: number) => month <= 0 ? 0 : Math.min(1, (month - 1) / (duration - 1))
// First month from which cumulative value remains non-negative through month 36.
function payback(cumulative: number[]): number | null {
  let recovered: number | null = null
  for (let month = cumulative.length - 1; month >= 0; month--) { if (cumulative[month] >= 0) recovered = month + 1; else break }
  return recovered
}
function maturity(answers: (number | null)[]): MaturityResult {
  const dimensions = MATURITY_DIMENSIONS.map((dimension, index) => {
    const known = answers.slice(index * 3, index * 3 + 3).filter((value): value is number => value !== null)
    return { id: dimension.id, name: dimension.name, score: known.length >= 2 ? 100 * sum(known) / (4 * known.length) : null, answered: known.length, recommendation: dimension.recommendation }
  })
  const complete = dimensions.every(dimension => dimension.score !== null)
  const score = complete ? sum(dimensions.map(dimension => dimension.score!)) / dimensions.length : 50
  return { score, complete, dimensions, band: !complete ? 'No evaluada (referencia 50, no una evaluación)' : score < 25 ? 'Preparar fundamentos' : score < 50 ? 'Prueba asistida de bajo riesgo' : score < 75 ? 'Piloto acotado' : 'Ampliar de forma controlada' }
}
const withoutAI: Record<string, string> = {
  ASIS: 'Plantillas, respuestas guardadas y biblioteca documental revisada usando la ofimática ya contratada.',
  ACTAS: 'Plantilla de acta y funciones de reunión ya incluidas; confirmar permisos antes de grabar.',
  OCR: 'Factura electrónica estructurada, buzón único, importación y reglas del programa actual antes de añadir OCR.',
  LEGAL: 'Fuentes públicas y repositorio de documentos revisados; la firma y el criterio profesional siguen siendo humanos.',
  CHAT: 'FAQ verificadas, formularios, respuestas guardadas y rutas de atención con escalado humano.',
}

type Flow = { initiative: ReferenceInitiative; tasks: TaskResult[]; values: number[]; costs: number[]; license: number[]; implementation: number[]; upkeep: number[]; potentialMonthly: number; valueMonthly: number; hoursUseful: number; hoursFreed: number; adoption: number; capture: number; tool: string }
function calculateSavingsModel(input: SavingsInput, assessedMaturity: MaturityResult): SavingsResult {
  const G = ORIGINAL.global, country = ORIGINAL.country, sector = ORIGINAL.sectors[input.sector]
  const hasMeasurements = input.processes.length > 0
  const taskHours = sector.tasks.map(task => {
    const declared = input.processes.find(process => process.taskId === task.i)
    return declared ? declared.hoursPerMonth / G.weeksMonth : hasMeasurements ? 0 : typicalTaskHours(input, task.i) / G.weeksMonth
  })
  // Keep the original size, readiness, user, training and phase formulas; no intermediate rounding.
  const costH = (profile: ProfileId) => input.advanced.hourlyValue ?? country.costH[profile]
  const consultantRate = input.advanced.consultantRate ?? country.consultLocal
  const readiness = 0.75 + G.readinessSlope * assessedMaturity.score / 100
  const externalShare = G.implModes[input.advanced.implementation].ext
  const implementationHour = externalShare * consultantRate + (1 - externalShare) * G.internalSlow * costH('GER')
  const sizeFactor = Math.min(2, Math.max(0.8, 0.75 + 0.025 * input.employees))
  function makeFlow(initiative: ReferenceInitiative, scenarioId: ScenarioId): Flow {
    const scenario = ORIGINAL.scen[scenarioId], adoption = Math.min(1, scenario.adopt * readiness)
    const capture = input.advanced.captureMax === null ? scenario.capture : Math.min(scenario.capture, input.advanced.captureMax)
    const start = G.phaseStart[String(initiative.phase)]
    const users = initiative.userShare > 0 ? Math.max(1, Math.round(input.employees * initiative.userShare)) : 0
    const trainees = users || Math.max(1, Math.round(input.employees * 0.2))
    const tasks = initiative.tasks.map(index => {
      const task = sector.tasks[index], process = input.processes.find(item => item.taskId === task.i)
      const hoursWeekly = taskHours[index], hoursMonthly = hoursWeekly * G.weeksMonth
      const automation: Automation = process?.automation ?? 'no-se'
      // Conventional-only work is shown for prioritisation, not sold as an AI saving.
      const technicalRate = automation === 'sin-ia' ? 0 : task.pct[scenario.pctIdx]
      const hoursFreedMonthly = hoursMonthly * technicalRate * adoption, hoursUsefulMonthly = hoursFreedMonthly * capture
      const conventionalAlternative = withoutAI[initiative.type] ?? 'Ordenar datos, formularios y reglas del software actual; probar importación o integración convencional antes de comprar IA.'
      return { id: task.i, name: task.name, profile: ORIGINAL.profiles.find(profile => profile.id === task.prof)!.name, hourlyCost: costH(task.prof), hoursWeekly, hoursMonthly, technicalRate, hoursFreedMonthly, hoursUsefulMonthly, timeValueMonthly: hoursUsefulMonthly * costH(task.prof), selected: false, initiativeId: initiative.id, automation, information: process?.information.slice() ?? [], priority: (hoursMonthly >= 40 ? 'alta' : hoursMonthly >= 10 ? 'media' : 'baja') as TaskResult['priority'], withoutAI: conventionalAlternative, withAI: `${initiative.name}.` }
    })
    const activeTasks = tasks.filter(task => task.automation !== 'sin-ia' && task.hoursMonthly > 0)
    const eligibleHours = sum(activeTasks.map(task => task.hoursMonthly))
    const averageCost = eligibleHours > 0 ? sum(activeTasks.map(task => task.hoursMonthly * costH(sector.tasks[task.id].prof))) / eligibleHours : costH('ADM')
    const implementationCost = eligibleHours > 0 ? initiative.pkgH * sizeFactor * implementationHour * (1 + G.changeMgmt) * (1 + G.contingency) * (1 + scenario.overrun) : 0
    const trainingCost = eligibleHours > 0 ? trainees * initiative.trainH * averageCost + G.respH * costH('GER') : 0
    let perUser = initiative.perUserUSD, tool = initiative.tool
    if (initiative.type === 'ASIS' && (input.suite !== 'none' || input.copilotPaid)) {
      perUser = 0
      tool = input.copilotPaid ? 'Asistente empresarial ya pagado declarado; confirmar elegibilidad y cobertura, sin volver a comprar la misma licencia.' : G.suites[input.suite].asisTool!
    }
    const monthlyLicense = eligibleHours > 0 ? (initiative.fixUSD + perUser * users) * country.fxUSD : 0
    const monthlyConsumption = sum(activeTasks.map(task => sector.tasks[task.id].var * task.hoursMonthly * adoption * country.fxUSD))
    const monthlyUpkeep = eligibleHours > 0 ? initiative.maintH * implementationHour + G.govH * costH('GER') : 0
    const valueMonthly = sum(tasks.map(task => task.timeValueMonthly))
    const potentialMonthly = sum(tasks.map(task => task.hoursMonthly * task.technicalRate * costH(sector.tasks[task.id].prof)))
    const values: number[] = [], costs: number[] = [], license: number[] = [], implementation: number[] = [], upkeep: number[] = []
    for (let month = 1; month <= 36; month++) {
      const relative = month - start + 1, adoptionRamp = ramp(relative, scenario.K)
      const oneOff = relative === 1 ? implementationCost + trainingCost + (eligibleHours > 0 ? initiative.oneoffUSD * country.fxUSD : 0) : 0
      const licenses = relative >= 1 ? monthlyLicense + monthlyConsumption * adoptionRamp : 0
      const maintenance = relative >= 1 ? monthlyUpkeep : 0
      values.push(valueMonthly * adoptionRamp); implementation.push(oneOff); license.push(licenses); upkeep.push(maintenance); costs.push(oneOff + licenses + maintenance)
    }
    return { initiative, tasks, values, costs, license, implementation, upkeep, potentialMonthly, valueMonthly, hoursUseful: sum(tasks.map(task => task.hoursUsefulMonthly)), hoursFreed: sum(tasks.map(task => task.hoursFreedMonthly)), adoption, capture, tool }
  }
  const flows = Object.fromEntries(SCENARIOS.map(id => [id, sector.inits.map(initiative => makeFlow(initiative, id))])) as Record<ScenarioId, Flow[]>
  const ranked = flows.pro.map(flow => ({ flow, cost: sum(flow.costs.slice(0, 12)), ratio: sum(flow.costs) > 0 ? sum(flow.values) / sum(flow.costs) : 0 })).sort((a, b) => b.ratio - a.ratio)
  const recommended = ranked.filter(item => item.ratio >= G.ratioRecommend && item.flow.potentialMonthly > 0).map(item => item.flow.initiative.id)
  let selected: string[] = []
  if (input.budgetYear1 !== null && input.budgetYear1 > 0) {
    // Original greedy prefix by V36/C36; explicitly surface selections below the recommendation threshold.
    let spent = 0
    for (const item of ranked) { if (item.flow.potentialMonthly <= 0) continue; if (spent + item.cost > input.budgetYear1) break; spent += item.cost; selected.push(item.flow.initiative.id) }
  } else selected = recommended.length ? recommended.slice() : ranked.filter(item => item.flow.potentialMonthly > 0).slice(0, 1).map(item => item.flow.initiative.id)
  const belowThreshold = !selected.length || !selected.some(id => recommended.includes(id))
  const annualCashCap = (input.timeDestinations.includes('overtime') ? input.advanced.paidOvertimeAnnual ?? 0 : 0) + (input.timeDestinations.includes('hiring') ? input.advanced.avoidedHireAnnual ?? 0 : 0)
  const cashAction = input.timeDestinations.includes('overtime') || input.timeDestinations.includes('hiring')
  function aggregate(scenarioId: ScenarioId): SavingsScenario {
    const scenario = ORIGINAL.scen[scenarioId], plan = flows[scenarioId].filter(flow => selected.includes(flow.initiative.id))
    const cashShare = cashAction && annualCashCap > 0 ? scenario.cash : 0
    let cumulative = 0, cashCumulative = 0
    const curve = Array.from({ length: 36 }, (_, index) => {
      const value = sum(plan.map(flow => flow.values[index])), cost = sum(plan.map(flow => flow.costs[index]))
      const cash = Math.min(value * cashShare, annualCashCap / 12)
      const net = value - cost; cumulative += net; cashCumulative += cash - cost
      return { month: index + 1, value, cost, net, cumulative, cash, cashCumulative }
    })
    const investmentYear1 = sum(curve.slice(0, 12).map(month => month.cost)), timeValueYear1 = sum(curve.slice(0, 12).map(month => month.value))
    const costs36 = sum(curve.map(month => month.cost)), values36 = sum(curve.map(month => month.value))
    const potential = sum(plan.map(flow => flow.potentialMonthly)) * 12, stable = sum(plan.map(flow => flow.valueMonthly)) * 12
    const adoption = Math.min(1, scenario.adopt * readiness), capture = input.advanced.captureMax === null ? scenario.capture : Math.min(scenario.capture, input.advanced.captureMax)
    const notAdopted = potential * (1 - adoption), notCaptured = potential * adoption * (1 - capture)
    const license = sum(plan.map(flow => sum(flow.license.slice(0, 12)))), implementation = sum(plan.map(flow => sum(flow.implementation.slice(0, 12)))), upkeep = sum(plan.map(flow => sum(flow.upkeep.slice(0, 12))))
    const netYear1 = timeValueYear1 - investmentYear1
    return { id: scenarioId, name: scenario.name, investmentYear1, timeValueYear1, cashYear1: sum(curve.slice(0, 12).map(month => month.cash)), netYear1, net36: values36 - costs36,
      // Without a declared positive budget, do not issue ROI ratios; other figures are labelled historical-reference simulations.
      roi12: input.budgetYear1 && investmentYear1 > 0 ? netYear1 / investmentYear1 : null, roi36: input.budgetYear1 && costs36 > 0 ? (values36 - costs36) / costs36 : null,
      payback: costs36 > 0 ? payback(curve.map(month => month.cumulative)) : null, paybackCash: cashShare > 0 && costs36 > 0 ? payback(curve.map(month => month.cashCumulative)) : null,
      hoursMonthly: sum(plan.map(flow => flow.hoursUseful)), hoursFreedMonthly: sum(plan.map(flow => flow.hoursFreed)), adoption, capture, cashShare,
      cascade: [{ label: 'Potencial técnico bruto', value: potential, type: 'base' }, { label: 'No adoptado', value: -notAdopted, type: 'delta' }, { label: 'Tiempo no aprovechado', value: -notCaptured, type: 'delta' }, { label: 'Rampa y calendario', value: -(stable - timeValueYear1), type: 'delta' }, { label: 'Licencias y consumo', value: -license, type: 'delta' }, { label: 'Implantación y formación', value: -implementation, type: 'delta' }, { label: 'Mantenimiento y gobierno', value: -upkeep, type: 'delta' }, { label: 'Neto económico hipotético año 1 (no caja)', value: netYear1, type: 'base' }],
      curve, tasks: flows[scenarioId].flatMap(flow => flow.tasks.map(task => ({ ...task, selected: selected.includes(flow.initiative.id) }))).sort((a, b) => a.id - b.id),
    }
  }
  const scenarios = Object.fromEntries(SCENARIOS.map(id => [id, aggregate(id)])) as Record<ScenarioId, SavingsScenario>
  const programs = input.programs ?? [], candidates = programs.filter(program => program.usage === 'bajo').map(program => program.name)
  // Inventory is supplementary. Its unverified savings NEVER enter ROI, cash or the investment curve.
  const softwareConservative = sum(programs.filter(program => program.usage === 'bajo').map(program => program.monthlyFee * 12 * 0.2))
  const softwareLikely = sum(programs.filter(program => program.usage === 'bajo').map(program => program.monthlyFee * 12 * 0.4))
  const missingData = ['Precios, disponibilidad, elegibilidad de suites e integración actuales: confirmar con presupuesto; snapshot histórico 25-11-2026, no oferta vigente.']
  if (!input.budgetYear1) missingData.push('No hay presupuesto positivo declarado ni oferta de implantación aprobada: ROI no emitido; inversión, netos y recuperación son solo simulaciones de referencia, no beneficio realizable.')
  if (!hasMeasurements) missingData.push(TYPICAL_PROCESSES_NOTICE)
  if (cashAction && annualCashCap === 0) missingData.push('Falta importe real de extras o contratación evitable: caja estimada cero aunque se haya elegido ese destino.')
  if (!assessedMaturity.complete) missingData.push('Madurez no evaluada por completo: referencia 50/100, no una puntuación de la empresa.')
  if (!ORIGINAL.sectorQuestions[input.sector]) missingData.push('El original no contiene cuestionario sectorial ampliado para este sector: se reutilizan sus preguntas de tarea y hará falta ampliación humana.')
  const assumptions = [
    'Cálculo local por reglas del prototipo y XLSX facilitados, no IA generativa. Sin llamadas externas ni envío de respuestas; borrador pendiente de revisión humana.',
    'España y EUR exclusivamente. Precios, tipos de cambio (1 USD = 0,9121590805 EUR), costes por perfil y tarifa de implantador son referencias del 25-11-2026 del material original, no presupuestos ni precios vigentes verificados.',
    'Base temporal original: horas/mes = horas/semana × 4,33 (~52 semanas/año). Se conserva para reproducir el XLSX, no se sustituye por 46 semanas; usar una media anual representativa, no una semana pico. Valor por perfil según snapshot; no se leen datos de personas.',
    'Horas que podríais ahorrar = dedicación × porcentaje técnico de la tarea × adopción (F). Su equivalencia anual en régimen suma F × coste-hora del perfil × 12 para todas las tareas cuantificadas, sin aprovechamiento ni rampa. El coste respeta el ajuste avanzado de valor/hora, también con captura cero. De ellas, tiempo reaprovechable = horas ahorradas × aprovechamiento (U); solo U se usa como valor del tiempo en las finanzas. F y U no se suman. Adopción base prudente/probable/optimista 35/60/80 %, aprovechamiento 25/50/70 % y rampa 10/6/4 meses; adopción × (0,75 + 0,5 × madurez/100). Son hipótesis del prototipo, no coeficientes obtenidos de los estudios externos.',
    'El resumen de oportunidad suma todos los procesos cuantificados, no solo las iniciativas elegidas para invertir. El plan financiero conserva sus propios costes, selección y resultados, incluidos los negativos. No se atribuye al plan el ahorro de procesos que quedan fuera de él ni se promete que compense implantar todos.',
    'El año 1 suma las horas F y el valor reutilizable U mes a mes con arranque gradual; no multiplica por doce el ritmo estable. Se distingue de la equivalencia anual F en régimen del resumen. La primera fase se estabiliza en el mes 6 probable y 10 prudente. Con fases posteriores el conjunto puede tardar hasta el mes 12 probable y 16 prudente: no se promete régimen completo entre los meses 6 y 12 para todos los casos.',
    'Implantación = paquete original × factor de tamaño (0,8–2) × tarifa según modo × 1,20 gestión del cambio × 1,15 contingencia; prudente añade 25 %. Se añaden formación, licencias incrementales, consumo, mantenimiento y gobierno. Fases originales: meses 1/4/7; el plazo para empezar expresa intención y no cambia el cálculo.',
    'Las horas y su valor son capacidad, no dinero en caja ni reducción automática de plantilla. Solo extras/subcontratación o contratación evitada pueden activar caja: parte del valor U del plan seleccionado (5/20/45 %), limitada al gasto anual declarado, nunca sumada otra vez al valor del tiempo. La equivalencia F del resumen no amplía esa caja.',
    'La inversión, neto económico y recuperación de las curvas son simulaciones condicionales con costes de referencia; no son ROI definitivo, presupuesto, garantía ni ahorro neto contratado. Sin presupuesto positivo no se publica ROI. Impuestos, ayudas e ingresos adicionales no modelados.',
    'Selección original por valor/coste a 36 meses ≥1,2 en probable; con presupuesto positivo, prefijo por ratio mientras cabe año 1. Una selección que no supera el umbral se señala; tener dinero para ella no la convierte en recomendable.',
    'Inventario opcional: cuota TOTAL por programa/mes ×12, nunca por usuario; cada fila debe ser un contrato distinto sin duplicar facturas. Solo uso bajo aporta hipótesis suplementaria 20/40 % (regla propia prudente, no evidencia del original); no entra en curva, caja ni ROI.',
    'Uso bajo significa candidato a revisión, no recomendación de baja. Antes de dejar un programa: verificación humana de dependencias, permanencias, exportar información y comprobar recuperación, obligaciones de conservación contable y RGPD. Ningún programa se retira automáticamente.',
    hasMeasurements ? 'Los procesos declarados sustituyen por completo la base típica; tareas no declaradas son cero. Sus horas no se escalan por plantilla ni intensidad. No duplicar horas entre tareas ni comprar de nuevo una función ya incluida.' : 'ESTIMADO: dedicación repetitiva mensual = personas × 40 h/semana × 4,33 × min(1, 20 % × multiplicador de trabajo repetitivo). El 20 % es un supuesto visible y editable mediante el multiplicador o las horas propias, no una media sectorial española verificada. Se reparte entre tareas según sus pesos históricos; la plantilla se aplica una sola vez. Los estudios sirven de contraste, no validan este porcentaje. Medir volumen, revisión y excepciones antes de decidir.',
    'Las fuentes externas distinguen ahorro declarado de tiempo, productividad y efecto económico. Se usa su alcance original y no se convierten en porcentajes de ahorro garantizado para toda la plantilla. Los rangos cuantifican la ruta con IA del prototipo; la alternativa convencional se compara, pero su ahorro no se suma sin medirlo.',
    CONVENTIONAL_NOTICE,
    'Todas las opciones con IA requieren propuestas revisadas por una persona, sin decisiones autónomas ni acciones irreversibles.',
    'Los casos de sector se transcriben del material de referencia y conservan sus reservas (proveedor/estimación/ensayo); no han sido revalidados ni garantizan resultados transferibles. No es asesoramiento legal ni auditoría de cumplimiento.',
    'Un Copilot/asistente ya pagado solo evita la licencia incremental de la iniciativa asistente compatible; no convierte todas las herramientas ni todos sus consumos en gratuitos. Confirmar planes, permisos y cobertura contractual.',
    ...missingData.filter(item => item !== TYPICAL_PROCESSES_NOTICE),
  ]
  const likely = scenarios.pro, conservative = scenarios.pru
  const totalHours = sum(taskHours) * G.weeksMonth
  const score = totalHours > 0 ? Math.round(Math.min(100, likely.hoursMonthly / totalHours * 100)) : 0
  return { kind: 'ahorro', annualConservative: conservative.timeValueYear1 + softwareConservative, annualLikely: likely.timeValueYear1 + softwareLikely, softwareConservative, softwareLikely,
    hoursConservative: conservative.hoursMonthly * 12, hoursLikely: likely.hoursMonthly * 12, timeValueConservative: conservative.timeValueYear1, timeValueLikely: likely.timeValueYear1,
    candidates, steps: ['Medir procesos manuales y dispersos: horas mensuales, datos en Excel/correo/papel/varios programas, responsable y alternativa sin IA antes de comprar.', 'Probar una tarea de prioridad alta en modo propuesta revisada; comparar tiempo y errores incluidos revisión, excepciones y protección de datos.', 'Revisar con un consultor de Internet Operadores presupuesto, precios actuales, dependencias y resultados; ampliar lo que funciona o parar. No cancelar programas sin exportación y verificación humana.'],
    assumptions, score, summary: `Estimación, no garantía. ${belowThreshold ? 'El plan no supera el umbral de recomendación con los supuestos de referencia.' : 'Hay iniciativas candidatas para un piloto, pendientes de medición y presupuesto.'} Plan de inversión seleccionado, escenario probable: ${number(likely.hoursMonthly)} horas/mes reaprovechables; valor del tiempo año 1 ${money(likely.timeValueYear1)}; caja separada ${money(likely.cashYear1)}. Estas cifras del plan no describen toda la oportunidad de tiempo de los procesos. Las cuotas potenciales del inventario (${money(softwareLikely)}/año) son brutas y no están incluidas en el neto de la curva. Índice de oportunidad ${score}/100: porcentaje de capacidad de las tareas que el plan IA cuantificado permite aprovechar, no madurez ni probabilidad de éxito.`,
    sector: { id: input.sector, name: sector.name, cases: sector.cases.slice(), risk: sector.risk }, scenarios, tasks: likely.tasks,
    initiatives: ranked.map(item => ({ id: item.flow.initiative.id, name: item.flow.initiative.name, tool: `${item.flow.tool} [referencia 25-11-2026; confirmar precio actual]`, phase: item.flow.initiative.phase, investmentYear1: item.cost, valueCostRatio36: item.ratio, selected: selected.includes(item.flow.initiative.id), recommended: recommended.includes(item.flow.initiative.id) })),
    selected, recommended, belowThreshold, budgetKnown: !!input.budgetYear1, missingData, pricesAsOf: '2026-11-25', financialStatus: 'reference-simulation', maturity: assessedMaturity, usesTypicalProcesses: !hasMeasurements,
  }
}
export function calculateSavings(input: SavingsInput): SavingsResult {
  return calculateSavingsModel(savingSchema.parse(input), maturity(Array.from({ length: 18 }, () => null)))
}

/** Shared UI/PDF opportunity: all quantified processes, with effort, reusable capacity and investment plan kept distinct. */
export function savingsQuickSummary(result: SavingsResult): SavingsQuickSummary {
  const priority = { alta: 0, media: 1, baja: 2 }
  const phase = (task: TaskResult) => result.initiatives.find(initiative => initiative.id === task.initiativeId)?.phase ?? 4
  function opportunity(id: ScenarioId) {
    const tasks = result.scenarios[id].tasks.filter(task => task.automation !== 'sin-ia' && task.hoursMonthly > 0)
    const duration = ORIGINAL.scen[id].K
    const start = (task: TaskResult) => ORIGINAL.global.phaseStart[String(phase(task))] ?? ORIGINAL.global.phaseStart['3']
    const at = (month: number, value: boolean) => sum(tasks.map(task => (value ? task.timeValueMonthly : task.hoursFreedMonthly) * ramp(month - start(task) + 1, duration)))
    const hoursYear1 = sum(Array.from({ length: 12 }, (_, index) => at(index + 1, false)))
    return {
      technicalHoursMonthly: sum(tasks.map(task => task.hoursMonthly * task.technicalRate)),
      hoursMonthly: sum(tasks.map(task => task.hoursFreedMonthly)),
      reusableHoursMonthly: sum(tasks.map(task => task.hoursUsefulMonthly)),
      hoursYear1, averageHoursMonthlyYear1: hoursYear1 / 12,
      hoursMonth6: at(6, false), hoursMonth12: at(12, false),
      regimeFromMonth: Math.max(0, ...tasks.filter(task => task.hoursFreedMonthly > 0).map(task => start(task) + duration - 1)),
      annualRegimeTimeValue: sum(tasks.map(task => task.hoursFreedMonthly * task.hourlyCost * 12)),
      annualTimeValue: sum(Array.from({ length: 12 }, (_, index) => at(index + 1, true))),
    }
  }
  const conservative = opportunity('pru'), likely = opportunity('pro')
  const range = (key: keyof typeof conservative): SavingsRange => ({ conservative: conservative[key], likely: likely[key] })
  const startingProcesses = result.tasks
    .filter(task => task.selected && result.selected.includes(task.initiativeId) && task.hoursMonthly > 0 && task.hoursUsefulMonthly > 0)
    .slice().sort((a, b) => priority[a.priority] - priority[b.priority] || phase(a) - phase(b) || b.hoursUsefulMonthly - a.hoursUsefulMonthly || a.id - b.id)
    .slice(0, 3).map(task => ({ id: String(task.id), name: task.name }))
  return {
    repetitiveHoursMonthly: sum(result.tasks.map(task => task.hoursMonthly)),
    technicalHoursMonthly: range('technicalHoursMonthly'), hoursMonthly: range('hoursMonthly'),
    reusableHoursMonthly: range('reusableHoursMonthly'), hoursYear1: range('hoursYear1'),
    averageHoursMonthlyYear1: range('averageHoursMonthlyYear1'), hoursMonth6: range('hoursMonth6'), hoursMonth12: range('hoursMonth12'),
    regimeFromMonth: range('regimeFromMonth'), annualTimeValue: range('annualTimeValue'),
    annualRegimeTimeValue: range('annualRegimeTimeValue'),
    planHoursMonthly: { conservative: result.scenarios.pru.hoursMonthly, likely: result.scenarios.pro.hoursMonthly },
    planAnnualTimeValue: { conservative: result.scenarios.pru.timeValueYear1, likely: result.scenarios.pro.timeValueYear1 },
    startingProcesses,
    firstStep: startingProcesses.length
      ? `Mide durante una semana «${startingProcesses[0].name}»: tiempo, errores y revisión; compara la alternativa sin IA antes de iniciar un piloto.`
      : 'Mide un proceso real y compara la alternativa sin IA antes de invertir; con estos datos no hay procesos con ahorro de tiempo cuantificado dentro del plan.',
    usesTypicalProcesses: result.usesTypicalProcesses,
  }
}

export const CYBER_QUESTIONS = freeze([
  { id: 'copias', category: 'Copias', text: '¿Hay copias automáticas y separadas de la información esencial, con una copia protegida frente a cambios accidentales?', recommendation: 'Comprobar copias automáticas separadas y protegidas, alertas de fallo y una persona responsable; no borrar el original hasta validar la copia.', weight: 5 },
  { id: 'restauracion', category: 'Restauración', text: '¿Se ha probado y documentado recientemente la restauración de una copia con datos de prueba?', recommendation: 'Probar una restauración controlada con datos de prueba y documentar tiempo de recuperación, responsable y resultado.', weight: 5 },
  { id: 'contrasenas', category: 'Identidad', text: '¿Se usan contraseñas únicas por servicio y un gestor empresarial aprobado, sin compartir cuentas?', recommendation: 'Usar contraseñas únicas y un gestor empresarial aprobado; retirar cuentas compartidas. No comunicar contraseñas a quien revisa este test.', weight: 4 },
  { id: 'mfa', category: 'Identidad', text: '¿Está activada la autenticación multifactor (MFA) en correo, administración y acceso remoto?', recommendation: 'Activar MFA en correo, administración y acceso remoto con métodos aprobados y recuperación custodiada; verificar cobertura con el responsable.', weight: 5 },
  { id: 'correo', category: 'Correo', text: '¿El correo empresarial dispone de protección gestionada frente a mensajes y adjuntos sospechosos?', recommendation: 'Revisar con el proveedor la protección del correo, alertas y proceso de cuarentena sin abrir adjuntos sospechosos.', weight: 4 },
  { id: 'phishing', category: 'Correo', text: '¿Se verifican por un canal conocido los cambios de pago o solicitudes urgentes y se sabe cómo avisar de un mensaje sospechoso?', recommendation: 'Verificar solicitudes de pago o cambios bancarios por un canal conocido y establecer un canal sencillo para avisar de mensajes sospechosos.', weight: 3 },
  { id: 'wifi', category: 'Red', text: '¿La red wifi de invitados está separada de los equipos y recursos de trabajo?', recommendation: 'Separar invitados de la red de trabajo y revisar la configuración con un técnico autorizado.', weight: 2 },
  { id: 'actualizaciones', category: 'Equipos', text: '¿Se instalan y supervisan actualizaciones de sistemas y aplicaciones dentro de un plazo definido?', recommendation: 'Inventariar equipos y aplicaciones, aplicar actualizaciones mantenidas y registrar fallos con una persona responsable.', weight: 4 },
  { id: 'antivirus', category: 'Equipos', text: '¿Los equipos disponen de protección antimalware activa, actualizada y supervisada?', recommendation: 'Verificar protección antimalware activa y actualizada en todos los equipos y quién atiende sus alertas.', weight: 3 },
  { id: 'teletrabajo', category: 'Trabajo remoto', text: '¿El teletrabajo usa equipos y accesos remotos aprobados, protegidos y revocables?', recommendation: 'Usar equipos gestionados y acceso remoto aprobado con MFA; evitar accesos directos no supervisados y revisar dispositivos perdidos.', weight: 3 },
  { id: 'accesos', category: 'Accesos', text: '¿Cada persona tiene solo los permisos necesarios y se retiran accesos al cambiar de puesto o salir?', recommendation: 'Revisar permisos por función, separar administración del uso diario y retirar de inmediato accesos de bajas y proveedores que ya no los necesitan.', weight: 4 },
  { id: 'rgpd', category: 'Protección de datos', text: '¿Se han identificado los datos personales, sus responsables, plazos de conservación y contratos de proveedores que los tratan?', recommendation: 'Inventariar tratamientos, revisar minimización, conservación y contratos de encargado con asesoramiento competente; este test no acredita cumplimiento del RGPD.', weight: 3 },
  { id: 'continuidad', category: 'Continuidad', text: '¿Existe un plan sencillo de incidentes y continuidad con responsables, contactos y forma de seguir trabajando?', recommendation: 'Documentar responsables, contactos por canal alternativo, prioridades y procedimiento de continuidad; practicarlo de forma controlada.', weight: 4 },
  { id: 'proveedores', category: 'Proveedores', text: '¿Se revisan los accesos de proveedores y las opciones de exportación y recuperación al terminar el servicio?', recommendation: 'Revisar accesos y responsabilidades de proveedores, ubicación de datos, exportación y devolución o borrado al finalizar el servicio.', weight: 2 },
  { id: 'formacion', category: 'Personas', text: '¿El equipo recibe formación práctica periódica y sabe a quién avisar ante un incidente?', recommendation: 'Realizar formación breve y práctica sobre mensajes sospechosos, uso de datos y aviso temprano de incidentes sin culpabilizar al equipo.', weight: 3 },
])
export function calculateCyber(input: CyberInput): CyberResult {
  const { answers } = cyberSchema.parse(input)
  const penalty = { si: 0, parcial: 0.5, no: 1, 'no-se': 1 }
  const weightedRisk = 100 * sum(CYBER_QUESTIONS.map((question, index) => question.weight * penalty[answers[index]])) / sum(CYBER_QUESTIONS.map(question => question.weight))
  const criticalGaps = [0, 1, 3].filter(index => answers[index] === 'no' || answers[index] === 'no-se').length
  const score = Math.min(100, Math.max(Math.round(weightedRisk), criticalGaps >= 2 ? 75 : criticalGaps === 1 ? 50 : 0))
  const risk: CyberResult['risk'] = score >= 75 ? 'critico' : score >= 50 ? 'alto' : score >= 25 ? 'medio' : 'bajo'
  const priorities = CYBER_QUESTIONS.map((question, index) => ({ question, index, penalty: penalty[answers[index]], critical: [0, 1, 3].includes(index) && penalty[answers[index]] === 1 }))
    .sort((a, b) => Number(b.critical) - Number(a.critical) || b.penalty * b.question.weight - a.penalty * a.question.weight || b.question.weight - a.question.weight || a.index - b.index)
  const steps = priorities.slice(0, 3).map(item => `${answers[item.index] === 'si' ? 'Mantener y verificar periódicamente' : answers[item.index] === 'no-se' ? 'Verificar con una persona responsable antes de darlo por cubierto' : 'Prioridad de mejora'}: ${item.question.recommendation}`)
  return { kind: 'ciberseguridad', score, risk, steps, assumptions: [
    'Autocomprobación local por reglas, sin IA generativa ni llamadas externas. No solicita contraseñas, claves, documentos ni datos sensibles.',
    'Índice de riesgo 0–100 (más alto, mayor riesgo orientativo): media ponderada de 15 controles. Sí=0; parcial=0,5; no=1; no sé=1. Pesos 2–5 visibles en el modelo; lo desconocido no se considera seguro.',
    'Copias, restauración y MFA son críticos: un no/no sé fija al menos 50 (alto); dos fijan al menos 75 (crítico). Se priorizan estas carencias antes de otras recomendaciones para no diluirlas en la media.',
    'Umbrales: bajo <25; medio 25–49; alto 50–74; crítico 75–100. No son probabilidades de sufrir un ataque ni una certificación; incluso un riesgo bajo no asegura seguridad.',
    'Solo se usan respuestas declaradas, no comprobación técnica ni búsqueda de vulnerabilidades. El resultado no es una auditoría de seguridad ni acredita cumplimiento legal global o RGPD.',
    'Las tres recomendaciones requieren revisión humana de un consultor de Internet Operadores o un responsable competente; si todos los controles se declaran cubiertos, son comprobaciones de mantenimiento, no nuevas carencias.',
  ], summary: `Riesgo orientativo ${risk}: ${score}/100. ${answers.includes('no-se') ? 'Hay controles desconocidos que requieren verificación humana. ' : ''}Estimación, no garantía. Riesgo bajo no asegura seguridad; este test no es una auditoría ni una certificación.` }
}
export function calculatePaidDiagnostic(input: PaidDiagnosticInput): PaidDiagnosticResult {
  const validated = paidDiagnosticSchema.parse(input), assessed = maturity(validated.maturity)
  // Billing by the hour cannot be silently reinterpreted as avoided spend.
  const savingsInput: SavingsInput = validated.billing === 'hourly' ? { ...validated.savings, timeDestinations: ['capacity'] } : validated.savings
  const savings = calculateSavingsModel(savingsInput, assessed)
  const risks = validated.blockers.flatMap((active, index) => active ? [PAID_BLOCKERS[index]] : [])
  if (!validated.ownerAssigned) risks.push('No hay responsable asignado: no iniciar la implantación hasta nombrarlo.')
  if (!validated.humanReview) risks.push('Falta revisión humana: no usar salidas automáticas para decisiones o comunicaciones relevantes.')
  if (!validated.reversible) risks.push('No está asegurada la vuelta atrás: no permitir acciones irreversibles hasta validar copia y recuperación.')
  if (!validated.aiPolicy) risks.push('Falta política de uso de IA: aprobar datos permitidos, cuentas empresariales, permisos y revisión.')
  if (validated.dataTypes.some(type => ['health', 'minors', 'other-sensitive', 'unknown'].includes(type))) risks.push('Datos sensibles o desconocidos: revisión competente y autorización antes de introducir datos en una herramienta. Solo piloto con datos ficticios o anonimizados hasta resolverlo.')
  if (validated.billing === 'hourly') risks.push('Se factura por hora: liberar horas podría reducir ingresos. Caja se mantiene en cero; no se suponen ventas adicionales.')
  risks.push(savings.sector.risk)
  const missingData = savings.missingData.slice()
  const expected = PAID_SECTOR_QUESTIONS[validated.savings.sector].length
  if (validated.sectorAnswers.length < expected) missingData.push(`Cuestionario sectorial parcial: ${validated.sectorAnswers.length}/${expected} respuestas. Completar volúmenes y excepciones sin datos de terceros.`)
  if (!assessed.complete) missingData.push('Completar al menos dos respuestas por cada una de las seis áreas de madurez; «no sé» no acredita preparación.')
  if (!validated.savings.processes.length) missingData.push('Medir procesos antes del diagnóstico final; las respuestas de texto no se convierten automáticamente en cifras financieras.')
  if (savings.scenarios.pro.payback === null || savings.scenarios.pro.payback > validated.maxPaybackMonths) risks.push('El plan de referencia no cumple el plazo máximo de recuperación solicitado; revisar alcance o no invertir.')
  const phases: PaidDiagnosticResult['phases'] = [
    { phase: 1, title: 'Fundamentos y victorias rápidas · meses 1–3', actions: [`Objetivo declarado, pendiente de validación humana: ${validated.goal}`, 'Medir una línea base representativa de tiempos, errores y excepciones; definir responsable y objetivo de negocio.', 'Comparar funciones ya pagadas, automatización convencional y no hacer nada antes de añadir IA.', 'Resolver bloqueos, aprobar política de uso, cuentas empresariales, permisos, conservación y exportación.', ...assessed.dimensions.filter(dimension => dimension.score === null || dimension.score < 50).map(dimension => `${dimension.name}: ${dimension.recommendation}`)] },
    { phase: 2, title: 'Piloto controlado · meses 4–6', actions: ['Probar una tarea con datos ficticios o anonimizados en modo propuesta revisada; una persona valida cada salida relevante.', 'Registrar minutos antes/después incluyendo revisión humana, errores, excepciones y todos los costes incrementales.', ...savings.initiatives.filter(initiative => initiative.selected).map(initiative => `Validar la iniciativa ${initiative.id}: ${initiative.name}; confirmar elegibilidad, integración y precio actual antes de contratar.`)] },
    { phase: 3, title: 'Ampliar, corregir o parar · meses 7–12', actions: ['Revisar resultados y presupuesto con un consultor de Internet Operadores; escalar únicamente tareas con calidad y capacidad demostradas.', 'Actualizar precios y TCO; no presentar capacidad como efectivo ni duplicar extras y contratación evitada.', 'Antes de retirar programas, verificar dependencias, permanencias, exportación/restauración y obligaciones contables y RGPD.'] },
  ]
  const stopCriteria = [
    'Parar o restringir el piloto ante pérdida de datos, salida sensible no autorizada, errores relevantes no detectados o falta de posibilidad de recuperación.',
    'Si a los 90 días el ahorro medido no alcanza la mitad del probable de referencia, corregir o parar; no seguir comprando licencias por inercia.',
    'Si el tiempo total incluida revisión no mejora, la calidad cae o no hay uso suficiente, volver al proceso anterior y revisar la alternativa sin IA.',
    'No ampliar sin presupuesto actualizado, responsable, permisos y revisión humana; ningún ahorro o plazo de recuperación se garantiza.',
  ]
  const steps = ['Completar y revisar con un consultor de Internet Operadores las respuestas, horas reales y las seis áreas de madurez; este documento no está revisado ni firmado.', risks.length > 1 ? 'Resolver los bloqueos y riesgos antes de desplegar; limitar el piloto a datos ficticios/anonimizados y salidas revisadas.' : 'Preparar una tarea de bajo riesgo con línea base, revisión humana y vuelta atrás documentada.', 'Aprobar presupuesto y KPI de continuar/parar; solicitar el diagnóstico sin cobro automático y decidir la implantación solo con evidencia.']
  return { kind: 'diagnostico', status: 'borrador-sin-cobro', score: Math.round(assessed.score), maturity: assessed, savings, phases, risks, stopCriteria, missingData, steps,
    summary: `Solicitud de diagnóstico · borrador sin cobro, no entrega profesional revisada. Cuestionario orientativo de unos 25 minutos: seis áreas de madurez y preguntas del sector. ${assessed.band}. Plan en tres fases condicionado a revisión humana, presupuesto, calidad y protección de datos.`,
    assumptions: [...savings.assumptions, 'La puntuación de este diagnóstico es madurez declarada (0–100), no riesgo ciber ni ahorro esperado. Una dimensión se evalúa con al menos 2 de sus 3 preguntas (0–4); solo se promedian las seis si todas están evaluadas, en otro caso se usa referencia 50 sin atribuirla a la empresa.', 'Las respuestas sectoriales libres guían la revisión humana y no generan automáticamente nuevos costes, horas ni promesas. No se requieren nombres de terceros, identificadores fiscales, documentos, claves ni información sensible.', 'El cuestionario y la generación de borrador no son una compra, no crean obligación de contratar y no activan pago, cobro, correo ni llamadas externas.'],
  }
}

const MODEL_NOTICE = 'Autoinforme local generado por reglas y borrador automático, no por IA generativa. No se han leído fuentes internas ni información de terceros. Requiere revisión humana antes de utilizarlo para decidir y no acredita una revisión ya realizada. Estimación, no garantía; no es auditoría de seguridad ni acredita cumplimiento legal global.'
const OFFER = 'Solicitar revisión con David es opcional: diagnóstico de 100 € + IVA, descontable si se contrata la implantación en los 60 días siguientes a la entrega del diagnóstico. Incluye una sesión de 30 minutos con David para explicar el diagnóstico. Un consultor de Internet Operadores revisa tu caso antes de la sesión. El test y este autoinforme son gratuitos, no obligan a contratar y no activan cobro automático ni envío de correos. La solicitud no equivale a un diagnóstico profesional revisado.'
const IO_CASE = 'Caso IO · relato sin cifras: el enfoque para Internet Operadores parte de inventariar procesos y programas, ordenar información dispersa y probar cambios con revisión humana antes de ampliar. No se atribuyen métricas ni se presenta este relato como prueba de resultados transferibles a otra empresa.'
function resultContent(result: DiagnosticResult): { title: string; sections: ReportSection[]; tables: ReportTable[] } {
  if (!result || !['ahorro', 'ciberseguridad', 'diagnostico'].includes(result.kind)) throw new ReportError('INVALID_REPORT', 'Tipo de diagnóstico no válido.')
  if (!Array.isArray(result.steps) || result.steps.length !== 3 || !Number.isFinite(result.score) || result.score < 0 || result.score > 100) throw new ReportError('INVALID_REPORT', 'El diagnóstico debe tener puntuación válida y exactamente tres recomendaciones.')
  const sections: ReportSection[] = []
  const tables: ReportTable[] = []
  const section = (title: string, text: string[]) => sections.push({ title, text, sensitivity: 'public' })
  const table = (title: string, labels: { key: string; label: string }[], rows: Record<string, string | number | null>[]) => tables.push({ title, columns: labels.map(column => ({ ...column, sensitivity: 'public' })), rows })
  const saving = result.kind === 'ahorro' ? result : result.kind === 'diagnostico' ? result.savings : null
  section('Aviso y alcance del autoinforme', ['Estimación, no garantía.', 'No metas datos personales ni contraseñas.'])
  if (saving) {
    const quick = savingsQuickSummary(saving)
    section('Resumen para decidir', [
      `Horas que hoy dedicáis a tareas repetitivas: ${number(quick.repetitiveHoursMonthly)} h/mes (${quick.usesTypicalProcesses ? 'ESTIMADO; supuesto editable, no medición' : 'horas aportadas'}).`,
      `Horas/mes que podríais ahorrar: ${number(quick.hoursMonthly.conservative)}–${number(quick.hoursMonthly.likely)} (prudente–probable, en régimen).`,
      `Valor anual del tiempo ahorrable en régimen: ${money(quick.annualRegimeTimeValue.conservative)}–${money(quick.annualRegimeTimeValue.likely)} (prudente–probable). Todas las horas ahorrables por el coste de su perfil, durante doce meses; capacidad antes de aprovechamiento, no caja ni ahorro neto.`,
      `Año 1 con arranque gradual: ${number(quick.hoursYear1.conservative)}–${number(quick.hoursYear1.likely)} horas en total.`,
      quick.startingProcesses.length ? `Procesos por los que empezar: ${quick.startingProcesses.map(process => process.name).join('; ')}.` : 'No hay procesos con ahorro de tiempo cuantificado dentro del plan para recomendar un inicio.',
      `Primer paso: ${quick.firstStep}`,
      ...(quick.usesTypicalProcesses ? [TYPICAL_PROCESSES_NOTICE] : []),
    ])
  } else section('Resumen para decidir', [result.summary])
  section('Tres recomendaciones priorizadas', result.steps.map((step, index) => `${index + 1}. ${step}`))
  section(saving ? 'Cómo calculamos · Supuestos y método' : 'Supuestos y método', result.assumptions.slice())
  if (saving) section('Fuentes de contraste y alcance · no coeficientes directos', CALIBRATION_SOURCES.map(source => `${source.title} · ${source.asOf} · ${source.source} · ${source.note}`))
  if (saving) {
    const quick = savingsQuickSummary(saving)
    if (result.kind === 'diagnostico') section('Resumen de procesos y ahorro de referencia', [saving.summary])
    section('Sector y riesgo propio', [saving.sector.name, saving.sector.risk])
    section('Casos del sector · referencias no revalidadas', saving.sector.cases.slice())
    const missing = saving.missingData.filter(item => item !== TYPICAL_PROCESSES_NOTICE && !result.assumptions.includes(item))
    if (missing.length) section('Datos que faltan antes de decidir', missing)
    section('Interpretación de importes, horas y puntuación', [
      `Potencial técnico antes del uso: ${number(quick.technicalHoursMonthly.conservative)}–${number(quick.technicalHoursMonthly.likely)} h/mes. No es todavía tiempo ahorrado.`,
      `De las horas ahorrables, tiempo reaprovechable: ${number(quick.reusableHoursMonthly.conservative)}–${number(quick.reusableHoursMonthly.likely)} h/mes; es parte del ahorro anterior, no se suma otra vez.`,
      `Año 1 con arranque gradual: ${number(quick.hoursYear1.conservative)}–${number(quick.hoursYear1.likely)} horas en total; media ${number(quick.averageHoursMonthlyYear1.conservative)}–${number(quick.averageHoursMonthlyYear1.likely)} h/mes.`,
      `Ritmo del mes 6: ${number(quick.hoursMonth6.conservative)}–${number(quick.hoursMonth6.likely)} h/mes; mes 12: ${number(quick.hoursMonth12.conservative)}–${number(quick.hoursMonth12.likely)} h/mes.`,
      quick.regimeFromMonth.likely > 0 || quick.regimeFromMonth.conservative > 0 ? `Régimen del conjunto desde el mes ${quick.regimeFromMonth.likely} probable y ${quick.regimeFromMonth.conservative} prudente, según fases. La primera fase puede estabilizarse antes.` : 'Sin ahorro cuantificado no se asigna un mes de régimen.',
      `Valor reutilizable del tiempo en el año 1: ${money(quick.annualTimeValue.conservative)}–${money(quick.annualTimeValue.likely)} (prudente–probable, tras rampa). Valora U de todos los procesos cuantificados, antes de costes; no incluye programas ni es caja. No es la equivalencia anual F en régimen del resumen.`,
      'Alcance: oportunidad de todos los procesos cuantificados, incluidos los que quedan fuera del plan de inversión. No es un plan aprobado ni una recomendación de implantarlo todo. El ahorro convencional no medido no se añade.',
      `Plan de inversión seleccionado, separado de la oportunidad: ${number(quick.planHoursMonthly.conservative)}–${number(quick.planHoursMonthly.likely)} h/mes reaprovechables; valor del tiempo año 1 ${money(quick.planAnnualTimeValue.conservative)}–${money(quick.planAnnualTimeValue.likely)}, antes de costes.`,
      result.summary,
      `Índice de oportunidad/capacidad del plan seleccionado: ${saving.score}/100; no describe toda la oportunidad, no es madurez, scoring comercial ni probabilidad de éxito. Madurez: ${saving.maturity.band}.`,
      `Plan seleccionado: valor del tiempo año 1 + cuotas suplementarias sin verificar (no neto ni caja): prudente ${money(saving.annualConservative)}, probable ${money(saving.annualLikely)}. Cuotas potenciales brutas, separadas: ${money(saving.softwareConservative)} / ${money(saving.softwareLikely)}. Horas/año reaprovechables del plan en régimen: ${number(saving.hoursConservative)} / ${number(saving.hoursLikely)}. Valor del tiempo del plan año 1 tras rampa: ${money(saving.timeValueConservative)} / ${money(saving.timeValueLikely)}.`,
      `Selección: ${saving.selected.join(', ') || 'ninguna'}. Recomendadas por ratio de referencia: ${saving.recommended.join(', ') || 'ninguna'}. ${saving.belowThreshold ? 'El plan no supera el umbral de recomendación.' : 'Superar el umbral no autoriza contratación ni garantiza resultados.'} Presupuesto positivo declarado: ${saving.budgetKnown ? 'sí' : 'no'}. Estado: simulación de referencia; precios del ${saving.pricesAsOf}.`,
      'El neto económico de referencia descuenta costes hipotéticos del valor de capacidad, no de efectivo. La caja de extras/contratación evitada es una parte del mismo valor, no una suma adicional. El ahorro potencial de cuotas no está en el neto ni en la curva, pues aún no se ha verificado que pueda materializarse.',
      'Las horas que podríais ahorrar por proceso incluyen el uso previsto; la parte reaprovechable aplica además el aprovechamiento y es un subconjunto, no otra suma. Las filas cuantificadas fuera del plan aportan a la oportunidad total de tiempo, pero no al plan financiero. No sumar el valor mensual a las cifras del año 1, ya ajustadas por rampa y calendario.',
    ])
    for (const id of SCENARIOS) {
      const scenario = saving.scenarios[id]
      table(`Detalle de tareas · ${scenario.name}`, [{ key: 'name', label: 'Proceso' }, { key: 'hoursMonthly', label: saving.usesTypicalProcesses ? 'Horas que dedicáis (h/mes estimadas)' : 'Horas que dedicáis (h/mes aportadas)' }, { key: 'technicalRate', label: 'Parte automatizable' }, { key: 'hoursFreedMonthly', label: 'Horas que podríais ahorrar (h/mes)' }, { key: 'hoursUsefulMonthly', label: 'De ellas, parte reaprovechable (h/mes)' }, { key: 'timeValueMonthly', label: 'Valor reaprovechable (EUR/mes)' }, { key: 'selected', label: 'Plan de inversión' }], scenario.tasks.filter(task => task.hoursMonthly > 0).map(task => ({ name: task.name, hoursMonthly: task.hoursMonthly, technicalRate: task.automation === 'sin-ia' ? 'Pendiente de medir' : task.technicalRate, hoursFreedMonthly: task.automation === 'sin-ia' ? 'Pendiente de medir' : task.hoursFreedMonthly, hoursUsefulMonthly: task.automation === 'sin-ia' ? 'Pendiente de medir' : task.hoursUsefulMonthly, timeValueMonthly: task.automation === 'sin-ia' ? 'Pendiente de medir' : task.timeValueMonthly, selected: task.selected ? 'Incluida' : 'Fuera del plan' })))
    }
    table('Tres escenarios · plan financiero seleccionado, simulación histórica, no presupuesto ni garantía', [{ key: 'metric', label: 'Indicador' }, ...SCENARIOS.map(id => ({ key: id, label: saving.scenarios[id].name }))], [
      ['Inversión año 1 (EUR)', 'investmentYear1'], ['Valor del tiempo año 1 (EUR)', 'timeValueYear1'], ['De ello, caja año 1 (EUR)', 'cashYear1'], ['Neto económico hipotético año 1 (EUR)', 'netYear1'], ['Neto económico hipotético 36 meses (EUR)', 'net36'], ['ROI 12 meses (ratio, no definitivo)', 'roi12'], ['ROI 36 meses (ratio, no definitivo)', 'roi36'], ['Recuperación económica (mes, null=no en 36)', 'payback'], ['Recuperación de caja (mes, null=no en 36)', 'paybackCash'], ['Horas/mes estimadas en régimen', 'hoursMonthly'], ['Horas/mes antes del aprovechamiento', 'hoursFreedMonthly'], ['Adopción (ratio)', 'adoption'], ['Aprovechamiento (ratio)', 'capture'], ['Parte del valor elegible para caja (ratio)', 'cashShare'],
    ].map(([metric, key]) => ({ metric, ...Object.fromEntries(SCENARIOS.map(id => [id, saving.scenarios[id][key as keyof SavingsScenario] as number | null])) })))
    for (const id of SCENARIOS) {
      const scenario = saving.scenarios[id]
      table(`Cascada potencial a neto · ${scenario.name}`, [{ key: 'label', label: 'Concepto' }, { key: 'value', label: 'EUR año 1' }, { key: 'type', label: 'Base / variación' }], scenario.cascade.map(item => ({ label: item.label, value: item.value, type: item.type })))
      table(`Curva de 36 meses · ${scenario.name}`, [{ key: 'month', label: 'Mes' }, { key: 'value', label: 'Valor EUR' }, { key: 'cost', label: 'Coste EUR' }, { key: 'net', label: 'Neto EUR' }, { key: 'cumulative', label: 'Acumulado EUR' }, { key: 'cash', label: 'Caja EUR' }, { key: 'cashCumulative', label: 'Caja acumulada EUR' }], scenario.curve.map(month => ({ ...month })))
    }
    for (const task of saving.tasks.filter(task => task.hoursMonthly > 0)) section(`Proceso ${task.id + 1} · ${task.name}`, [
      `Perfil: ${task.profile}. ${saving.usesTypicalProcesses ? 'Base estimada' : 'Base aportada'} ${number(task.hoursMonthly)} h/mes.${task.information.length ? ` Datos: ${task.information.join(', ')}.` : ''} Prioridad ${task.priority}; ${task.selected ? 'en plan' : 'fuera del plan'}.`,
      `Sin IA: ${task.withoutAI}`, `Con IA: ${task.withAI}`,
      task.automation === 'sin-ia' ? 'Horas que podríais ahorrar sin IA: pendiente de medir.' : `Estimación probable: ${number(task.hoursFreedMonthly)} h/mes que podríais ahorrar; de ellas ${number(task.hoursUsefulMonthly)} h/mes reaprovechables, con valor del tiempo ${money(task.timeValueMonthly)}/mes en régimen.`,
    ])
    section('Iniciativas, fases y precios de referencia', saving.initiatives.map(initiative => `${initiative.id}. ${initiative.name} · fase ${initiative.phase} · ${initiative.tool}. Inversión hipotética año 1 ${money(initiative.investmentYear1)}; valor/coste 36 meses ${number(initiative.valueCostRatio36)}. ${initiative.selected ? 'Incluida en simulación' : 'No incluida'}. ${initiative.recommended ? 'Supera umbral de referencia, sujeto a validación' : 'No alcanza umbral; no recomendar inversión sin revisar'}.`))
    section('Inventario opcional · programas de uso bajo', saving.candidates.length ? saving.candidates.map(name => `${name}: verificar uso real, dependencias y contrato con una persona antes de dejar el programa; exportar y probar la información, respetando conservación contable y RGPD.`) : ['No se han identificado programas de uso bajo en el inventario facilitado. No se propone ninguna baja automática.'])
    section('Fuentes y fecha del snapshot', REFERENCE_SOURCES.map(source => `${source.title} · ${source.asOf} · ${source.source}`))
  }
  if (result.kind === 'diagnostico') {
    section('Estado de la solicitud', ['Borrador sin cobro. No es un diagnóstico entregado ni firmado, ni acredita revisión humana previa.'])
    section('Madurez en seis áreas', [result.maturity.band, ...result.maturity.dimensions.map(dimension => `${dimension.name}: ${dimension.score === null ? 'no evaluada' : `${number(dimension.score)}/100`}; ${dimension.answered}/3 respuestas conocidas. ${dimension.recommendation}`)])
    for (const phase of result.phases) section(`Fase ${phase.phase} · ${phase.title}`, phase.actions.slice())
    section('Riesgos y bloqueos antes de desplegar', result.risks.slice())
    section('Piloto: cómo medir y cuándo parar', result.stopCriteria.slice())
    section('Pendientes del diagnóstico profesional', result.missingData.filter(item => !result.assumptions.includes(item) && !saving!.missingData.includes(item)))
  }
  if (result.kind === 'ciberseguridad') section('Riesgo y límites de seguridad', [`Índice de riesgo ${result.score}/100; nivel ${result.risk}. Riesgo bajo no asegura seguridad. No se han ejecutado pruebas técnicas ni buscado vulnerabilidades.`, 'Revisión complementaria: Informe Cero Riesgos, ruta existente /cero-riesgos. No constituye certificación ni garantía de ausencia de incidentes.'])
  section('Límites y protección de la información', [MODEL_NOTICE, 'No introducir documentos de clientes o empleados, datos sensibles ni claves. Los datos declarados no han sido comprobados. No se leen fuentes internas para este autoinforme, no se otorga acceso a información de personas y no se transmite nada a terceros al calcular o exportar.', 'Las decisiones sobre cumplimiento, conservación contable, contratos, RGPD y uso de herramientas requieren revisión competente. Mantener exportación, recuperación, permisos mínimos y supervisión humana antes de cualquier cambio.'])
  section('Revisión opcional con David · sin cobro automático', [OFFER])
  section('Caso IO · sin cifras', [IO_CASE])
  return { title: result.kind === 'ciberseguridad' ? 'Test de ciberseguridad · autoinforme' : result.kind === 'diagnostico' ? 'Diagnóstico de procesos e IA · borrador' : 'Test de ahorro con IA y programas', sections, tables }
}
export function diagnosisDraft(result: DiagnosticResult): string {
  const { title, sections, tables } = resultContent(result)
  return [title, ...sections.flatMap(section => ['', section.title, ...section.text]), ...tables.flatMap(table => ['', table.title, table.columns.map(column => column.label).join(' | '), ...table.rows.map(row => table.columns.map(column => row[column.key] === null ? 'No calculado / no recuperado en horizonte' : String(row[column.key])).join(' | '))])].join('\n')
}
export function diagnosticReport(result: DiagnosticResult, now: string = new Date().toISOString()): ReportDocument {
  const { title, sections, tables } = resultContent(result)
  // Internal audience avoids the M11 client heuristic dropping benign password/cost advice.
  // These permissions are ONLY for this local self-report DTO, not an endpoint/data-source grant.
  const report = buildSafeReport({ title, kind: 'generic', filters: ['Autoinforme local · M17', 'Estimación, no garantía'], printedBy: 'Visitante · autoinforme local', generatedAt: now, audience: 'internal', sections, tables }, { canRead: true, canExport: true, canReadPayroll: false })
  // Do not silently export a partial report when arbitrary user labels trigger payroll heuristics.
  if (report.sections.length !== sections.length || report.tables.length !== tables.length || report.sections.some((section, index) => section.text.length !== sections[index].text.length) || report.tables.some((table, index) => table.columns.length !== tables[index].columns.length || table.rows.length !== tables[index].rows.length)) throw new ReportError('INVALID_REPORT', 'M11 ha bloqueado texto que requiere una clasificación distinta. No se ha generado un informe parcial. Usa nombres genéricos de programas sin información de personas y solicita revisión humana.')
  return report
}

/** PDF-only display copy: preserve full-precision results/draft/DTO, and run the same safe boundary first. */
export function diagnosticPdfReport(result: DiagnosticResult, now: string = new Date().toISOString()): ReportDocument {
  const report = diagnosticReport(result, now)
  const display = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
  return freeze({ ...report, tables: report.tables.map(table => ({ ...table, rows: table.rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? display.format(value) : value]))) })) })
}
