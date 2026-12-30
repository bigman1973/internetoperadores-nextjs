'use strict';

// Paste this complete file into Railway Source Code (Bun); no dependencies,
// server, scheduler, database, Graph, retry, or configurable destination.
// API maxDuration is 300 seconds; this caller budgets 315 seconds TOTAL.
// The native engine owns publication, durable receipt and the Madrid business
// day. A timeout/abort proves neither backend/SQL cancellation nor exactly-once.
const SOURCES = Object.freeze(['finance', 'clients', 'contracts', 'rentabilidad', 'decisions', 'crm']);
const DEADLINE_MS = 315000;
const MAX_BYTES = 32768;
const MANUAL_DAY = '2026-12-30';
const MANUAL_SELECTOR = 'manual-fresh-2026-12-30-margin-v1';
const MANUAL_RUN_ID = 'railway_m2_staging_night_manual_2026-12-30_margin_v1';
const summary = {
  invocation: 'RAILWAY_FUNCTION', environment: 'staging', httpStatus: null,
  state: 'error', runId: null, counts: null, updatedAt: null,
  equivalence: null, elapsedMs: null,
};

function invalid() { throw new Error('M2_RAILWAY_INVALID'); }
function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function integer(value) { return Number.isSafeInteger(value) && value >= 0; }

function assertEnvironment() {
  const env = process.env;
  if (env.RAILWAY_PROJECT_ID !== 'f752149b-1951-4fca-9c88-2a3e48f7a58f'
    || env.RAILWAY_ENVIRONMENT_ID !== '4bd2e2a7-cb20-49a9-81fb-f7ec7c656c27'
    || env.RAILWAY_ENVIRONMENT_NAME !== 'staging-m18'
    || env.RAILWAY_SERVICE_NAME !== 'm2-dashboard-night-staging') invalid();
  const secret = env.M2_STAGING_CRON_SECRET;
  if (typeof secret !== 'string' || secret.length < 16 || /[\r\n]/.test(secret)) invalid();
  return secret;
}

function isoTimestamp(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function validRunId(value) {
  if (typeof value !== 'string' || !/^railway_m2_staging_night_\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = value.slice(-10);
  const date = new Date(`${day}T00:00:00.000Z`);
  // Validate the calendar date, NOT the caller's current day/timezone.
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function madridBusinessDay(date) {
  if (!Number.isFinite(date.getTime())) invalid();
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const calendar = {};
  for (const field of ['year', 'month', 'day']) {
    const matches = parts.filter(part => part.type === field);
    if (matches.length !== 1 || typeof matches[0].value !== 'string') invalid();
    calendar[field] = matches[0].value;
  }
  const day = `${calendar.year}-${calendar.month}-${calendar.day}`;
  if (!validRunId(`railway_m2_staging_night_${day}`)) invalid();
  return day;
}

function partialSources(result, counts) {
  if (result.state !== 'error' || result.updatedAt === null) return null;
  const population = counts.crm.ready + counts.crm.error;
  if (!integer(population) || population === 0) return null;
  const globals = SOURCES.filter(source => source !== 'crm');
  if (globals.some(source => counts[source].ready + counts[source].error !== 1)) return null;
  const checked = population * SOURCES.length;
  const matched = globals.reduce((sum, source) => sum + counts[source].ready * population, counts.crm.ready);
  const warnings = SOURCES.filter(source => counts[source].error > 0);
  const differences = result.equivalence.differences;
  if (!integer(checked) || !integer(matched) || matched === 0
    || result.equivalence.checked !== checked || result.equivalence.matched !== matched
    || warnings.length === 0 || new Set(differences).size !== differences.length
    || differences.length !== warnings.length || warnings.some(source => !differences.includes(source))) return null;
  return warnings;
}

function projectDto(dto, httpStatus, manualFresh) {
  if (!record(dto) || dto.version !== 1 || dto.operation !== 'm2-dashboard-night'
    || dto.environment !== 'staging' || !record(dto.result)) invalid();
  if (manualFresh) {
    if (dto.runId !== MANUAL_RUN_ID || dto.invocation !== 'manual-fresh'
      || !isoTimestamp(dto.requestedAt) || madridBusinessDay(new Date(dto.requestedAt)) !== MANUAL_DAY
      || (dto.result.updatedAt !== null && dto.result.updatedAt !== dto.requestedAt)) invalid();
  } else if (!validRunId(dto.runId) || Object.hasOwn(dto, 'invocation') || Object.hasOwn(dto, 'requestedAt')) invalid();
  const result = dto.result;
  const advertisesPartial = Object.hasOwn(dto, 'completion') || Object.hasOwn(dto, 'warningSources');
  const statuses = { ready: 200, busy: 409, forbidden: 403, pending: 503, error: 503 };
  if (typeof result.state !== 'string' || !Object.hasOwn(statuses, result.state)
    || (advertisesPartial ? result.state !== 'error' || httpStatus !== 200 : statuses[result.state] !== httpStatus)
    || !integer(result.elapsedMs) || !record(result.counts)
    || !(result.updatedAt === null || isoTimestamp(result.updatedAt))
    || !record(result.equivalence)) invalid();
  const equivalence = result.equivalence;
  if (!integer(equivalence.checked) || !integer(equivalence.matched)
    || equivalence.matched > equivalence.checked || !Array.isArray(equivalence.differences)
    || !equivalence.differences.every(source => SOURCES.includes(source))) invalid();
  const counts = {};
  for (const source of SOURCES) {
    const count = result.counts[source];
    if (!record(count) || !integer(count.ready) || !integer(count.error)) invalid();
    counts[source] = { ready: count.ready, error: count.error };
  }
  if (result.state === 'ready' && (result.updatedAt === null || equivalence.checked === 0
    || equivalence.checked !== equivalence.matched || equivalence.differences.length !== 0
    || SOURCES.some(source => counts[source].ready === 0 || counts[source].error !== 0))) invalid();
  let partial = {};
  if (advertisesPartial) {
    const warnings = partialSources(result, counts);
    if (dto.completion !== 'partial' || !warnings || !Array.isArray(dto.warningSources)
      || new Set(dto.warningSources).size !== dto.warningSources.length
      || dto.warningSources.length !== warnings.length
      || warnings.some(source => !dto.warningSources.includes(source))) invalid();
    partial = { completion: 'partial', warningSources: [...dto.warningSources] };
  }
  return {
    state: result.state, runId: dto.runId, counts, updatedAt: result.updatedAt,
    equivalence: { checked: equivalence.checked, matched: equivalence.matched,
      differences: [...equivalence.differences] }, elapsedMs: result.elapsedMs,
    ...(manualFresh ? { requestedAt: dto.requestedAt } : {}), ...partial,
  };
}

function jsonContentType(value) {
  if (typeof value !== 'string') return false;
  // RFC token/quoted-string parameters; JSON and application/*+json only.
  const token = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
  const quoted = '"(?:[\\t\\x20-\\x21\\x23-\\x5b\\x5d-\\x7e]|\\\\[\\t\\x20-\\x7e])*"';
  const parameter = `[ \\t]*;[ \\t]*(${token})[ \\t]*=[ \\t]*(${token}|${quoted})`;
  if (!new RegExp(`^application/(?:json|${token}\\+json)(?:${parameter})*[ \\t]*$`, 'i').test(value)) return false;
  let charsetSeen = false;
  for (const match of value.matchAll(new RegExp(parameter, 'g'))) {
    if (match[1].toLowerCase() !== 'charset') continue;
    const charset = match[2].replace(/^"|"$/g, '').replace(/\\(.)/g, '$1').toLowerCase();
    if (charsetSeen || charset !== 'utf-8') return false;
    charsetSeen = true;
  }
  return true;
}

function cancelWithoutWaiting(target) {
  try {
    const pending = target && target.cancel();
    if (pending && typeof pending.catch === 'function') void pending.catch(() => {});
  } catch { /* Cleanup must not reveal errors or wait for the remote peer. */ }
}

async function main() {
  // Fail closed before the first and only network operation.
  const secret = assertEnvironment();
  // One local clock chooses the mode; the backend still owns the request time.
  // Unknown/invalid calendar data fails closed, never defaults to manual.
  const manualFresh = madridBusinessDay(new Date()) === MANUAL_DAY;
  if (manualFresh) Object.assign(summary, { invocationMode: 'manual-fresh', requestedAt: null, requestDurationMs: null });
  const controller = new AbortController();
  const started = performance.now();
  let active = true;
  let eof = false;
  let completed = false;
  let body;
  let reader;
  let timer;
  let fetchStarted;
  let requestDuration;
  function measureRequest() {
    if (manualFresh && fetchStarted !== undefined && requestDuration === undefined) {
      const duration = Math.floor(performance.now() - fetchStarted);
      if (!integer(duration)) invalid();
      requestDuration = duration;
      summary.requestDurationMs = duration;
    }
  }
  function checkDeadline() {
    if (!active || performance.now() - started >= DEADLINE_MS) invalid();
  }
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        active = false;
        reject(new Error('M2_RAILWAY_DEADLINE'));
        controller.abort();
      }, DEADLINE_MS);
    });
    const operation = (async () => {
      checkDeadline();
      fetchStarted = performance.now();
      const response = await fetch('https://staging.internetoperadores.com/api/cron/m2-dashboard-night', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json', 'Content-Length': '0',
          ...(manualFresh ? { 'X-M2-Night-Invocation': MANUAL_SELECTOR } : {}) },
        credentials: 'omit', redirect: 'manual', cache: 'no-store', signal: controller.signal,
      });
      // Even a fetch mock/transport that ignores abort cannot publish late output.
      // Dispose a response arriving AFTER the outer finally has already executed.
      if (!active || performance.now() - started >= DEADLINE_MS) {
        cancelWithoutWaiting(response.body);
        invalid();
      }
      body = response.body;
      if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) {
        summary.httpStatus = response.status;
      }
      if (![200, 409, 403, 503].includes(response.status)) invalid();
      if (!jsonContentType(response.headers.get('content-type'))) invalid();
      const lengthHeader = response.headers.get('content-length');
      let expectedLength = null;
      if (lengthHeader !== null) {
        if (!/^[0-9]+$/.test(lengthHeader)) invalid();
        expectedLength = Number(lengthHeader);
        if (!integer(expectedLength) || expectedLength > MAX_BYTES) invalid();
      }
      if (!body || typeof body.getReader !== 'function') invalid();
      reader = body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let bytes = 0;
      let text = '';
      while (true) {
        checkDeadline();
        const chunk = await reader.read();
        checkDeadline();
        if (!record(chunk) || typeof chunk.done !== 'boolean') invalid();
        if (chunk.done) { eof = true; break; }
        if (!(chunk.value instanceof Uint8Array)) invalid();
        bytes += chunk.value.byteLength;
        if (bytes > MAX_BYTES || (expectedLength !== null && bytes > expectedLength)) invalid();
        text += decoder.decode(chunk.value, { stream: true });
      }
      if (expectedLength !== null && bytes !== expectedLength) invalid();
      text += decoder.decode();
      const projected = projectDto(JSON.parse(text), response.status, manualFresh);
      checkDeadline();
      measureRequest();
      return projected;
    })();
    const result = await Promise.race([operation, timeout]);
    checkDeadline();
    Object.assign(summary, result);
    // Exit0 means the job completed, with an explicit source warning if partial.
    // Never rewrite state:error, counts or 35/42 into full data equivalence.
    process.exitCode = result.state === 'ready' || result.completion === 'partial' ? 0 : 2;
    completed = true;
  } finally {
    measureRequest();
    active = false;
    clearTimeout(timer);
    if (!completed) controller.abort();
    if (!eof) {
      cancelWithoutWaiting(reader || body);
    }
    try { if (reader) reader.releaseLock(); } catch { /* Best-effort local cleanup. */ }
  }
  console.log(JSON.stringify(summary));
}

main().catch(() => {
  // Never serialize a raw exception, remote error body, headers, URL or secret.
  process.exitCode = 1;
  console.log(JSON.stringify(summary));
});
