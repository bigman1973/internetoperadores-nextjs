import assert from "node:assert/strict";
import test from "node:test";
import {
  CLASSIFICATION_BAJAS_POLICY,
  resolveBajasClassification,
  type BajasClassificationInput,
  type BajasClassificationResult,
} from "../lib/rentabilidad/classification-bajas";

// All fixtures in this file are SYNTHETIC. No financial before/after evidence,
// source receipts, database, native ISP reads, HTTP or runtime DTO feeds are used.
const SYNTHETIC_AUTHORIZED_CODES = ["5398", "5399", "5354", "5457", "5429"] as const;

function assertNoFinancialOrLifecycleMutation(result: BajasClassificationResult): void {
  assert.equal(Object.hasOwn(result, "targetProduct"), false);
  for (const field of [
    "endDate", "effectiveEndDate", "active", "income", "cost", "forecastIncome",
    "contractedIncome", "financialEvidence", "invoice", "invoiceUrl", "price", "annualTotal",
  ]) {
    assert.equal(Object.hasOwn(result, field), false, `No invented output field: ${field}`);
  }
  assert.equal(result.scope.preserveHistoricalRecords, true);
  assert.equal(result.scope.preserveInvoiceLedger, true);
  assert.equal(result.scope.preserveNativeState, true);
  assert.equal(result.scope.preserveFinancialAmounts, true);
  assert.equal(result.scope.extrapolateToOtherMonths, false);
  assert.equal(result.scope.authorizedMonth, "2026-11");
  assert.equal(result.scope.kind, "MONTHLY_ACTIVE_CENSUS");
}

function assertNotExcluded(result: BajasClassificationResult): void {
  assert.equal(result.excluded, false);
  assert.deepEqual(result.excludedComponentsArray, []);
  assertNoFinancialOrLifecycleMutation(result);
}

test("SYNTHETIC: typed frozen policy has exactly the five literal codes and November scope", () => {
  assert.equal(CLASSIFICATION_BAJAS_POLICY.id, 5);
  assert.equal(CLASSIFICATION_BAJAS_POLICY.authority, "VICTOR_EXPLICIT_COMMERCIAL_DECISION");
  assert.deepEqual(CLASSIFICATION_BAJAS_POLICY.contractCodes, SYNTHETIC_AUTHORIZED_CODES);
  assert.equal(new Set(CLASSIFICATION_BAJAS_POLICY.contractCodes).size, 5);
  assert.equal(CLASSIFICATION_BAJAS_POLICY.authorizedMonth, "2026-11");
  assert.equal(CLASSIFICATION_BAJAS_POLICY.extrapolateToOtherMonths, false);
  assert.deepEqual(CLASSIFICATION_BAJAS_POLICY.excludedComponentsArray, ["MONTHLY_ACTIVE_CENSUS"]);
  assert.equal(Object.isFrozen(CLASSIFICATION_BAJAS_POLICY), true);
  assert.equal(Object.isFrozen(CLASSIFICATION_BAJAS_POLICY.contractCodes), true);
  assert.equal(Object.isFrozen(CLASSIFICATION_BAJAS_POLICY.excludedComponentsArray), true);
  assert.throws(() => (CLASSIFICATION_BAJAS_POLICY.contractCodes as unknown as string[]).push("5517"));
});

for (const contractCode of SYNTHETIC_AUTHORIZED_CODES) {
  test(`SYNTHETIC: ${contractCode} excluded from November census without inventing native data`, () => {
    const result = resolveBajasClassification({ contractCode, month: "2026-11" });
    assert.equal(result.excluded, true);
    assert.equal(result.decision, "EXCLUDED_FROM_MONTHLY_CENSUS");
    assert.equal(result.reasonCode, "AUTHORIZED_NOVEMBER_CENSUS_EXCLUSION");
    assert.match(result.reason, /Víctor/);
    assert.match(result.reason, /sin inferir fecha efectiva/);
    assert.deepEqual(result.excludedComponentsArray, ["MONTHLY_ACTIVE_CENSUS"]);
    assert.equal(result.scope.requestedMonth, "2026-11");
    assert.equal(result.preservedNativeState, undefined);
    assert.equal(result.billedIncomeStatus, "UNKNOWN");
    assertNoFinancialOrLifecycleMutation(result);
  });

  test(`SYNTHETIC: ${contractCode} positive actual-billed input rejects, never drops`, () => {
    for (const billedIncome of [Number.MIN_VALUE, 0.01, 27.4876, 1000]) {
      const nativeState = { state: "BAJA", endDate: null };
      const result = resolveBajasClassification({ contractCode, month: "2026-11", billedIncome, nativeState });
      assertNotExcluded(result);
      assert.equal(result.decision, "REJECTED");
      assert.equal(result.reasonCode, "POSITIVE_BILLED_INCOME");
      assert.equal(result.billedIncomeStatus, "POSITIVE");
      assert.equal(result.preservedNativeState, nativeState);
      assert.match(result.reason, /conservar ingreso, facturas e histórico/);
    }
  });

  test(`SYNTHETIC: ${contractCode} other monthly runtimes never activate the November decision`, () => {
    for (const year of [2025, 2026, 2027]) {
      for (let n = 1; n <= 12; n++) {
        const month = `${year}-${String(n).padStart(2, "0")}`;
        if (month === "2026-11") continue;
        // Even a native dated baja does not authorize extrapolation of this item.
        const nativeState = { state: "BAJA", active: false, effectiveEndDate: "2026-10-15" };
        const result = resolveBajasClassification({ contractCode, month, nativeState });
        assertNotExcluded(result);
        assert.equal(result.decision, "NOT_APPLICABLE");
        assert.equal(result.reasonCode, "MONTH_NOT_AUTHORIZED");
        assert.equal(result.scope.requestedMonth, month);
        assert.equal(result.preservedNativeState, nativeState);
      }
    }
  });
}

test("SYNTHETIC: exact allowlist exhaustive numeric neighbors and unrelated authorized-item codes", () => {
  const allowed = new Set<string>(SYNTHETIC_AUTHORIZED_CODES);
  const candidates = [
    ...Array.from({ length: 250 }, (_, index) => String(5300 + index)),
    "389", "414", "2844", "5022", "4744", "5497", "4922", "2975", "5225", "4066", "4067",
    "5713", "5788", "5789", "4854", "5527", "5517", "5801", "2556", "185", "128", "4529",
  ];
  for (const contractCode of candidates) {
    const result = resolveBajasClassification({ contractCode, month: "2026-11" });
    assert.equal(result.excluded, allowed.has(contractCode), contractCode);
    if (!allowed.has(contractCode)) {
      assertNotExcluded(result);
      assert.equal(result.reasonCode, "CONTRACT_NOT_AUTHORIZED");
      assert.deepEqual(result.labels, []);
    }
  }
});

test("SYNTHETIC: no name, price, provider, internal-ID, domain or global alias matching", () => {
  for (const contractCode of [
    " 5398", "5398 ", "05398", "5398.0", "+5398", "5398/5399", "5398-5399",
    "Bonell", "Belhak", "Busquets", "Guarro", "Cablemóvil/Xfera", "CM- FIBRA 300", "joelbenet.com",
    "https://example.invalid/5398", "unknown", "５３９８",
  ]) {
    const syntheticExtendedInput = {
      contractCode, month: "2026-11", internalId: 5398, clientName: "Bonell",
      tariff: "CM- FIBRA 300", provider: "Cablemóvil/Xfera", price: 27.4876,
    };
    const result = resolveBajasClassification(syntheticExtendedInput);
    assertNotExcluded(result);
    assert.equal(result.reasonCode, "CONTRACT_NOT_AUTHORIZED");
  }
});

test("SYNTHETIC: invalid month formats and annual requests reject rather than normalize", () => {
  for (const month of [
    "", "2026", "2026-1", "2026-00", "2026-13", "2026-11-01", "2026-11Z", " 2026-11",
    "2026-11 ", "2026/11", "26-11", "20260-11", "0000-11", "2026-11\n", "2026-11\r\n",
    "2026-11T00:00:00Z", "NaN", "annual:2026",
  ]) {
    const result = resolveBajasClassification({ contractCode: "5398", month });
    assertNotExcluded(result);
    assert.equal(result.decision, "REJECTED");
    assert.equal(result.reasonCode, "INVALID_MONTH", JSON.stringify(month));
  }
});

test("SYNTHETIC: remote past and future valid months remain outside authorization", () => {
  for (const month of ["0001-01", "1900-11", "2099-11", "9999-12"]) {
    const result = resolveBajasClassification({ contractCode: "5398", month });
    assertNotExcluded(result);
    assert.equal(result.reasonCode, "MONTH_NOT_AUTHORIZED");
  }
});

test("SYNTHETIC: invalid runtime scalar types fail closed without coercion", () => {
  for (const contractCode of ["", 5398, null, undefined]) {
    const input = { contractCode, month: "2026-11" } as unknown as BajasClassificationInput;
    const result = resolveBajasClassification(input);
    assertNotExcluded(result);
    assert.equal(result.reasonCode, "INVALID_CONTRACT_CODE");
  }
  for (const month of [202611, null, undefined]) {
    const input = { contractCode: "5398", month } as unknown as BajasClassificationInput;
    const result = resolveBajasClassification(input);
    assertNotExcluded(result);
    assert.equal(result.reasonCode, "INVALID_MONTH");
  }
});

test("SYNTHETIC: invalid billed amounts reject the applicable decision", () => {
  for (const billedIncome of [NaN, Infinity, -Infinity, "0", "1.00", false, {}, []]) {
    const input = { contractCode: "5398", month: "2026-11", billedIncome } as unknown as BajasClassificationInput;
    const result = resolveBajasClassification(input);
    assertNotExcluded(result);
    assert.equal(result.decision, "REJECTED");
    assert.equal(result.reasonCode, "INVALID_BILLED_INCOME");
    assert.equal(result.billedIncomeStatus, "INVALID");
  }
});

test("SYNTHETIC: zero, credits and unknown amounts preserve their distinct evidence status", () => {
  for (const billedIncome of [0, -0, -0.01, -100]) {
    const result = resolveBajasClassification({ contractCode: "5398", month: "2026-11", billedIncome });
    assert.equal(result.excluded, true);
    assert.equal(result.billedIncomeStatus, "NON_POSITIVE");
    assertNoFinancialOrLifecycleMutation(result);
  }
  for (const billedIncome of [null, undefined]) {
    const result = resolveBajasClassification({ contractCode: "5398", month: "2026-11", billedIncome });
    assert.equal(result.excluded, true);
    assert.equal(result.billedIncomeStatus, "UNKNOWN");
    assertNoFinancialOrLifecycleMutation(result);
  }
});

test("SYNTHETIC: input evidence cannot activate nonmembers or other months", () => {
  for (const billedIncome of [1, NaN]) {
    const nonmember = resolveBajasClassification({ contractCode: "5517", month: "2026-11", billedIncome });
    assertNotExcluded(nonmember);
    assert.equal(nonmember.reasonCode, "CONTRACT_NOT_AUTHORIZED");
    const december = resolveBajasClassification({ contractCode: "5398", month: "2026-12", billedIncome });
    assertNotExcluded(december);
    assert.equal(december.reasonCode, "MONTH_NOT_AUTHORIZED");
  }
});

test("SYNTHETIC: missing, active, baja and unknown native states preserved without chronology inference", () => {
  const states = [
    undefined, null, {},
    { state: "BAJA", endDate: null, effectiveEndDate: null },
    { active: true, datesPending: true },
    { state: "ACTIVE", active: true, endDate: "2027-03-01" },
    { state: "UNRECOGNIZED_NATIVE_STATE", active: null, startDate: null },
    { state: "BAJA", active: false, effectiveEndDate: "2026-11-01" },
    { state: "BAJA", effectiveEndDate: "2026-11-30" },
    { state: "ACTIVO", active: true, endDate: "2026-10-01" },
    { state: "BAJA", endDate: "native-unknown-format" },
  ];
  for (const nativeState of states) {
    const result = resolveBajasClassification({ contractCode: "5398", month: "2026-11", nativeState });
    assert.equal(result.excluded, true);
    assert.equal(result.preservedNativeState, nativeState);
    assertNoFinancialOrLifecycleMutation(result);
  }
});

test("SYNTHETIC: historical invoices, zero lines, credits, costs and native metadata untouched", () => {
  const nativeState = {
    state: "BAJA", active: false, endDate: null, datesPending: true,
    source: "SYNTHETIC_NATIVE_RECORD", version: 1,
    invoices: [
      { id: "synthetic-historical", month: "2026-10", income: 15 },
      { id: "synthetic-zero-line", month: "2026-11", income: 0 },
      { id: "synthetic-credit", month: "2026-11", income: -1 },
      { id: "synthetic-later", month: "2026-12", income: 20 },
    ],
    costSources: [{ id: "synthetic-direct-cost", amount: 2 }],
    forecastIncome: 116.0131,
  };
  const input = { contractCode: "5398", month: "2026-11", billedIncome: -1, nativeState };
  const before = structuredClone(input);
  const result = resolveBajasClassification(input);
  assert.deepEqual(input, before);
  assert.equal(result.preservedNativeState, nativeState);
  assert.equal(result.preservedNativeState?.invoices, nativeState.invoices);
  assert.equal(result.preservedNativeState?.costSources, nativeState.costSources);
  assert.equal(result.excluded, true);
  assert.equal(Object.isFrozen(input), false);
  assert.equal(Object.isFrozen(nativeState), false);
  assert.equal(Object.isFrozen(nativeState.invoices), false);
  assertNoFinancialOrLifecycleMutation(result);
});

test("SYNTHETIC: wrappers frozen, caller state unfrozen and repeated decisions deterministic", () => {
  const nativeState = { active: true, datesPending: true, endDate: null };
  const input = Object.freeze({ contractCode: "5399", month: "2026-11", nativeState });
  const first = resolveBajasClassification(input);
  const second = resolveBajasClassification(input);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.equal(first.preservedNativeState, nativeState);
  assert.equal(Object.isFrozen(nativeState), false);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.scope), true);
  assert.equal(Object.isFrozen(first.labels), true);
  assert.equal(Object.isFrozen(first.excludedComponentsArray), true);
  assert.throws(() => (first.labels as string[]).push("synthetic-mutation"));
  assert.throws(() => (first.excludedComponentsArray as string[]).push("INVOICE_LEDGER"));
  assert.deepEqual(resolveBajasClassification(input), first);
  assertNoFinancialOrLifecycleMutation(first);
});

test("SYNTHETIC: fully frozen native input accepted without writes or fabricated endDate", () => {
  const nativeState = Object.freeze({ state: "BAJA", active: false, datesPending: true });
  const result = resolveBajasClassification(Object.freeze({ contractCode: "5429", month: "2026-11", nativeState }));
  assert.equal(result.preservedNativeState, nativeState);
  assert.equal(Object.hasOwn(nativeState, "endDate"), false);
  assert.equal(Object.hasOwn(nativeState, "effectiveEndDate"), false);
  assert.equal(result.excluded, true);
  assertNoFinancialOrLifecycleMutation(result);
});
