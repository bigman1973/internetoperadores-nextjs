import { NextResponse } from 'next/server';
import { ADMIN_RENDER_SURFACE_HEADER, adminRenderSurface } from './lib/admin-render-surface';
import { conciliarRuntimeConfigured } from './lib/finanzas/conciliar-runtime';
import { highRiskApiRequirement } from './lib/high-risk-api-policy';
import { hasAltaContractCapability } from './lib/altas/contrato-access';
import { isM365LegacyLocalActivity, m365LegacyLocalSandboxEnabled, m365LegacyMailRouteFromPath, m365LegacyPendingBody } from './lib/m365-legacy-policy';
import { m365FichaLecturaRequestAllowed } from './lib/area1-m365';
import { reportsHistoryStagePostAllowed } from './lib/grandes-cuentas-informes/boundary';
import { m9StagePostAllowed } from './lib/finanzas/m9-stage-boundary';
import { m17StageWriteAllowed } from './lib/m17/boundary';

const SAFE_API_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const IMPERSONATION_HEADER = 'x-io-impersonation-context';
const EXPECTED_IMPERSONATION_SESSION_HEADER = 'x-io-acting-session';

function configuredSessionCookieName() {
  return process.env.NEXTAUTH_URL?.startsWith('https://') || process.env.VERCEL === '1'
    ? '__Secure-next-auth.session-token'
    : 'next-auth.session-token';
}

function privateBoundary(body, status = 403) {
  return NextResponse.json(body, { status, headers: {
    'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Expires: '0', Vary: 'Cookie',
  } });
}

/** Closed personal page boundary. The seed is never read from a client header. */
async function draxtonPageDeniedResponse(request, targetName = null) {
  const page = await import('@/lib/impersonation-denied-page');
  const body = { error: 'No tienes acceso a esta página', codigo: 'AREA4_DRAXTON_PAGE_DENIED' };
  if (!page.isDocumentNavigation(request.nextUrl.pathname, request.method, request.headers)) return privateBoundary(body);
  const homePath = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging'
    && request.nextUrl.origin === 'https://staging.internetoperadores.com'
    ? '/admin/clientes/ggcc/draxton/actualizaciones' : undefined;
  const html = targetName === null ? page.renderDraxtonPageDenied(homePath)
    : page.renderActingDeniedPage(String(targetName || ''), { message: body.error, backPath: '/admin/clientes/ggcc/draxton/actualizaciones', homePath });
  return new NextResponse(request.method === 'HEAD' ? null : html, { status: 403, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  } });
}

/** A home redirect is navigation, not a Dashboard or parent-page grant. */
function draxtonHomeDestination(request, scope, contract, scoped) {
  const query = request.nextUrl.searchParams;
  if (request.nextUrl.pathname !== '/admin' || request.method !== 'GET'
    || request.headers.has('next-action') || !scope?.valid
    || process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'staging'
    || request.nextUrl.origin !== 'https://staging.internetoperadores.com'
    || !contract.isDraxtonPageTarget(scope.userId) || !contract.draxtonStageEnvironment(process.env)
    || !(query.size === 0 || query.size === 1 && /^[A-Za-z0-9_-]{1,100}$/.test(query.get('_rsc') || ''))) return null;
  const first = contract.DRAXTON_PAGE_SURFACES.find(surface => scoped.draxtonScopeCapability(scope, surface.code, 'lectura'));
  return first?.path ?? null;
}

function draxtonHomeRedirectResponse(request, destination) {
  const response = NextResponse.redirect(new URL(destination, request.url), 307);
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Vary', 'Cookie');
  return response;
}

async function draxtonPersonalPageBoundary(request, verifiedActingScope) {
  const path = request.nextUrl.pathname;
  // Framework/authentication/recovery only, never a business route prefix.
  if (path.startsWith('/api/auth/') || path.startsWith('/_next/') || path === '/favicon.ico'
    || path === '/api/admin/actuar-como' || ['/login', '/acceso-staging'].includes(path)) return { nativeMutationAllowed: false };
  const cookieName = configuredSessionCookieName();
  if (!request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`))) return { nativeMutationAllowed: false };
  const [{ getToken }, contract] = await Promise.all([
    import('next-auth/jwt'), import('@/lib/area4/draxton-page-contract'),
  ]);
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName });
  if (token?.userType !== 'admin' || !contract.isDraxtonPageTarget(Number(token.id))) return { nativeMutationAllowed: false };
  const [{ default: prisma }, scoped] = await Promise.all([import('@/lib/prisma'), import('@/lib/area4/draxton-page-server')]);
  const scope = verifiedActingScope ?? await scoped.readDraxtonPageScope(prisma, Number(token.id));
  if (scope === null) return { nativeMutationAllowed: false };
  const query = request.nextUrl.searchParams;
  const acting = token.impersonation !== undefined && token.impersonation !== null;
  const deny = async () => ({ response: await draxtonPageDeniedResponse(request, acting ? token.name : null), nativeMutationAllowed: false });
  if (!scope.valid || request.headers.has('next-action')) return deny();
  if (contract.draxtonOwnPermissionsRead(path, request.method, query, scope.userId)) return { nativeMutationAllowed: false };
  if (contract.draxtonHasIdentitySelector(query)) return deny();
  if (acting && !contract.draxtonActingReadAllows(path, request.method, query)) return deny();
  // Acting /admin is handled only after live MAC/ledger validation and audit above.
  const home = !acting && path === '/admin' ? draxtonHomeDestination(request, scope, contract, scoped) : null;
  if (home) return { response: draxtonHomeRedirectResponse(request, home), nativeMutationAllowed: false };
  if (!path.startsWith('/api/')) {
    if (request.method !== 'GET' || !contract.draxtonPageAllows(path)) return deny();
    if (contract.DRAXTON_OWN_PAGES.some(s => s.path === path)
      && !contract.draxtonActingReadAllows(path, request.method, query)) return deny();
    const surface = contract.DRAXTON_PAGE_SURFACES.find(s => s.path === path);
    const code = surface?.code ?? (path === '/peticiones' ? 'empleado.peticiones' : 'empleado.portal');
    return scoped.draxtonScopeCapability(scope, code, 'lectura') ? { nativeMutationAllowed: false } : deny();
  }
  const requirement = contract.draxtonApiCapability(path, request.method);
  if (!requirement || !scoped.draxtonScopeCapability(scope, requirement.code, requirement.capability)) return deny();
  // Scoped ordinary Own writes are already closed by Stage; deny before body too.
  if (['/api/peticiones', '/api/empleado/gastos'].includes(path) && request.method !== 'GET') return deny();
  if (path === '/api/peticiones' && !contract.draxtonOwnQueryAllowed('peticiones', request.method, query)) return deny();
  if (path === '/api/empleado/gastos' && !contract.draxtonOwnQueryAllowed('gastos', request.method, query)) return deny();
  return { nativeMutationAllowed: !acting && request.method === 'POST'
    && ['/api/admin/clientes/ggcc/draxton/guardias', '/api/admin/clientes/ggcc/draxton/actualizaciones'].includes(path) };
}

/** Document navigations keep the orange band and exit; APIs and RSC keep JSON. */
async function actingDeniedResponse(request, path, targetName, body) {
  const page = await import('@/lib/impersonation-denied-page');
  if (!page.isDocumentNavigation(path, request.method, request.headers)) return privateBoundary(body);
  return new NextResponse(request.method === 'HEAD' ? null : page.renderActingDeniedPage(String(targetName || '')), { status: 403, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Expires: '0', Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
  } });
}

function continueRequest(headers) {
  return NextResponse.next({ request: { headers } });
}

function clearEffectiveSession(response, cookieName) {
  response.cookies.set(cookieName, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
  for (let index = 0; index < 8; index += 1) {
    response.cookies.set(`${cookieName}.${index}`, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
  }
  return response;
}

/** The matrix requirement is checked against the freshly read effective target.
 * It deliberately does not call verificarPermisoServer: that helper's role
 * fallback is correct for ordinary requests but must never become actor-derived
 * authority during an acting session. */
async function targetHasLiveMatrixPermission(policy, targetId, requirement) {
  if (!requirement || !Number.isSafeInteger(targetId) || targetId <= 0) return false;
  const areas = [...new Set(requirement.areas)];
  if (!areas.length) return false;
  const { default: prisma } = await import('@/lib/prisma');
  const [target, activeAreas] = await Promise.all([
    prisma.usuarioAdmin.findUnique({
      where: { id: targetId },
      select: {
        activo: true,
        rol: true,
        roles: true,
        permisos: {
          where: { area: { activo: true } },
          select: { lectura: true, escritura: true, area: { select: { codigo: true } } },
        },
      },
    }),
    prisma.permisoArea.findMany({
      where: { codigo: { in: areas }, activo: true },
      select: { codigo: true },
    }),
  ]);
  return policy.targetHasLiveRoutePermission({
    target: target ? {
      activo: target.activo,
      rol: target.rol,
      roles: target.roles,
      permisos: target.permisos.map(permission => ({
        area: permission.area.codigo,
        lectura: permission.lectura,
        escritura: permission.escritura,
      })),
    } : null,
    requirement,
    activeAreas: activeAreas.map(area => area.codigo),
  });
}

/** Reads at most 16 KiB from a clone. It never consumes the handler body. */
async function impersonationAction(request, area4Strict = false) {
  if (SAFE_API_METHODS.has(request.method)) return null;
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type === 'multipart/form-data') return '__multipart__';
  if (type !== 'application/json') return null;
  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > 16 * 1024)) return area4Strict ? '__area4_unverifiable__' : null;
  try {
    const trace = process.env.FINANCE_STAGING_SANDBOX === '1' && request.nextUrl.pathname === '/api/admin/finanzas/conciliar';
    if (trace) console.info('CONCILIAR_BODY_PHASE', 'clone-start');
    const reader = request.clone().body?.getReader();
    if (!reader) return area4Strict ? '__area4_unverifiable__' : null;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0; let text = '';
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 16 * 1024) { void reader.cancel().catch(() => undefined); return area4Strict ? '__area4_unverifiable__' : null; }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    if (trace) console.info('CONCILIAR_BODY_PHASE', 'clone-finished');
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return area4Strict ? '__area4_unverifiable__' : null;
    const action = area4Strict ? (value.action ?? value.accion) : value.action;
    if (area4Strict && action === undefined) return null;
    return typeof action === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(action) ? action : (area4Strict ? '__area4_unverifiable__' : null);
  } catch { return area4Strict ? '__area4_unverifiable__' : null; }
}

/** Inspect only registered JSON command handlers. Non-command batch/upload
 * bodies retain their own limits; an unverifiable command never becomes E-only.
 */
async function area4JsonCommand(request, maximumBytes) {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return { errorStatus: 415 };
  const declared = request.headers.get('content-length');
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximumBytes)) return { errorStatus: 400 };
  try {
    const reader = request.clone().body?.getReader();
    if (!reader) return { errorStatus: 400 };
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0; let text = '';
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maximumBytes) {
        // A cancelled tee branch can await consumption of the untouched handler
        // branch. Do not await that promise before returning the rejection.
        void reader.cancel().catch(() => undefined);
        return { errorStatus: 400 };
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { errorStatus: 400 };
    if (body.action !== undefined && body.accion !== undefined && body.action !== body.accion) return { errorStatus: 400 };
    const action = body.action ?? body.accion;
    if (action !== undefined && (typeof action !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(action))) return { errorStatus: 400 };
    return { action: action ?? null, body };
  } catch { return { errorStatus: 400 }; }
}

/**
 * Acting is a centrally fail-closed request mode. It runs before every legacy
 * route/Server Action and injects a MAC that browser headers cannot forge.
 * Completion auditing is performed by the Prisma guard only after mutations
 * return; this boundary records the pre-dispatch attempt.
 */
async function impersonationBoundary(request) {
  // Fast path, behaviourally identical to the full branch below: without any
  // session cookie there are no acting claims, so the only work is stripping
  // the server-only headers. A stale-form precondition still takes the full
  // path so it is denied exactly as before.
  if (request.headers.get(EXPECTED_IMPERSONATION_SESSION_HEADER) === null) {
    const cookieName = configuredSessionCookieName();
    const hasSessionCookie = request.cookies.getAll().some(cookie => cookie.name === cookieName || cookie.name.startsWith(`${cookieName}.`));
    if (!hasSessionCookie) {
      const headers = new Headers(request.headers);
      headers.delete(IMPERSONATION_HEADER);
      return { headers };
    }
  }
  try {
    // Vía acotada a Conciliar en staging. Un JWT descifrado sin envelope de
    // actuación no necesita cargar sus servicios de sesión/auditoría. Cualquier
    // claim presente o cabecera de formulario esperada conserva el flujo completo.
    const projectionOnly = process.env.FINANCE_STAGING_SANDBOX === '1'
      && ['/admin/finanzas/conciliar', '/api/admin/finanzas/conciliar'].includes(request.nextUrl.pathname)
      && request.headers.get(EXPECTED_IMPERSONATION_SESSION_HEADER) === null;
    if (projectionOnly) {
      const { getToken } = await import('next-auth/jwt');
      const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
      if (token?.impersonation === undefined || token?.impersonation === null) {
        const headers = new Headers(request.headers);
        headers.delete(IMPERSONATION_HEADER);
        return { headers };
      }
    }
    const [{ getToken }, policy, acting, context] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/impersonation-policy'), import('@/lib/impersonation'), import('@/lib/impersonation-context'),
    ]);
    // Browser values are never forwarded as authority. The expected-session
    // header below is only a stale-form precondition; the signed context is
    // generated afresh after a live ledger check.
    const headers = new Headers(request.headers);
    headers.delete(IMPERSONATION_HEADER);
    headers.delete(EXPECTED_IMPERSONATION_SESSION_HEADER);
    const cookieName = acting.nextAuthSessionCookieName();
    const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName });
    const claims = acting.readImpersonationClaims(token);
    const expectedSession = request.headers.get(EXPECTED_IMPERSONATION_SESSION_HEADER);
    if (expectedSession !== null && (!policy.IMPERSONATION_UUID.test(expectedSession) || !claims || claims.sessionId !== expectedSession)) {
      // A stale Lorena form must not fall through to a restored Víctor cookie.
      return { response: privateBoundary({ error: 'La pestaña ya no tiene la sesión de actuación esperada.', codigo: 'IMPERSONATION_STALE_SESSION_DENIED' }) };
    }
    if (!claims) return { headers };

    // There is exactly one path representation during an acting session. Check
    // raw bytes before URL normalization: percent escapes, dot segments,
    // separators, repeated slashes, trailing slash and case ambiguity deny.
    const rawPath = policy.rawRequestPathBeforeNormalization(request.url);
    const normalizedPath = request.nextUrl.pathname;
    const path = policy.canonicalActingPath(rawPath, normalizedPath);
    if (!path) {
      return { response: privateBoundary({ error: 'Ruta no válida durante actuación.', codigo: 'IMPERSONATION_ENCODED_ROUTE_DENIED' }, 400) };
    }

    // An Authorization bearer header is never a substitute for the browser's
    // HttpOnly cookie in acting mode, even when a cookie happens to be present.
    if (request.headers.has('authorization')) {
      return { response: privateBoundary({ error: 'La actuación sólo admite la cookie de sesión web.', codigo: 'IMPERSONATION_AUTH_HEADER_DENIED' }, 401) };
    }

    // A new interactive sign-in must terminate the old effective session before
    // NextAuth can issue a different account cookie. Normal signOut records its
    // terminal receipt through authOptions.events.signOut.
    if (policy.isLoginReplacementPath(path)) {
      await acting.terminateImpersonationToken(token, 'LOGIN');
      return { headers };
    }
    if (path === '/api/auth/signout' && request.method === 'POST') return { headers };

    // E0: Own writes/Server Actions never inspect a body clone. Control parsers stay native.
    const ownPayrollPath = ['/empleado/nominas', '/api/empleado/nominas'].includes(path)
      || /^\/api\/empleado\/nominas\/documento\/[A-Za-z0-9!_.~-]{4,220}$/.exec(path)?.[0] === path;
    const ownBodyDenied = request.method !== 'GET'
      && (['/empleado', '/empleado/gastos', '/peticiones', '/api/empleado/gastos', '/api/peticiones'].includes(path) || ownPayrollPath);
    const action = ownBodyDenied ? null : await impersonationAction(request);
    if (request.headers.has('next-action')) {
      return { response: privateBoundary({ error: 'Las Server Actions no están disponibles durante una actuación.', codigo: 'IMPERSONATION_SERVER_ACTION_DENIED' }) };
    }

    // Explicit exit remains reachable after expiry/revocation so it can recover
    // the encrypted original identity. `iniciar` is equally narrow here: it
    // reaches only the endpoint's exact lost-response replay branch. Neither
    // control action receives an acting context for a business mutation.
    if (path === '/api/admin/actuar-como' && request.method === 'POST' && (action === 'salir' || action === 'iniciar')) return { headers };
    // State is also a closed recovery surface. Its handler will verify live
    // sessions normally and, only after absolute expiry, expose non-authorizing
    // restorable metadata so the foreground can submit the exit POST.
    if (path === '/api/admin/actuar-como' && SAFE_API_METHODS.has(request.method)) return { headers };

    const origin = context.trustedRequestOrigin(request.headers);
    let live;
    try {
      live = await acting.resolveLiveImpersonation(token);
    } catch (error) {
      // Do not erase the JWE: it contains the only encrypted restoration proof.
      // It carries no privilege because every route remains denied until salir.
      try {
        await acting.appendImpersonationAudit({
          sessionId: claims.sessionId, actorId: Number(claims.actorId), targetId: Number(claims.targetId),
          kind: 'REQUEST', outcome: 'DENIED', method: request.method, path, ip: origin.ip,
          detail: { code: error?.code || 'IMPERSONATION_INVALID', ipSource: origin.source },
        });
      } catch {
        return { response: privateBoundary({ error: 'No se pudo verificar la seguridad de actuación.', codigo: 'IMPERSONATION_FAIL_CLOSED' }, 503) };
      }
      const status = error?.status === 503 ? 503 : 401;
      return { response: privateBoundary({ error: 'La sesión de actuación no está autorizada.', codigo: error?.code || 'IMPERSONATION_INVALID' }, status) };
    }

    const isBusinessMutation = !SAFE_API_METHODS.has(request.method)
      && !path.startsWith('/api/auth/')
      && path !== '/api/admin/actuar-como';
    if (isBusinessMutation && expectedSession === null) {
      await acting.appendImpersonationAudit({
        sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
        kind: 'REQUEST', outcome: 'DENIED', method: request.method, path, ip: origin.ip, reason: live.reason,
        detail: { code: 'IMPERSONATION_EXPECTED_SESSION_REQUIRED', action, ipSource: origin.source },
      });
      return { response: privateBoundary({ error: 'La solicitud debe confirmar la sesión de actuación vigente.', codigo: 'IMPERSONATION_EXPECTED_SESSION_REQUIRED' }) };
    }

    // Only these adopted personal profiles receive the approved GET exception.
    // The global matrix and every delegated write remain unchanged/denied.
    const [draxtonServer, draxtonContract, { default: draxtonPrisma }] = await Promise.all([
      import('@/lib/area4/draxton-page-server'), import('@/lib/area4/draxton-page-contract'), import('@/lib/prisma'),
    ]);
    const draxtonScope = draxtonContract.isDraxtonPageTarget(live.target.id)
      ? await draxtonServer.readDraxtonPageScope(draxtonPrisma, live.target.id) : null;
    const draxtonHome = draxtonScope?.valid && path === '/admin'
      ? draxtonHomeDestination(request, draxtonScope, draxtonContract, draxtonServer) : null;
    if (draxtonHome) {
      await acting.appendImpersonationAudit({
        sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
        kind: 'REQUEST', outcome: 'ATTEMPT', method: request.method, path, ip: origin.ip, reason: live.reason,
        detail: { purpose: 'AREA4_DRAXTON_HOME_REDIRECT', action, ipSource: origin.source },
      });
      return { response: draxtonHomeRedirectResponse(request, draxtonHome) };
    }
    const ownRead = draxtonContract.DRAXTON_OWN_PAGES.some(s => s.path === path)
      || ['/api/empleado/gastos', '/api/peticiones'].includes(path);
    const ownStage = !ownRead || (
      process.env.VERCEL_ENV === 'preview'
      && process.env.VERCEL_GIT_COMMIT_REF === 'staging'
      && request.nextUrl.origin === 'https://staging.internetoperadores.com'
      && draxtonContract.draxtonStageEnvironment(process.env)
      && live.actor.id === (await import('@/lib/area4/policy')).configuredArea4OwnerId()
    );
    const draxtonReadAllowed = draxtonScope !== null && draxtonScope.valid && ownStage
      && draxtonContract.draxtonActingReadAllows(path, request.method, request.nextUrl.searchParams);
    const scopedCode = draxtonContract.draxtonActingReadCode(path);
    const scopedRead = draxtonReadAllowed && scopedCode
      && draxtonServer.draxtonScopeCapability(draxtonScope, scopedCode, 'lectura');
    const route = scopedRead ? { allowed: true, permission: null, purpose: 'AREA4_DRAXTON_OPERATIONAL_READ' }
      : policy.impersonationRouteDecision(path, request.method, request.nextUrl.searchParams, live.target.id, action);
    const nativeControlRead = route.allowed && ['auth.control', 'permissions.self'].includes(route.purpose);
    if (draxtonScope !== null && !scopedRead && !nativeControlRead) {
      await acting.appendImpersonationAudit({
        sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
        kind: 'REQUEST', outcome: 'DENIED', method: request.method, path, ip: origin.ip, reason: live.reason,
        detail: { code: 'AREA4_DRAXTON_PAGE_DENIED', ipSource: origin.source },
      });
      return { response: await draxtonPageDeniedResponse(request, live.active.targetName) };
    }
    if (!route.allowed) {
      await acting.appendImpersonationAudit({
        sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
        kind: 'REQUEST', outcome: 'DENIED', method: request.method, path, ip: origin.ip, reason: live.reason,
        detail: { code: 'IMPERSONATION_ROUTE_DENIED', action, ipSource: origin.source },
      });
      return { response: await actingDeniedResponse(request, path, live.active.targetName, { error: 'Esta superficie no está disponible durante una actuación.', codigo: 'IMPERSONATION_ROUTE_DENIED' }) };
    }
    if (route.permission && !await targetHasLiveMatrixPermission(policy, live.target.id, route.permission)) {
      await acting.appendImpersonationAudit({
        sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
        kind: 'REQUEST', outcome: 'DENIED', method: request.method, path, ip: origin.ip, reason: live.reason,
        detail: { code: 'IMPERSONATION_TARGET_PERMISSION_DENIED', purpose: route.purpose, action, ipSource: origin.source },
      });
      return { response: await actingDeniedResponse(request, path, live.active.targetName, { error: 'El destino efectivo no dispone del permiso actual para esta superficie.', codigo: 'IMPERSONATION_TARGET_PERMISSION_DENIED' }) };
    }

    // Every forwarded request has a durable pre-dispatch record. The browser
    // body/query/cookies and untrusted headers are never included in the ledger.
    await acting.appendImpersonationAudit({
      sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
      kind: 'REQUEST', outcome: 'ATTEMPT', method: request.method, path, ip: origin.ip, reason: live.reason,
      detail: { purpose: route.purpose, action, ipSource: origin.source },
    });
    headers.set(IMPERSONATION_HEADER, context.signTrustedImpersonationContext({
      v: 'v1', sessionId: live.active.sessionId, actorId: live.actor.id, targetId: live.target.id,
      reason: live.reason, method: request.method, path, action, ip: origin.ip, ipSource: origin.source,
    }));
    return { headers, draxtonScope: scopedRead ? draxtonScope : undefined };
  } catch (error) {
    // A DB/audit/configuration failure is never permission to enter a handler.
    return { response: privateBoundary({ error: 'No se pudo verificar la seguridad de actuación.', codigo: 'IMPERSONATION_FAIL_CLOSED' }, 503) };
  }
}
const ALWAYS_BLOCKED_AUTOMATIC_RECONCILIATION_POSTS = new Set([
  '/api/admin/finanzas/conciliacion/auto',
  // La ruta raíz heredada ya rechaza el POST; el borde lo mantiene bloqueado
  // incluso si un handler futuro se modificara por error.
  '/api/admin/finanzas/conciliacion',
  // La ruta heredada descargaba Graph y auto-vinculaba/cobraba confirmings.
  '/api/admin/finanzas/clientes/ggcc-draxton/sync-confirmings',
  '/api/admin/finanzas/conciliacion-remesas',
  '/api/admin/finanzas/conciliacion-remesas/importar-pdf',
  '/api/admin/finanzas/conciliacion-remesas/importar-devoluciones',
  '/api/admin/finanzas/clientes/ggcc-draxton',
]);

function blockedBoundary(error, codigo) {
  return NextResponse.json({ error, codigo }, {
    status: 403,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function isNextAuthOrLoginPath(pathname) {
  return pathname.startsWith('/api/auth/')
    || pathname === '/api/login'
    || pathname.startsWith('/api/login/');
}

function isSyncImportOrGraphPath(pathname) {
  return pathname.toLowerCase().split('/').some(segment =>
    segment.startsWith('sync')
    || segment.startsWith('sincroniz')
    || segment.startsWith('import')
    || segment.startsWith('graph')
  );
}

function isOutboundMailOrCommunicationPath(pathname) {
  return pathname.toLowerCase().split('/').some(segment =>
    /^(mail|email|correo|notific|comunic|enviar)/.test(segment)
  );
}

function isAuthorizedP2Path(pathname) {
  return process.env.FINANCE_BACKGROUND_SYNC_ENABLED === '1'
    && (process.env.FINANCE_ONEDRIVE_SYNC_ENABLED === '1' || process.env.FINANCE_ISP_SYNC_ENABLED === '1')
    && (pathname === '/api/admin/finanzas/sync-jobs'
      || (process.env.VERCEL_ENV === 'production' && process.env.FINANCE_STAGING_SANDBOX !== '1'
        && (pathname === '/api/cron/finance-sync-worker' || pathname === '/api/cron/finance-sync-daily')));
}

function financeAreas(pathname) {
  const section = pathname.slice('/api/admin/finanzas/'.length).split('/')[0];
  const aliases = {
    dashboard: ['admin.finanzas'],
    'analitica-costes': ['admin.finanzas.analitica_costes'],
    'costes-operadora': ['admin.finanzas.analitica_costes'],
    'reparto-clientes': ['admin.finanzas.analitica_costes'],
    rentabilidad: ['admin.finanzas.analitica_costes'],
    clientes: pathname.startsWith('/api/admin/finanzas/clientes/ggcc-draxton')
      ? ['admin.finanzas.ggcc_draxton'] : [],
    'cobros-pendientes': ['admin.finanzas.cobros_pendientes'],
    tesoreria: pathname === '/api/admin/finanzas/tesoreria' ? ['admin.finanzas.tesoreria'] : [],
    'cierre-mes': ['admin.finanzas.cierre_mes'],
    conciliacion: ['admin.finanzas.conciliacion'],
    'conciliacion-v2': ['admin.finanzas.conciliacion'],
    'conciliacion-propuestas': ['admin.finanzas.conciliacion'],
    'modo-facil': ['admin.finanzas.conciliacion'],
    conciliar: ['admin.finanzas.conciliacion'],
    'analitica-cliente': ['admin.finanzas.conciliacion'],
    pendientes: ['admin.finanzas.conciliacion'],
    'centros-coste': ['admin.finanzas.conciliacion'],
    'confirming-draxton': ['admin.finanzas.conciliacion'],
    'conciliacion-remesas': ['admin.finanzas.conciliacion_remesas'],
    remesas: pathname === '/api/admin/finanzas/remesas/b6' ? ['admin.finanzas.conciliacion'] : [],
    cuentas: ['admin.finanzas.movimientos', 'admin.finanzas.conciliacion'],
    'datos-fiscales': ['admin.finanzas.datos_fiscales'],
    'estado-cuentas': ['admin.finanzas.importar'],
    'cortes-cobertura': ['admin.finanzas.importar','admin.finanzas.conciliacion','admin.facturacion'],
    'exportar-a3': ['admin.finanzas.exportar_a3'],
    facturas: ['admin.finanzas.facturas'],
    documentos: ['admin.finanzas.facturas'],
    'facturas-emitidas': ['admin.finanzas.facturas_emitidas'],
    'importar-movimientos': ['admin.finanzas.importar'],
    'sincronizar-onedrive': ['admin.finanzas.facturas'],
    // El handler vuelve a comprobar exactamente el permiso de la fuente elegida.
    'sync-jobs': ['admin.finanzas.facturas', 'admin.facturacion'],
    imputacion: ['admin.finanzas.facturas'],
    movimientos: ['admin.finanzas.movimientos'],
    nominas: ['admin.finanzas.conciliacion'],
    'nominas-propuestas': ['admin.finanzas.conciliacion'],
    tickets: ['admin.finanzas.tickets'],
    // E (24/11): la autorización real (rol, edición, aprobación) la hace cada handler con lib/impuestos/auth.ts.
    impuestos: ['admin.finanzas.impuestos'],
    presupuesto: ['admin.finanzas.presupuesto'],
  };
  return aliases[section] || [];
}

/**
 * Cierre común de las APIs internas de mayor riesgo fuera del módulo financiero.
 * La identidad se extrae de la sesión efectiva (también durante «Actuar como»),
 * pero tanto su actividad como su rol y su ACL se vuelven a leer de la BD antes
 * de permitir que el manejador consulte datos, lea documentos o llame a terceros.
 */
async function hasPublicAltaContractAccess(request, prisma) {
  if (request.nextUrl.pathname !== '/api/altas/contrato' || request.method !== 'GET') return false;
  const altaId = request.nextUrl.searchParams.get('altaId');
  const suppliedToken = request.nextUrl.searchParams.get('token');
  if (!altaId || !suppliedToken) return false;
  const alta = await prisma.altaServicio.findUnique({
    where: { id: altaId }, select: { token: true },
  });
  return hasAltaContractCapability(alta?.token, suppliedToken);
}

async function highRiskApiBoundary(request, permissionDatabase) {
  const requirement = highRiskApiRequirement(request.nextUrl.pathname, request.method);
  if (!requirement) return null;
  try {
    const [{ getToken }, { default: prisma }, { verificarPermisoServer }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/prisma'), import('@/lib/permisos'),
    ]);
    // El contrato contiene PII y sólo conserva una vía pública si presenta la
    // capacidad opaca asociada a esa misma alta. Sin ella, sigue el mismo
    // control vivo de cuenta y permiso que las demás APIs de alto riesgo.
    if (await hasPublicAltaContractAccess(request, prisma)) return null;
    const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
    if (token?.userType !== 'admin') return privateBoundary({ error: 'No autorizado' }, 401);
    const userId = Number(token.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) return privateBoundary({ error: 'No autorizado' }, 401);

    const admin = await (permissionDatabase ?? prisma).usuarioAdmin.findUnique({
      where: { id: userId },
      select: { id: true, activo: true, rol: true, roles: true },
    });
    if (!admin?.activo) return privateBoundary({ error: 'No autorizado' }, 401);

    const permission = await verificarPermisoServer(admin.id, requirement.area, admin.rol, permissionDatabase);
    if (permission[requirement.action]) return null;

    // La compatibilidad temporal conserva el alcance legacy sólo para personas
    // sin ACL granular. La decisión usa la fila persistida, nunca el JWT.
    const granularPermissions = await (permissionDatabase ?? prisma).permisoUsuario.count({
      where: { usuarioId: admin.id, OR: [{ lectura: true }, { escritura: true }] },
    });
    const persistedRoles = [admin.rol, ...(admin.roles || [])];
    if (granularPermissions === 0 && persistedRoles.some(role => requirement.legacyRoles.includes(role))) return null;

    return privateBoundary({ error: `Sin permiso de ${requirement.action}` }, 403);
  } catch (error) {
    console.error('Error verificando acceso a API de alto riesgo:', error);
    return privateBoundary({ error: 'No se pudo verificar el acceso' }, 503);
  }
}

/** Area4 is an additional live boundary. Legacy guards below remain intact.
 * Unadopted accounts retain their historical ACL; adoption is persisted and a
 * zero-grant adopted account never falls back to a role/JWT privilege.
 */
async function area4RegisteredAdminApiBoundary(request, permissionDatabase) {
  const pathname = request.nextUrl.pathname;
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAdminApi = pathname.startsWith('/api/admin/');
  const isPage = isAdminPage || pathname === '/empleado' || pathname.startsWith('/empleado/') || pathname === '/peticiones' || pathname.startsWith('/peticiones/');
  const isApi = isAdminApi || pathname.startsWith('/api/empleado/') || pathname === '/api/empleado' || pathname === '/api/peticiones' || pathname.startsWith('/api/peticiones/');
  if ((!isPage && !isApi) || request.method === 'OPTIONS') return null;
  // Recovery/state of acting has its own closed policy and must remain reachable.
  if (pathname === '/api/admin/actuar-como') return null;
  try {
    if (!isAdminPage && !isAdminApi) {
      const catalogue = await import('@/lib/area4/section-registry');
      const portalSurface = catalogue.area4RegisteredSurface(pathname, isApi ? 'api' : 'page');
      if (!portalSurface) return privateBoundary({ error: 'Superficie propia no registrada' }, 403);
      if (isApi && portalSurface.section.key === 'portal-empleado'
        && portalSurface.surface.path === '/api/empleado/nominas/documento/[fileId]') {
        const [own, scoped] = await Promise.all([
          import('@/lib/area4/draxton-page-contract'), import('@/lib/area4/draxton-page-server'),
        ]);
        // Exact Stage transport only; the handler repeats native MAC/ledger/session,
        // live Portal V and A5 SQL ownership before any document or Graph read.
        if (!scoped.draxtonOwnStageRequest(request) || request.headers.has('next-action')
          || !own.draxtonOwnPayrollRequestAllowed(pathname, request.method, request.nextUrl.searchParams)) {
          return privateBoundary({ error: 'No tienes acceso a esta página' }, 403);
        }
        return null;
      }
      if (portalSurface.baseline) return null; // Existing own-data guards retain their exact semantics and zero SQL overhead.
    }
    const [registry, { getToken }, { default: prisma }, policy, requestPolicy] = await Promise.all([
      import('@/lib/area4/section-registry'), import('next-auth/jwt'), import('@/lib/prisma'),
      import('@/lib/area4/policy'), import('@/lib/area4/request-policy'),
    ]);
    const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
    if (token?.userType !== 'admin') return isApi ? privateBoundary({ error: 'No autorizado' }, 401) : isAdminPage ? null : privateBoundary({ error: 'Apartado nuevo sin asignación confirmada' }, 403);
    const userId = Number(token.id);
    if (!Number.isSafeInteger(userId) || userId <= 0) return privateBoundary({ error: 'No autorizado' }, 401);
    // Minimal projection remains readable before migration; absence of the new
    // schema is NOT allowed to bypass identity administration or a marked ACL.
    const principal = await (permissionDatabase ?? prisma).usuarioAdmin.findUnique({ where: { id: userId }, select: { id: true, activo: true, rol: true, roles: true } });
    if (!principal?.activo) return privateBoundary({ error: 'No autorizado' }, 401);
    const query = request.nextUrl.searchParams;
    const ownAcl = requestPolicy.area4CanReadOwnPermissionSnapshot({ path: pathname, method: request.method,
      action: query.get('action'), usuarioId: query.get('usuarioId'), uid: query.get('uid'), effectiveId: userId });
    const codigoArea = registry.area4RegisteredSurfaceArea(pathname, isApi ? 'api' : 'page');
    if (!codigoArea) return privateBoundary({ error: 'Superficie administrativa no registrada' }, 403);
    const surfaceMatch = registry.area4RegisteredSurface(pathname, isApi ? 'api' : 'page');
    if (!surfaceMatch) return privateBoundary({ error: 'Superficie administrativa no registrada' }, 403);
    const isImpersonating = token.impersonation !== undefined && token.impersonation !== null;
    // Salary-bearing routes cannot inherit Personal/Finance or historical roles.
    // The own portal download retains its exact employee/document relationship.
    const payroll = await import('@/lib/area4/payroll-access');
    if (payroll.area4PayrollSurface(pathname)) {
      const identity = await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { id: true, activo: true, rol: true, email: true } });
      if (!identity?.activo || isImpersonating) return privateBoundary({ error: 'No disponible durante actuación ni con una cuenta inactiva' }, 403);
      const ownFile = payroll.area4OwnPayrollDownload(pathname, request.method);
      if (ownFile && !payroll.area4CanManagePayroll(identity)) {
        return await payroll.area4CanReadOwnPayrollDocument(prisma, identity.email, ownFile)
          ? null : privateBoundary({ error: 'Solo puedes descargar tus propias nóminas' }, 403);
      }
      if (!payroll.area4CanManagePayroll(identity)) return privateBoundary({ error: 'Sin acceso a nóminas ni costes individuales' }, 403);
    }
    const reviewSection = registry.area4SectionByKey('crm-revision-vinculos');
    if (process.env.VERCEL_ENV === 'preview' && process.env.FINANCE_STAGING_SANDBOX === '1'
      && reviewSection?.delegatedReads?.some(surface => surface.path === pathname && surface.methods.includes(request.method))) {
      const review = await import('@/lib/area4/crm-vinculos-review');
      if (isImpersonating || request.headers.has('next-action') || ['as', 'verComo', 'usuarioId'].some(key => query.has(key))) return privateBoundary({ error: 'La revisión requiere tu sesión real' }, 403);
      const reviewer = await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: {
        id: true, activo: true, rol: true, permisosArea4Vivos: true,
        permisos: { where: { area: { codigo: review.AREA4_VINCULOS_REVIEW_CODE, activo: true } }, select: { lectura: true, escritura: true, area: { select: { codigo: true } } } },
      } });
      const allowed = reviewer && review.area4VinculosReviewAllows({ principal: reviewer, adopted: reviewer.permisosArea4Vivos,
        grants: reviewer.permisos.map(p => ({ codigo: p.area.codigo, lectura: p.lectura, escritura: p.escritura })), isImpersonating });
      return allowed ? null : privateBoundary({ error: 'Sin permiso para revisar vínculos' }, 403);
    }
    // PR22 only: configuration ledger exception, never a general financial writer.
    // These exact surfaces still require live native owner + explicit V/E/C.
    if (process.env.VERCEL_ENV === 'production' && (
      pathname === '/admin/finanzas/analitica-costes/red-propia' || pathname === '/api/admin/rentabilidad/red-componentes'
    )) {
      const red = await import('@/lib/rentabilidad/red-componentes-production');
      if (!red.redComponentesProductionConfigured(process.env)) return privateBoundary({ error: 'No disponible.' }, 404);
      if (isImpersonating || principal.id !== 3 || principal.rol !== 'SUPER_ADMIN' || !policy.isArea4Owner(principal)
        || ['x-io-acting-session','x-io-impersonation-context','x-io-actor-id','x-io-target-id','x-io-admin-id','x-io-effective-role','x-io-user-id','next-action'].some(key => request.headers.has(key))) {
        return privateBoundary({ error: 'Solo el propietario real, sin actuación.' }, 403);
      }
      if (!['GET','HEAD', ...(isApi ? ['POST'] : [])].includes(request.method)) return privateBoundary({ error: 'Método no autorizado.' }, 405);
      if (request.nextUrl.protocol !== 'https:' || request.method === 'POST' && (
        request.headers.get('origin') !== request.nextUrl.origin || request.headers.get('sec-fetch-site') !== 'same-origin'
        || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1'
      )) return privateBoundary({ error: 'La matriz requiere HTTPS, origen propio y escritura nativa habilitada.' }, 403);
      const command = request.method === 'POST' ? await area4JsonCommand(request, 65536) : { action: null };
      if (command.errorStatus) return privateBoundary({ error: 'No se pudo verificar el comando JSON.' }, command.errorStatus);
      if (request.method === 'POST' && !['SIMULAR','GUARDAR'].includes(command.action)) return privateBoundary({ error: 'Comando no autorizado.' }, 400);
      const capabilities = request.method === 'POST' ? ['lectura','escritura', ...(command.action === 'GUARDAR' ? ['confirmar'] : [])] : ['lectura'];
      for (const capability of capabilities) {
        if (!policy.evaluateArea4Capability({ principal, grants: [], codigoArea, capability, isImpersonating })) return privateBoundary({ error: `Sin permiso de ${capability}` }, 403);
      }
      return null; // Handler repeats session/SQL owner, HMAC, financial/overlay CAS.
    }
    // Víctor 01/12: sólo ISP manda, con puerta independiente y dueño vivo.
    // Los interruptores de cargas y bloque previo NO habilitan esta regla.
    if (pathname === '/api/admin/crm/isp/regla-isp-manda') {
      const manda = await import('@/lib/area4/crm-isp-manda');
      if (!manda.ispMandaEnabled(process.env) || !manda.ispMandaSurface(request)) {
        return privateBoundary({ error: 'No disponible.' }, 404);
      }
      if (isImpersonating || !policy.isArea4Owner(principal)) {
        return privateBoundary({ error: 'Solo el propietario real, sin actuación.' }, 403);
      }
      if (!manda.ispMandaOriginAllowed(request)) {
        return privateBoundary({ error: 'La regla requiere HTTPS y esta misma página.', codigo: 'ORIGIN_NOT_ALLOWED' }, 403);
      }
    }
    if (process.env.VERCEL_ENV === 'production' && pathname === '/admin/crm/isp'
      && process.env.AREA1_ISP_MANDA_PRODUCCION === '1') {
      const manda = await import('@/lib/area4/crm-isp-manda');
      if (!manda.ispMandaProductionEnabled(process.env) || !manda.ispMandaPageSurface(request)) {
        return privateBoundary({ error: 'No disponible.' }, 404);
      }
      if (isImpersonating || !policy.isArea4Owner(principal)) {
        return privateBoundary({ error: 'Solo el propietario real, sin actuación.' }, 403);
      }
    }
    // TANDA 3c: the shared import flag must NOT open manual links or HubSpot reads.
    if (process.env.VERCEL_ENV === 'production' && pathname === '/api/admin/crm/isp/vinculos' && request.method === 'POST'
      && (process.env.AREA1_IMPORTACIONES_PRODUCCION || '').trim() === '1') {
      return privateBoundary({ error: 'La confirmación de vínculos no está habilitada en esta carga.' }, 403);
    }
    if (process.env.VERCEL_ENV === 'production' && pathname === '/api/admin/crm/hubspot/historial' && ['GET', 'HEAD'].includes(request.method)) {
      return privateBoundary({ error: 'No disponible.' }, 404);
    }
    // Tanda 3: exact local block only, BEFORE stagingImport and owner escape.
    // Both readonly switches, runtime and exact Railway DSN dominate GET/POST.
    if (process.env.VERCEL_ENV === 'production' && [
      '/api/admin/crm/isp/vinculos/bloque', '/admin/crm/isp/vinculos-bloque',
    ].includes(pathname)) {
      if (process.env.AREA1_VINCULOS_BLOQUE_PRODUCCION !== '1') {
        return privateBoundary({ error: 'El bloque de Production permanece cerrado.' }, 403);
      }
      const block = await import('@/lib/area4/crm-vinculos-production');
      const kind = block.area4VinculosBloqueProductionSurface(request);
      if (!kind || !block.area4VinculosBloqueProductionEnabled(process.env)) {
        return privateBoundary({ error: 'No disponible.' }, 404);
      }
      if (isImpersonating || !policy.isArea4Owner(principal)) {
        return privateBoundary({ error: 'Solo el propietario real puede acceder al bloque, sin actuación.' }, 403);
      }
      if (kind === 'api' && !block.area4VinculosBloqueProductionOriginAllowed(request)) {
        return privateBoundary({ error: 'El bloque requiere HTTPS y esta misma página.', codigo: 'ORIGIN_NOT_ALLOWED' }, 403);
      }
      const command = request.method === 'POST'
        ? await (await import('@/lib/area4/crm-staging-import')).readArea4IspVinculosBloqueStagingCommand(request, block.AREA4_VINCULOS_BLOQUE_BYTES)
        : { action: null };
      if (command.errorStatus) return privateBoundary({ error: 'No se pudo verificar la confirmación del bloque.' }, command.errorStatus);
      const capabilities = block.area4VinculosBloqueProductionCapabilities(request.method);
      for (const capability of capabilities) {
        if (!policy.evaluateArea4Capability({ principal, grants: [], codigoArea, capability, isImpersonating })) {
          return privateBoundary({ error: `Sin permiso de ${capability}` }, 403);
        }
      }
      if (capabilities.includes('confirmar')) {
        const { appendArea4Audit } = await import('@/lib/area4/audit');
        await prisma.$transaction(tx => appendArea4Audit(tx, { actorId: principal.id, objetivoUsuarioId: null,
          operacion: 'CONFIRMACION_SOLICITADA', areaCodigo: codigoArea,
          despues: { fase: 'ANTES_DEL_HANDLER', resultado: 'INTENTO', metodo: request.method, capacidad: 'confirmar' }, origen: pathname }));
      }
      return null; // Native handler owns recalculation, transaction and RESULT.
    }
    // Claude 25/11: exact registered imports, ONLY the isolated staging branch.
    // This precedes every adoption/legacy/owner escape hatch. The handler repeats
    // the live owner check and owns the transactional RESULT, not this attempt.
    if (isApi && request.method === 'POST' && surfaceMatch.surface.request?.stagingImport) {
      const imports = await import('@/lib/area4/crm-staging-import');
      const contract = imports.area4CrmStagingImportContract(pathname, request.method);
      // TANDA 3c, Víctor/Claude 30/11: only the authorized ISP file in Production.
      // HubSpot and Stage keep their existing contract; no owner/legacy bypass.
      const productionImport = process.env.VERCEL_ENV === 'production' && pathname === '/api/admin/crm/isp/importar'
        ? await import('@/lib/area4/crm-isp-production-import') : null;
      const productionManda = process.env.VERCEL_ENV === 'production' && contract === 'isp-manda-v1'
        ? await import('@/lib/area4/crm-isp-manda') : null;
      const enabled = productionImport
        ? productionImport.area4IspProductionImportSurface(request) && productionImport.area4IspProductionImportEnabled(process.env)
        : productionManda ? productionManda.ispMandaSurface(request) && productionManda.ispMandaProductionEnabled(process.env)
        : imports.area4CrmStagingImportEnabled(process.env);
      if (!contract || !enabled) {
        return privateBoundary({ error: 'Esta importación solo está habilitada en el staging aislado.' }, 403);
      }
      if (isImpersonating || !policy.isArea4Owner(principal)) {
        return privateBoundary({ error: 'Solo el propietario real puede importar, sin actuación.' }, 403);
      }
      const localVinculos = contract === 'isp-vinculos-v1' || contract === 'isp-vinculos-bloque-v1' || contract === 'isp-manda-v1';
      if (!imports.area4CrmStagingImportOriginAllowed(request)
        || (localVinculos && request.headers.get('sec-fetch-site') !== 'same-origin')) {
        return privateBoundary({ error: 'La importación debe confirmarse desde esta misma página.', codigo: 'ORIGIN_NOT_ALLOWED' }, 403);
      }
      const maximumBytes = contract === 'isp-multipart-v1'
        ? surfaceMatch.surface.request.multipartBodyLimit : surfaceMatch.surface.request.commandBodyLimit;
      if (!Number.isSafeInteger(maximumBytes) || maximumBytes <= 0) return privateBoundary({ error: 'No se pudo verificar el límite de importación.' }, 503);
      const command = productionImport
        ? await productionImport.readArea4IspProductionImportCommand(request)
        : contract === 'isp-multipart-v1'
          ? await imports.readArea4IspStagingCommand(request, maximumBytes)
          : contract === 'hubspot-confirm-v1'
            ? await imports.readArea4HubspotStagingCommand(request, maximumBytes)
            : contract === 'isp-vinculos-v1'
              ? await imports.readArea4IspVinculosStagingCommand(request, maximumBytes)
              : contract === 'isp-vinculos-bloque-v1'
                ? await imports.readArea4IspVinculosBloqueStagingCommand(request, maximumBytes)
                : contract === 'isp-manda-v1'
                  ? await (await import('@/lib/area4/crm-isp-manda')).readIspMandaCommand(request, maximumBytes)
                : { errorStatus: 400 };
      if (command.errorStatus) return privateBoundary({ error: 'No se pudo verificar la confirmación de importación.' }, command.errorStatus);
      if (contract === 'hubspot-confirm-v1' && (command.body?.confirmar !== true || Object.keys(command.body).length !== 1)) {
        return privateBoundary({ error: 'Confirma expresamente la importación del historial.' }, 400);
      }
      const capabilities = requestPolicy.area4RequestCapabilities({ path: pathname, method: request.method, body: command.body });
      for (const capability of capabilities) {
        if (!policy.evaluateArea4Capability({ principal, grants: [], codigoArea, capability, isImpersonating })) {
          return privateBoundary({ error: `Sin permiso de ${capability}` }, 403);
        }
      }
      if (capabilities.includes('confirmar')) {
        const { appendArea4Audit } = await import('@/lib/area4/audit');
        await prisma.$transaction(tx => appendArea4Audit(tx, { actorId: principal.id, objetivoUsuarioId: null,
          operacion: 'CONFIRMACION_SOLICITADA', areaCodigo: codigoArea,
          despues: { fase: 'ANTES_DEL_HANDLER', resultado: 'INTENTO', metodo: request.method, capacidad: 'confirmar' }, origen: pathname }));
      }
      return null;
    }
    // Fase 1: invoice delegation is a separate, live, append-only permission.
    // It never grants profitability, payroll, reconciliation or other Area 4 access.
    if (['/admin/rentabilidad/facturas-faltantes', '/api/admin/rentabilidad/invoices', '/api/admin/rentabilidad/invoices/permissions', '/api/admin/rentabilidad/invoices/destination'].includes(pathname)) {
      const destination = pathname === '/api/admin/rentabilidad/invoices/destination';
      if (destination && request.method !== 'GET') return privateBoundary({ error: 'Solo se puede consultar la carpeta.' }, 405);
      if (destination && request.nextUrl.search) return privateBoundary({ error: 'La consulta de carpeta no admite parámetros.' }, 400);
      const invoices = await import('@/lib/rentabilidad/invoice-permissions');
      try {
      const write = request.method === 'POST';
      invoices.assertInvoiceRuntime(write);
      invoices.assertInvoiceRequest(request, write);
      if (isImpersonating || request.headers.has('next-action') || request.nextUrl.protocol !== 'https:') {
        return privateBoundary({ error: 'La carga documental requiere la sesión real y HTTPS, sin actuación.' }, 403);
      }
      if (!['GET', 'HEAD', ...(isApi ? ['POST'] : [])].includes(request.method)) return privateBoundary({ error: 'Método no autorizado.' }, 405);
      const access = await invoices.invoiceLiveAccess((sql, args = []) => prisma.$queryRawUnsafe(sql, ...args), principal.id);
      if (pathname.endsWith('/permissions') && write && !access.canManagePermissions) return privateBoundary({ error: 'Sólo Víctor puede autorizar o revocar.' }, 403);
      if (write && request.headers.get('sec-fetch-site') !== 'same-origin') return privateBoundary({ error: 'Usa el panel en esta misma página.' }, 403);
      return null; // Handler repeats live session/SQL ACL, size, CAS and audit.
      } catch (error) {
        return invoices.invoiceFailure(error);
      }
    }
    if (policy.isArea4OwnerOnlyArea(codigoArea)) {
      return ownAcl || (!isImpersonating && policy.isArea4Owner(principal)) ? null : privateBoundary({ error: 'Solo Víctor puede acceder a esta sección' }, 403);
    }
    if (principal.rol === 'SUPER_ADMIN' && !policy.isArea4Owner(principal)) return privateBoundary({ error: 'Esta cuenta no es el propietario autorizado' }, 403);
    const moduleCapabilities = requestPolicy.area4RequestCapabilities({ path: pathname, method: request.method,
      queryAction: query.get('action') || query.get('accion') });
    for (const capability of moduleCapabilities) {
      if (!policy.area4FinanceModuleAllows({ principal, codigoArea, capability, isImpersonating })) {
        return privateBoundary({ error: 'Tu perfil no permite esta operación en el módulo' }, 403);
      }
    }
    // Gate BEFORE both legacy escape hatches. An old parent/CRM grant does not
    // authorize a future handler, even when its area code already existed.
    let surfaceUser = null;
    let surfaceAccess = null;
    if (!surfaceMatch.baseline) {
      if (!isImpersonating && policy.isArea4Owner(principal)) return null;
      if (principal.rol === 'SUPER_ADMIN') return privateBoundary({ error: 'La actuación no hereda el acceso del propietario' }, 403);
      surfaceAccess = await import('@/lib/area4/surface-access');
      surfaceUser = await surfaceAccess.readArea4SurfaceAccessUser(prisma, userId);
      if (!surfaceUser?.permisosArea4Vivos) return privateBoundary({ error: 'Apartado nuevo sin asignación personal confirmada' }, 403);
    }
    let marker;
    try {
      marker = await (permissionDatabase ?? prisma).usuarioAdmin.findUnique({ where: { id: userId }, select: { permisosArea4Vivos: true } });
    } catch (error) {
      // Only the exact absent adoption column permits historical compatibility.
      if (policy.isArea4MissingAdoptionColumn(error)) return surfaceMatch.baseline ? null : privateBoundary({ error: 'Apartado nuevo sin adopción verificable' }, 403);
      throw error;
    }
    if (!marker?.permisosArea4Vivos) return surfaceMatch.baseline ? null : privateBoundary({ error: 'Apartado nuevo sin adopción verificable' }, 403);
    const user = surfaceUser || await (permissionDatabase ?? prisma).usuarioAdmin.findUnique({ where: { id: userId }, select: {
      id: true, activo: true, rol: true, roles: true, permisosArea4Vivos: true,
      permisos: { where: { area: { activo: true } }, select: { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true } } } },
    } });
    if (!user?.activo) return privateBoundary({ error: 'No autorizado' }, 401);
    if (request.headers.has('next-action')) return privateBoundary({ error: 'Acción de servidor no registrada en la matriz' }, 403);
    const grants = surfaceUser ? surfaceUser.grants : user.permisos.map(p => ({ codigo: p.area.codigo, lectura: p.lectura, escritura: p.escritura, confirmar: p.confirmar, exportar: p.exportar }));
    // The dashboard shell is readable only for a principal with an admin grant.
    if (isPage && pathname === '/admin' && !policy.isArea4Owner(user)) {
      if (grants.some(p => p.codigo.startsWith('admin.') && p.lectura)) return null;
      // Data-free home only for a healthy, adopted native staging identity.
      if (!isImpersonating && request.method === 'GET' && query.size === 0
        && request.nextUrl.origin === 'https://staging.internetoperadores.com'
        && process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging') {
        const homeContract = await import('@/lib/area4/draxton-page-contract');
        const homePage = await import('@/lib/impersonation-denied-page');
        if (homeContract.draxtonStageEnvironment(process.env)
          && homePage.isDocumentNavigation(pathname, request.method, request.headers)) {
          if (request.cookies.get('staging-auth')?.value !== 'authenticated') {
            const { STAGING_ACCESS_PATH } = await import('./lib/staging-access');
            const door = new URL(STAGING_ACCESS_PATH, request.url);
            door.searchParams.set('next', '/admin');
            return NextResponse.redirect(door, 307);
          }
          const homeRegistry = await import('@/lib/area4/section-registry');
          const items = homeContract.DRAXTON_OWN_PAGES.filter(item => {
            const match = homeRegistry.area4RegisteredSurface(item.path, 'page');
            return match?.baseline && grants.some(p => p.codigo === match.section.areaCode && p.lectura)
              && policy.evaluateArea4Capability({ principal: user, grants, codigoArea: match.section.areaCode,
                capability: 'lectura', isImpersonating: false, permissionsAdopted: true });
          }).map(item => ({ name: item.name, href: item.path }));
          return new NextResponse(homePage.renderStagingHomePage(items), { status: 200, headers: {
            'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store, max-age=0',
            Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
          } });
        }
      }
      return privateBoundary({ error: 'Usa tu Portal del empleado' }, 403);
    }
    const maximumBytes = isApi ? requestPolicy.area4CommandBodyLimit(pathname, request.method) : null;
    const command = maximumBytes === null ? { action: null } : await area4JsonCommand(request, maximumBytes);
    if (command.errorStatus) return privateBoundary({ error: 'No se pudo verificar el comando JSON solicitado' }, command.errorStatus);
    const capabilities = requestPolicy.area4RequestCapabilities({ path: pathname, method: request.method, action: command.action,
      body: command.body, queryAction: query.get('action') || query.get('accion') });
    for (const capability of capabilities) {
      const consent = surfaceMatch.baseline || await surfaceAccess.validateArea4NewSurfaceConsent(prisma, surfaceUser, surfaceMatch, capability, policy.configuredArea4OwnerId());
      if (!consent || !policy.evaluateArea4Capability({ principal: user, grants, codigoArea, capability, isImpersonating, permissionsAdopted: true,
        newSurfaceConsent: consent, requireExactGrant: !surfaceMatch.baseline })) {
        return privateBoundary({ error: `Sin permiso de ${capability}` }, 403);
      }
    }
    // Durable PRE-DISPATCH attempts, not evidence of a completed business action.
    // Completion auditing remains the responsibility of the module transaction.
    if (capabilities.includes('confirmar') || capabilities.includes('exportar')) {
      const [audit, acting] = await Promise.all([import('@/lib/area4/audit'), import('@/lib/impersonation')]);
      const claims = acting.readImpersonationClaims(token);
      const actorId = claims ? Number(claims.actorId) : user.id;
      const operations = capabilities.filter(c => c === 'confirmar' || c === 'exportar');
      await prisma.$transaction(async tx => {
        for (const c of operations) await audit.appendArea4Audit(tx, { actorId, objetivoUsuarioId: user.id,
          operacion: c === 'confirmar' ? 'CONFIRMACION_SOLICITADA' : 'EXPORTACION_SOLICITADA', areaCodigo: codigoArea,
          despues: { fase: 'ANTES_DEL_HANDLER', resultado: 'INTENTO', metodo: request.method, capacidad: c }, origen: pathname });
      });
    }
    return null;
  } catch (error) {
    console.error('Error verificando acceso vivo de Área 4:', error?.code || 'AREA4_BOUNDARY_FAILURE');
    return privateBoundary({ error: 'No se pudo verificar el acceso' }, 503);
  }
}

export async function proxy(request) {
  const timingStart = performance.now();
  const traceTiming = phase => {
    if (process.env.FINANCE_STAGING_SANDBOX === '1' && ['/admin/finanzas/conciliar', '/api/admin/finanzas/conciliar'].includes(request.nextUrl.pathname)) {
      console.info('conciliar-boundary-timing', { phase, elapsedMs: Math.round(performance.now() - timingStart) });
    }
  };
  const actingBoundary = await impersonationBoundary(request);
  traceTiming('acting');
  if (actingBoundary.response) return actingBoundary.response;
  // Additional live page cut precedes every Stage/baseline/SSR/handler bypass.
  let draxtonDecision;
  try { draxtonDecision = await draxtonPersonalPageBoundary(request, actingBoundary.draxtonScope); }
  catch { return privateBoundary({ error: 'No se pudo verificar tu acceso', codigo: 'AREA4_DRAXTON_FAIL_CLOSED' }, 503); }
  if (draxtonDecision.response) return draxtonDecision.response;
  const draxtonNativeMutationAllowed = draxtonDecision.nativeMutationAllowed === true;
  // No early return: the profile and financial middleware below must evaluate
  // every acting request with its effective target JWT.
  const trustedHeaders = actingBoundary.headers;
  // M17: two local commands only; no session/scope/consent bypass or global opt-in.
  const m17LocalWriteAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
    && m17StageWriteAllowed(request, process.env);
  const conciliarRuntime = conciliarRuntimeConfigured();
  // Presentation only: replace any browser value with the exact URL/flag. This
  // hint cannot bypass the live profile, authorization or runtime checks below.
  trustedHeaders.set(ADMIN_RENDER_SURFACE_HEADER, adminRenderSurface(request.nextUrl.pathname, conciliarRuntime !== null));
  // M10 only routes two exact local Stage operations; this is not authentication.
  const m10LocalStageAllowed = process.env.FINANCE_STAGING_SANDBOX === '1'
    && ['/api/admin/finanzas/cierre-mes', '/api/cron/cierre-mes'].includes(request.nextUrl.pathname)
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && (await import('./lib/m10/boundary')).m10StageRequestAllowed(request, process.env);
  // M18: LIVE/GET y TEST/POST exactos del staging canónico. No abre otros cron;
  // el handler exige Bearer y base aislada; la ventana readonly sigue debajo.
  const supportDownloadsAllowed = (request.nextUrl.pathname === '/api/cron/soporte-remoto-check'
    || request.nextUrl.pathname === '/api/cron/soporte-remoto-test')
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && await import('./lib/soporte-remoto/boundary').then(({ supportDownloadRequestAllowed, supportDownloadOperatorTestRequestAllowed }) =>
      supportDownloadRequestAllowed(request, process.env) || supportDownloadOperatorTestRequestAllowed(request, process.env));
  // M2: sólo POST vacío del staging canónico. Bearer y DB/actor vivos en handler;
  // no abre otro cron, sesión, ámbito, actuación ni ventana readonly.
  const m2DashboardNightAllowed = request.nextUrl.pathname === '/api/cron/m2-dashboard-night'
    && !trustedHeaders.has(IMPERSONATION_HEADER)
    && (await import('./lib/m2/dashboard-summary-night-boundary')).m2DashboardNightRequestAllowed(request, process.env);
  if (process.env.FINANCE_STAGING_SANDBOX === '1' && request.nextUrl.pathname.startsWith('/api/')) {
    const path = request.nextUrl.pathname;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const reportsHistoryAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
      && reportsHistoryStagePostAllowed(request, process.env);
    // Two local M9 commands only; no early return or bypass of the live V/E/X/profile checks.
    const m9ReadOnlyPostAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
      && m9StagePostAllowed(request, process.env);
    // M16: sólo consulta exacta + auditoría local; owner vivo y READ ONLY en handler.
    const m16QuestionAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
      && (await import('@/lib/m16/boundary')).m16QuestionPostAllowed(request, process.env);
    const imports = request.method === 'POST' && path.startsWith('/api/admin/crm/')
      ? await import('@/lib/area4/crm-staging-import') : null;
    const crmImportAllowed = imports !== null && imports.area4CrmStagingImportEnabled(process.env)
      && imports.area4CrmStagingImportContract(path, request.method) !== null;
    // Sólo notas/tareas/llamadas/reuniones locales; jamás abre correo ni Graph.
    // El cuerpo se lee de un clon acotado; permisos vivos y readonly siguen debajo.
    const crmActivityPath = request.method === 'POST' && /^\/api\/admin\/crm\/contactos\/[^/]+\/actividades$/.test(path);
    // CUID nativo: nunca alcanza /empresas/sync ni otros literales vecinos.
    const empresaActivityPath = request.method === 'POST' && /^\/api\/admin\/crm\/empresas\/c[a-z0-9]{12,35}$/i.test(path);
    const crmActivityCommand = (crmActivityPath || empresaActivityPath) && m365LegacyLocalSandboxEnabled(process.env)
      ? await area4JsonCommand(request, 16 * 1024) : null;
    const crmLocalActivityAllowed = crmActivityCommand !== null && !crmActivityCommand.errorStatus
      && (empresaActivityPath ? (await import('@/lib/crm-empresa-actividad-core')).isEmpresaLocalActivityCommand(crmActivityCommand.body) : isM365LegacyLocalActivity(crmActivityCommand.body));
    // Se amplía por bloques validados, nunca por toda el área financiera.
    // Víctor: lectura de originales Graph e incorporación C11 sólo en staging.
    // La sesión, permisos vivos, actuación y readonly se siguen verificando.
    const confirmingFolderReadPath = path === '/api/admin/clientes/ggcc/draxton/finanzas'
      && request.method === 'POST' && process.env.VERCEL_ENV === 'preview'
      && process.env.VERCEL_GIT_COMMIT_REF === 'staging' && !request.nextUrl.search
      && request.nextUrl.protocol === 'https:' && request.headers.get('origin') === request.nextUrl.origin;
    const confirmingFolderReadCommand = confirmingFolderReadPath ? await area4JsonCommand(request, 256) : null;
    const confirmingFolderReadAllowed = confirmingFolderReadCommand !== null && !confirmingFolderReadCommand.errorStatus
      && Object.keys(confirmingFolderReadCommand.body).length === 1
      && confirmingFolderReadCommand.body.action === 'leer_liquidaciones_onedrive';
    const allowed = path === '/api/admin/finanzas/sincronizar-onedrive'
      || reportsHistoryAllowed
      || m9ReadOnlyPostAllowed
      || m10LocalStageAllowed
      || m16QuestionAllowed
      || m17LocalWriteAllowed
      // Only these registered POSTs pass the sandbox; live owner, V/E/C,
      // confirmation and durable audit are mandatory below, before dispatch.
      || confirmingFolderReadAllowed
      || crmImportAllowed
      || crmLocalActivityAllowed
      // El control valida su propia sesión real, CSRF/origen y entorno; esta
      // excepción no habilita ninguna API de negocio durante actuación.
      || path === '/api/admin/actuar-como'
      // Área 4: contrato cerrado de revisión/aplicación. El handler vuelve a
      // exigir propietario vivo sin actuación, origen y revisión; aplicar
      // exige además destino aislado y flag explícito. No abre rutas vecinas.
      || (path === '/api/admin/usuarios/propuestas' && request.method === 'POST')
      || (path === '/api/admin/usuarios/menu-presentacion' && request.method === 'PUT')
      // M13: handler repite staging, dueño vivo, sin actuación, versión y auditoría.
      || (path === '/api/admin/finanzas/grupos' && request.method === 'POST')
      || (/^\/api\/admin\/finanzas\/facturas\/calidad\/[^/]{1,100}$/.test(path) && request.method === 'PATCH')
      || (path === '/api/admin/finanzas/importar-movimientos' && request.method === 'POST')
      || (/^\/api\/admin\/finanzas\/movimientos\/[^/]{1,100}$/.test(path) && request.method === 'PATCH')
      || ((path === '/api/admin/finanzas/cortes-cobertura' || path === '/api/admin/finanzas/conciliacion-v2') && request.method === 'POST')
      || (path === '/api/admin/finanzas/pendientes' && request.method === 'PATCH')
      || (path === '/api/admin/finanzas/pendientes/documento' && request.method === 'POST')
      || (path === '/api/admin/finanzas/remesas/b6' && request.method === 'POST')
      || (path === '/api/admin/finanzas/confirming-draxton' && request.method === 'POST')
      || (path === '/api/admin/finanzas/centros-coste' && ['POST','PATCH'].includes(request.method))
      || (path === '/api/admin/finanzas/centros-coste/asignar' && request.method === 'PATCH')
      || (path === '/api/admin/finanzas/exportar-a3' && request.method === 'POST')
      || (path === '/api/admin/finanzas/sync-jobs' && ['POST','PATCH'].includes(request.method) && isAuthorizedP2Path(path))
      || (['/api/admin/finanzas/modo-facil', '/api/admin/finanzas/modo-facil/deshacer', '/api/admin/finanzas/modo-facil/foto', '/api/admin/finanzas/modo-facil/reglas'].includes(path) && request.method === 'POST')
      // Aplicación nativa acotada aprobada el 24/10; el handler exige staging,
      // perfil vivo y política. No es una excepción del motor legacy.
      || (['/api/admin/finanzas/modo-facil/terceros', '/api/admin/finanzas/modo-facil/automaticas', '/api/admin/finanzas/reparto-clientes'].includes(path) && request.method === 'POST')
      || (['/api/admin/finanzas/modo-facil/terceros/bloque', '/api/admin/finanzas/modo-facil/cobros'].includes(path) && request.method === 'POST')
      || (path === '/api/admin/finanzas/conciliar' && request.method === 'POST')
      // Documentos manuales: exact POSTs only; handlers repeat live Stage,
      // no acting, V/E/C, bounded streams, human decision and durable receipts.
      || (request.method === 'POST' && (path === '/api/admin/finanzas/documentos'
        || (path !== '/api/admin/finanzas/documentos/comparacion' && /^\/api\/admin\/finanzas\/documentos\/[A-Za-z0-9_-]{1,100}$/.test(path))
        || path === '/api/admin/finanzas/conciliar/confirming-documentos'))
      || (['/api/admin/rentabilidad/recalculate', '/api/admin/rentabilidad/rules', '/api/admin/rentabilidad/exceptions', '/api/admin/rentabilidad/external-costs', '/api/admin/rentabilidad/sync'].includes(path) && request.method === 'POST')
      // Exact Fase 1 commands only. Their handlers keep all live native guards.
      || (['/api/admin/rentabilidad/reconciliation', '/api/admin/rentabilidad/derived-publication', '/api/admin/rentabilidad/invoices', '/api/admin/rentabilidad/invoices/permissions'].includes(path) && request.method === 'POST')
      // 02/12 Víctor: configuración privada y plazas previstas, sólo dos POSTs internos.
      // Los handlers repiten staging exacto, SUPER_ADMIN vivo, sin actuación y simulación.
      || (['/api/admin/rentabilidad/imputaciones', '/api/admin/rentabilidad/plazas'].includes(path) && request.method === 'POST')
      // PR22: matriz analítica versionada, sin escrituras ISP ni servicios externos.
      || (path === '/api/admin/rentabilidad/red-componentes' && request.method === 'POST')
      // 02/12 Víctor: actuaciones fuera de contrato. Ruta exacta, sin envíos;
      // el handler repite staging, V/E/C/X vivos, origen y versiones/idempotencia.
      || (path === '/api/admin/clientes/ggcc/draxton/actuaciones-facturables' && request.method === 'POST')
      || (path === '/api/cron/rentabilidad-daily' && request.method === 'GET')
      || (path === '/api/admin/finanzas/impuestos/presentados' && ['POST', 'DELETE'].includes(request.method))
      || (/^\/api\/admin\/finanzas\/presupuesto\/versiones(\/[^/]{1,100}(\/(lineas|aprobar))?)?$/.test(path) && ['POST', 'PATCH', 'DELETE'].includes(request.method))
      || (['/api/asistente/chat', '/api/asistente/valoracion', '/api/asistente/escalado', '/api/asistente/lead'].includes(path) && request.method === 'POST')
      || (['/api/admin/asistente/chat', '/api/admin/asistente/conocimiento', '/api/admin/asistente/conocimiento/web-publica'].includes(path) && request.method === 'POST')
      || (/^\/api\/admin\/asistente\/conocimiento\/[^/]{1,100}$/.test(path) && request.method === 'PATCH')
      || (path === '/api/admin/asistente/configuracion' && request.method === 'PATCH')
      || (['/api/admin/asistente/aprendizaje', '/api/admin/asistente/informes'].includes(path) && request.method === 'POST')
      || (['/api/admin/asistente/derechos', '/api/admin/asistente/retencion'].includes(path) && request.method === 'POST')
      || (/^\/api\/admin\/asistente\/(leads|escalados|aprendizaje|huecos|informes\/propuestas)\/[^/]{1,100}$/.test(path) && request.method === 'PATCH')
      || path.startsWith('/api/auth/')
      || draxtonNativeMutationAllowed;
    if ((path.startsWith('/api/cron/') && !(path === '/api/cron/rentabilidad-daily' && request.method === 'GET') && !m10LocalStageAllowed && !supportDownloadsAllowed && !m2DashboardNightAllowed) || (mutating && !allowed && !supportDownloadsAllowed && !m2DashboardNightAllowed)) {
      if (request.method === 'POST' && (m365LegacyMailRouteFromPath(path) || crmActivityPath)) {
        return NextResponse.json(m365LegacyPendingBody(), { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
      }
      return NextResponse.json({ error: 'En pruebas este botón no está activo.', codigo: 'FINANCE_EXTERNAL_ACTIONS_DISABLED' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
    }
  }
  const path = request.nextUrl.pathname;
  const isMutatingApiMethod = !SAFE_API_METHODS.has(request.method);
  // Exact NEW document surfaces only. Eligibility never bypasses the live
  // registered V/E/C boundary below and never changes a person's easy profile.
  let documentRoutingAllowed = false;
  if (path === '/api/admin/finanzas/documentos' || path.startsWith('/api/admin/finanzas/documentos/')) {
    const documents = await import('@/lib/area4/documentos-boundary');
    const context = documents.documentosPanelRequestContext(path, request.method, process.env);
    if (!context) return privateBoundary({ error: 'Documentos permanece cerrado o la ruta/método no está autorizado.' }, 404);
    if (request.headers.has('x-io-acting-session') || request.headers.has('next-action')
      || (isMutatingApiMethod && (request.nextUrl.protocol !== 'https:'
        || request.headers.get('origin') !== request.nextUrl.origin
        || request.headers.get('sec-fetch-site') !== 'same-origin'))) {
      return privateBoundary({ error: 'La acción documental requiere origen propio y sesión ordinaria.' }, 403);
    }
    documentRoutingAllowed = true;
  }

  // Perfil mínimo vivo: se comprueba antes de cualquier handler, incluso con
  // un JWT GERENTE anterior o una URL escrita a mano. En producción depende
  // del modelo, no del interruptor de UI, para que un rollback de Modo fácil
  // nunca ensanche el acceso heredado de Lorena.
  const mustCheckEasyOnlyProfile = process.env.FINANCE_STAGING_SANDBOX === '1'
    || (process.env.VERCEL_ENV === 'production' && process.env.FINANCE_MODEL_PRODUCTION_ENABLED === '1');
  if (mustCheckEasyOnlyProfile && (
    path === '/admin' || path.startsWith('/admin/') || path === '/empleado' || path.startsWith('/empleado/')
    || (path.startsWith('/api/') && !isNextAuthOrLoginPath(path))
  )) {
    try {
      const [{ getToken }, { isEasyOnlyFinanceUser }, { easyOnlyRequestAllowed, EASY_ONLY_HOME }] = await Promise.all([
        import('next-auth/jwt'), import('@/lib/finanzas/easy-access-profile'), import('@/lib/finanzas/easy-access-core'),
      ]);
      const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
      const userId = Number(token?.id);
      let easyOnly = false;
      if (token?.userType === 'admin' && Number.isSafeInteger(userId) && userId > 0) {
        const compactProjectionProfile = conciliarRuntime !== null
          && ['/admin/finanzas/conciliar', '/api/admin/finanzas/conciliar'].includes(path);
        easyOnly = compactProjectionProfile
          ? await (await import('@/lib/finanzas/conciliar-boundary-profile')).isConciliarEasyOnlyProfile(userId)
          : await isEasyOnlyFinanceUser(userId);
      }
      if (easyOnly) {
        // Estado/salida son el único escape para una identidad efectiva mínima.
        if (path !== '/api/admin/actuar-como' && !documentRoutingAllowed && !easyOnlyRequestAllowed(path, request.method, request.nextUrl.searchParams, userId)) {
          if (path.startsWith('/api/')) return blockedBoundary('Este perfil sólo permite Modo fácil y Para pedir.', 'EASY_ONLY_ACCESS');
          return NextResponse.redirect(new URL(EASY_ONLY_HOME, request.url));
        }
      }
    } catch {
      return NextResponse.json({ error: 'No se pudo verificar el perfil de acceso.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
    }
  }
  traceTiming('profile');

  // Bloqueo externo independiente: no impide confirmar documentación manual.
  if (process.env.FINANCE_EXTERNAL_ACTIONS_DISABLED === '1' && path.startsWith('/api/') && !isNextAuthOrLoginPath(path)) {
    const externalPath = path.startsWith('/api/cron/')
      || path.toLowerCase().split('/').some(segment => segment.startsWith('sync') || segment.startsWith('sincroniz'))
      || isOutboundMailOrCommunicationPath(path);
    // Excepción única de nóminas; identidad, ACL y guardas del handler siguen intactas.
    const payrollSyncAllowed = path === '/api/admin/nominas/sync'
      && (request.method === 'GET' || request.method === 'POST');
    // Excepción cerrada: este informe sólo consulta/agrega datos anonimizados
    // locales. No abre ningún cron financiero, Preview, staging ni solo lectura;
    // el handler conserva Bearer CRON_SECRET y la guardia horaria Madrid.
    const assistantReportCronAllowed = path === '/api/cron/asistente-informe'
      && request.method === 'GET'
      && process.env.ASSISTANT_CRON_ENABLED === 'true'
      && process.env.ASSISTANT_MODE === 'extractivo'
      && process.env.NODE_ENV === 'production'
      && process.env.VERCEL_ENV === 'production'
      && process.env.FINANCE_STAGING_SANDBOX !== '1'
      && process.env.FINANCE_DEPLOYMENT_READ_ONLY !== '1';
    // Rentabilidad is analytically isolated in staging; its own handler requires
    // the living superadmin/Bearer, feature gate and approved external origin.
    const rentabilidadAnalyticAllowed = process.env.FINANCE_STAGING_SANDBOX === '1'
      && process.env.RENTABILIDAD_ENABLED === '1'
      && process.env.RENTABILIDAD_STAGING_ONLY === '1'
      && process.env.VERCEL_ENV !== 'production'
      && ((path === '/api/cron/rentabilidad-daily' && request.method === 'GET')
        || (path === '/api/admin/rentabilidad/sync' && request.method === 'POST'));
    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed
      && request.method === 'POST' && m365LegacyMailRouteFromPath(path)) {
      return NextResponse.json(m365LegacyPendingBody(), { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
    }
    // CRM: sólo el GET propio de lectura exacta; no altera autenticación/ACL ni la ventana financiera.
    const crmOutlookReadAllowed = !trustedHeaders.has(IMPERSONATION_HEADER)
      && !request.headers.has(EXPECTED_IMPERSONATION_SESSION_HEADER)
      && m365FichaLecturaRequestAllowed(request);
    if (externalPath && !isAuthorizedP2Path(path) && !assistantReportCronAllowed && !rentabilidadAnalyticAllowed && !payrollSyncAllowed && !crmOutlookReadAllowed && !m10LocalStageAllowed && !supportDownloadsAllowed && !m2DashboardNightAllowed) return blockedBoundary(
      'Sincronizaciones y comunicaciones externas desactivadas en este lanzamiento; las acciones financieras manuales siguen disponibles.',
      'FINANCE_EXTERNAL_ACTIONS_DISABLED',
    );
  }

  // No feature flag can re-enable automatic linking.  Keep this boundary ahead
  // of the financial authorization (and therefore ahead of its database I/O).
  if (request.method === 'POST' && (ALWAYS_BLOCKED_AUTOMATIC_RECONCILIATION_POSTS.has(path)
    || /^\/api\/admin\/finanzas\/tickets\/[^/]+\/conciliar$/.test(path))) {
    return NextResponse.json({
      error: 'Los vínculos automáticos de conciliación están desactivados; revise propuestas y confirme manualmente.',
      codigo: 'FINANCE_AUTOMATIC_LINKS_DISABLED',
    }, {
      status: 409,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  // Production deployment window: normal API reads remain available, including
  // document downloads.  Cron, import/sync/Graph and outbound communication
  // endpoints are denied even on GET so they cannot perform hidden I/O.
  if (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' && path.startsWith('/api/') && !isNextAuthOrLoginPath(path)) {
    const blockedReadPath = path.startsWith('/api/cron/')
      || isSyncImportOrGraphPath(path)
      || isOutboundMailOrCommunicationPath(path);
    if (blockedReadPath) {
      return blockedBoundary(
        'Operación externa bloqueada durante la ventana de solo lectura financiera.',
        'FINANCE_DEPLOYMENT_READ_ONLY',
      );
    }
    // Existing permissions POST and the two exact isolated M17 local commands
    // remain reachable. All live permissions/consent checks continue below.
    // Every other API write remains stopped before its handler.
    if (isMutatingApiMethod && !(path === '/api/admin/permisos' && request.method === 'POST') && !m17LocalWriteAllowed) {
      return blockedBoundary(
        'Las escrituras API están bloqueadas durante la ventana de solo lectura financiera.',
        'FINANCE_DEPLOYMENT_READ_ONLY',
      );
    }
  }

  // Rutas internas de alto riesgo fuera de Finanzas: una única verificación
  // viva antes de cualquier Route Handler. OPTIONS queda fuera como preflight
  // sin cuerpo ni datos; GET/HEAD y todas las escrituras se comprueban.
  // Exact Stage acting four-GET cut only; profile/audit/personal gates finished above.
  let permissionDatabase;
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging'
    && request.nextUrl.origin === 'https://staging.internetoperadores.com'
    && request.method === 'GET' && request.nextUrl.searchParams.size === 0
    && !request.headers.has('next-action')
    && actingBoundary.draxtonScope?.valid === true
    && [
      '/api/admin/clientes/ggcc/draxton/actualizaciones',
      '/api/admin/clientes/ggcc/draxton/guardias',
      '/api/admin/clientes/ggcc/draxton/organigrama',
      '/api/admin/clientes/ggcc/draxton/personal-contrato',
    ].includes(path)) {
    try {
      const [{ getToken }, { default: prisma }, snapshot] = await Promise.all([
        import('next-auth/jwt'), import('@/lib/prisma'), import('@/lib/area4/draxton-proxy-permission-snapshot'),
      ]);
      const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
      const context = snapshot.draxtonProxyPermissionContext(request, actingBoundary.draxtonScope, token);
      if (!context) return privateBoundary({ error: 'No se pudo verificar tu acceso', codigo: 'AREA4_DRAXTON_FAIL_CLOSED' }, 403);
      permissionDatabase = await snapshot.readDraxtonProxyPermissionDatabase(prisma, context);
      // A valid prior personal scope proves adoption. Marker removal cannot reopen legacy.
      // A missing column remains P2022 and is caught as failure, NEVER converted to false.
      const adoption = await permissionDatabase.usuarioAdmin.findUnique({ where: { id: context.userId }, select: { permisosArea4Vivos: true } });
      if (adoption && adoption.permisosArea4Vivos !== true) return privateBoundary({ error: 'No tienes acceso a esta página', codigo: 'AREA4_DRAXTON_PAGE_DENIED' }, 403);
    } catch {
      return privateBoundary({ error: 'No se pudo verificar tu acceso', codigo: 'AREA4_DRAXTON_FAIL_CLOSED' }, 503);
    }
  }
  const area4RegisteredDenied = await area4RegisteredAdminApiBoundary(request, permissionDatabase);
  if (area4RegisteredDenied) return area4RegisteredDenied;

  const highRiskDenied = await highRiskApiBoundary(request, permissionDatabase);
  if (highRiskDenied) return highRiskDenied;

  // Las APIs financieras heredadas se comprueban aquí mientras se llevan
  // progresivamente las autorizaciones al interior de cada handler.
  if (request.nextUrl.pathname.startsWith('/api/admin/finanzas/')) {
    const [{ getToken }, { default: prisma }] = await Promise.all([
      import('next-auth/jwt'), import('@/lib/prisma'),
    ]);
    const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET, cookieName: configuredSessionCookieName() });
    if (token?.userType !== 'admin') {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }
    const userId = Number(token.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }
    const areas = financeAreas(request.nextUrl.pathname);
    if (!areas.length) return NextResponse.json({ error: 'Área financiera no registrada' }, { status: 403 });
    try {
      const [user, inactive] = await Promise.all([
        prisma.usuarioAdmin.findUnique({
          where: { id: userId },
          select: {
            activo: true, rol: true, roles: true,
            permisos: {
              where: { area: { activo: true } },
              select: { lectura: true, escritura: true, area: { select: { codigo: true } } },
            },
          },
        }),
        prisma.permisoArea.findMany({
          where: { codigo: { in: areas }, activo: false }, select: { codigo: true },
        }),
      ]);
      if (!user?.activo) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
      // La sección de tickets es exclusiva de superadministradores también en la UI.
      if (request.nextUrl.pathname.startsWith('/api/admin/finanzas/tickets') && user.rol !== 'SUPER_ADMIN') {
        return NextResponse.json({ error: 'Sin permiso' }, { status: 403 });
      }
      if (user.rol !== 'SUPER_ADMIN' && user.rol !== 'GERENTE') {
        const inactiveCodes = new Set(inactive.map(area => area.codigo));
        const activeAreas = areas.filter(area => !inactiveCodes.has(area));
        if (!activeAreas.length) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 });
        const required = request.method === 'GET' || request.method === 'HEAD' ? 'lectura' : 'escritura';
        const hasGranular = user.permisos.some(p => p.lectura || p.escritura);
        const permitted = user.permisos.some(p =>
          p[required] && activeAreas.some(area => area === p.area.codigo || area.startsWith(`${p.area.codigo}.`))
        );
        const roles = [user.rol, ...(user.roles || [])];
        if (!permitted && (hasGranular || !roles.includes('CONTABILIDAD'))) {
          return NextResponse.json({ error: 'Sin permiso' }, { status: 403 });
        }
      }
    } catch (error) {
      console.error('Error verificando acceso financiero:', error);
      return NextResponse.json({ error: 'No se pudo verificar el acceso' }, { status: 503 });
    }
    traceTiming('financial');
    return continueRequest(trustedHeaders);
  }

  // Las APIs no financieras conservan su autenticación propia.
  if (request.nextUrl.pathname.startsWith('/api/')) return continueRequest(trustedHeaders);

  // Solo proteger en entorno de preview/staging (no en producción ni desarrollo local)
  const isPreview = process.env.VERCEL_ENV === 'preview';
  const isStaging = request.nextUrl.hostname.includes('staging');

  // Si no es staging/preview, permitir acceso sin restricciones
  if (!isPreview && !isStaging) {
    return continueRequest(trustedHeaders);
  }

  const { STAGING_ACCESS_PATH, STAGING_ACCESS_HEADERS, stagingAccessHtml, safeStagingReturn, readStagingAccessForm } = await import('./lib/staging-access');
  // Conservar la barrera y las credenciales existentes. No es una sesión admin.
  const accessPage = request.nextUrl.pathname === STAGING_ACCESS_PATH;
  const returnTo = safeStagingReturn(accessPage ? request.nextUrl.searchParams.get('next') : request.nextUrl.pathname + request.nextUrl.search);
  const authCookie = request.cookies.get('staging-auth');
  if (authCookie?.value === 'authenticated') {
    if (accessPage) return NextResponse.redirect(new URL(returnTo, request.url), 303);
    return continueRequest(trustedHeaders);
  }
  const validUser = 'admin';
  const validPassword = 'internetop2025';
  const markAccess = response => {
    response.cookies.set('staging-auth', 'authenticated', {
      httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 60 * 60 * 24,
    });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
  if (accessPage && request.method === 'POST') {
    const form = await readStagingAccessForm(request);
    if (form && form.username === validUser && form.password === validPassword) {
      return markAccess(NextResponse.redirect(new URL(form.returnTo, request.url), 303));
    }
    return new NextResponse(stagingAccessHtml(form?.returnTo || returnTo, true), { status: form ? 200 : 403, headers: STAGING_ACCESS_HEADERS });
  }
  // Mantener acceso Basic explícito para clientes existentes, pero no lanzar un
  // desafío WWW-Authenticate que Chromium convierte en ERR_INVALID_AUTH_CREDENTIALS.
  const basicAuth = request.headers.get('authorization');
  const basicMatch = /^Basic[ \t]+([A-Za-z0-9+/=]+)$/i.exec(basicAuth || '');
  if (basicMatch) {
    try {
      const decoded = atob(basicMatch[1]);
      const separator = decoded.indexOf(':');
      if (separator >= 0 && decoded.slice(0, separator) === validUser && decoded.slice(separator + 1) === validPassword) {
        return markAccess(accessPage ? NextResponse.redirect(new URL(returnTo, request.url), 303) : continueRequest(trustedHeaders));
      }
    } catch { /* Credenciales mal formadas: mostrar acceso, nunca error de arranque. */ }
  }
  if (accessPage && (request.method === 'GET' || request.method === 'HEAD')) {
    return new NextResponse(request.method === 'HEAD' ? null : stagingAccessHtml(returnTo), { status: 200, headers: STAGING_ACCESS_HEADERS });
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    const destination = new URL(STAGING_ACCESS_PATH, request.url);
    destination.searchParams.set('next', returnTo);
    const response = NextResponse.redirect(destination, 307);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }
  return new NextResponse('Acceso restringido al entorno de staging.', { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
}

// Configurar qué rutas proteger
export const config = {
  matcher: [
    '/api/:path*',
    /*
     * Proteger todas las rutas excepto:
     * - api (routes)
     * - _next/static (archivos estáticos)
     * - _next/image (optimización de imágenes)
     * - favicon.ico (favicon)
     */
    '/((?!api|_next/static|_next/image|favicon.ico).*)',
  ],
};
