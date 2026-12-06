/**
 * PR18 · evidencia pública segura · corte local 06/12/2026.
 * Solo datos estáticos: sin DB, red, .env, empleados, NIF, teléfonos ni OCR raw.
 * Los importes de factura y contrato son COMPARATIVOS, nunca costes adicionales.
 * fuente: restauración local railway + baseline PR17, sin modificar el motor.
 */
export interface Pr18DraxtonTelecomDocument {
  id: string;
  numero: string;
  fecha: string;
  /** Base sin IVA de la cabecera acreditada; se conserva precisión de origen. */
  base: number;
  kind: 'SUPPLIER_INVOICE' | 'SUPPLIER_CREDIT' | 'DRAXTON_SALE';
  role: 'INVOICE_MONTH' | 'MODULE_SOURCE_REFERENCE';
  destination: 'IO_TELECOM' | 'DRAXTON_TELECOM' | 'GGCC_TELECOM';
  proveedor?: string;
  serviceIndex?: number;
  linkNote: string;
}
export interface Pr18DraxtonTelecomComponent {
  sourceKey: string;
  documentId: string;
  lineIndex: number;
  label: string;
  amount: number;
  state: 'REAL' | 'ESTIMADO';
  periodBasis: string;
}
export interface Pr18DraxtonTelecomMonth {
  mes: string;
  periodState: 'PROVISIONAL' | 'OPEN';
  /** Cuota firmada vigente; cero antes de abril por vigencia acreditada. */
  quotaGGCC: number;
  /** Venta con vínculo GGCC explícito, incluidas altas; null ≠ cero. */
  cuotaFacturadaDrax: number | null;
  draxtonModuleIncomeReference: number;
  draxtonAnalyticalBilled: number | null;
  draxtonAnalyticalLineCount: number;
  draxtonExplicitInvoiceLinkCount: number;
  /** Coste telecom Draxton ya existente: observado + estimado, NO suma nueva. */
  telefonicaModuleCost: number;
  telefonicaModuleObservedCost: number;
  telefonicaModuleEstimatedCost: number;
  /** TE + TM recibidas por IO en mes de factura; neto, créditos incluidos.
   * Incluye las atribuidas a Draxton: no es el producto IO_TELECOM solamente.
   * Excluye Telefónica Soluciones/Acens, IVA y referencias de otros meses. */
  telefonicaInvoicedIo: number | null;
  telefonicaIoProductInvoiced: number | null;
  telefonicaDraxtonInvoicedIo: number | null;
  /** Subconjunto negativo ya dentro de telefonicaInvoicedIo, NO otro ajuste. */
  creditIo: number | null;
  supplierContractedMonthlyReference: number | null;
  invoiceCoverage: 'OBSERVED_PARTIAL' | 'NO_DOCUMENTS_IN_COPY';
  salesCoverage: 'EXPLICIT_GGCC_LINK' | 'SIN_VINCULO_NO_CONCILIADO';
  coverageNote: string;
  sourceReportHash: string;
  documents: readonly Pr18DraxtonTelecomDocument[];
  moduleComponents: readonly Pr18DraxtonTelecomComponent[];
}

export const PR18_DRAXTON_TELECOM_MONTHS: readonly Pr18DraxtonTelecomMonth[] = [
  {
    "mes": "2026-01",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 0,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 0.0,
    "draxtonAnalyticalBilled": null,
    "draxtonAnalyticalLineCount": 0,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 1933.73,
    "telefonicaModuleObservedCost": 1933.73,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 4686.21,
    "telefonicaIoProductInvoiced": 3027.32,
    "telefonicaDraxtonInvoicedIo": 1658.89,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": null,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "GGCC aún no vigente: cuota 0 por vigencia, no venta cero certificada. Coste proveedor anterior al inicio comercial de abril; referencia del módulo no equivale a conciliación. VAB6TF000082 aporta 274,84 por Wroclaw a enero; Milán parcial 53,12 no entra en módulo por periodo no bimestral resuelto. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "7e9cf2e4921cba6f42f796576a0b8610eb23cb20fcee843e2e1afe05c37ab278",
    "documents": [
      {
        "id": "3644bcbe-bb67-41ea-89b0-823c294feceb",
        "numero": "28-A6U1-002031",
        "fecha": "2026-01-01",
        "base": 1732.5521,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "47b4ea7e-5945-405d-81d3-4ca707ce6b93",
        "numero": "TA7K50006529",
        "fecha": "2026-01-13",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "01116e7f-f7e1-4574-a8aa-981de8a4bac4",
        "numero": "TA7JR0051304",
        "fecha": "2026-01-19",
        "base": 112.8577,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0d788756-1d51-475c-bb63-9a4a0fa12434",
        "numero": "TA7JR0051307",
        "fecha": "2026-01-19",
        "base": 62.2233,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1f18750d-49a2-470e-baf8-24ebd34bfaf7",
        "numero": "TA7JR0051312",
        "fecha": "2026-01-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2b6dceed-b94e-47ca-999d-22b5fe71635a",
        "numero": "TA7JR0051290",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "436f4a27-43d2-4212-b39d-a17bf960b9e2",
        "numero": "TA7JR0051298",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4505e2da-5dae-4144-9b8e-e69377d6a472",
        "numero": "TA7JR0051296",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "46e05286-9fc4-4d31-9284-7a3d26dc82b2",
        "numero": "TA7JR0051286",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5a8debdb-cc60-4eab-a682-2593b11ac426",
        "numero": "TA7JR0051305",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "675f3cc6-eda4-4ce0-89da-b2cfbd815bf0",
        "numero": "TA7JR0051292",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6c0c275c-a920-4ba1-bd03-15da6204ff9b",
        "numero": "TA7JR0051301",
        "fecha": "2026-01-19",
        "base": 112.8577,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7047ff0f-5e06-40f2-8cf9-4d7161b794ec",
        "numero": "TA7JR0051310",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7408ab08-7b25-4758-8527-9c4a3058f245",
        "numero": "TA7JR0051297",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7c4fb840-4a19-438e-9f29-67429a87cadf",
        "numero": "TA7JR0051283",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "812cefa2-efeb-4b63-87d2-5de6377b5a7f",
        "numero": "TA7JR0051287",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "86ffa6b3-40c5-4c34-9a36-3a7766fd5df4",
        "numero": "TA7JR0051302",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8743608c-026b-4eea-8211-48e73675edbf",
        "numero": "TA7JR0051293",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "88e1fbeb-7702-4a01-9dd9-5330afbad1cf",
        "numero": "TA7JR0051284",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8a56e58d-0c46-461b-ad26-7f03633b3ff3",
        "numero": "TA7JR0051291",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8d3d9a1b-abca-42fa-8d9e-d800bcb6dac3",
        "numero": "TA7JR0051288",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "90c9f4b9-26f0-4599-86ff-9105d87410cb",
        "numero": "TA7JR0051300",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9671ace6-bdb8-4400-b8bc-7bf859d24fa6",
        "numero": "TA7JR0051299",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b0bd0518-ce82-4f08-8393-a44c099ce786",
        "numero": "TA7JR0051311",
        "fecha": "2026-01-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b64a1e5c-a13e-48c2-9b7d-fa0904a10e41",
        "numero": "TA7JR0051294",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b710ca77-3259-45eb-9dfb-288dc4c54813",
        "numero": "TA7JR0051308",
        "fecha": "2026-01-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "caa6bab1-226b-4b9d-a7a1-1d7475785fa9",
        "numero": "TA7JR0051295",
        "fecha": "2026-01-19",
        "base": 58.7833,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "dce76ae2-4b61-452d-9adb-0da1f8948a00",
        "numero": "TA7JR0051285",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e7920961-aa19-45ce-a6ac-87ca59f85a76",
        "numero": "TA7JR0051306",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e87dc552-6b87-44bf-af0e-3d63b4e7d870",
        "numero": "TA7JR0051303",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "eee6cf3d-8c1d-4c01-a361-0b7020f84a1a",
        "numero": "TD-A6TG-108745",
        "fecha": "2026-01-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.U.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f0d8f17f-4339-450b-8b11-a0acc824ffc9",
        "numero": "TA7JR0051289",
        "fecha": "2026-01-19",
        "base": 158.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f9f94f67-9114-44d1-be0c-a4451fa66432",
        "numero": "TA7JR0051309",
        "fecha": "2026-01-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d3d78237-a906-4045-bd78-904ace347c4b",
        "numero": "VAB6TF000082",
        "fecha": "2026-02-19",
        "base": 602.8,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:eee6cf3d-8c1d-4c01-a361-0b7020f84a1a:linea:0",
        "documentId": "eee6cf3d-8c1d-4c01-a361-0b7020f84a1a",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:eee6cf3d-8c1d-4c01-a361-0b7020f84a1a:linea:1",
        "documentId": "eee6cf3d-8c1d-4c01-a361-0b7020f84a1a",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:eee6cf3d-8c1d-4c01-a361-0b7020f84a1a:linea:2",
        "documentId": "eee6cf3d-8c1d-4c01-a361-0b7020f84a1a",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:eee6cf3d-8c1d-4c01-a361-0b7020f84a1a:linea:3",
        "documentId": "eee6cf3d-8c1d-4c01-a361-0b7020f84a1a",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:d3d78237-a906-4045-bd78-904ace347c4b:linea:1",
        "documentId": "d3d78237-a906-4045-bd78-904ace347c4b",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-12-25 a 31-01-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-02",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 0,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 0.0,
    "draxtonAnalyticalBilled": null,
    "draxtonAnalyticalLineCount": 0,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 2208.2,
    "telefonicaModuleObservedCost": 2208.2,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 5897.29,
    "telefonicaIoProductInvoiced": 3635.6,
    "telefonicaDraxtonInvoicedIo": 2261.69,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": null,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "GGCC aún no vigente: cuota 0 por vigencia, no venta cero certificada. Coste proveedor anterior al inicio comercial de abril; referencia del módulo no equivale a conciliación. VAD6TF000170 aporta Milán 274,47 + Wroclaw 274,84 por mes; su línea Brno de 4.527,63 cubre 02/07/2025–31/03/2026 y no está resuelta en el módulo. No repartirla ni añadirla sin criterio aprobado. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "ed5bf6a2c71a2e06086bd9d5e336d330e8daacd064621ad769feee32257f53c5",
    "documents": [
      {
        "id": "098e2556-055b-4339-b4b4-0d2fd4de666e",
        "numero": "28-B6U1-001981",
        "fecha": "2026-02-01",
        "base": 1702.34,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1f505261-55dc-4018-99bc-19dfe84e4d2a",
        "numero": "DGT26000005882",
        "fecha": "2026-02-02",
        "base": 606,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2d1e3162-a6e1-492f-a12d-c6f48f479603",
        "numero": "TA7K60006424",
        "fecha": "2026-02-13",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "62b0f491-71d2-4ba8-bf4c-27b11cdec1c2",
        "numero": "RMM26000000527",
        "fecha": "2026-02-16",
        "base": 0,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "002496aa-9c2e-4bfb-bd02-b422d67dbc86",
        "numero": "TA7JS0051342",
        "fecha": "2026-02-19",
        "base": 113.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0c429cc4-1b5b-455f-929b-77536357e31f",
        "numero": "TA7JS0051333",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "10f9bb8b-2000-4426-9233-334e4aeba82f",
        "numero": "TA7JS0051347",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1d3b350d-6551-4fd5-86a2-efde45d93f20",
        "numero": "TA7JS0051349",
        "fecha": "2026-02-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1fde032b-5dc7-4aa0-98e6-96ce9ff4b0c2",
        "numero": "TA7JS0051334",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2db48501-412f-40bc-a48c-828e4ff8f129",
        "numero": "TA7JS0051348",
        "fecha": "2026-02-19",
        "base": 63.24,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "33df77a4-8af5-4a90-9422-86e5d7a7f1cc",
        "numero": "TA7JS0051324",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "49da8946-73ea-47e8-b72d-2e386e8f274b",
        "numero": "TA7JS0051327",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4aab67d6-ca25-4519-aa34-b5665224118c",
        "numero": "TA7JS0051352",
        "fecha": "2026-02-19",
        "base": 38.44,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4e495727-3745-4e05-b753-13bdceadb544",
        "numero": "TA7JS0051343",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5a01402c-e464-40bb-96ad-deec1bf9eefc",
        "numero": "TA7JS0051337",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5c6a00ee-cd3f-417a-9210-a9c18e214247",
        "numero": "TA7JS0051350",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5cc1a784-317e-4384-a724-7833a374378a",
        "numero": "TA7JS0051351",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "66726605-9a63-44a5-ae7b-99c0cd3046ef",
        "numero": "TA7JS0051345",
        "fecha": "2026-02-19",
        "base": 113.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7092ac8e-7129-449b-9763-b31220bd9dfa",
        "numero": "TA7JS0051341",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "773e466c-6082-4754-9f91-b09dc0df9bc8",
        "numero": "TD-B6TG-108648",
        "fecha": "2026-02-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "7adef62d-750a-448c-abf7-187afc6e0f3f",
        "numero": "TA7JS0051329",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "89cfce99-4513-48af-8064-d84803db538b",
        "numero": "TA7JS0051353",
        "fecha": "2026-02-19",
        "base": 38.44,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a0d7831f-2663-492c-aed6-d072774dcad9",
        "numero": "TA7JS0051331",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a2913b4c-b485-48fd-965e-7159cd870cb6",
        "numero": "TA7JS0051332",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a2ec3b49-824d-4901-948f-0a1ba5aed1b2",
        "numero": "TA7JS0051330",
        "fecha": "2026-02-19",
        "base": 162.24,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b5c72006-58e3-405b-9ab8-ca2b8b6dce1c",
        "numero": "TA7JS0051326",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b6e720b2-1564-4ddd-a0f5-92c875964c29",
        "numero": "TA7JS0051346",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b736679c-2347-4bd3-9fff-0eb483e9f120",
        "numero": "TA7JS0051338",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c37c5199-86eb-47ff-bb2c-b8f4ac92980c",
        "numero": "TA7JS0051336",
        "fecha": "2026-02-19",
        "base": 59.8,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d34ba0e8-c27b-44dd-8202-e1268421fc05",
        "numero": "TA7JS0051325",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d3d78237-a906-4045-bd78-904ace347c4b",
        "numero": "VAB6TF000082",
        "fecha": "2026-02-19",
        "base": 602.8,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "da584f49-e356-4dc9-ba60-3bb3c8b542b1",
        "numero": "TA7JS0051339",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "db327b0f-c285-4b5d-829b-271be5b62889",
        "numero": "TA7JS0051344",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e0a91dbb-e731-472b-a815-6f34aa357545",
        "numero": "TA7JS0051335",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e9948fb5-c60c-433e-b735-10e62427a601",
        "numero": "TA7JS0051328",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "fe4fca9a-7ebb-4241-af70-6a1e7a943e6d",
        "numero": "TA7JS0051340",
        "fecha": "2026-02-19",
        "base": 31.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "numero": "VAD6TF000170",
        "fecha": "2026-04-19",
        "base": 5626.25,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:773e466c-6082-4754-9f91-b09dc0df9bc8:linea:0",
        "documentId": "773e466c-6082-4754-9f91-b09dc0df9bc8",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:773e466c-6082-4754-9f91-b09dc0df9bc8:linea:1",
        "documentId": "773e466c-6082-4754-9f91-b09dc0df9bc8",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:773e466c-6082-4754-9f91-b09dc0df9bc8:linea:2",
        "documentId": "773e466c-6082-4754-9f91-b09dc0df9bc8",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:773e466c-6082-4754-9f91-b09dc0df9bc8:linea:3",
        "documentId": "773e466c-6082-4754-9f91-b09dc0df9bc8",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:9593b2b1-4897-4f6b-bb28-b5ec1f2fd352:linea:0",
        "documentId": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-02 a 31-03-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:9593b2b1-4897-4f6b-bb28-b5ec1f2fd352:linea:1",
        "documentId": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-02 a 31-03-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-03",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 0,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 0.0,
    "draxtonAnalyticalBilled": null,
    "draxtonAnalyticalLineCount": 0,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 2208.2,
    "telefonicaModuleObservedCost": 2208.2,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 4705.37,
    "telefonicaIoProductInvoiced": 3046.48,
    "telefonicaDraxtonInvoicedIo": 1658.89,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": null,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "GGCC aún no vigente: cuota 0 por vigencia, no venta cero certificada. Coste proveedor anterior al inicio comercial de abril; referencia del módulo no equivale a conciliación. VAD6TF000170 aporta Milán 274,47 + Wroclaw 274,84 por mes; su línea Brno de 4.527,63 cubre 02/07/2025–31/03/2026 y no está resuelta en el módulo. No repartirla ni añadirla sin criterio aprobado. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "ca3890d7b26a8f3f1bd97aa50ff1938bcf6ad7ebc6fa6a8deb17bdd1e674c978",
    "documents": [
      {
        "id": "d0092d0a-887f-42e9-a3f0-776b04dd37e6",
        "numero": "28-C6U1-002079",
        "fecha": "2026-03-01",
        "base": 1695.24,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7fb6f1ef-f9fc-4ffd-9287-d74d5f645b4e",
        "numero": "TA7K70006331",
        "fecha": "2026-03-13",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0258457a-aedc-477f-ac10-b9d72e97efb9",
        "numero": "TA7JT0051237",
        "fecha": "2026-03-19",
        "base": 60.44,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "02b0d634-97e5-49fb-b5db-78ea24f69bf8",
        "numero": "TA7JT0051248",
        "fecha": "2026-03-19",
        "base": 32.76,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "111f0a7a-4591-4b58-8338-f7c06bd9c81c",
        "numero": "TA7JT0051227",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1639470a-b795-4dfe-9bc1-77b551f0b0f4",
        "numero": "TA7JT0051236",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "235874f0-7e6f-4172-931c-500172283ce1",
        "numero": "TA7JT0051240",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "27c99b6d-079c-4a16-8465-83d1abb0511d",
        "numero": "TA7JT0051242",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "3b95e309-f037-4c01-bd4b-878a446ce891",
        "numero": "TA7JT0051249",
        "fecha": "2026-03-19",
        "base": 63.88,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "3eecf513-b3cb-4531-b6fc-dcbfa3753f5b",
        "numero": "TA7JT0051243",
        "fecha": "2026-03-19",
        "base": 114.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4b28853f-dc63-43e8-b9c0-81520c63dda3",
        "numero": "TA7JT0051229",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "53653702-e522-498c-a722-9a7527029691",
        "numero": "TA7JT0051226",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "563c6b08-21fb-4dc0-bc45-37c9fd289b2d",
        "numero": "TA7JT0051241",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "68b12683-91ab-49b5-856d-c22f09bb40fc",
        "numero": "TA7JT0051225",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6bca4996-57cc-4775-a52a-b849c1c723bd",
        "numero": "TA7JT0051239",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "85693d27-be44-4397-b3b9-14eca2c0fec9",
        "numero": "TA7JT0051253",
        "fecha": "2026-03-19",
        "base": 39.08,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "87a30b47-6ca0-428f-8af9-0582046876c4",
        "numero": "TA7JT0051251",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9614955e-b415-492b-8d73-13a1a984af5f",
        "numero": "TA7JT0051244",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "972149d5-9816-46c7-88b8-a7cb6790f6ca",
        "numero": "TA7JT0051247",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "992b22fa-1795-4816-92fd-3ef2080122b4",
        "numero": "TA7JT0051252",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9f5c02b9-5deb-4174-9e1c-c659d62df17e",
        "numero": "TA7JT0051238",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a5e0b715-8df1-4d26-8006-dc9e73c35c6f",
        "numero": "TA7JT0051234",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c9ccb0af-41a6-4ae2-8eb9-813162af3cee",
        "numero": "TA7JT0051228",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ce9b13c4-3c14-4961-a6be-7b04d68d7db6",
        "numero": "TA7JT0051250",
        "fecha": "2026-03-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d86ada63-cc21-49fd-8136-02e87eb76c73",
        "numero": "TA7JT0051254",
        "fecha": "2026-03-19",
        "base": 39.08,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "da2623f2-c1fe-4fc0-bfcd-b5ddb1f6e25e",
        "numero": "TA7JT0051230",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "debf77cb-9de2-43e9-af06-827ef42c824c",
        "numero": "TA7JT0051235",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e3ac52da-d924-4422-8d17-edd44ccde8f8",
        "numero": "TA7JT0051245",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e9a5a174-861e-41c9-8b25-38b2cebb4b25",
        "numero": "TA7JT0051232",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ebcbe1dd-bc20-41a6-b6d9-7bbd78b93c4a",
        "numero": "TA7JT0051233",
        "fecha": "2026-03-19",
        "base": 32.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f0fbea57-5560-4e79-b984-3ddc6a1ee272",
        "numero": "TA7JT0051246",
        "fecha": "2026-03-19",
        "base": 114.51,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f46481c3-1926-4ca6-891d-4035119119a0",
        "numero": "TD-C6TG-108566",
        "fecha": "2026-03-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f9322382-a74a-413b-902b-3f444add5acd",
        "numero": "TA7JT0051231",
        "fecha": "2026-03-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "numero": "VAD6TF000170",
        "fecha": "2026-04-19",
        "base": 5626.25,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:f46481c3-1926-4ca6-891d-4035119119a0:linea:0",
        "documentId": "f46481c3-1926-4ca6-891d-4035119119a0",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f46481c3-1926-4ca6-891d-4035119119a0:linea:1",
        "documentId": "f46481c3-1926-4ca6-891d-4035119119a0",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f46481c3-1926-4ca6-891d-4035119119a0:linea:2",
        "documentId": "f46481c3-1926-4ca6-891d-4035119119a0",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f46481c3-1926-4ca6-891d-4035119119a0:linea:3",
        "documentId": "f46481c3-1926-4ca6-891d-4035119119a0",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:9593b2b1-4897-4f6b-bb28-b5ec1f2fd352:linea:0",
        "documentId": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-02 a 31-03-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:9593b2b1-4897-4f6b-bb28-b5ec1f2fd352:linea:1",
        "documentId": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-02 a 31-03-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-04",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": 7526.04,
    "draxtonModuleIncomeReference": 7526.04,
    "draxtonAnalyticalBilled": 7526.04,
    "draxtonAnalyticalLineCount": 14,
    "draxtonExplicitInvoiceLinkCount": 7,
    "telefonicaModuleCost": 2713.08,
    "telefonicaModuleObservedCost": 2713.08,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 10264.88,
    "telefonicaIoProductInvoiced": 2979.74,
    "telefonicaDraxtonInvoicedIo": 7285.14,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "EXPLICIT_GGCC_LINK",
    "coverageNote": "Venta GGCC vinculada: 6.429,04 cuota + 1.097,00 altas = 7.526,04; no añadir otra vez las líneas 299. DRAX26/24 válida en vínculo 8057 base 3.164,07; variante 6.247 base 3.027,07 no sumada. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "24c6bafebb1958fb5d82d68612a4af94a5eb2ae5d6c97c37bbfabc51fa587cc6",
    "documents": [
      {
        "id": "95d0f059-1c3e-4875-972f-0fa0c2664e7a",
        "numero": "28-D6U1-001933",
        "fecha": "2026-04-01",
        "base": 1737.46,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e787a062-48b9-40eb-918d-ce027fb551f3",
        "numero": "TA7MR0006215",
        "fecha": "2026-04-13",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "01945e5a-39c4-4962-8deb-86340b7fab4a",
        "numero": "TA7MD0052615",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "03eef432-a209-4acb-986a-8d0212d8cebb",
        "numero": "TA7MD0052612",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0686ee6d-cb53-491b-a117-e9ac1cc07fed",
        "numero": "TA7MD0052623",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0be73472-ed9c-40a4-823b-a314bea9e3c7",
        "numero": "TA7MD0052628",
        "fecha": "2026-04-19",
        "base": 110.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0f537275-c244-4dd9-ac2a-990dbe88dfff",
        "numero": "TA7MD0052611",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1061a335-8e16-486b-baf8-c7666874e343",
        "numero": "TA7MD0052620",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "1f813773-16f9-4d1e-aa24-629e2fbbbc67",
        "numero": "TA7MD0052608",
        "fecha": "2026-04-19",
        "base": 5.34,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "312a302f-e75d-4630-83d0-a1897ba99890",
        "numero": "TA7MD0052613",
        "fecha": "2026-04-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "339ea469-7dd6-4043-a080-922e85cd6966",
        "numero": "TD-D6TG-108532",
        "fecha": "2026-04-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "3b7691ff-be55-4742-af9d-0dabf5bb5d59",
        "numero": "TA7MD0052635",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "3fef3afb-c45d-4e7c-bdc8-55635fc48a58",
        "numero": "TA7MD0052627",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "491cfebf-c0d8-4ad6-b468-27b83598dff3",
        "numero": "TA7MD0052619",
        "fecha": "2026-04-19",
        "base": 56.12,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "555fe35a-7b4b-4e09-b589-47c5a95c7fd1",
        "numero": "TA7MD0052607",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "57f50d7f-1c6f-487d-9ea1-c5e12d0e3d19",
        "numero": "TA7MD0052618",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "588c5e6f-5794-47c7-b215-08846f93af53",
        "numero": "TA7MD0052636",
        "fecha": "2026-04-19",
        "base": 34.77,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "79b5e6e2-bd31-4414-947b-72f47cc387a6",
        "numero": "TA7MD0052629",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7ac58159-2aa2-4c5c-b734-b4a9a1681739",
        "numero": "TA7MD0052626",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "7d59f171-18fd-492d-82e8-0182f1347863",
        "numero": "TA7MD0052634",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "876cd751-e20d-44fc-944a-c3fb9b20c6fa",
        "numero": "TA7MD0052624",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8981d9b1-35a5-4d02-be59-65fd1724cfe4",
        "numero": "TA7MD0052606",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "90c72d63-c8bd-44d6-ae34-b8fb0c362e76",
        "numero": "TA7MD0052632",
        "fecha": "2026-04-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9593b2b1-4897-4f6b-bb28-b5ec1f2fd352",
        "numero": "VAD6TF000170",
        "fecha": "2026-04-19",
        "base": 5626.25,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "a9c0c2d4-8691-4d1e-920c-ff4e9e07b1c6",
        "numero": "TA7MD0052631",
        "fecha": "2026-04-19",
        "base": 56.34,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "aca5f7fa-eb21-4b41-8505-95b77530fa67",
        "numero": "TA7MD0052609",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ae66a8ce-fc5a-4817-8192-5a638303e5ae",
        "numero": "TA7MD0052610",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b3906cd2-2291-4dbd-a3cd-d5193d1e2a8f",
        "numero": "TA7MD0052637",
        "fecha": "2026-04-19",
        "base": 34.77,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c0534ef6-fcb0-46f5-a077-d871a2d45a12",
        "numero": "TA7MD0052630",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c18d2a1f-5f41-44d9-a1db-fa903be487f0",
        "numero": "TA7MD0052614",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España, S.A.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d88956b1-f4a8-4906-a47f-adb3682e34bb",
        "numero": "TA7MD0052621",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ea7f7215-0df3-4c21-94c2-c37fed10b4bf",
        "numero": "TA7MD0052616",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ecf747da-26e6-4a9a-9d71-c12bccc9f5a3",
        "numero": "TA7MD0052617",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "eeb3db66-61f8-479d-949c-01341c6d3cf2",
        "numero": "TA7MD0052622",
        "fecha": "2026-04-19",
        "base": 28.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f64a249c-4a71-4ac9-8720-c3327c97c570",
        "numero": "TA7MD0052633",
        "fecha": "2026-04-19",
        "base": 9.87,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f8e428b3-0a8d-44ec-a2d0-f93a9c8d55d4",
        "numero": "TA7MD0052625",
        "fecha": "2026-04-19",
        "base": 110.2,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "numero": "VAF6TF000078",
        "fecha": "2026-06-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "8057",
        "numero": "DRAX26/24",
        "fecha": "2026-04-25",
        "base": 3164.07,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 0,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8058",
        "numero": "DRAX26/25",
        "fecha": "2026-04-25",
        "base": 636.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 1,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8059",
        "numero": "DRAX26/26",
        "fecha": "2026-04-25",
        "base": 636.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 2,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8060",
        "numero": "DRAX26/27",
        "fecha": "2026-04-25",
        "base": 636.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 3,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8061",
        "numero": "DRAX26/28",
        "fecha": "2026-04-25",
        "base": 817.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 6,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8062",
        "numero": "DRAX26/29",
        "fecha": "2026-04-25",
        "base": 817.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 4,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "8063",
        "numero": "DRAX26/30",
        "fecha": "2026-04-25",
        "base": 817.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 5,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:0",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:1",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:2",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:3",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:0",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:1",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:2",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-05",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": 6429.04,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 7,
    "telefonicaModuleCost": 2713.08,
    "telefonicaModuleObservedCost": 1054.19,
    "telefonicaModuleEstimatedCost": 1658.89,
    "telefonicaInvoicedIo": 437.65,
    "telefonicaIoProductInvoiced": 437.65,
    "telefonicaDraxtonInvoicedIo": null,
    "creditIo": -3317.78,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "EXPLICIT_GGCC_LINK",
    "coverageNote": "Sin TD positiva de mayo en copia. Módulo: 1.054,19 observado VA + 1.658,89 estimado de TD abril. AC006 y AC021 suman −3.317,78, correctos y permanecen IO; escenarios A/B descartados. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "f9bce03d80bb2fcbbd570d420f6a4be69d0508ac7dc63bf9636351987c7b7f19",
    "documents": [
      {
        "id": "2a65d1a0-7051-40e9-b2ec-0d7bf3834cba",
        "numero": "28-E6U1-001913",
        "fecha": "2026-05-01",
        "base": 1794.03,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "85534d9a-8b2d-49b5-81d6-5175294b4397",
        "numero": "DGT26000025572",
        "fecha": "2026-05-04",
        "base": 617,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "04c2b5f0-5233-49db-bc14-1fcbb1d714fe",
        "numero": "TA7ME0052393",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0591f842-2378-4c5e-80cd-fadf4548e8a4",
        "numero": "TA7ME0052404",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0b9400fe-d3d5-4c26-b959-928d231ca570",
        "numero": "TA7ME0052419",
        "fecha": "2026-05-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2243eeea-0872-4216-92c4-9396b2522724",
        "numero": "TA7ME0052411",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "26863ec0-b8b4-4c78-9265-4cbba90abd3e",
        "numero": "TA7ME0052413",
        "fecha": "2026-05-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "3c20e19b-afdc-4292-b3ab-1fbc607aeac1",
        "numero": "TA7ME0052403",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "43d198dc-c84b-45ea-a8a6-74d001924c08",
        "numero": "TA7ME0052398",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4542bba7-216e-492c-b6a6-94830dc17a59",
        "numero": "TA7ME0052391",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4830578f-5849-4d3f-8904-42791f51db3d",
        "numero": "TA7ME0052392",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "486b79ce-98d1-45b2-ab2f-7724b94f7604",
        "numero": "TA7ME0052401",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4920f2fc-a5d1-4d49-bde9-2757d97ef44b",
        "numero": "TA7ME0052397",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4b30589a-1446-465e-8ce4-4cc8f4af2efd",
        "numero": "TA7ME0052389",
        "fecha": "2026-05-19",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "62f9ef34-f55f-456f-b1bf-a9de5c5d0ac9",
        "numero": "TA7ME0052406",
        "fecha": "2026-05-19",
        "base": 112.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6944a1d4-8342-4644-96b2-d24e71d7e5f8",
        "numero": "TA7ME0052399",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6e86ba29-07a5-49b5-af3b-d7590a9a8f62",
        "numero": "TA7ME0052394",
        "fecha": "2026-05-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "73c676b4-f614-4488-a5fa-d054c3484612",
        "numero": "TA7ME0052412",
        "fecha": "2026-05-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "851eb588-5a28-4ef7-bd13-7ce9fd1d8602",
        "numero": "AC-E6TG-100006",
        "fecha": "2026-05-19",
        "base": -1658.89,
        "kind": "SUPPLIER_CREDIT",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "AC006/AC021 correctos y permanecen IO; confirmación de Víctor 06/12/2026."
      },
      {
        "id": "871bcdf2-c06e-4e08-bc04-3cb91eaabd98",
        "numero": "TA7ME0052407",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8d943ae3-8586-44e7-bf5e-126837868cd3",
        "numero": "TA7ME0052396",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8ecf9d1a-b5f2-4903-935e-edc9526bf738",
        "numero": "TA7ME0052418",
        "fecha": "2026-05-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8f3d6cf2-4363-4cb5-a85f-cef013bd3669",
        "numero": "TA7ME0052417",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8f419cc4-495b-4940-9344-4d64740e64ec",
        "numero": "TA7ME0052416",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9aec6b69-3c78-4862-a8f5-d3146be7612c",
        "numero": "TA7ME0052387",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a0ec7da1-f447-4611-91bf-b563ce41a599",
        "numero": "TA7ME0052410",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a58696ee-5460-4268-a494-929ed19d0b74",
        "numero": "TA7ME0052395",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "bdc7842c-00b3-469e-9fff-d1413191fb8f",
        "numero": "TA7ME0052409",
        "fecha": "2026-05-19",
        "base": 112.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d083c04c-dc62-4749-84b9-6373b88e8371",
        "numero": "TA7ME0052402",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e37e867f-7892-40c4-9a07-69998154a4c9",
        "numero": "TA7ME0052415",
        "fecha": "2026-05-19",
        "base": 9.06,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "eb10eafa-d2f4-469d-9e8a-f0897a5b4824",
        "numero": "TA7ME0052408",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "eb410289-ab27-4bc6-b132-8c663c59b588",
        "numero": "TA7ME0052400",
        "fecha": "2026-05-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ef169b7b-fd92-4099-b417-9bffb506dc9d",
        "numero": "AC-E6TG-100021",
        "fecha": "2026-05-19",
        "base": -1658.89,
        "kind": "SUPPLIER_CREDIT",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "AC006/AC021 correctos y permanecen IO; confirmación de Víctor 06/12/2026."
      },
      {
        "id": "f63df6de-fb77-4c67-b955-9ce50dec93ad",
        "numero": "TA7ME0052390",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f6a003eb-9057-4740-840b-daedb59e41b9",
        "numero": "TA7ME0052388",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f75c9e2e-ca02-498a-b230-e24d369981c6",
        "numero": "TA7ME0052405",
        "fecha": "2026-05-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "fb87c22a-3353-406f-bcb2-8f3415680673",
        "numero": "TA7ME0052414",
        "fecha": "2026-05-19",
        "base": 33.99,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "numero": "VAF6TF000078",
        "fecha": "2026-06-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "339ea469-7dd6-4043-a080-922e85cd6966",
        "numero": "TD-D6TG-108532",
        "fecha": "2026-04-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "13897",
        "numero": "DRAX26/37",
        "fecha": "2026-05-25",
        "base": 3027.07,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 0,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13898",
        "numero": "DRAX26/38",
        "fecha": "2026-05-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 1,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13899",
        "numero": "DRAX26/39",
        "fecha": "2026-05-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 2,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13900",
        "numero": "DRAX26/40",
        "fecha": "2026-05-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 3,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13901",
        "numero": "DRAX26/41",
        "fecha": "2026-05-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 6,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13902",
        "numero": "DRAX26/42",
        "fecha": "2026-05-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 4,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "13903",
        "numero": "DRAX26/43",
        "fecha": "2026-05-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 5,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:0",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:1",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f3c381e2-71a3-49cb-9b79-6c7b33133967:linea:2",
        "documentId": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-04 a 31-05-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "estimacion:2026-05:factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:0",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-05:factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:1",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-05:factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:2",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-05:factura:339ea469-7dd6-4043-a080-922e85cd6966:linea:3",
        "documentId": "339ea469-7dd6-4043-a080-922e85cd6966",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      }
    ]
  },
  {
    "mes": "2026-06",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": 6429.04,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 7,
    "telefonicaModuleCost": 2713.08,
    "telefonicaModuleObservedCost": 2713.08,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 6938.19,
    "telefonicaIoProductInvoiced": 3170.92,
    "telefonicaDraxtonInvoicedIo": 3767.27,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "EXPLICIT_GGCC_LINK",
    "coverageNote": "VA emitida 19/06 cubre abril–mayo, no junio; junio usa VAH6TF000015 emitida 19/08 para junio–julio. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "5d27b5b988216731cb5cb2caeb5c13d4f47828d2f99381ccf10006469b0f6f12",
    "documents": [
      {
        "id": "c8e65809-4841-4c5c-a65c-8a13d8952dae",
        "numero": "28-F6U1-001892",
        "fecha": "2026-06-01",
        "base": 1786.71,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "dcd13bf2-dc30-40a4-97dd-ddc31a3ffaf3",
        "numero": "28-F6U1-037349",
        "fecha": "2026-06-01",
        "base": 17.5,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "TELEFÓNICA MÓVILES ESPAÑA, S.A.U.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "01e2bc0a-4185-4a66-8b99-dd05bb01f5ee",
        "numero": "TA7MF0065314",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "070852c5-0de2-4c2a-96a6-ceeef0fd4342",
        "numero": "TA7MF0065310",
        "fecha": "2026-06-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0b034e53-968c-4f2e-868f-d38229f2b07c",
        "numero": "TA7MF0065326",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "0b7ffa87-a477-4e9b-9c88-2cb6157f4ed3",
        "numero": "TA7MF0065315",
        "fecha": "2026-06-19",
        "base": 37.43,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "19a62b0c-1593-4f6b-a5b2-4add6669aadb",
        "numero": "TD-F6TG-108344",
        "fecha": "2026-06-19",
        "base": 1658.89,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "34909be2-f076-4a17-9341-9ec771039031",
        "numero": "TA7MF0065324",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "367f913f-6203-4c96-80f0-9323c151a70d",
        "numero": "TA7MF0065331",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "3d60190b-f977-48c2-8407-f13daa59dce1",
        "numero": "TA7MF0065325",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "424d67b4-da15-4fea-bc1d-80747a65415a",
        "numero": "TA7MF0065297",
        "fecha": "2026-06-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "47ad8cb4-39f1-4b0c-b693-882416993b97",
        "numero": "TA7MF0065311",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4d84ade2-714e-47f4-b45f-22908d49c5f9",
        "numero": "TA7MF0065327",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4ff94822-b2bd-496c-a03b-5e685f1e1b05",
        "numero": "TA7MF0065318",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "509befb6-3aec-48ed-918e-8839ea276af2",
        "numero": "TA7MF0065317",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "54ffda89-6040-45a3-85d7-5a3304837945",
        "numero": "TA7MF0065307",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "56345883-4bda-4fb3-a028-a045aef23eb3",
        "numero": "TA7MF0065308",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5c6eeedb-7c72-41fd-bc1a-c0695b0108ad",
        "numero": "TA7MF0065321",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5ebe58cd-74e4-4a6d-9345-b4f4f0954e5c",
        "numero": "TA7MF0065313",
        "fecha": "2026-06-19",
        "base": 112.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5f6af83e-ebad-46f4-8ef8-c293f0821c5f",
        "numero": "TA7MF0065323",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "708d3618-0535-4d2f-bb2a-9b494b821ef6",
        "numero": "TA7MF0065296",
        "fecha": "2026-06-19",
        "base": 32.68,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8e2f90e3-25e8-4e8f-8b23-808fb2758aec",
        "numero": "TA7MF0065328",
        "fecha": "2026-06-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9a11d687-b6c5-4458-a98f-f0d81526a600",
        "numero": "TA7MF0065330",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a932f4e4-b798-4441-8c4f-a01ce960759b",
        "numero": "TA7MF0065329",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "afb71db1-2cb2-4bee-9546-ef7f46de2b07",
        "numero": "TA7MF0065322",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b64c8a04-b133-4a27-afb5-9ff98c7144ec",
        "numero": "TA7MF0065309",
        "fecha": "2026-06-19",
        "base": 112.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "beac2430-f108-48e3-ad97-870e4fef0970",
        "numero": "TA7MF0065332",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "bfdfa30a-e877-4739-81d1-77e50c1c7563",
        "numero": "TA7MF0065295",
        "fecha": "2026-06-19",
        "base": 32.68,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c49c12a5-6cf5-476f-a6a7-8a40dcfd0bf8",
        "numero": "TA7MF0065316",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c75b58cf-0fe9-409e-9259-6ba50d005ebf",
        "numero": "TA7MF0059387",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "df510ca0-0c74-42cb-8103-6a20ceea1f6d",
        "numero": "TA7MF0065320",
        "fecha": "2026-06-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ef6735cf-6338-47b8-8e8a-6cbef80699a7",
        "numero": "TA7MF0065319",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f27351ad-2369-45aa-a078-70f1bd693d82",
        "numero": "TA7MF0065298",
        "fecha": "2026-06-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f3939d06-6f56-4cd9-a3c3-439cd6fbfd08",
        "numero": "TA7MF0065312",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f3c381e2-71a3-49cb-9b79-6c7b33133967",
        "numero": "VAF6TF000078",
        "fecha": "2026-06-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f699d6f7-68b5-4694-9002-b6634dd5bd12",
        "numero": "TA7MF0065334",
        "fecha": "2026-06-19",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f9a6ca93-5e1e-4740-8566-3e2db15c58e0",
        "numero": "TA7MF0065333",
        "fecha": "2026-06-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "numero": "VAH6TF000015",
        "fecha": "2026-08-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "33308",
        "numero": "DRAX26/50",
        "fecha": "2026-06-25",
        "base": 3027.07,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 0,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33309",
        "numero": "DRAX26/51",
        "fecha": "2026-06-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 1,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33310",
        "numero": "DRAX26/52",
        "fecha": "2026-06-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 2,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33311",
        "numero": "DRAX26/53",
        "fecha": "2026-06-25",
        "base": 499.5,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 3,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33312",
        "numero": "DRAX26/54",
        "fecha": "2026-06-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 6,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33313",
        "numero": "DRAX26/55",
        "fecha": "2026-06-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 4,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      },
      {
        "id": "33314",
        "numero": "DRAX26/56",
        "fecha": "2026-06-25",
        "base": 634.49,
        "kind": "DRAXTON_SALE",
        "role": "INVOICE_MONTH",
        "destination": "GGCC_TELECOM",
        "serviceIndex": 5,
        "linkNote": "Vínculo explícito facturas_contratos_draxton al GGCC DRX-TELCO 2026; cabecera nativa una vez."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:19a62b0c-1593-4f6b-a5b2-4add6669aadb:linea:0",
        "documentId": "19a62b0c-1593-4f6b-a5b2-4add6669aadb",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:19a62b0c-1593-4f6b-a5b2-4add6669aadb:linea:1",
        "documentId": "19a62b0c-1593-4f6b-a5b2-4add6669aadb",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:19a62b0c-1593-4f6b-a5b2-4add6669aadb:linea:2",
        "documentId": "19a62b0c-1593-4f6b-a5b2-4add6669aadb",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:19a62b0c-1593-4f6b-a5b2-4add6669aadb:linea:3",
        "documentId": "19a62b0c-1593-4f6b-a5b2-4add6669aadb",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:0",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:1",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:2",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-07",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 3824.05,
    "telefonicaModuleObservedCost": 3824.05,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 3962.35,
    "telefonicaIoProductInvoiced": 1192.49,
    "telefonicaDraxtonInvoicedIo": 2769.86,
    "creditIo": -8.06,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "Barcelona/Sant Vicenç: primera línea C.M ACC. DI-FUS 1 GBPS parcial 1.110,9653 en origen, 1.110,97 en módulo, TD-G6TG-108300 de 19/07. No acredita día técnico de activación. Líneas 299 observadas 6429.04 € con factura_isp_id nulo: sin vínculo, no conciliado; no se sustituyen por venta GGCC acreditada. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "7b5fa01295ff0aa1121cbddf620dc325404075f0230e6fc61b4ea4d0b8ad51de",
    "documents": [
      {
        "id": "3a4c0b36-74be-438b-a183-a6a840ba33cb",
        "numero": "28-G6U1-035251",
        "fecha": "2026-07-01",
        "base": 21,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica Móviles España, S.A.",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "114c48cf-1640-44c2-b2f8-426092ee492e",
        "numero": "TA7MG0060785",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "11d6b0fc-5bd8-4515-bbb2-c142f0a63198",
        "numero": "TA7MG0058262",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "28189150-a6e0-4849-90af-8c5224132b74",
        "numero": "TA7MG0060794",
        "fecha": "2026-07-19",
        "base": 169.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2e721d7a-2f4e-44d7-8023-301ed20ad461",
        "numero": "TA7MG0060799",
        "fecha": "2026-07-19",
        "base": 33.42,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "43da218e-591e-489b-b56d-e9536d3fd574",
        "numero": "TD-G6TG-108300",
        "fecha": "2026-07-19",
        "base": 2769.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.U.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "4afa0c58-4a39-43e7-b00e-31985da79e82",
        "numero": "TA7MG0060800",
        "fecha": "2026-07-19",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4d78eeff-7928-48ac-9a8c-8f0c78e159a6",
        "numero": "TA7MG0060796",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "544de651-c5ad-4553-8d9b-6dce375f4319",
        "numero": "TA7MG0060786",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5e7bc6be-2d5b-413d-8c42-2eb18d0f5a94",
        "numero": "TA7MG0060795",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "627b483f-06f9-4ff2-97a4-72e5b69c0e92",
        "numero": "TA7MG0060768",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6c476d95-3c75-4313-96f4-c55def4b33ba",
        "numero": "TA7MG0060782",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "6f27bf37-1119-45ae-a37c-e7ed0b34c6d7",
        "numero": "TA7MG0060793",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "74b1cdc9-5978-4e5e-b524-d6f29c7d2c82",
        "numero": "TA7MG0060791",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "91440f92-28da-4abb-9c6c-ab59939d2fcf",
        "numero": "TA7MG0060780",
        "fecha": "2026-07-19",
        "base": 59.75,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "91afe2a1-7418-49de-9644-0117d12ec0fe",
        "numero": "TA7MG0060774",
        "fecha": "2026-07-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "92d3a306-ccc5-4b9e-be85-dc3439bf84c4",
        "numero": "TA7MG0060789",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a0024fb4-573a-4217-ab75-8da6f6965a32",
        "numero": "NA7MG0000281",
        "fecha": "2026-07-19",
        "base": -8.06,
        "kind": "SUPPLIER_CREDIT",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a974b5cb-a249-4db5-a447-0ce3ead18faf",
        "numero": "TA7MG0060775",
        "fecha": "2026-07-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "bb4284b8-4e21-42f6-8463-01ef1604c113",
        "numero": "TA7MG0060797",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "bb89a14c-29be-4281-827e-016aa01b2780",
        "numero": "TA7MG0060776",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "bcb21de5-84e5-43f5-b7e3-4f98b2ae8e96",
        "numero": "TA7MG0060767",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c4bd4ce2-9935-43a3-88fe-f420d9950211",
        "numero": "TA7MG0060766",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c697a0ec-de0e-453e-b49a-e702897ed2e0",
        "numero": "TA7MG0060792",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ca1c7497-ed0c-43d4-82e1-e8743a20cf3e",
        "numero": "TA7MG0060778",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ccfc655e-242d-4027-bfba-a34f700372ab",
        "numero": "TA7MG0060781",
        "fecha": "2026-07-19",
        "base": 68.02,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "cda70b2d-2a76-4613-9c17-b73e1a8bbae7",
        "numero": "TA7MG0060788",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d89fb993-d946-43e8-a96c-1530a428ae9a",
        "numero": "TA7MG0060784",
        "fecha": "2026-07-19",
        "base": 10.29,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d9cab49b-56c0-4666-849d-a88d1cc7b448",
        "numero": "TA7MG0060787",
        "fecha": "2026-07-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e168c069-47f7-42ff-8c06-a651431ed0eb",
        "numero": "TA7MG0060777",
        "fecha": "2026-07-19",
        "base": 68.02,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f06ca710-185b-4866-a87b-bddb4abef4e0",
        "numero": "TA7MG0060798",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f6244d70-009f-4fb1-8c86-e3aa0e6dcf59",
        "numero": "TA7MG0060790",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ff346e63-24db-4387-9727-347461f8e10f",
        "numero": "TA7MG0060779",
        "fecha": "2026-07-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "numero": "VAH6TF000015",
        "fecha": "2026-08-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:43da218e-591e-489b-b56d-e9536d3fd574:linea:0",
        "documentId": "43da218e-591e-489b-b56d-e9536d3fd574",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:43da218e-591e-489b-b56d-e9536d3fd574:linea:1",
        "documentId": "43da218e-591e-489b-b56d-e9536d3fd574",
        "lineIndex": 1,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 1110.97,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:43da218e-591e-489b-b56d-e9536d3fd574:linea:2",
        "documentId": "43da218e-591e-489b-b56d-e9536d3fd574",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:43da218e-591e-489b-b56d-e9536d3fd574:linea:3",
        "documentId": "43da218e-591e-489b-b56d-e9536d3fd574",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:43da218e-591e-489b-b56d-e9536d3fd574:linea:4",
        "documentId": "43da218e-591e-489b-b56d-e9536d3fd574",
        "lineIndex": 4,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:0",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:1",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:c8de19c8-76f8-4dd8-a904-7f909d4bb5ef:linea:2",
        "documentId": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-06 a 31-07-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-08",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 4796.14,
    "telefonicaModuleObservedCost": 4796.14,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 6837.14,
    "telefonicaIoProductInvoiced": 986.81,
    "telefonicaDraxtonInvoicedIo": 5850.33,
    "creditIo": -25.73,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "Barcelona/Sant Vicenç: primer mes completo 2.083,06 en TD-H6TG-108241 de 19/08. Cuota proveedor contractual Barcelona 2.038,07; diferencia 44,99 pendiente, sin corregir por intuición. Líneas 299 observadas 6429.04 € con factura_isp_id nulo: sin vínculo, no conciliado; no se sustituyen por venta GGCC acreditada. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "343b745e6262361a980856b4cddcef1872ab816bedbc38fd3de8958191199cc2",
    "documents": [
      {
        "id": "015e1a83-282c-4f1d-af05-3439208b086c",
        "numero": "TA7MH0067291",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "03bf44ef-67d3-4d14-89fe-4c2de737557b",
        "numero": "TA7MH0067290",
        "fecha": "2026-08-19",
        "base": 30.52,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "27bdb331-77d2-45b7-a129-98810865e6e1",
        "numero": "TA7MH0067001",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2bec5459-28e5-4669-abb0-04e6941bf907",
        "numero": "TA7MH0067016",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2d057e80-ae9b-493c-bee6-44ee0d3ad0c3",
        "numero": "TA7MH0067292",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "2e67880b-5407-4a0b-84dc-e3f4e9239502",
        "numero": "TA7MH0067014",
        "fecha": "2026-08-19",
        "base": 167.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "430c1991-4a57-4254-933a-4bce494734ba",
        "numero": "TA7MH0067004",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "44534bac-377d-427b-bda9-40e54fa0d966",
        "numero": "TA7MH0066997",
        "fecha": "2026-08-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "44aa1710-4a7f-49b6-b031-cb7ad5e50640",
        "numero": "NA7MH0000624",
        "fecha": "2026-08-19",
        "base": -2.99,
        "kind": "SUPPLIER_CREDIT",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "44dd305e-97d7-4c00-a3a2-89ec09333fd9",
        "numero": "TA7MH0066999",
        "fecha": "2026-08-19",
        "base": 6.85,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "48439dd1-7040-4551-b757-6df5e23e782d",
        "numero": "TA7MH0067003",
        "fecha": "2026-08-19",
        "base": 6.85,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4ad4931a-fae8-4b8e-93d9-2830582f78a4",
        "numero": "TA7MH0067294",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4af5f816-60a4-4519-978c-1a0bb5aefba9",
        "numero": "TA7MH0067013",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "4f3c7786-5776-4bf7-a3f8-149d4acccb51",
        "numero": "TA7MH0066998",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5d9a28f3-05b5-4f94-bd1b-347160582a0a",
        "numero": "TA7MH0067021",
        "fecha": "2026-08-19",
        "base": 11.82,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "841fb970-41cd-4138-be6a-764e36bb1804",
        "numero": "TA7MH0067006",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "86490bb7-a92b-42d8-b0d3-05c22ad6601b",
        "numero": "TA7MH0067018",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "904d645d-7aeb-4221-8bdc-ab5ea07aa627",
        "numero": "TA7MH0067000",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "922619bf-322b-4ddc-ac22-142b7f4e613b",
        "numero": "TA7MH0067012",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a32f0ad9-d0ca-4e3e-b03f-3726c3816271",
        "numero": "TA7MH0067008",
        "fecha": "2026-08-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a511fd9d-3f9c-4467-91de-0f964d30cd73",
        "numero": "TA7MH0067005",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b29e9776-c15d-4bcf-9869-1a6f90fa2274",
        "numero": "TA7MH0067007",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "b35add19-b4ba-4d65-b588-027e8f191604",
        "numero": "TA7MH0067009",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c2046b24-68d8-4172-b739-bf0de4f12e6f",
        "numero": "NA7MH0000623",
        "fecha": "2026-08-19",
        "base": -22.74,
        "kind": "SUPPLIER_CREDIT",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c8de19c8-76f8-4dd8-a904-7f909d4bb5ef",
        "numero": "VAH6TF000015",
        "fecha": "2026-08-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "ce68d210-f3ba-40ef-be36-d958c59132c5",
        "numero": "TA7MH0067019",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "dcd5962a-649d-4dc5-a8ff-010cc0e61541",
        "numero": "TA7MH0067015",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "efc61c53-7c81-4c54-b78a-f6da49b2d6de",
        "numero": "TA7MH0067017",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f18edfbe-0f4d-4b16-8a51-fb77b458753e",
        "numero": "TA7MH0067020",
        "fecha": "2026-08-19",
        "base": 28.3,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f5caff23-353a-4db4-bafa-ea7667bc0906",
        "numero": "TA7MH0067002",
        "fecha": "2026-08-19",
        "base": 1.97,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f77510f5-7f4b-4f08-863c-5fbc824b4306",
        "numero": "TA7MH0067010",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "numero": "TD-H6TG-108241",
        "fecha": "2026-08-19",
        "base": 3741.95,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "fdc05aac-b8bb-494d-a883-a3abe9dc00f0",
        "numero": "TA7MH0067293",
        "fecha": "2026-08-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ffbc6761-1914-4e66-9838-31144dad37a9",
        "numero": "TA7MH0067011",
        "fecha": "2026-08-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "numero": "VAJ6TF000080",
        "fecha": "2026-10-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:fba0e8c9-f35c-4539-b054-a3d42595a5b6:linea:0",
        "documentId": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fba0e8c9-f35c-4539-b054-a3d42595a5b6:linea:1",
        "documentId": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "lineIndex": 1,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fba0e8c9-f35c-4539-b054-a3d42595a5b6:linea:2",
        "documentId": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fba0e8c9-f35c-4539-b054-a3d42595a5b6:linea:3",
        "documentId": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fba0e8c9-f35c-4539-b054-a3d42595a5b6:linea:4",
        "documentId": "fba0e8c9-f35c-4539-b054-a3d42595a5b6",
        "lineIndex": 4,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 2083.06,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:0",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:1",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:2",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-09",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 4796.14,
    "telefonicaModuleObservedCost": 4796.14,
    "telefonicaModuleEstimatedCost": 0.0,
    "telefonicaInvoicedIo": 4203.15,
    "telefonicaIoProductInvoiced": 461.2,
    "telefonicaDraxtonInvoicedIo": 3741.95,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "Barcelona mantiene 2.083,06; VAJ6TF000080 emitida 19/10 cubre agosto–septiembre. Líneas 299 observadas 6429.04 € con factura_isp_id nulo: sin vínculo, no conciliado; no se sustituyen por venta GGCC acreditada. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "6b76e56f72dc43b9c785c772fc46e830b1f49613c353671578a0bb37ca79e33a",
    "documents": [
      {
        "id": "06a36575-cced-4be4-b4e1-2f2bffd9099d",
        "numero": "TA7MI0068516",
        "fecha": "2026-09-19",
        "base": 58.79,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "5587e0ac-3e46-458d-9bf5-ce8bb53fcdd6",
        "numero": "TA7MI0068513",
        "fecha": "2026-09-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "9549e26f-9071-4514-b038-300ac3c51d21",
        "numero": "TA7MI0068515",
        "fecha": "2026-09-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "a7ae28d3-755c-4b8a-9a39-a6ad6ea2d17b",
        "numero": "TA7MI0068085",
        "fecha": "2026-09-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "c37a84df-81c3-4815-8ba9-13201fb21989",
        "numero": "TA7MI0068514",
        "fecha": "2026-09-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "cd12d71d-7eec-4ca7-ad3d-822d3aabc684",
        "numero": "TA7MI0068512",
        "fecha": "2026-09-19",
        "base": 55.66,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "ff72ea98-6111-4cab-a2e6-16ec0e37ec85",
        "numero": "TA7MI0068086",
        "fecha": "2026-09-19",
        "base": 30.86,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "d7c2305a-51a2-4086-b805-ef21adfee973",
        "numero": "TA7MI0068552",
        "fecha": "2026-09-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "dfd55b02-6414-43a6-bc2b-bf753edd87bc",
        "numero": "TA7MI0068517",
        "fecha": "2026-09-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "numero": "TD-I6TG-108164",
        "fecha": "2026-09-19",
        "base": 3741.95,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "numero": "VAJ6TF000080",
        "fecha": "2026-10-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:fdbcaf33-fbfc-4386-b74e-024a3c3d03e5:linea:0",
        "documentId": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fdbcaf33-fbfc-4386-b74e-024a3c3d03e5:linea:1",
        "documentId": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "lineIndex": 1,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 2083.06,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fdbcaf33-fbfc-4386-b74e-024a3c3d03e5:linea:2",
        "documentId": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fdbcaf33-fbfc-4386-b74e-024a3c3d03e5:linea:3",
        "documentId": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:fdbcaf33-fbfc-4386-b74e-024a3c3d03e5:linea:4",
        "documentId": "fdbcaf33-fbfc-4386-b74e-024a3c3d03e5",
        "lineIndex": 4,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:0",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.47,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:1",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.84,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      },
      {
        "sourceKey": "factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:2",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 504.88,
        "state": "REAL",
        "periodBasis": "DOCUMENT_PERIOD"
      }
    ]
  },
  {
    "mes": "2026-10",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": 6429.04,
    "draxtonAnalyticalLineCount": 7,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 4796.14,
    "telefonicaModuleObservedCost": 3741.95,
    "telefonicaModuleEstimatedCost": 1054.19,
    "telefonicaInvoicedIo": 6042.78,
    "telefonicaIoProductInvoiced": 192.45,
    "telefonicaDraxtonInvoicedIo": 5850.33,
    "creditIo": 0.0,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "OBSERVED_PARTIAL",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "Módulo 3.741,95 observado TD + 1.054,19 estimado internacional; VA emitida octubre cubre agosto–septiembre, no octubre. Líneas 299 observadas 6429.04 € con factura_isp_id nulo: sin vínculo, no conciliado; no se sustituyen por venta GGCC acreditada. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "3dd0d06be97cc78856a17cffbd668bc943f87356c84edf41f77d593813121330",
    "documents": [
      {
        "id": "7f1190af-718a-452f-a487-c2633c4d3874",
        "numero": "TA7MJ0065614",
        "fecha": "2026-10-19",
        "base": 168.05,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "8fd5449b-6bd8-47b6-869c-0d0c8f0f54b9",
        "numero": "TA7MJ0065596",
        "fecha": "2026-10-19",
        "base": 24.4,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "IO_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "IO vigente; sin vínculo GGCC Draxton acreditado. No se reimputa por proveedor."
      },
      {
        "id": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "numero": "TD-J6TG-108138",
        "fecha": "2026-10-19",
        "base": 3741.95,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.U.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "numero": "VAJ6TF000080",
        "fecha": "2026-10-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "INVOICE_MONTH",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:0",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:1",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 1,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 2083.06,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:2",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:3",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:4",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 4,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "REAL",
        "periodBasis": "INVOICE_MONTH"
      },
      {
        "sourceKey": "estimacion:2026-10:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:1",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.84,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-10:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:0",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.47,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-10:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:2",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 504.88,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      }
    ]
  },
  {
    "mes": "2026-11",
    "periodState": "PROVISIONAL",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 6429.04,
    "draxtonAnalyticalBilled": null,
    "draxtonAnalyticalLineCount": 0,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 4796.14,
    "telefonicaModuleObservedCost": 0.0,
    "telefonicaModuleEstimatedCost": 4796.14,
    "telefonicaInvoicedIo": null,
    "telefonicaIoProductInvoiced": null,
    "telefonicaDraxtonInvoicedIo": null,
    "creditIo": null,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "NO_DOCUMENTS_IN_COPY",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "Módulo íntegramente estimado 4.796,14; no documentos proveedor de noviembre en copia. Ingreso del módulo 6.429,04 es referencia no conciliada, no factura vinculada. Siete contratos de referencia dados de baja 31/10, GGCC Activo hasta 20/02/2028; prevalencia GGCC existente pendiente de confirmar, no se certifica baja ni factura. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "6c3d06131368beea80475d5ac368cd6bad2a43dca192551c60f8ed47d0658f48",
    "documents": [
      {
        "id": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "numero": "TD-J6TG-108138",
        "fecha": "2026-10-19",
        "base": 3741.95,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.U.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "numero": "VAJ6TF000080",
        "fecha": "2026-10-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "estimacion:2026-11:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:0",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:2",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:3",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:4",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 4,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:1",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.84,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:0",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.47,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:2",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 504.88,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-11:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:1",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 1,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 2083.06,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      }
    ]
  },
  {
    "mes": "2026-12",
    "periodState": "OPEN",
    "quotaGGCC": 6429.04,
    "cuotaFacturadaDrax": null,
    "draxtonModuleIncomeReference": 0.0,
    "draxtonAnalyticalBilled": null,
    "draxtonAnalyticalLineCount": 0,
    "draxtonExplicitInvoiceLinkCount": 0,
    "telefonicaModuleCost": 4796.14,
    "telefonicaModuleObservedCost": 0.0,
    "telefonicaModuleEstimatedCost": 4796.14,
    "telefonicaInvoicedIo": null,
    "telefonicaIoProductInvoiced": null,
    "telefonicaDraxtonInvoicedIo": null,
    "creditIo": null,
    "supplierContractedMonthlyReference": 5198.2,
    "invoiceCoverage": "NO_DOCUMENTS_IN_COPY",
    "salesCoverage": "SIN_VINCULO_NO_CONCILIADO",
    "coverageNote": "DICIEMBRE ABIERTO: módulo íntegramente estimado 4.796,14; sin facturas proveedor ni venta GGCC vinculada. Cuota 6.429,04 es contrato, nunca facturación real ni cierre. Siete contratos de referencia dados de baja 31/10, GGCC Activo hasta 20/02/2028; prevalencia GGCC existente pendiente de confirmar, no se certifica baja ni factura. Sin vínculo proveedor–venta por línea única donde falte identidad; coste/facturas son comparativos NO ADITIVOS. Nulos significan ausencia de evidencia, no cero económico.",
    "sourceReportHash": "3e7adc0f12f531cd5e7ac24bd3fd854f1d286390d8d82623b6833f9cb24f1289",
    "documents": [
      {
        "id": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "numero": "TD-J6TG-108138",
        "fecha": "2026-10-19",
        "base": 3741.95,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España, S.A.U.",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      },
      {
        "id": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "numero": "VAJ6TF000080",
        "fecha": "2026-10-19",
        "base": 2108.38,
        "kind": "SUPPLIER_INVOICE",
        "role": "MODULE_SOURCE_REFERENCE",
        "destination": "DRAXTON_TELECOM",
        "proveedor": "Telefónica de España",
        "linkNote": "Clasificación vigente td-draxton/va-draxton; no acredita correspondencia única de cada circuito con sede."
      }
    ],
    "moduleComponents": [
      {
        "sourceKey": "estimacion:2026-12:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:0",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 0,
        "label": "CUOTA MENSUAL GESTION PERSONALIZADA",
        "amount": 882.4,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:2",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 2,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:3",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 3,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:4",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 4,
        "label": "CUOTA PERIODICA DE ABONO PARA EL ACCESO FTTH",
        "amount": 258.83,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:1",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 1,
        "label": "INT190PAQ002 - WROCLAW (POLONIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.84,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:0",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 0,
        "label": "INT190PAQ003 - MILÁN (ITALIA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 274.47,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:f8919ddc-1bf4-4c83-b239-b547c5c970f7:linea:2",
        "documentId": "f8919ddc-1bf4-4c83-b239-b547c5c970f7",
        "lineIndex": 2,
        "label": "INT190PAQ001 - BRNO (REPÚBLICA CHECA) CUOTA PERIÓDICA BIMESTRAL 01-08 a 30-09-26",
        "amount": 504.88,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      },
      {
        "sourceKey": "estimacion:2026-12:factura:e751eee3-93d2-49e5-a80a-bd5b08244abc:linea:1",
        "documentId": "e751eee3-93d2-49e5-a80a-bd5b08244abc",
        "lineIndex": 1,
        "label": "C.M ACC. DI-FUS 1 GBPS",
        "amount": 2083.06,
        "state": "ESTIMADO",
        "periodBasis": "MISSING_COMPONENT_HISTORY"
      }
    ]
  }
];

export const PR18_DRAXTON_TELECOM_DATA = {
  ...{
  "schema": "pr18-draxton-telecom-public-v1",
  "asOf": "2026-12-06",
  "currency": "EUR",
  "amountBasis": "BASE_SIN_IVA",
  "year": 2026,
  "contract": {
    "id": "a3764dad-2b78-4444-aed7-375e8fe1fc73",
    "code": "DRX-TELCO 2026",
    "start": "2026-04-01",
    "finish": "2028-02-20",
    "state": "Activo",
    "monthlyQuota": 6429.04,
    "oneOffSetupReference": 1097,
    "sites": [
      {
        "contractCode": "5757",
        "site": "Barcelona / Sant Vicenç",
        "monthlyQuota": 3027.07,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A373:S373 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5759",
        "site": "Atxondo / Apatamonasterio",
        "monthlyQuota": 499.5,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A367:S367 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5760",
        "site": "Teruel / Utrillas",
        "monthlyQuota": 499.5,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A368:S368 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5761",
        "site": "Lleida / Fonolleres",
        "monthlyQuota": 499.5,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A369:S369 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5762",
        "site": "Rovigo / Italia",
        "monthlyQuota": 634.49,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A710:S710 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5763",
        "site": "Wroclaw / Polonia",
        "monthlyQuota": 634.49,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A410:S410 · versión 2",
        "lineIdentity": null
      },
      {
        "contractCode": "5764",
        "site": "Brno / Rep. Checa",
        "monthlyQuota": 634.49,
        "start": "2026-04-01",
        "referenceEnd": "2026-10-31",
        "source": "Contratos_2026_Lorena_hoja_contratos.xlsx · Contratos 2026!A363:S363 · versión 2",
        "lineIdentity": null
      }
    ]
  },
  "invariants": {
    "additiveCost": false,
    "adjustmentToDraxton": 0,
    "adjustmentToIo": 0,
    "creditDestination": "IO_TELECOM",
    "scenariosDiscarded": true,
    "confirmedCredits": [
      "AC-E6TG-100006",
      "AC-E6TG-100021"
    ],
    "confirmedCreditBaseEach": -1658.89,
    "confirmedCreditBaseTotal": -3317.78
  },
  "notes": [
    "Confirmación de Víctor 06/12: ambos abonos correctos y permanecen IO. Sustituye las propuestas A/B del informe anterior; no se traslada nada.",
    "Víctor confirma desfase aproximado de dos meses entre facturación de Telefónica y cobro de IO a Draxton en abril. Contexto confirmado, no regla general de devengo ni fecha bancaria acreditada por esta copia.",
    "No añadir facturas, contrato proveedor ni coste comercial sobre telefonicaModuleCost; columnas comparativas y no conciliadas por defecto.",
    "REAL en componentes significa etiqueta de fuente del baseline, no cierre ni validación fiscal.",
    "telefonicaInvoicedIo incluye TE+TM recibidas por IO y créditos ya incluidos; no incluye Soluciones/Acens. IO producto y TD/VA se desglosan aparte.",
    "Documentos MODULE_SOURCE_REFERENCE son soporte temporal/estimación: nunca sumarlos a facturación del mes.",
    "Ausencia de documentos en copia no demuestra coste o venta cero. Diciembre abierto se excluye de enero–noviembre."
  ],
  "sourceFiles": [
    {
      "file": "20261206-costes-telefonica-analysis.json",
      "sha256": "87e9e52f7d112e965fbdc106d147bf4c9b02876d5a82d1ae3be9f004d430ce02"
    },
    {
      "file": "20261206-costes-clasificacion-analysis.json",
      "sha256": "4f2bc34002b3d1ff7dcc9956984cd1da9578150006c54a80a8488c6d90440eac"
    },
    {
      "file": "20261206-costes-pr17-public-baseline.json",
      "sha256": "9628802aa1e11df7d52e6460a0208172edb9423b6da0b3cff1222e3c86d70e5d"
    }
  ]
},
  months: PR18_DRAXTON_TELECOM_MONTHS,
} as const;

export function getPr18DraxtonTelecomMonth(mes: string): Pr18DraxtonTelecomMonth | null {
  return PR18_DRAXTON_TELECOM_MONTHS.find(row => row.mes === mes) ?? null;
}
