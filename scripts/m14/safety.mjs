import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, dirname } from 'node:path';

export const STAGING_ORIGIN = 'https://staging.internetoperadores.com';
export const PROFILE_KEYS = ['superadmin', 'tecnico-jesus', 'tecnico-alejandro', 'contabilidad', 'actuando-tecnico'];
export const DENIAL_TEXT = /No tienes acceso|No tienes permiso|Acceso denegado|No autorizado|Sin permiso/i;

export function stagingOrigin(value = STAGING_ORIGIN) {
  let url;
  try { url = new URL(value); } catch { throw Error('M14_DESTINO_INVALIDO'); }
  if (url.origin !== STAGING_ORIGIN || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw Error('M14_SOLO_STAGING');
  }
  return url.origin;
}

/** No redirects, authentication callbacks, exports, syncs or GET commands. */
export function networkDecision(urlText, method, origin = STAGING_ORIGIN) {
  let url;
  try { url = new URL(urlText); } catch { return 'blocked'; }
  if (url.origin !== stagingOrigin(origin) || url.username || url.password) return 'blocked';
  if (!['GET', 'HEAD'].includes(method)) return 'mutation';
  if (/(?:^|\/)(?:cron|sync|sincronizar|importar|import|exportar|export|download|descargar)(?:\/|$)/i.test(url.pathname)
    || url.pathname.startsWith('/api/auth/') && url.pathname !== '/api/auth/session'
    || url.pathname.startsWith('/api/impersonation/') && !['/api/impersonation/status', '/api/impersonation/capabilities'].includes(url.pathname)
    || url.pathname.startsWith('/api/admin/impersonation/')) return 'blocked';
  if (!['/login', '/acceso-staging', '/admin', '/empleado', '/api', '/_next', '/images', '/fonts', '/favicon.ico'].some(p => url.pathname === p || url.pathname.startsWith(`${p}/`)) && !/\.(?:svg|png|jpg|webp|ico|woff2?)$/.test(url.pathname)) return 'blocked';
  return 'allow';
}

function privateFile(file, root) {
  if (!isAbsolute(file)) throw Error('M14_PERFIL_RUTA_ABSOLUTA');
  const path = resolve(file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o777) !== 0o600 || stat.size > 1024 * 1024
      || realpathSync(path) !== path || path === root || path.startsWith(`${root}/`)) throw Error('M14_PERFIL_PRIVADO_FUERA_REPO');
  return path;
}

/** Caller supplies this explicitly; no discovery of secrets, no login, no users created. */
export function loadProfile(file, root) {
  if (!file) throw Error('M14_BLOQUEADO_FALTAN_SESIONES_SINTETICAS');
  const path = privateFile(file, root);
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (data.schema !== 'io.m14.synthetic-stage.v1' || data.origin !== STAGING_ORIGIN || data.syntheticDataOnly !== true || data.noExternalIntegrations !== true) throw Error('M14_PERFIL_NO_SINTETICO');
  if (!Array.isArray(data.roles) || data.roles.length !== PROFILE_KEYS.length || new Set(data.roles.map(r => r.key)).size !== PROFILE_KEYS.length) throw Error('M14_PERFILES_INCOMPLETOS');
  for (const key of PROFILE_KEYS) {
    const role = data.roles.find(r => r.key === key);
    if (!role || !/^m14-[a-z0-9-]+@example\.invalid$/.test(role.email) || !/^[1-9]\d{0,8}$/.test(String(role.userId)) || !['SUPER_ADMIN', 'CONTABILIDAD', 'VISOR'].includes(role.role)) throw Error('M14_IDENTIDAD_NO_SINTETICA');
    if (key === 'superadmin' && (role.role !== 'SUPER_ADMIN' || role.acting === true) || key === 'contabilidad' && role.role !== 'CONTABILIDAD'
        || key.startsWith('tecnico-') && (role.role !== 'VISOR' || role.acting === true)
        || key === 'actuando-tecnico' && (role.role !== 'VISOR' || role.acting !== true)) throw Error('M14_ROL_NO_COINCIDE');
    if (!/^m14-[a-z0-9-]{4,80}$/.test(role.ownPayrollMarker || '') || !/^m14-[a-z0-9-]{4,80}$/.test(role.foreignPayrollMarker || '') || role.ownPayrollMarker === role.foreignPayrollMarker) throw Error('M14_NOMINAS_SINTETICAS_REQUERIDAS');
    if (!Array.isArray(role.deniedApiPaths) || role.deniedApiPaths.some(p => !/^\/api\/(?:admin|empleado)\/[a-zA-Z0-9/_.?-]+$/.test(p) || networkDecision(STAGING_ORIGIN + p, 'GET') !== 'allow')) throw Error('M14_APIS_NEGATIVAS_INVALIDAS');
    const statePath = isAbsolute(role.storageState) ? role.storageState : resolve(dirname(path), role.storageState || '');
    role.storageState = privateFile(statePath, root);
    const state = JSON.parse(readFileSync(role.storageState, 'utf8'));
    if (!Array.isArray(state.cookies) || !state.cookies.length || state.origins?.some(o => o.origin !== STAGING_ORIGIN)
        || state.cookies.some(c => c.domain !== 'staging.internetoperadores.com' || c.secure !== true || c.path !== '/' || !Number.isFinite(c.expires) || c.expires <= Date.now() / 1000)) throw Error('M14_SESION_NO_EXCLUSIVA_STAGING');
  }
  const ownMarkers = data.roles.map(r => r.ownPayrollMarker);
  if (new Set(ownMarkers).size !== PROFILE_KEYS.length || data.roles.some(r => !ownMarkers.includes(r.foreignPayrollMarker))) throw Error('M14_NOMINA_AJENA_DEBE_EXISTIR_EN_OTRO_PERFIL');
  return data;
}

export function validLiveSession(session, role) {
  return Boolean(session?.user && String(session.user.id) === String(role.userId)
    && session.user.email === role.email && session.user.role === role.role && session.user.userType === 'admin'
    && Boolean(session.impersonation) === Boolean(role.acting));
}

export function horizontalOverflow(rectangles, width) {
  return rectangles.filter(r => r.visible && !r.scrollContainer && (r.right > width + 1 || r.left < -1)).map(r => r.tag);
}
