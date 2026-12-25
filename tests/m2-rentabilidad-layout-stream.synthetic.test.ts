import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { Writable } from 'node:stream';
import ts from 'typescript';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToPipeableStream } from 'react-dom/server';

/**
 * SYNTHETIC ONLY: full real admin layout + real server-only loading + ReactDOM.
 * Explicit IO/client-context seams, not HTTP, Next Flight, real latency, database,
 * authentication/ACL integration, RoleContext effects/hydration, or authentic QA.
 * No runtime proposal is imported and no Git command runs in this test or CI.
 */
// Fixed original body at base214ab481, from the owner's pre-APPLY base-runtime.json.
// This literal NEVER reads that external capture at test/CI runtime. Do not rebase it.
// Compare the complete function BODY, not a file hash, fingerprint, or token order.
const ORIGINAL_AUTHORIZED_BODY: string = "{\n  const start = performance.now()\n  const trace = (phase: string) => {\n    if (process.env.FINANCE_STAGING_SANDBOX === '1') console.info('conciliar-layout-timing', { phase, elapsedMs: Math.round(performance.now() - start) })\n  }\n  const session = await requireAuth('admin')\n  trace('session')\n  // requireAuth devuelve session.user efectivo: auth valida la actuación viva\n  // antes de construir la sesión. Nunca se consulta la ACL de impersonation.actorId.\n  const effectiveUserId = Number(session.user.id)\n  const livePrincipal = await resolveLiveAdminPrincipal(prisma, effectiveUserId)\n  if (!livePrincipal) redirect('/login')\n  const draxtonScope = await readDraxtonPageScope(prisma, effectiveUserId)\n  if (draxtonScope !== null && !draxtonScope.valid) return <main role=\"alert\">{DRAXTON_PAGE_DENIED}</main>\n  const draxtonRestricted = draxtonScope?.valid === true\n  const userRole = livePrincipal.rol\n  const userRoles = [...(livePrincipal.roles || [])]\n  const isViewingAsUser = Boolean(session.impersonation)\n  const viewingUser: AdminSidebarPreviewUser | null = isViewingAsUser ? {\n    id: livePrincipal.id,\n    nombre: session.user.name || '',\n    email: session.user.email || '',\n    rol: userRole,\n    roles: userRoles,\n  } : null\n  const isOwner = !isViewingAsUser && isArea4Owner(livePrincipal)\n  const payrollIdentity = !isViewingAsUser && !isOwner && userRole === 'GERENTE'\n    ? await prisma.usuarioAdmin.findUnique({ where: { id: effectiveUserId }, select: { id: true, activo: true, rol: true, email: true } }) : null\n  const payrollAllowed = isOwner || Boolean(payrollIdentity && area4CanManagePayroll(payrollIdentity, isViewingAsUser))\n  // Esta foto pertenece sólo a este render y al actor efectivo que requireAuth\n  // acaba de comprobar. No es autoridad para APIs ni se conserva entre requests.\n  const permissionSeed = !isOwner\n    ? readAdminPermissionsSsrWithFallback(prisma, effectiveUserId)\n    : Promise.resolve(null)\n  // Las lecturas posteriores a la autenticación son independientes y no mutan\n  // estado. La foto, si está disponible, reutiliza su propio conteo de lectura;\n  // ante un error se conserva exactamente el fallback histórico de count().\n  const [profileEnvironment, financeContext, conciliarContext, initialPermissions, canAccessAdmin, menuConfiguration, permissionsAdopted, surfacePermissions] = await Promise.all([\n    getFinanceEasyProfileRuntime(),\n    getFinanceEasyRuntimeContext(),\n    getConciliarRuntimeContext(),\n    permissionSeed,\n    canAccessAdminPanel({ ...session.user, role: userRole, roles: userRoles }, async usuarioId => {\n      const permissions = await permissionSeed\n      if (permissions !== null && usuarioId === effectiveUserId) return countReadableAdminPermissionSeeds(permissions)\n      return prisma.permisoUsuario.count({ where: { usuarioId, lectura: true, area: { activo: true, codigo: { startsWith: 'admin.' } } } })\n    }),\n    readArea4MenuConfiguration(prisma),\n    readLiveArea4Adoption(prisma, effectiveUserId),\n    isOwner ? Promise.resolve([]) : readArea4SurfacePermissionSeedWithFallback(prisma, effectiveUserId),\n  ])\n  const verifiedDraxtonPermissionSeed = draxtonPermissionSeedMatches(draxtonScope, effectiveUserId, initialPermissions, permissionsAdopted)\n  if (draxtonRestricted && !verifiedDraxtonPermissionSeed) return <main role=\"alert\" className=\"rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800\">\n    No se pudo verificar tu acceso. Vuelve a cargar la página.\n  </main>\n  trace('environment-and-access')\n  const easyOnly = !draxtonRestricted && profileEnvironment !== null && await isEasyOnlyFinanceUser(Number(session.user.id))\n  trace('profile')\n  if (!canAccessAdmin && !easyOnly) {\n    redirect('/empleado')\n  }\n\n  const financeEnvironment = financeContext?.runtime ?? null\n  const conciliarEnabled = conciliarContext !== null\n  const menuPresentation = resolveSidebarPresentation(financeEnvironment,\n    resolveArea4MenuPresentation(menuConfiguration, livePrincipal))\n  const initialSidebar = getSidebarInitialModel({\n    userRole,\n    userRoles,\n    easyOnly,\n    financeEnvironment,\n    conciliarEnabled,\n    initialPermissions,\n    isArea4Owner: isOwner,\n    isViewingAsUser,\n    viewingUser,\n    menuPresentation,\n    permissionsAdopted,\n    surfacePermissions,\n    payrollAllowed,\n    draxtonRestricted,\n  })\n  // El logo restringido sólo apunta a una hoja de este árbol ya autorizado.\n  const restrictedHomePath = draxtonRestricted ? sidebarAuthorizedHomeItems(initialSidebar?.navigation ?? [])[0]?.href : undefined\n  const initialMenu = initialSidebar ? (\n    <AdminSidebarMenu\n      navigation={initialSidebar.navigation}\n      user={session.user}\n      easyOnly={easyOnly}\n      financeEnvironment={financeEnvironment}\n      conciliarEnabled={conciliarEnabled}\n      restricted={draxtonRestricted}\n      homePath={restrictedHomePath}\n    />\n  ) : <AdminSidebarPlaceholder />\n  const stagingHomeEnabled = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'staging'\n  const panelReportsEnabled = process.env.VERCEL_ENV === 'preview'\n\n  return (\n    <SessionProvider session={session}>\n      <ActuationProvider>\n        <ImpersonationBanner />\n      <DraxtonPageScopeProvider restricted={draxtonRestricted}>\n      <RoleProvider\n        key={`effective-actor:${session.user.id}`}\n        userRole={userRole}\n        userRoles={userRoles}\n        userId={session.user.id ? parseInt(session.user.id as string) : undefined}\n        initialPermissions={initialPermissions ?? undefined}\n        initialPermissionsLoaded={initialPermissions !== null}\n        skipPermissionLoad={easyOnly}\n        isArea4Owner={isOwner}\n        permissionsAdopted={permissionsAdopted}\n        actingUser={viewingUser ?? undefined}\n        initialSurfacePermissions={surfacePermissions}\n        initialActingSeedVerified={verifiedDraxtonPermissionSeed && isViewingAsUser}\n      >\n        <SidebarProvider>\n          <div data-admin-shell className=\"min-h-screen overflow-x-hidden bg-gray-50 text-gray-900\">\n            <a href=\"#io-admin-content\" className=\"io-admin-skip-link\">Ir al contenido</a>\n            <AdminSidebar\n              user={session.user}\n              easyOnly={easyOnly}\n              financeEnvironment={financeEnvironment}\n              conciliarEnabled={conciliarEnabled}\n              crmImportacionesCerradas={importacionesCrmCerradas()}\n              initialMenu={initialMenu}\n              initialMenuMode={initialSidebar?.mode ?? 'unavailable'}\n              initialPermissionSignature={initialSidebar?.permissionSignature}\n              menuPresentation={menuPresentation}\n              payrollAllowed={payrollAllowed}\n            />\n            <div className=\"min-w-0 lg:pl-64\">\n              <AdminHeader />\n              <main id=\"io-admin-content\" tabIndex={-1} className=\"min-w-0 px-3 py-4 sm:p-6 lg:p-8\">\n                <AdminMobileContent>\n                {easyOnly ? (panelReportsEnabled ? <PanelReports printedBy={session.user.name || 'Usuario'} payrollAllowed={payrollAllowed}>{children}</PanelReports> : children) : <ProtectedRoute stagingHomeEnabled={stagingHomeEnabled}\n                  stagingHomeItems={stagingHomeEnabled ? stagingHomeItems(initialSidebar?.navigation ?? []) : undefined}\n                  stagingHomeName={stagingHomeEnabled ? session.user.name ?? 'Usuario' : undefined}>\n                  {!draxtonRestricted && process.env.FINANCE_STAGING_SANDBOX === '1' && <PendingTicketsNotice />}\n                  {isOwner && m16Staging() && <div className=\"mb-4 flex justify-end\"><Link prefetch={false} href=\"/admin/preguntale-al-panel\" className=\"inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600\">Pregúntale al panel</Link></div>}\n                  {panelReportsEnabled ? <PanelReports printedBy={session.user.name || 'Usuario'} payrollAllowed={payrollAllowed}>{children}</PanelReports> : children}\n                </ProtectedRoute>}\n                </AdminMobileContent>\n              </main>\n            </div>\n          </div>\n        </SidebarProvider>\n      </RoleProvider>\n      </DraxtonPageScopeProvider>\n      </ActuationProvider>\n    </SessionProvider>\n  )\n}";

const readSource = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const layoutSource = () => readSource('app/admin/layout.tsx');
const HEADER = 'x-io-admin-render-surface';
const HINT = 'rentabilidad-loading';
const USER_ID = 7001;
const NAME = 'SYNTHETIC_IDENTITY_7001';
const EMAIL = 'synthetic-7001@example.invalid';
const DATA = 'SYNTHETIC_BUSINESS_DATA_987654';
const GRANT = { codigo: 'admin.rentabilidad', lectura: true, escritura: false, confirmar: false, exportar: false };
const OPTIONS = { timeout: 8_000, concurrency: false };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
type Gate = ReturnType<typeof deferred>;

/** ReactDOM is not RSC. Adapt only async invocation to one promise/result per
 * element props. JSX/ReactDOM stay real, errors rethrow, no Suspense is created. */
function asyncAdapter() {
  const wrappers = new WeakMap<Function, React.ComponentType<any>>();
  function adapt(type: any): any {
    if (typeof type !== 'function' || type.constructor.name !== 'AsyncFunction') return type;
    const existing = wrappers.get(type);
    if (existing) return existing;
    type Record = { status: 'pending' | 'ready' | 'error'; promise: Promise<void>; value?: any; error?: unknown };
    const records = new WeakMap<object, Record>();
    function AsyncInvocation(props: any) {
      let record = records.get(props);
      if (!record) {
        const pending: Record = { status: 'pending', promise: Promise.resolve() };
        records.set(props, pending);
        pending.promise = Promise.resolve(type(props)).then(value => {
          pending.status = 'ready'; pending.value = value;
        }, error => { pending.status = 'error'; pending.error = error; });
        record = pending;
      }
      if (record.status === 'pending') throw record.promise;
      if (record.status === 'error') throw record.error;
      return record.value;
    }
    wrappers.set(type, AsyncInvocation);
    return AsyncInvocation;
  }
  return { adapt, runtime: {
    ...jsxRuntime,
    jsx: (type: any, props: any, key?: any) => jsxRuntime.jsx(adapt(type), props, key),
    jsxs: (type: any, props: any, key?: any) => jsxRuntime.jsxs(adapt(type), props, key),
  } };
}

function harness(source = layoutSource()) {
  const adapter = asyncAdapter();
  const calls: string[] = [], imports: string[] = [], roleProps: any[] = [];
  const gates = new Map<string, Gate>(), failures = new Map<string, Error>();
  const env: Record<string, string | undefined> = {
    VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '0',
  };
  const state = {
    hint: HINT as string | null, acting: false,
    principal: { id: USER_ID, activo: true, rol: 'GERENTE', roles: [] as string[] } as any,
    scope: null as any, permissions: [{ ...GRANT }] as any[] | null,
    adopted: true, adminAllowed: true, easyOnly: false,
    profileEnvironment: { synthetic: true } as object | null,
    rolePending: false, snapshotPending: false, roleError: '', routeAllowed: true,
    childGate: undefined as Gate | undefined,
  };
  async function io<T>(name: string, value: () => T | Promise<T>): Promise<T> {
    calls.push(name);
    const gate = gates.get(name);
    if (gate) await gate.promise;
    const failure = failures.get(name);
    if (failure) throw failure;
    return value();
  }
  function effective(database: any, id: number) {
    assert.strictEqual(database, databaseStub);
    assert.equal(id, USER_ID, 'only the freshly authenticated effective user is read');
  }
  const databaseStub = {
    usuarioAdmin: { findUnique: (args: any) => {
      assert.equal(args.where.id, USER_ID);
      assert.deepEqual(Object.keys(args.select).sort(), ['activo', 'email', 'id', 'rol']);
      return io('payroll', () => ({ id: USER_ID, activo: true, rol: 'GERENTE', email: EMAIL }));
    } },
    permisoUsuario: { count: (args: any) => {
      assert.equal(args.where.usuarioId, USER_ID);
      assert.equal(args.where.lectura, true);
      assert.equal(args.where.area.activo, true);
      assert.equal(args.where.area.codigo.startsWith, 'admin.');
      return io('legacyCount', () => 0);
    } },
  };
  const RoleState = React.createContext<any>(undefined), ScopeState = React.createContext(false);
  const passthrough = ({ children }: any) => children ?? null;
  const defaultModule = (component: any) => ({ __esModule: true, default: component });
  // Deliberate context seam: real ProtectedRoute consumes it. This does not test
  // real RoleProvider's fetch, effects, parser or hydration.
  function RoleProvider(props: any) {
    calls.push('RoleProvider'); roleProps.push(props);
    const value = {
      hasAccess: () => state.routeAllowed, hasAreaAccess: () => state.routeAllowed,
      hasSurfaceAccess: () => state.routeAllowed,
      isArea4Owner: false, isViewingAs: state.acting,
      permisosLoaded: props.initialPermissionsLoaded === true && !state.rolePending,
      permisosError: state.roleError, permissionsSnapshotPending: state.snapshotPending,
    };
    return React.createElement(RoleState.Provider, { value }, props.children);
  }
  const roleSeam = { RoleProvider, useRole: () => {
    const value = React.useContext(RoleState);
    assert.ok(value, 'ProtectedRoute must remain under RoleProvider'); return value;
  } };
  const scopeSeam = {
    DraxtonPageScopeProvider: ({ restricted, children }: any) => React.createElement(ScopeState.Provider, { value: restricted }, children),
    useDraxtonPageScope: () => React.useContext(ScopeState),
  };
  const policySeam = { isArea4Owner: () => false, isArea4OwnerOnlyArea: () => false };
  const draxtonContractSeam = {
    draxtonPageAllows: (path: string) => path === '/admin/rentabilidad',
    DRAXTON_PAGE_DENIED: 'SYNTHETIC_DRAXTON_DENIED',
  };
  const modules = new Map<string, any>();
  type Dependencies = Record<string, () => any>;
  function load(file: string, dependencies: Dependencies, override?: string) {
    if (modules.has(file)) return modules.get(file);
    const module = { exports: {} as any };
    const code = ts.transpileModule(override ?? readSource(file), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const forbidden = () => assert.fail('UNEXPECTED_IO: network/timers forbidden inside VM');
    vm.runInNewContext(code, {
      module, exports: module.exports,
      require(name: string) {
        imports.push(`${file} -> ${name}`);
        assert.ok(Object.hasOwn(dependencies, name), `UNEXPECTED_IMPORT:${file}:${name}`);
        return dependencies[name]();
      },
      process: { env }, performance: { now: () => 0 },
      console: { info() {}, warn: forbidden, error: forbidden, log: forbidden },
      fetch: forbidden, setTimeout: forbidden, setInterval: forbidden, setImmediate: forbidden,
    }, {
      filename: fileURLToPath(new URL(`../${file}`, import.meta.url)), timeout: 1_000,
      contextCodeGeneration: { strings: false, wasm: false },
    });
    modules.set(file, module.exports);
    return module.exports;
  }
  const loading = () => load('app/admin/rentabilidad/loading.tsx', {
    'react/jsx-runtime': () => adapter.runtime,
  });
  const surface = () => load('lib/admin-render-surface.ts', {});
  const protectedRoute = () => load('components/admin/ProtectedRoute.tsx', {
    'react/jsx-runtime': () => adapter.runtime,
    'next/navigation': () => ({ usePathname: () => '/admin/rentabilidad' }),
    './RoleContext': () => roleSeam, './DraxtonPageScope': () => scopeSeam,
    '@/lib/area4/policy': () => policySeam,
    '@/lib/area4/draxton-page-contract': () => draxtonContractSeam,
    '@/lib/area4/section-registry': () => ({
      area4RegisteredSurfaceArea: () => 'admin.rentabilidad',
      area4RegisteredSurface: () => ({ baseline: false, section: { key: 'rentabilidad', areaCode: 'admin.rentabilidad' } }),
    }),
  });
  const navigationSeam = {
    filterAuthorizedSidebarNavigation: (_environment: any, allowed: any, _conciliar: any, _presentation: any, hrefAllowed: any) => {
      const leaf = { name: 'SYNTHETIC_AUTHORIZED_LINK', href: '/admin/rentabilidad' };
      return allowed('rentabilidad') && hrefAllowed(leaf.href) ? [leaf] : [];
    },
    filterDraxtonSidebarNavigation: (items: any) => items,
    sidebarAuthorizedHomeItems: (items: any) => items,
    getEasyOnlySidebarNavigation: () => [], resolveSidebarPresentation: () => 'historico',
  };
  const layout = load('app/admin/layout.tsx', {
    react: () => React, 'react/jsx-runtime': () => adapter.runtime,
    'next/headers': () => ({ headers: () => io('headers', () => ({ get: (name: string) => {
      assert.equal(name, HEADER); return state.hint;
    } })) }),
    '@/lib/admin-render-surface': surface, './rentabilidad/loading': loading,
    '../../lib/middleware/auth': () => ({ requireAuth: (area: string) => {
      assert.equal(area, 'admin');
      return io('auth', () => ({
        user: { id: String(USER_ID), name: NAME, email: EMAIL, role: state.principal?.rol ?? 'GERENTE', roles: [], userType: 'admin' },
        ...(state.acting ? { impersonation: { actorId: 9999, sessionId: 'synthetic-acting' } } : {}),
      }));
    } }),
    'next/navigation': () => ({ redirect: (path: string) => { throw new Error(`SYNTHETIC_REDIRECT:${path}`); } }),
    '../../lib/prisma': () => ({ __esModule: true, default: databaseStub }),
    '../../lib/admin-panel-access': () => ({ canAccessAdminPanel: (user: any, count: (id: number) => Promise<number>) => {
      assert.equal(Number(user.id), USER_ID); assert.equal(user.role, state.principal?.rol);
      return io('canAccessAdmin', async () => { await count(USER_ID); return state.adminAllowed; });
    } }),
    '../../lib/admin-permissions-ssr-contract': () => ({ countReadableAdminPermissionSeeds: (rows: any[]) => {
      calls.push('permissionCount'); return rows.filter(row => row.lectura).length;
    } }),
    '../../lib/admin-permissions-ssr': () => ({ readAdminPermissionsSsrWithFallback: (db: any, id: number) => {
      effective(db, id); return io('permissions', () => state.permissions);
    } }),
    '@/lib/area4/live-admin': () => ({
      resolveLiveAdminPrincipal: (db: any, id: number) => { effective(db, id); return io('principal', () => state.principal); },
      readLiveArea4Adoption: (db: any, id: number) => { effective(db, id); return io('adoption', () => state.adopted); },
    }),
    '@/lib/area4/draxton-page-server': () => ({ readDraxtonPageScope: (db: any, id: number) => {
      effective(db, id); return io('scope', () => state.scope);
    } }),
    '@/lib/area4/draxton-page-contract': () => draxtonContractSeam,
    '@/lib/area4/policy': () => policySeam,
    '@/lib/area4/payroll-access': () => ({ area4CanManagePayroll: () => false, area4PayrollSurface: () => null }),
    '@/lib/area4/surface-access': () => ({ readArea4SurfacePermissionSeedWithFallback: (db: any, id: number) => {
      effective(db, id); return io('surfaces', () => []);
    } }),
    '@/lib/area4/surface-access-contract': () => ({ area4SurfacePermissionSignature: () => 'synthetic-surface-seed', area4SurfaceSeedAllows: () => state.routeAllowed }),
    '@/lib/area4/menu-presentation': () => ({
      readArea4MenuConfiguration: (db: any) => { assert.strictEqual(db, databaseStub); return io('menu', () => null); },
      resolveArea4MenuPresentation: () => 'historico',
    }),
    '@/lib/finanzas/prototype-staging': () => ({
      getFinanceEasyProfileRuntime: () => io('profileEnvironment', () => state.profileEnvironment),
      getFinanceEasyRuntimeContext: () => io('financeContext', () => ({ runtime: 'staging' })),
    }),
    '@/lib/finanzas/conciliar-runtime': () => ({ getConciliarRuntimeContext: () => io('conciliarContext', () => null) }),
    '@/lib/finanzas/easy-access-profile': () => ({ isEasyOnlyFinanceUser: (id: number) => {
      assert.equal(id, USER_ID); return io('easyProfile', () => state.easyOnly);
    } }),
    '@/components/admin/sidebar-access-evaluator': () => ({ hasAccess: () => state.routeAllowed, permissionSignature: () => 'synthetic-permission-seed' }),
    '@/components/admin/sidebar-navigation': () => navigationSeam,
    '../../components/admin/AdminSidebar': () => defaultModule(({ user, initialMenu }: any) => {
      calls.push('AdminSidebar');
      return React.createElement('aside', { 'data-synthetic-sidebar': true }, user.name, user.email, initialMenu);
    }),
    '@/components/admin/server/AdminSidebarMenu': () => defaultModule(({ navigation }: any) => React.createElement('nav', null,
      ...navigation.map((leaf: any) => React.createElement('a', { key: leaf.href, href: leaf.href }, leaf.name)))),
    '@/components/admin/presentation/AdminSidebarPlaceholder': () => ({ AdminSidebarPlaceholder: () => React.createElement('aside', null, 'SYNTHETIC_MENU_UNAVAILABLE') }),
    '../../components/admin/AdminSidebarContext': () => ({ SidebarProvider: passthrough }),
    '../../components/admin/AdminHeader': () => defaultModule(() => React.createElement('header', null, 'SYNTHETIC_AUTHORIZED_HEADER')),
    '../../components/SessionProvider': () => defaultModule(passthrough),
    '../../components/admin/RoleContext': () => roleSeam,
    '../../components/admin/ProtectedRoute': protectedRoute,
    '@/components/admin/DraxtonPageScope': () => scopeSeam,
    '@/components/impersonation/ActuationProvider': () => ({ ActuationProvider: passthrough }),
    '@/components/impersonation/ImpersonationBanner': () => defaultModule(() => null),
    '../../components/finanzas/PendingTicketsNotice': () => defaultModule(() => React.createElement('div', null, 'SYNTHETIC_TICKETS')),
    '@/lib/area1-puertas-produccion': () => ({ importacionesCrmCerradas: () => true }),
    '@/components/admin/mobile/AdminMobileContent': () => defaultModule(passthrough),
    '@/components/admin/mobile/admin-shell-mobile.css': () => ({}),
    '@/components/admin/mobile/admin-content-mobile.css': () => ({}),
    '@/components/admin/m11/PanelReports': () => defaultModule(passthrough),
    'next/link': () => defaultModule(({ children, href }: any) => React.createElement('a', { href }, children)),
    '@/lib/m16/core': () => ({ m16Staging: () => false }),
  }, source);
  return { Layout: layout.default, state, calls, imports, roleProps, gates, failures, env, adapter, surface };
}

type Harness = ReturnType<typeof harness>;
function hold(h: Harness, name: string) { const gate = deferred(); h.gates.set(name, gate); return gate; }
// Fixed event-loop turns to drain scheduled work, never an elapsed-time claim.
async function drain() { for (let turn = 0; turn < 12; turn++) await new Promise<void>(r => setImmediate(r)); }
function stream(t: TestContext, h: Harness) {
  const events: string[] = [], errors: unknown[] = [], chunks: Buffer[] = [];
  let shellReady = false, allReady = false, finished = false, childStarts = 0, childReady = 0;
  const output = new Writable({ write(chunk, _encoding, callback) {
    chunks.push(Buffer.from(chunk)); events.push('bytes'); callback();
  } });
  output.on('finish', () => { finished = true; events.push('finish'); });
  output.on('error', error => { errors.push(error); events.push('output-error'); });
  async function Child() {
    childStarts++; events.push('child-start');
    if (h.state.childGate) await h.state.childGate.promise;
    childReady++; events.push('child-ready');
    return React.createElement('article', { 'data-synthetic-business': true }, DATA);
  }
  const child = React.createElement(h.adapter.adapt(Child));
  // ReactDOM 19 needs a document preamble, otherwise discovery below a pending
  // boundary can withhold all bytes. This inert host frame is NOT app/layout,
  // adds no data or Suspense, and is identical in no-boundary sensitivity tests.
  const admin = React.createElement(h.adapter.adapt(h.Layout), { children: child });
  const root = React.createElement('html', null,
    React.createElement('head'), React.createElement('body', null, admin));
  const renderer = renderToPipeableStream(root, {
    onShellReady() { shellReady = true; events.push('shell'); renderer.pipe(output); },
    onAllReady() { allReady = true; events.push('all-ready'); },
    onError(error) { errors.push(error); events.push('render-error'); },
    onShellError() { finished = true; events.push('shell-error'); },
  });
  t.after(() => { if (!finished) renderer.abort(new Error('SYNTHETIC_TEST_CLEANUP')); output.destroy(); });
  return {
    events, errors,
    get html() { return Buffer.concat(chunks).toString('utf8'); },
    get bytes() { return chunks.reduce((sum, chunk) => sum + chunk.length, 0); },
    get shellReady() { return shellReady; }, get allReady() { return allReady; },
    get finished() { return finished; }, get childStarts() { return childStarts; }, get childReady() { return childReady; },
    // Completed transport/all-ready callback is NOT authorized business success.
    get authorized() { return finished && errors.length === 0 && childReady === 1 && this.html.includes(DATA); },
  };
}

type Stream = ReturnType<typeof stream>;
function assertNeutral(s: Stream) {
  assert.ok(s.bytes > 0, 'actual stream bytes, not merely a fallback element');
  assert.match(s.html, /<h1(?:\s[^>]*)?>Rentabilidad<\/h1>/);
  assert.match(s.html, /role="status"/); assert.match(s.html, /aria-busy="true"/); assert.match(s.html, /Cargando/);
  assert.doesNotMatch(s.html, /SYNTHETIC_|example\.invalid|987654|data-admin-shell|io-admin-content|(?:href|action|formAction)=|<(?:a|button|form|input|select|textarea|nav)\b|€/);
  assert.equal(s.childStarts, 0); assert.equal(s.childReady, 0); assert.equal(s.errors.length, 0);
  assert.equal(s.allReady, false); assert.equal(s.finished, false); assert.equal(s.authorized, false);
}
function assertNoChild(s: Stream) {
  assert.equal(s.childStarts, 0); assert.equal(s.childReady, 0);
  assert.doesNotMatch(s.html, /SYNTHETIC_BUSINESS_DATA_|data-synthetic-business/);
  assert.equal(s.authorized, false);
}
function assertSuccess(s: Stream) {
  assert.equal(s.errors.length, 0); assert.equal(s.finished, true); assert.equal(s.allReady, true);
  assert.equal(s.childStarts, 1); assert.equal(s.childReady, 1);
  assert.match(s.html, /SYNTHETIC_BUSINESS_DATA_987654/); assert.equal(s.authorized, true);
}

test('AuthorizedAdminLayout keeps the COMPLETE fixed original AdminLayout body, including order and JSX', OPTIONS, () => {
  const source = layoutSource();
  const ast = ts.createSourceFile('layout.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const authorized = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === 'AuthorizedAdminLayout');
  assert.ok(authorized?.body, 'APPLY must supply the real AuthorizedAdminLayout');
  assert.equal(authorized.body.getText(ast), ORIGINAL_AUTHORIZED_BODY);
});

test('closed VM evaluates whole real layout and real server-only loading; no IO starts at import', OPTIONS, () => {
  const h = harness();
  assert.deepEqual(h.calls, []);
  for (const file of ['app/admin/layout.tsx', 'app/admin/rentabilidad/loading.tsx', 'components/admin/ProtectedRoute.tsx']) {
    assert.ok(h.imports.some(entry => entry.startsWith(`${file} -> `)), `real module loaded: ${file}`);
  }
  assert.ok(h.imports.some(entry => entry === 'app/admin/layout.tsx -> react'));
  assert.equal(h.surface().ADMIN_RENDER_SURFACE_HEADER, HEADER);
  assert.equal(h.surface().RENTABILIDAD_LOADING_SURFACE, HINT);
});

test('closed per-module dependency map rejects unexpected imports, without wildcard approval', OPTIONS, () => {
  assert.throws(() => harness(`${layoutSource()}\nimport '__UNEXPECTED_LAYOUT_DEP__';\n`), /UNEXPECTED_IMPORT:app\/admin\/layout\.tsx:__UNEXPECTED_LAYOUT_DEP__/);
});

test('closed VM refuses accidental network IO instead of delegating to host', OPTIONS, () => {
  assert.throws(() => harness(`${layoutSource()}\nfetch('https://must-not-run.invalid');\n`), /UNEXPECTED_IO/);
});

const PENDING_GATES = ['auth', 'principal', 'scope', 'payroll', 'permissions', 'profileEnvironment', 'financeContext', 'conciliarContext', 'canAccessAdmin', 'menu', 'adoption', 'surfaces', 'easyProfile'] as const;
for (const phase of PENDING_GATES) test(`Stage + exact hint: neutral real skeleton bytes while ${phase} remains pending`, OPTIONS, async t => {
  const h = harness(), gate = hold(h, phase), s = stream(t, h);
  await drain();
  assert.ok(h.calls.includes(phase), `pending gate actually reached: ${phase}`);
  assertNeutral(s);
  assert.ok(!h.calls.includes('RoleProvider'));
  assert.ok(!h.calls.includes('AdminSidebar'));
  const prefixes: Record<string, string[]> = {
    auth: ['headers', 'auth'], principal: ['headers', 'auth', 'principal'],
    scope: ['headers', 'auth', 'principal', 'scope'], payroll: ['headers', 'auth', 'principal', 'scope', 'payroll'],
  };
  if (prefixes[phase]) assert.deepEqual(h.calls, prefixes[phase]);
  if (phase !== 'easyProfile') assert.ok(!h.calls.includes('easyProfile'), 'easy profile cannot precede earlier gates');
  gate.resolve(); await drain();
  assertSuccess(s);
});

test('success preserves original gate invocation order, conditional payroll and providers before children', OPTIONS, async t => {
  const h = harness(), s = stream(t, h); await drain(); assertSuccess(s);
  assert.deepEqual(h.calls.filter(call => call !== 'RoleProvider' && call !== 'AdminSidebar'), [
    'headers', 'auth', 'principal', 'scope', 'payroll', 'permissions', 'profileEnvironment',
    'financeContext', 'conciliarContext', 'canAccessAdmin', 'menu', 'adoption', 'surfaces', 'permissionCount', 'easyProfile',
  ]);
  assert.equal(h.roleProps[0].userId, USER_ID);
  assert.equal(h.roleProps[0].initialPermissionsLoaded, true);
  assert.strictEqual(h.roleProps[0].initialPermissions, h.state.permissions);
  assert.ok(h.calls.indexOf('RoleProvider') > h.calls.indexOf('easyProfile'));
  assert.match(s.html, /data-admin-shell/); assert.match(s.html, /SYNTHETIC_IDENTITY_7001/);
});

for (const acting of [false, true]) test(`forged exact render hint cannot authorize auth rejection (acting=${acting})`, OPTIONS, async t => {
  const h = harness(), gate = hold(h, 'auth'); h.state.acting = acting;
  const error = new Error(acting ? 'SYNTHETIC_ACTING_DENIED' : 'SYNTHETIC_AUTH_DENIED');
  const s = stream(t, h); await drain(); assertNeutral(s);
  h.failures.set('auth', error); gate.resolve(); await drain();
  assertNoChild(s);
  assert.ok(s.errors.includes(error), 'original denial must reach real ReactDOM onError');
  assert.ok(s.events.indexOf('bytes') < s.events.indexOf('render-error'), 'error observed AFTER actual fallback flush');
  assert.deepEqual(h.calls, ['headers', 'auth']);
  assert.doesNotMatch(s.html, /SYNTHETIC_IDENTITY_7001|synthetic-7001@example\.invalid|data-admin-shell/);
});

test('missing live principal redirects before scope, payroll, ACL or children', OPTIONS, async t => {
  const h = harness(); h.state.principal = null;
  const s = stream(t, h); await drain(); assertNoChild(s);
  assert.ok(s.errors.some(error => String(error).includes('SYNTHETIC_REDIRECT:/login')));
  assert.deepEqual(h.calls, ['headers', 'auth', 'principal']);
});

test('Draxton gate denial is terminal alert, not authorized children or later readers', OPTIONS, async t => {
  const h = harness(); h.state.scope = { valid: false };
  const s = stream(t, h); await drain(); assertNoChild(s);
  assert.equal(s.errors.length, 0); assert.equal(s.finished, true);
  assert.match(s.html, /role="alert"/); assert.match(s.html, /SYNTHETIC_DRAXTON_DENIED/);
  assert.deepEqual(h.calls, ['headers', 'auth', 'principal', 'scope']);
  assert.doesNotMatch(s.html, /data-admin-shell|SYNTHETIC_IDENTITY_7001/);
});

for (const failure of ['permissions', 'surfaces', 'adoption']) test(`ACL IO failure at ${failure} does not reach providers/children`, OPTIONS, async t => {
  const h = harness(), gate = hold(h, failure), error = new Error(`SYNTHETIC_ACL_FAILURE:${failure}`);
  const s = stream(t, h); await drain(); assertNeutral(s);
  h.failures.set(failure, error); gate.resolve(); await drain(); assertNoChild(s);
  assert.ok(s.errors.includes(error));
  assert.ok(!h.calls.includes('RoleProvider')); assert.ok(!h.calls.includes('easyProfile'));
});

for (const seedCase of ['null', 'different-user', 'mismatch', 'not-adopted']) test(`restricted Draxton rejects unverifiable ACL seed: ${seedCase}`, OPTIONS, async t => {
  const h = harness(); h.state.acting = true;
  h.state.scope = { valid: true, userId: USER_ID, grants: [{ ...GRANT }] };
  if (seedCase === 'null') h.state.permissions = null;
  if (seedCase === 'different-user') h.state.scope.userId = USER_ID + 1;
  if (seedCase === 'mismatch') h.state.permissions = [{ ...GRANT, lectura: false }];
  if (seedCase === 'not-adopted') h.state.adopted = false;
  const s = stream(t, h); await drain(); assertNoChild(s);
  assert.match(s.html, /No se pudo verificar tu acceso/); assert.match(s.html, /role="alert"/);
  assert.ok(!h.calls.includes('RoleProvider')); assert.ok(!h.calls.includes('easyProfile'));
  assert.ok(!h.calls.includes('payroll'), 'acting must retain original payroll bypass');
});

test('matching acting Draxton seed reaches original providers with effective identity, never actor authority', OPTIONS, async t => {
  const h = harness(); h.state.acting = true;
  h.state.scope = { valid: true, userId: USER_ID, grants: [{ ...GRANT }] };
  const s = stream(t, h); await drain(); assertSuccess(s);
  assert.ok(!h.calls.includes('payroll')); assert.ok(!h.calls.includes('easyProfile'));
  assert.equal(h.roleProps[0].userId, USER_ID);
  assert.equal(h.roleProps[0].actingUser.id, USER_ID);
  assert.equal(h.roleProps[0].initialActingSeedVerified, true);
});

test('canAccessAdmin denial still runs original easy-profile check then redirects without children', OPTIONS, async t => {
  const h = harness(); h.state.adminAllowed = false;
  const s = stream(t, h); await drain(); assertNoChild(s);
  assert.ok(h.calls.includes('easyProfile'));
  assert.ok(!h.calls.includes('RoleProvider'));
  assert.ok(s.errors.some(error => String(error).includes('SYNTHETIC_REDIRECT:/empleado')));
});

test('error after real flush remains observed failure, never completed-data or fake success', OPTIONS, async t => {
  const h = harness(), gate = hold(h, 'financeContext'), error = new Error('SYNTHETIC_FINANCE_CONTEXT_FAILURE');
  const s = stream(t, h); await drain(); assertNeutral(s);
  const flushedBytes = s.bytes;
  h.failures.set('financeContext', error); gate.resolve(); await drain();
  assertNoChild(s); assert.ok(s.errors.includes(error)); assert.ok(s.bytes >= flushedBytes);
  assert.ok(s.events.indexOf('bytes') < s.events.indexOf('render-error'));
  assert.ok(!h.calls.includes('easyProfile')); assert.ok(!h.calls.includes('RoleProvider'));
  // onAllReady/finish MAY fire on a failed boundary: neither is business success.
  assert.equal(s.authorized, false);
});

const NON_EARLY: Array<{ label: string; env?: Record<string, string | undefined>; hint?: string | null }> = [
  { label: 'no Stage environment', env: { VERCEL_ENV: undefined, VERCEL_GIT_COMMIT_REF: undefined } },
  { label: 'Production', env: { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' } },
  { label: 'development', env: { VERCEL_ENV: 'development' } },
  { label: 'another preview ref', env: { VERCEL_GIT_COMMIT_REF: 'another-preview' } },
  { label: 'missing hint', hint: null }, { label: 'other hint', hint: 'default' },
  { label: 'conciliar hint', hint: 'conciliar-ready' },
  { label: 'hint prefix is not exact', hint: `${HINT}-forged-suffix` },
];
for (const fixture of NON_EARLY) test(`${fixture.label}: no early boundary/bytes while auth is pending`, OPTIONS, async t => {
  const h = harness(); Object.assign(h.env, fixture.env);
  if (Object.hasOwn(fixture, 'hint')) h.state.hint = fixture.hint!;
  const gate = hold(h, 'auth'), s = stream(t, h); await drain();
  assert.equal(s.bytes, 0); assert.equal(s.shellReady, false); assert.equal(s.allReady, false); assertNoChild(s);
  const isStage = h.env.VERCEL_ENV === 'preview' && h.env.VERCEL_GIT_COMMIT_REF === 'staging';
  assert.deepEqual(h.calls, isStage ? ['headers', 'auth'] : ['auth']);
  gate.resolve(); await drain(); assertSuccess(s);
  assert.doesNotMatch(s.html, /aria-busy="true"|Cargando el resumen|<!--\/?\$/);
});

test('sensitivity: remove ONLY real layout boundary; pending auth no longer emits skeleton', OPTIONS, async t => {
  const source = layoutSource();
  const boundary = 'return <Suspense fallback={<LoadingRentabilidad />}><AuthorizedAdminLayout>{children}</AuthorizedAdminLayout></Suspense>';
  assert.equal(source.split(boundary).length, 2, 'control mutation must remove exactly the real production boundary');
  const withoutBoundary = source.replace(boundary, 'return AuthorizedAdminLayout({ children })');
  const h = harness(withoutBoundary), gate = hold(h, 'auth'), s = stream(t, h); await drain();
  assert.equal(s.bytes, 0); assert.equal(s.shellReady, false); assertNoChild(s);
  assert.deepEqual(h.calls, ['headers', 'auth']);
  gate.resolve(); await drain(); assertSuccess(s);
  assert.doesNotMatch(s.html, /aria-busy="true"|Cargando el resumen|<!--\/?\$/);
});

test('pending async child is not success even after all layout gates settle', OPTIONS, async t => {
  const h = harness(); h.state.childGate = deferred();
  const s = stream(t, h); await drain();
  assert.ok(h.calls.includes('RoleProvider')); assert.ok(h.calls.includes('easyProfile'));
  assert.equal(s.childStarts, 1); assert.equal(s.childReady, 0);
  assert.equal(s.allReady, false); assert.equal(s.finished, false); assert.equal(s.authorized, false);
  assert.match(s.html, /aria-busy="true"/); assert.doesNotMatch(s.html, /SYNTHETIC_BUSINESS_DATA_|data-synthetic-business/);
  h.state.childGate.resolve(); await drain(); assertSuccess(s);
});

for (const context of ['pending', 'snapshot-pending', 'unavailable-seed', 'terminal-error', 'route-denied']) test(`real ProtectedRoute consumes ${context} role-context seam without child or fake success`, OPTIONS, async t => {
  const h = harness();
  if (context === 'pending') h.state.rolePending = true;
  if (context === 'snapshot-pending') h.state.snapshotPending = true;
  if (context === 'unavailable-seed') h.state.permissions = null;
  if (context === 'terminal-error') h.state.roleError = 'SYNTHETIC_ROLE_ACL_FAILURE';
  if (context === 'route-denied') h.state.routeAllowed = false;
  const s = stream(t, h); await drain();
  assert.ok(h.calls.includes('RoleProvider')); assertNoChild(s);
  assert.equal(s.errors.length, 0); assert.equal(s.finished, true); assert.equal(s.allReady, true);
  if (['pending', 'snapshot-pending', 'unavailable-seed'].includes(context)) assert.match(s.html, /animate-spin/);
  if (context === 'terminal-error') assert.match(s.html, /SYNTHETIC_ROLE_ACL_FAILURE/);
  if (context === 'route-denied') assert.match(s.html, /Acceso denegado/);
});

test('new requests on same loaded module reread every authority gate; later denial cannot reuse successful render', OPTIONS, async t => {
  const h = harness(), first = stream(t, h); await drain(); assertSuccess(first);
  const gate = hold(h, 'scope'), second = stream(t, h); await drain(); assertNeutral(second);
  for (const phase of ['headers', 'auth', 'principal', 'scope']) assert.equal(h.calls.filter(call => call === phase).length, 2);
  assert.equal(h.calls.filter(call => call === 'permissions').length, 1);
  h.state.scope = { valid: false }; gate.resolve(); await drain(); assertNoChild(second);
  assert.match(second.html, /SYNTHETIC_DRAXTON_DENIED/);
  h.gates.delete('scope'); h.state.scope = null;
  const third = stream(t, h); await drain(); assertSuccess(third);
  for (const phase of PENDING_GATES) {
    const expected = ['auth', 'principal', 'scope'].includes(phase) ? 3 : 2;
    assert.equal(h.calls.filter(call => call === phase).length, expected, `fresh ${phase}`);
  }
  const denial = new Error('SYNTHETIC_AUTH_REVOKED_ON_NEW_REQUEST'); h.failures.set('auth', denial);
  const fourth = stream(t, h); await drain(); assertNoChild(fourth);
  assert.ok(fourth.errors.includes(denial));
  assert.equal(h.calls.filter(call => call === 'auth').length, 4);
  assert.equal(h.calls.filter(call => call === 'principal').length, 3);
  assert.equal(h.calls.filter(call => call === 'permissions').length, 2);
});
