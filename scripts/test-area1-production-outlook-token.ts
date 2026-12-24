/**
 * Helper Outlook REAL en VM; Prisma y fetch sólo en memoria, node:crypto real.
 * Ejecutar: node_modules/.bin/tsx scripts/test-area1-production-outlook-token.ts
 * No carga Prisma real, .env, OAuth real, BD, servidor ni proveedores. No build.
 * La comparación heredada ejecuta las fuentes MAIN f67 verificadas por SHA256, sin Git/AST
 * como prueba de identidad. Todos los tokens/secretos son fixtures sintéticos.
 */
import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

const ROOT = resolve(__dirname, '..')
const requireLocal = createRequire(resolve(ROOT, 'package.json'))
const ts = requireLocal('typescript') as typeof import('typescript')
const source = (file: string) => readFileSync(resolve(ROOT, file), 'utf8')
const ORIGINAL_REF = 'f67cfbf77ae4532d8369dbcba5dd7eaab455dbcc'
// Snapshots exactos y autocontenidos MAIN f67; se verifican antes de ejecutar la comparación.
const BASE_SOURCES: Record<string, string> = {
  "lib/area1-m365.ts": "/**\n * Área 1 · Microsoft 365 desde la ficha del CRM (permisos DELEGADOS del usuario conectado).\n *\n * Aislamiento: depende SOLO del entorno, nunca de la clave ni del buzón.\n *  - Producción en Vercel (VERCEL_ENV=production) y sin M365_STAGING_SANDBOX=1 → modo «real».\n *  - Cualquier otro caso (staging, previews, development, local) → modo «aislado».\n * En modo aislado ningún correo ni invitación llega a terceros:\n *  - si existe M365_STAGING_TEST_EMAIL (buzón corporativo), todo se desvía a esa dirección;\n *  - si no, el correo NO se envía (queda registrado como «no enviado (aislado)») y la reunión\n *    se crea solo en la agenda del propio usuario, sin invitados.\n * Producción no cambia nada.\n */\n\ntype Env = Record<string, string | undefined>\nexport type M365Modo = 'real' | 'aislado'\n/**\n * Tanda 1 de producción (25/11): Microsoft 365 en la ficha (correo desde «Mi Outlook», borrador IA,\n * «Actualizar desde Outlook» y «Ver respuestas») NO entra. En producción queda APAGADO salvo que\n * exista AREA1_M365_PRODUCCION=1. Fuera de producción no cambia nada. El calendario ya existente\n * (crear reunión en mi agenda) y «Mi día» (solo lectura) no dependen de este interruptor.\n */\nexport function m365Habilitado(env: Record<string, string | undefined> = process.env): boolean {\n  if (env.VERCEL_ENV !== 'production') return true\n  return (env.AREA1_M365_PRODUCCION || '').trim() === '1'\n}\n\nconst EMAIL_OK = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/\nconst DOMINIOS_CORPORATIVOS = ['internetoperadores.com', 'lfgd.es', 'farmsplanet.es', 'elypseadvisory.com']\n\nexport function m365Modo(env: Env = process.env): M365Modo {\n  if ((env.M365_STAGING_SANDBOX || '').trim() === '1') return 'aislado'\n  return env.VERCEL_ENV === 'production' ? 'real' : 'aislado'\n}\n\n/**\n * Opción C (Víctor, 25/11): en modo aislado la reunión con syncOutlook NO crea evento en Outlook\n * (ni pide token ni llama a Graph) y queda en la ficha como CALENDARIO_NO_CREADO_AISLADO,\n * salvo que M365_STAGING_CALENDARIO=1 (Víctor la activa solo durante la prueba guiada).\n * Con la variable, el evento va solo al calendario propio y los invitados siguen pasando por aislarAsistentes.\n * En producción (modo real) devuelve siempre false: no cambia nada.\n */\nexport function calendarioBloqueadoEnPruebas(env: Env = process.env): boolean {\n  if (m365Modo(env) === 'real') return false\n  return (env.M365_STAGING_CALENDARIO || '').trim() !== '1'\n}\nexport const RESULTADO_CALENDARIO_AISLADO = 'CALENDARIO_NO_CREADO_AISLADO'\n\n/** Dirección de prueba para staging: solo se acepta si es un buzón corporativo. */\nexport function m365CorreoPrueba(env: Env = process.env): string | null {\n  const v = (env.M365_STAGING_TEST_EMAIL || '').trim().toLowerCase()\n  if (!EMAIL_OK.test(v)) return null\n  return DOMINIOS_CORPORATIVOS.some((d) => v.endsWith(`@${d}`)) ? v : null\n}\n\nexport type M365AccionAislamiento = 'real' | 'desviado' | 'no_enviado'\n\nexport type CorreoDestinos = { to: string[]; cc: string[]; bcc: string[]; subject: string }\nexport type CorreoAislado = CorreoDestinos & { modo: M365Modo; accion: M365AccionAislamiento; destinatariosOriginales: number; correoPrueba: string | null }\n\nexport function aislarCorreo(input: CorreoDestinos, env: Env = process.env): CorreoAislado {\n  const modo = m365Modo(env)\n  const originales = new Set([...input.to, ...input.cc, ...input.bcc].map((e) => e.trim().toLowerCase()).filter(Boolean)).size\n  if (modo === 'real') return { ...input, modo, accion: 'real', destinatariosOriginales: originales, correoPrueba: null }\n  const prueba = m365CorreoPrueba(env)\n  if (!prueba) return { to: [], cc: [], bcc: [], subject: input.subject, modo, accion: 'no_enviado', destinatariosOriginales: originales, correoPrueba: null }\n  return {\n    to: [prueba],\n    cc: [],\n    bcc: [],\n    subject: `[STAGING · ${originales} destinatario${originales === 1 ? '' : 's'} desviado${originales === 1 ? '' : 's'}] ${input.subject}`.slice(0, 250),\n    modo,\n    accion: 'desviado',\n    destinatariosOriginales: originales,\n    correoPrueba: prueba,\n  }\n}\n\nexport type Asistente = { email: string; name?: string | null }\nexport type AsistentesAislados = { asistentes: Asistente[]; modo: M365Modo; accion: M365AccionAislamiento; originales: number; correoPrueba: string | null }\n\nexport function aislarAsistentes(asistentes: Asistente[], env: Env = process.env): AsistentesAislados {\n  const modo = m365Modo(env)\n  const originales = asistentes.length\n  if (modo === 'real') return { asistentes, modo, accion: 'real', originales, correoPrueba: null }\n  if (!originales) return { asistentes: [], modo, accion: 'real', originales, correoPrueba: null }\n  const prueba = m365CorreoPrueba(env)\n  if (!prueba) return { asistentes: [], modo, accion: 'no_enviado', originales, correoPrueba: null }\n  return { asistentes: [{ email: prueba, name: 'Prueba staging' }], modo, accion: 'desviado', originales, correoPrueba: prueba }\n}\n\n/** Texto para la interfaz (sin datos personales). */\nexport function avisoAislamiento(env: Env = process.env): string | null {\n  if (m365Modo(env) === 'real') return null\n  const prueba = m365CorreoPrueba(env)\n  return prueba\n    ? 'Entorno de pruebas: los correos e invitaciones se desvían a la dirección de prueba; ningún cliente los recibe.'\n    : 'Entorno de pruebas: no se envía ningún correo ni invitación (falta la dirección de prueba). Queda registrado en la ficha.'\n}\n\n/** Permisos delegados que pide el panel. Nunca permisos de aplicación. */\nexport const M365_SCOPES_CALENDARIO = ['offline_access', 'User.Read', 'Calendars.ReadWrite'] as const\nexport const M365_SCOPES_CORREO = ['Mail.Send', 'Mail.ReadWrite'] as const\nexport const M365_SCOPES_TODOS = [...M365_SCOPES_CALENDARIO, ...M365_SCOPES_CORREO] as const\n\nexport type M365Necesidad = 'calendario' | 'correo'\n\nexport function scopesConcedidos(scopes: string | null | undefined): Set<string> {\n  return new Set((scopes || '').split(/\\s+/).filter(Boolean).map((s) => s.replace(/^https:\\/\\/graph\\.microsoft\\.com\\//i, '').toLowerCase()))\n}\n\nexport function tienePermiso(scopes: string | null | undefined, necesidad: M365Necesidad): boolean {\n  const s = scopesConcedidos(scopes)\n  if (necesidad === 'calendario') return s.has('calendars.readwrite')\n  return s.has('mail.send') && s.has('mail.readwrite')\n}\n\n/** Scopes a pedir al renovar: solo los ya concedidos (las conexiones antiguas siguen funcionando). */\nexport function scopesParaRenovar(scopes: string | null | undefined): string {\n  const s = scopesConcedidos(scopes)\n  const pedir: string[] = ['offline_access', 'User.Read']\n  for (const sc of [...M365_SCOPES_CALENDARIO, ...M365_SCOPES_CORREO]) {\n    if (sc === 'offline_access' || sc === 'User.Read') continue\n    if (s.has(sc.toLowerCase())) pedir.push(sc)\n  }\n  return pedir.join(' ')\n}\n\n/** Canal de correo por defecto (decisión de Víctor, 25/11): «Mi Outlook»; el buzón corporativo queda como opción. */\nexport type M365Conexion = { enabled: boolean; connected: boolean; mail?: boolean; m365?: boolean }\nexport function canalCorreoInicial(conexion: M365Conexion): 'outlook' | 'corporativo' {\n  return conexion.enabled && conexion.m365 !== false ? 'outlook' : 'corporativo'\n}\nexport function correoOutlookListo(conexion: M365Conexion): boolean {\n  return conexion.enabled && conexion.connected && Boolean(conexion.mail)\n}\n/** Si se ha elegido Mi Outlook y aún no se puede usar, no se cae al corporativo en silencio: se pide conectar o elegir. */\nexport function bloqueoCanalCorreo(viaOutlook: boolean, conexion: M365Conexion): string | null {\n  if (!viaOutlook || correoOutlookListo(conexion)) return null\n  if (!conexion.enabled) return 'El envío desde Outlook no está activo en este entorno: elige «Buzón corporativo».'\n  return conexion.connected\n    ? 'Concede el permiso de correo a tu Outlook o elige «Buzón corporativo».'\n    : 'Conecta tu Outlook o elige «Buzón corporativo» para enviar.'\n}\n\n/** Mientras alguien «actúa como» otra persona no se usa su Outlook, no se envían correos ni se redacta con IA en su nombre. */\nexport const M365_BLOQUEO_ACTUACION = 'No disponible mientras actúas como otra persona: sal de «Actuar como» para usar Outlook, correo o IA.'\nexport function bloqueoActuacion(session: { impersonation?: unknown } | null | undefined): string | null {\n  return session && session.impersonation ? M365_BLOQUEO_ACTUACION : null\n}\n",
  "lib/outlook-user-connection.ts": "import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'\nimport prisma from '@/lib/prisma'\nimport { m365LegacyEnabled } from '@/lib/m365-legacy-policy'\nimport { M365_SCOPES_CALENDARIO, M365_SCOPES_TODOS, m365Habilitado, scopesParaRenovar, tienePermiso, type M365Necesidad } from '@/lib/area1-m365'\n\n// Área 1 · M365: se piden calendario + correo (delegados). Las conexiones antiguas (solo calendario)\n// siguen renovándose con sus scopes; para correo se pide «Conceder permiso de correo» (reconexión).\n// Tanda 1 de producción: con M365 apagado solo se piden los permisos de calendario que ya existían.\nfunction scopesSolicitados(): readonly string[] { return m365Habilitado() ? M365_SCOPES_TODOS : M365_SCOPES_CALENDARIO }\nconst GRAPH_ROOT = 'https://graph.microsoft.com/v1.0'\nconst ALLOWED_DOMAINS = ['internetoperadores.com', 'lfgd.es', 'farmsplanet.es', 'elypseadvisory.com']\nconst ALLOWED_PUBLIC_HOSTS = new Set(['www.internetoperadores.com', 'staging.internetoperadores.com'])\n\ntype TokenResponse = {\n  access_token?: string\n  refresh_token?: string\n  expires_in?: number\n  scope?: string\n  error?: string\n  error_description?: string\n}\n\ntype OutlookStatePayload = {\n  state: string\n  verifier: string\n  userId: number\n  returnTo: string\n  createdAt: number\n}\n\nexport type OutlookConnectionStatus = {\n  enabled: boolean\n  connected: boolean\n  email: string | null\n  connectedAt: string | null\n  lastError: string | null\n  /** Área 1 · la conexión incluye Mail.Send + Mail.ReadWrite */\n  mail: boolean\n  /** Área 1 · Microsoft 365 en la ficha (correo, IA, respuestas) disponible en este entorno */\n  m365: boolean\n  /** Puerta CRM en cualquier entorno: sólo M365_LEGACY_CRM_EXTERNAL_ENABLED=1 la reabre. */\n  envios: boolean\n}\n\nexport function isOutlookUserIntegrationEnabled() {\n  return process.env.OUTLOOK_USER_CALENDAR_ENABLED === 'true'\n}\n\nexport function getOutlookPublicOrigin(requestOrigin: string) {\n  const configured = process.env.OUTLOOK_USER_CALENDAR_PUBLIC_ORIGIN?.trim()\n  const url = new URL(configured || requestOrigin)\n  const localDevelopment = process.env.NODE_ENV !== 'production' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')\n  if (url.protocol !== 'https:' && !localDevelopment) throw new Error('El origen público de Outlook debe usar HTTPS.')\n  if (!ALLOWED_PUBLIC_HOSTS.has(url.hostname) && !localDevelopment) throw new Error('El origen público de Outlook no está autorizado.')\n  return url.origin\n}\n\nexport function getOutlookRedirectUri(origin: string) {\n  return `${getOutlookPublicOrigin(origin)}/api/admin/integraciones/outlook/callback`\n}\n\nexport function createOutlookAuthorization(origin: string, userId: number, loginHint: string | null, returnTo: string) {\n  const publicOrigin = getOutlookPublicOrigin(origin)\n  if (new URL(origin).origin !== publicOrigin) throw new Error('Abre el CRM desde su dominio público antes de conectar Outlook.')\n  const verifier = randomBytes(64).toString('base64url')\n  const challenge = createHash('sha256').update(verifier).digest('base64url')\n  const state = randomBytes(32).toString('base64url')\n  const payload: OutlookStatePayload = { state, verifier, userId, returnTo: safeReturnTo(returnTo), createdAt: Date.now() }\n  const url = new URL(`${authorityRoot()}/oauth2/v2.0/authorize`)\n  url.searchParams.set('client_id', clientId())\n  url.searchParams.set('response_type', 'code')\n  url.searchParams.set('redirect_uri', getOutlookRedirectUri(publicOrigin))\n  url.searchParams.set('response_mode', 'query')\n  url.searchParams.set('scope', scopesSolicitados().join(' '))\n  url.searchParams.set('state', state)\n  url.searchParams.set('code_challenge', challenge)\n  url.searchParams.set('code_challenge_method', 'S256')\n  url.searchParams.set('prompt', 'select_account')\n  if (loginHint && isAllowedCorporateEmail(loginHint)) url.searchParams.set('login_hint', loginHint.trim().toLowerCase())\n  return { url: url.toString(), cookie: encrypt(JSON.stringify(payload)) }\n}\n\nexport function readOutlookAuthorizationCookie(value: string) {\n  const parsed = JSON.parse(decrypt(value)) as Partial<OutlookStatePayload>\n  if (!parsed.state || !parsed.verifier || !Number.isInteger(parsed.userId) || !parsed.createdAt) throw new Error('Estado OAuth incompleto.')\n  if (Date.now() - parsed.createdAt > 10 * 60 * 1000) throw new Error('La autorización de Outlook ha caducado.')\n  return {\n    state: parsed.state,\n    verifier: parsed.verifier,\n    userId: parsed.userId as number,\n    returnTo: safeReturnTo(parsed.returnTo),\n  }\n}\n\nexport async function exchangeOutlookAuthorizationCode(code: string, verifier: string, redirectUri: string) {\n  const response = await fetch(`${authorityRoot()}/oauth2/v2.0/token`, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },\n    body: new URLSearchParams({\n      client_id: clientId(),\n      client_secret: clientSecret(),\n      grant_type: 'authorization_code',\n      code,\n      code_verifier: verifier,\n      redirect_uri: redirectUri,\n      scope: scopesSolicitados().join(' '),\n    }),\n    cache: 'no-store',\n    signal: AbortSignal.timeout(15_000),\n  })\n  const token = await response.json() as TokenResponse\n  if (!response.ok || !token.access_token || !token.refresh_token) throw new Error(normalizeTokenError(token))\n  const grantedScopes = new Set((token.scope || '').split(/\\s+/).filter(Boolean).map((scope) => scope.toLowerCase()))\n  if (!grantedScopes.has('user.read') || !grantedScopes.has('calendars.readwrite')) {\n    throw new Error('Microsoft no ha concedido todos los permisos necesarios para la agenda.')\n  }\n  return { accessToken: token.access_token, refreshToken: token.refresh_token, scopes: token.scope || scopesSolicitados().join(' ') }\n}\n\nexport async function getMicrosoftUserIdentity(accessToken: string) {\n  const response = await fetch(`${GRAPH_ROOT}/me?$select=id,mail,userPrincipalName`, {\n    headers: { Authorization: `Bearer ${accessToken}` },\n    cache: 'no-store',\n    signal: AbortSignal.timeout(15_000),\n  })\n  const profile = await response.json().catch(() => ({})) as { id?: string | null; mail?: string | null; userPrincipalName?: string | null }\n  if (!response.ok) throw new Error('No se pudo comprobar la identidad de Outlook.')\n  const email = (profile.mail || profile.userPrincipalName || '').trim().toLowerCase()\n  if (!isAllowedCorporateEmail(email)) throw new Error('La cuenta de Outlook no pertenece a un dominio corporativo autorizado.')\n  if (!profile.id) throw new Error('Microsoft no ha devuelto una identidad verificable.')\n  const tenantId = process.env.AZURE_AD_TENANT_ID || process.env.AZURE_TENANT_ID\n  if (!tenantId) throw new Error('Falta configurar el tenant de Microsoft 365.')\n  return { email, objectId: profile.id, tenantId }\n}\n\nexport async function saveOutlookUserConnection(\n  userId: number,\n  expectedEmail: string,\n  identity: { email: string; objectId: string; tenantId: string },\n  refreshToken: string,\n  scopes: string,\n) {\n  const normalizedExpected = expectedEmail.trim().toLowerCase()\n  const normalizedEmail = identity.email.trim().toLowerCase()\n  if (normalizedExpected !== normalizedEmail) throw new Error('Conecta la misma cuenta de Microsoft con la que accedes al panel.')\n  await prisma.outlookConexion.upsert({\n    where: { usuarioId: userId },\n    update: {\n      email: normalizedEmail,\n      microsoftObjectId: identity.objectId,\n      tenantId: identity.tenantId,\n      refreshTokenCifrado: encrypt(refreshToken),\n      scopes,\n      conectadoAt: new Date(),\n      ultimoError: null,\n      revocadoAt: null,\n    },\n    create: {\n      usuarioId: userId,\n      email: normalizedEmail,\n      microsoftObjectId: identity.objectId,\n      tenantId: identity.tenantId,\n      refreshTokenCifrado: encrypt(refreshToken),\n      scopes,\n    },\n  })\n}\n\nexport async function getOutlookConnectionStatus(userId: number): Promise<OutlookConnectionStatus> {\n  const connection = await prisma.outlookConexion.findUnique({\n    where: { usuarioId: userId },\n    select: { email: true, conectadoAt: true, ultimoError: true, revocadoAt: true, scopes: true },\n  })\n  return {\n    enabled: isOutlookUserIntegrationEnabled(),\n    connected: Boolean(connection && !connection.revocadoAt),\n    email: connection && !connection.revocadoAt ? connection.email : null,\n    connectedAt: connection && !connection.revocadoAt ? connection.conectadoAt.toISOString() : null,\n    lastError: connection?.ultimoError || null,\n    mail: m365Habilitado() && Boolean(connection && !connection.revocadoAt && tienePermiso(connection.scopes, 'correo')),\n    m365: m365Habilitado(),\n    envios: m365LegacyEnabled('crm') && process.env.VERCEL_ENV !== 'production',\n  }\n}\n\nexport async function getOutlookUserAccessToken(userId: number, expectedEmail: string, necesidad: M365Necesidad = 'calendario') {\n  const connection = await prisma.outlookConexion.findUnique({ where: { usuarioId: userId } })\n  if (!connection || connection.revocadoAt) throw new Error(necesidad === 'correo' ? 'Conecta tu cuenta de Outlook antes de enviar desde tu buzón.' : 'Conecta tu cuenta de Outlook antes de crear la reunión.')\n  if (connection.email !== expectedEmail.trim().toLowerCase()) throw new Error('La conexión de Outlook no corresponde al usuario autenticado.')\n  if (!tienePermiso(connection.scopes, necesidad)) {\n    throw new Error(necesidad === 'correo' ? 'Tu conexión de Outlook aún no incluye el permiso de correo. Pulsa «Conceder permiso de correo».' : 'Tu conexión de Outlook no incluye el permiso de calendario. Vuelve a conectarla.')\n  }\n\n  let refreshToken: string\n  try {\n    refreshToken = decrypt(connection.refreshTokenCifrado)\n  } catch {\n    await markConnectionRevoked(userId, 'No se pudo descifrar la conexión. Vuelve a conectar Outlook.')\n    throw new Error('La conexión de Outlook debe renovarse.')\n  }\n\n  const response = await fetch(`${authorityRoot()}/oauth2/v2.0/token`, {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },\n    body: new URLSearchParams({\n      client_id: clientId(),\n      client_secret: clientSecret(),\n      grant_type: 'refresh_token',\n      refresh_token: refreshToken,\n      scope: scopesParaRenovar(connection.scopes),\n    }),\n    cache: 'no-store',\n    signal: AbortSignal.timeout(15_000),\n  })\n  const token = await response.json() as TokenResponse\n  if (!response.ok || !token.access_token) {\n    const revoked = token.error === 'invalid_grant' || token.error === 'interaction_required'\n    const message = revoked\n      ? 'La autorización de Outlook ha caducado o se ha revocado. Vuelve a conectar la cuenta.'\n      : 'Microsoft no ha podido renovar la conexión de Outlook. Inténtalo de nuevo.'\n    if (revoked) await markConnectionRevoked(userId, message)\n    else await prisma.outlookConexion.update({ where: { usuarioId: userId }, data: { ultimoError: message } })\n    throw new Error(message)\n  }\n\n  await prisma.outlookConexion.update({\n    where: { usuarioId: userId },\n    data: {\n      ...(token.refresh_token ? { refreshTokenCifrado: encrypt(token.refresh_token) } : {}),\n      scopes: token.scope || connection.scopes,\n      ultimoUsoAt: new Date(),\n      ultimoError: null,\n    },\n  })\n  return { accessToken: token.access_token, mailbox: connection.email }\n}\n\nexport async function disconnectOutlookUser(userId: number) {\n  await markConnectionRevoked(userId, null)\n}\n\nexport function isAllowedCorporateEmail(value: string) {\n  const email = value.trim().toLowerCase()\n  return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) && ALLOWED_DOMAINS.some((domain) => email.endsWith(`@${domain}`))\n}\n\nasync function markConnectionRevoked(userId: number, error: string | null) {\n  await prisma.outlookConexion.updateMany({\n    where: { usuarioId: userId, revocadoAt: null },\n    data: { revocadoAt: new Date(), refreshTokenCifrado: encrypt(randomBytes(48).toString('base64url')), ultimoError: error },\n  })\n}\n\nfunction safeReturnTo(value: unknown) {\n  if (typeof value !== 'string' || value.length > 1000 || value.includes('\\\\')) return '/admin/crm/contactos'\n  try {\n    const url = new URL(value, 'https://internal.invalid')\n    if (url.origin !== 'https://internal.invalid' || !url.pathname.startsWith('/admin/') || url.pathname.includes('/../') || url.pathname.includes('/./')) return '/admin/crm/contactos'\n    return `${url.pathname}${url.search}`\n  } catch {\n    return '/admin/crm/contactos'\n  }\n}\n\nfunction authorityRoot() {\n  const tenantId = process.env.AZURE_AD_TENANT_ID || process.env.AZURE_TENANT_ID\n  if (!tenantId) throw new Error('Falta configurar el tenant de Microsoft 365.')\n  return `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}`\n}\n\nfunction clientId() {\n  const value = process.env.AZURE_AD_CLIENT_ID || process.env.AZURE_CLIENT_ID\n  if (!value) throw new Error('Falta configurar la aplicación de Microsoft 365.')\n  return value\n}\n\nfunction clientSecret() {\n  const value = process.env.AZURE_AD_CLIENT_SECRET || process.env.AZURE_CLIENT_SECRET\n  if (!value) throw new Error('Falta configurar el secreto de Microsoft 365.')\n  return value\n}\n\nfunction encryptionKey() {\n  const value = process.env.OUTLOOK_TOKEN_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET\n  if (!value) throw new Error('Falta configurar la clave de cifrado de Outlook.')\n  return createHash('sha256').update(`outlook-tokens:v1\\0${value}`).digest()\n}\n\nfunction encrypt(plainText: string) {\n  const iv = randomBytes(12)\n  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)\n  const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()])\n  const tag = cipher.getAuthTag()\n  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`\n}\n\nfunction decrypt(value: string) {\n  const [version, ivValue, tagValue, cipherValue] = value.split('.')\n  if (version !== 'v1' || !ivValue || !tagValue || !cipherValue) throw new Error('Formato cifrado no válido.')\n  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivValue, 'base64url'))\n  decipher.setAuthTag(Buffer.from(tagValue, 'base64url'))\n  return Buffer.concat([decipher.update(Buffer.from(cipherValue, 'base64url')), decipher.final()]).toString('utf8')\n}\n\nfunction normalizeTokenError(token: TokenResponse) {\n  if (token.error === 'invalid_grant' || token.error === 'interaction_required') return 'La autorización de Microsoft ha caducado o requiere nueva interacción.'\n  if (token.error === 'invalid_scope' || token.error === 'consent_required') return 'Microsoft no ha concedido los permisos necesarios para la agenda.'\n  return 'Microsoft no ha podido completar la autorización de Outlook.'\n}\n"
}
const BASE_HASHES: Record<string, string> = {
  'lib/area1-m365.ts': '6bc7bd86c3a45f54e0b30f0879629d2566219339ccde1d84429d19c925e02f1b',
  'lib/outlook-user-connection.ts': 'ead2c8ddcd5a84a32d875c645f8f1d4eeb3ea771bb01f8ae5759187da9f9d2d5',
}
const original = (file: string) => {
  const text = BASE_SOURCES[file]
  const hash = crypto.createHash('sha256').update(text).digest('hex')
  assert.equal(hash, BASE_HASHES[file], `baseline f67 verificado: ${file}`)
  return text
}
const compile = (text: string, file: string) => ts.transpileModule(text, {
  fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const CODE = {
  outlook: compile(source('lib/outlook-user-connection.ts'), 'outlook-user-connection.ts'),
  originalOutlook: compile(original('lib/outlook-user-connection.ts'), 'original-outlook-user-connection.ts'),
  m365: compile(source('lib/area1-m365.ts'), 'area1-m365.ts'),
  originalM365: compile(original('lib/area1-m365.ts'), 'original-area1-m365.ts'),
  policy: compile(source('lib/m365-legacy-policy.ts'), 'm365-legacy-policy.ts'),
  graph: compile(source('lib/area1-m365-graph.ts'), 'area1-m365-graph.ts'),
}
const ID = 71
const EMAIL = 'lector@internetoperadores.com'
const NOW = Date.parse('2026-12-24T08:00:00Z')
const SECRET = 'clave-local-sintetica-no-produccion'
const REFRESH = 'refresh-local-sintetico'
const ROTATED = 'refresh-local-rotado'
const ACCESS = 'access-local-sintetico'
const INVENTORY = 'offline_access User.Read Mail.Read Mail.ReadWrite Mail.Send Calendars.Read Calendars.ReadWrite'
type Need = 'correo-lectura' | 'calendario-lectura'
const needs: Need[] = ['correo-lectura', 'calendario-lectura']
const permission = (need: Need) => need === 'correo-lectura' ? 'Mail.Read' : 'Calendars.Read'
const writePermission = (need: Need) => `${permission(need)}Write`
const clone = <T>(value: T): T => structuredClone(value)
const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
class FixedDate extends Date {
  constructor(value?: string | number | Date) { super(value === undefined ? NOW : value as string | number) }
  static now() { return NOW }
}
// Reproduce únicamente el formato local del cifrado; el descifrado del helper es REAL.
const key = () => crypto.createHash('sha256').update(`outlook-tokens:v1\0${SECRET}`).digest()
function encryptFixture(text: string) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${data.toString('base64url')}`
}
function decryptFixture(value: string) {
  const [version, iv, tag, data] = value.split('.')
  assert.equal(version, 'v1')
  const cipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  cipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([cipher.update(Buffer.from(data, 'base64url')), cipher.final()]).toString('utf8')
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
type Row = {
  usuarioId: number; email: string; microsoftObjectId: string; tenantId: string
  refreshTokenCifrado: string; scopes: string; conectadoAt: Date; revocadoAt: Date | null
  ultimoError: string | null; ultimoUsoAt: Date | null
}
function harness(legacy = false) {
  const state = {
    env: {
      NODE_ENV: 'test', VERCEL_ENV: 'production', AREA1_M365_PRODUCCION: '0', AREA1_M365_SOLO_LECTURA: '1',
      M365_LEGACY_CRM_EXTERNAL_ENABLED: '0', OUTLOOK_USER_CALENDAR_ENABLED: 'true',
      AZURE_AD_TENANT_ID: 'tenant-local', AZURE_AD_CLIENT_ID: 'client-local', AZURE_AD_CLIENT_SECRET: 'secret-local',
      OUTLOOK_TOKEN_ENCRYPTION_KEY: SECRET,
    } as Record<string, string | undefined>,
    row: {
      usuarioId: ID, email: EMAIL, microsoftObjectId: 'object-local', tenantId: 'tenant-local',
      refreshTokenCifrado: encryptFixture(REFRESH), scopes: INVENTORY, conectadoAt: new Date(NOW - 1000),
      revocadoAt: null, ultimoError: 'error-anterior', ultimoUsoAt: null,
    } as Row | null,
    user: { id: ID, email: EMAIL, activo: true } as { id: number; email: string; activo: boolean } | null,
    response: { access_token: ACCESS, refresh_token: ROTATED, scope: 'User.Read Mail.Read Calendars.Read' } as Record<string, unknown>,
    status: 200,
    wait: null as ReturnType<typeof deferred> | null,
    beforeUpdate: null as (() => void) | null,
    forcedCount: null as number | null,
  }
  const started = deferred()
  const calls = {
    reads: [] as any[], updates: [] as any[], upserts: [] as any[], refreshes: [] as any[], graph: [] as any[],
    denied: [] as string[], returnedTokens: 0,
  }
  const deny = (name: string): never => { calls.denied.push(name); throw new Error(`No permitido: ${name}`) }
  function matches(where: any) {
    if (!state.row) return false
    for (const [field, value] of Object.entries(where)) {
      if (field === 'usuario') {
        const expected = (value as any).is
        if (!expected || !state.user || Object.entries(expected).some(([key, wanted]) => (state.user as any)[key] !== wanted)) return false
      } else {
        const current = (state.row as any)[field]
        if (value instanceof Date ? !(current instanceof Date && current.getTime() === value.getTime()) : current !== value) return false
      }
    }
    return true
  }
  async function update(query: any, many: boolean) {
    const captured = clone(query)
    state.beforeUpdate?.()
    state.beforeUpdate = null
    const count = state.forcedCount ?? (matches(query.where) ? 1 : 0)
    calls.updates.push({ many, ...captured, count })
    if (count === 1) Object.assign(state.row!, clone(query.data))
    if (!many && count !== 1) throw new Error('Registro no encontrado')
    return many ? { count } : clone(state.row)
  }
  const connection = {
    findUnique: async (query: any) => {
      calls.reads.push(clone(query))
      assert.equal(query.where.usuarioId, ID)
      if (!state.row) return null
      if (query.select) return Object.fromEntries(Object.keys(query.select).map(k => [k, clone((state.row as any)[k])]))
      const row = clone(state.row) as any
      if (query.include) {
        assert.deepEqual(plain(query.include), { usuario: { select: { email: true, activo: true } } })
        row.usuario = state.user ? { email: state.user.email, activo: state.user.activo } : null
      }
      return row
    },
    update: (query: any) => update(query, false),
    updateMany: (query: any) => update(query, true),
    upsert: async (query: any) => {
      calls.upserts.push(clone(query))
      state.row = state.row ? { ...state.row, ...clone(query.update) } : {
        ...clone(query.create), conectadoAt: new Date(NOW), revocadoAt: null, ultimoError: null, ultimoUsoAt: null,
      }
      return clone(state.row)
    },
  }
  const prisma = new Proxy({ outlookConexion: connection }, { get: (target, field) =>
    field === 'outlookConexion' ? target.outlookConexion : deny(`Prisma.${String(field)}`) })
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.href, 'https://login.microsoftonline.com/tenant-local/oauth2/v2.0/token')
    assert.equal(init?.method, 'POST')
    assert.equal(init?.cache, 'no-store')
    assert.equal(new Headers(init?.headers).get('content-type'), 'application/x-www-form-urlencoded')
    const body = Object.fromEntries(new URLSearchParams(init?.body as URLSearchParams))
    calls.refreshes.push({ url: url.href, body })
    started.resolve()
    if (state.wait) await state.wait.promise
    return Response.json(state.response, { status: state.status })
  }
  function evaluate(code: string, label: string, imports: Record<string, unknown>, fetchImpl: typeof fetch = fakeFetch) {
    const module = { exports: {} as Record<string, any> }
    runInNewContext(code, {
      module, exports: module.exports,
      require: (name: string) => Object.hasOwn(imports, name) ? imports[name] : deny(`import:${name}`),
      Buffer, Date: FixedDate, Error, URL, URLSearchParams, Response, Request, Headers, AbortSignal,
      process: { env: state.env }, fetch: fetchImpl,
      console: { log: () => deny('console.log VM'), error: () => deny('console.error VM') },
    }, { filename: label, timeout: 2000 })
    return module.exports
  }
  const m365 = evaluate(legacy ? CODE.originalM365 : CODE.m365, 'area1-m365', {})
  const policy = evaluate(CODE.policy, 'm365-legacy-policy', {})
  const api = evaluate(legacy ? CODE.originalOutlook : CODE.outlook, 'outlook-user-connection', {
    'node:crypto': crypto, '@/lib/prisma': { __esModule: true, default: prisma },
    '@/lib/area1-m365': m365, '@/lib/m365-legacy-policy': policy,
  })
  const graph = evaluate(CODE.graph, 'area1-m365-graph', {}, async () => deny('Graph sin fetch explícito'))
  const graphFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://graph.microsoft.com')
    assert.ok(['/v1.0/me/messages', '/v1.0/me/calendarView'].includes(url.pathname), 'sólo buzón/agenda propios')
    assert.equal(init?.method || 'GET', 'GET')
    assert.equal(init?.body, undefined)
    assert.equal(new Headers(init?.headers).get('authorization') === `Bearer ${ACCESS}`, true)
    assert.equal(init?.cache, 'no-store')
    calls.graph.push({ path: url.pathname, method: init?.method || 'GET' })
    return Response.json({ value: [] })
  }
  async function token(need: Need | 'correo' | 'calendario' | undefined, expected = EMAIL) {
    const result = await api.getOutlookUserAccessToken(ID, expected, need)
    calls.returnedTokens++
    return result
  }
  const health = () => assert.deepEqual(calls.denied, [], 'ninguna dependencia o servicio fuera de los mocks')
  return { state, calls, api, graph, graphFetch, started, token, health }
}
type Harness = ReturnType<typeof harness>
function assertCAS(h: Harness, snapshot: Row, count = 1) {
  assert.equal(h.calls.updates.length, 1)
  const update = h.calls.updates[0]
  assert.equal(update.many, true, 'lectura sólo updateMany condicional')
  assert.equal(update.count, count)
  for (const field of ['usuarioId', 'refreshTokenCifrado', 'conectadoAt', 'scopes', 'email'] as const) {
    assert.deepEqual(plain(update.where[field]), plain(snapshot[field]), `generation.${field}`)
  }
  assert.equal(update.where.revocadoAt, null)
  assert.deepEqual(plain(update.where.usuario), { is: { id: ID, email: EMAIL, activo: true } })
  assert.equal(Object.hasOwn(update.data, 'scopes'), false, 'inventario OMITIDO, nunca reescrito')
  h.health()
}
const noRefresh = (h: Harness) => {
  assert.equal(h.calls.refreshes.length, 0)
  assert.equal(h.calls.updates.length, 0)
  assert.equal(h.calls.returnedTokens, 0)
  assert.equal(h.calls.graph.length, 0)
  h.health()
}
const tests: Array<{ name: string; run: () => Promise<void> }> = []
const test = (name: string, run: () => Promise<void>) => tests.push({ name, run })
for (const need of needs) {
  test(`${need}: concesión Read mínima, token propio y Graph real GET /me`, async () => {
    const h = harness()
    h.state.row!.scopes = `offline_access User.Read ${permission(need)}`
    h.state.response.scope = `User.Read ${permission(need)}`
    const snapshot = clone(h.state.row!)
    const result = await h.token(need)
    assert.equal(result.mailbox, EMAIL)
    assert.equal(result.accessToken === ACCESS, true)
    assert.equal(h.calls.refreshes[0].body.refresh_token === REFRESH, true, 'decrypt real')
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${permission(need)}`)
    assert.equal(/Mail.Send|ReadWrite/.test(h.calls.refreshes[0].body.scope), false)
    if (need === 'correo-lectura') await h.graph.leerCorreosRecibidos(result.accessToken, ['persona@cliente.example'], { desde: new Date(NOW) }, h.graphFetch)
    else await h.graph.leerAgendaOutlook(result.accessToken, new Date(NOW), new Date(NOW + 86400000), h.graphFetch)
    assert.deepEqual(h.calls.graph, [{ path: need === 'correo-lectura' ? '/v1.0/me/messages' : '/v1.0/me/calendarView', method: 'GET' }])
    assertCAS(h, snapshot)
  })
  test(`${need}: concesión existente RW compatible, sin Mail.Send ni scopes vecinos`, async () => {
    const h = harness()
    h.state.row!.scopes = `offline_access User.Read ${writePermission(need)} Mail.Send`
    h.state.response.scope = `User.Read ${writePermission(need)}`
    await h.token(need)
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${writePermission(need)}`)
    assert.equal(h.calls.refreshes[0].body.scope.includes('Mail.Send'), false)
    h.health()
  })
  test(`${need}: prefiere Read existente frente a RW y no sustituye inventario amplio`, async () => {
    const h = harness()
    h.state.response.scope = `User.Read ${permission(need)}`
    const snapshot = clone(h.state.row!)
    await h.token(need)
    assert.equal(h.calls.refreshes[0].body.scope, `offline_access User.Read ${permission(need)}`)
    assert.equal(h.state.row!.scopes, INVENTORY)
    assert.equal(decryptFixture(h.state.row!.refreshTokenCifrado) === ROTATED, true)
    assert.equal(h.state.row!.ultimoError, null)
    assertCAS(h, snapshot)
  })
  test(`${need}: igualdad normalizada de expected, conexión y usuario vivo`, async () => {
    const h = harness()
    h.state.user!.email = `  ${EMAIL.toUpperCase()}  `
    h.state.row!.email = ` ${EMAIL.toUpperCase()} `
    const result = await h.token(need, `  ${EMAIL.toUpperCase()}  `)
    assert.equal(result.mailbox, EMAIL)
    assert.equal(h.calls.updates[0].where.usuario.is.email, h.state.user!.email)
    h.health()
  })
  for (const enabled of [undefined, 'false', 'TRUE', '1']) {
    test(`${need}: OUTLOOK enabled=${String(enabled)} bloquea antes de Prisma`, async () => {
      const h = harness()
      h.state.env.OUTLOOK_USER_CALENDAR_ENABLED = enabled
      await assert.rejects(() => h.token(need), /no está activa/)
      assert.equal(h.calls.reads.length, 0)
      noRefresh(h)
    })
  }
  for (const flags of ['0', undefined]) {
    test(`${need}: propio/Mi Día independiente de flags CRM/prod/RO=${String(flags)}`, async () => {
      const h = harness()
      h.state.env.AREA1_M365_SOLO_LECTURA = flags
      h.state.env.AREA1_M365_PRODUCCION = flags
      h.state.env.M365_LEGACY_CRM_EXTERNAL_ENABLED = flags
      await h.token(need)
      assert.equal(h.calls.returnedTokens, 1)
      h.health()
    })
  }
  for (const condition of ['missing-connection', 'revoked', 'missing-user', 'inactive', 'live-email-changed', 'expected-wrong', 'connection-wrong', 'empty-live-email']) {
    test(`${need}: ${condition} falla previo a refresh/metadata`, async () => {
      const h = harness()
      let expected = EMAIL
      if (condition === 'missing-connection') h.state.row = null
      if (condition === 'revoked') h.state.row!.revocadoAt = new Date(NOW)
      if (condition === 'missing-user') h.state.user = null
      if (condition === 'inactive') h.state.user!.activo = false
      if (condition === 'live-email-changed') h.state.user!.email = 'nuevo@internetoperadores.com'
      if (condition === 'expected-wrong') expected = 'ajeno@internetoperadores.com'
      if (condition === 'connection-wrong') h.state.row!.email = 'ajeno@internetoperadores.com'
      if (condition === 'empty-live-email') { h.state.user!.email = ''; h.state.row!.email = ''; expected = '' }
      const snapshot = clone(h.state.row)
      await assert.rejects(() => h.token(need, expected))
      assert.deepEqual(h.state.row, snapshot)
      noRefresh(h)
    })
  }
  for (const scopes of ['', 'desconocido', 'User.Read Mail.Send', need === 'correo-lectura' ? 'Calendars.Read' : 'Mail.Read']) {
    test(`${need}: inventario sin permiso (${scopes || 'vacío'}) falla con 0 refresh`, async () => {
      const h = harness()
      h.state.row!.scopes = scopes
      await assert.rejects(() => h.token(need), /no tiene concedido/)
      noRefresh(h)
    })
  }
  for (const scopes of [undefined, '', 'desconocido', 'User.Read Mail.Send', need === 'correo-lectura' ? 'User.Read Calendars.Read' : 'User.Read Mail.Read']) {
    test(`${need}: scope efectivo ${String(scopes)} falla con 0 metadata/token/Graph`, async () => {
      const h = harness()
      h.state.response.scope = scopes
      const snapshot = clone(h.state.row)
      await assert.rejects(() => h.token(need), /no ha devuelto el permiso de lectura/)
      assert.equal(h.calls.refreshes.length, 1)
      assert.equal(h.calls.updates.length, 0)
      assert.equal(h.calls.returnedTokens, 0)
      assert.equal(h.calls.graph.length, 0)
      assert.deepEqual(h.state.row, snapshot)
      h.health()
    })
  }
  test(`${need}: refresh sin rotación también exige CAS y omite scopes`, async () => {
    const h = harness()
    delete h.state.response.refresh_token
    const snapshot = clone(h.state.row!)
    await h.token(need)
    assert.equal(h.state.row!.refreshTokenCifrado, snapshot.refreshTokenCifrado)
    assert.equal(Object.hasOwn(h.calls.updates[0].data, 'refreshTokenCifrado'), false)
    assertCAS(h, snapshot)
  })
  for (const count of [0, 2]) {
    test(`${need}: count=${count} jamás entrega accessToken`, async () => {
      const h = harness()
      h.state.forcedCount = count
      const snapshot = clone(h.state.row!)
      await assert.rejects(() => h.token(need), /ha cambiado/)
      assert.equal(h.calls.returnedTokens, 0)
      assert.deepEqual(h.state.row, snapshot)
      assertCAS(h, snapshot, count)
    })
  }
  for (const mutation of ['reconnect', 'disconnect', 'scopes', 'live-email', 'live-inactive', 'live-missing']) {
    test(`${need}: ${mutation} durante refresh diferido => CAS 0, sin token/overwrite`, async () => {
      const h = harness()
      h.state.wait = deferred()
      const snapshot = clone(h.state.row!)
      const pending = h.token(need)
      const rejected = assert.rejects(pending, /ha cambiado/)
      await h.started.promise
      if (mutation === 'reconnect') await h.api.saveOutlookUserConnection(ID, EMAIL, { email: EMAIL, objectId: 'object-nuevo', tenantId: 'tenant-local' }, 'refresh-reconexion-local', INVENTORY)
      if (mutation === 'disconnect') await h.api.disconnectOutlookUser(ID)
      if (mutation === 'scopes') h.state.row!.scopes = 'User.Read Mail.Read'
      if (mutation === 'live-email') h.state.user!.email = 'nuevo@internetoperadores.com'
      if (mutation === 'live-inactive') h.state.user!.activo = false
      if (mutation === 'live-missing') h.state.user = null
      const afterChange = clone(h.state.row)
      // Separa la escritura explícita de disconnect del CAS del refresh pendiente.
      h.calls.updates.length = 0
      h.state.wait.resolve()
      await rejected
      assert.deepEqual(h.state.row, afterChange)
      assert.equal(h.calls.returnedTokens, 0)
      assertCAS(h, snapshot, 0)
    })
  }
  for (const error of ['invalid_grant', 'interaction_required', 'temporarily_unavailable']) {
    test(`${need}: ${error} actual sólo modifica su generación condicionalmente`, async () => {
      const h = harness()
      h.state.status = 400
      h.state.response = { error }
      const snapshot = clone(h.state.row!)
      await assert.rejects(() => h.token(need))
      assertCAS(h, snapshot)
      assert.equal(Boolean(h.state.row!.revocadoAt), error !== 'temporarily_unavailable')
      assert.equal(Boolean(h.state.row!.ultimoError), true)
      assert.equal(h.calls.returnedTokens, 0)
    })
    for (const mutation of ['reconnect', 'disconnect', 'live-email']) {
      test(`${need}: ${error} viejo tras ${mutation} no revoca ni escribe metadata nueva`, async () => {
        const h = harness()
        h.state.status = 400
        h.state.response = { error }
        h.state.wait = deferred()
        const snapshot = clone(h.state.row!)
        const rejected = assert.rejects(h.token(need), /ha cambiado/)
        await h.started.promise
        if (mutation === 'reconnect') await h.api.saveOutlookUserConnection(ID, EMAIL, { email: EMAIL, objectId: 'object-nuevo', tenantId: 'tenant-local' }, 'refresh-reconexion-local', INVENTORY)
        if (mutation === 'disconnect') await h.api.disconnectOutlookUser(ID)
        if (mutation === 'live-email') h.state.user!.email = 'nuevo@internetoperadores.com'
        const afterChange = clone(h.state.row)
        h.calls.updates.length = 0
        h.state.wait.resolve()
        await rejected
        assert.deepEqual(h.state.row, afterChange)
        assert.equal(h.calls.returnedTokens, 0)
        assertCAS(h, snapshot, 0)
      })
    }
  }
  for (const changed of [false, true]) {
    test(`${need}: decrypt real corrupto, revocación CAS ${changed ? 'vieja no cambia nueva' : 'actual'}`, async () => {
      const h = harness()
      h.state.row!.refreshTokenCifrado = 'v1.cifrado-corrupto'
      const snapshot = clone(h.state.row!)
      let afterChange: Row | null = null
      if (changed) h.state.beforeUpdate = () => {
        h.state.row!.refreshTokenCifrado = encryptFixture('refresh-reconexion-local')
        h.state.row!.conectadoAt = new Date(NOW + 1)
        afterChange = clone(h.state.row)
      }
      await assert.rejects(() => h.token(need), changed ? /ha cambiado/ : /debe renovarse/)
      assertCAS(h, snapshot, changed ? 0 : 1)
      assert.equal(h.calls.refreshes.length, 0)
      assert.equal(h.calls.returnedTokens, 0)
      if (changed) assert.deepEqual(h.state.row, afterChange)
      else assert.equal(Boolean(h.state.row!.revocadoAt), true)
    })
  }
}

// Comparación RUNTIME con MAIN f67: misma rama heredada, sin AST ni mocks de identidad.
function comparableUpdates(h: Harness) {
  return h.calls.updates.map(update => ({ ...plain(update), data: {
    ...plain(update.data), ...(update.data.refreshTokenCifrado ? { refreshTokenCifrado: decryptFixture(update.data.refreshTokenCifrado) } : {}),
  } }))
}
for (const need of [undefined, 'calendario', 'correo'] as const) {
  for (const flag of ['0', '1']) {
   for (const inventory of ['offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite', INVENTORY, 'https://graph.microsoft.com/CALENDARS.READWRITE https://graph.microsoft.com/MAIL.SEND https://graph.microsoft.com/MAIL.READWRITE Mail.Read Calendars.Read']) {
    test(`writer ${need || 'default'} runtime igual MAIN f67 con flag RO=${flag}; inventario=${inventory}`, async () => {
      const current = harness()
      const baseline = harness(true)
      for (const h of [current, baseline]) {
        h.state.env.AREA1_M365_SOLO_LECTURA = flag
        h.state.env.OUTLOOK_USER_CALENDAR_ENABLED = 'false'
        h.state.user!.activo = false // writers no adquieren validación nueva ni CAS.
        h.state.row!.scopes = inventory
        h.state.response.scope = h.state.row!.scopes
      }
      assert.deepEqual(plain(await current.token(need)), plain(await baseline.token(need)))
      assert.deepEqual(plain(current.calls.reads), plain(baseline.calls.reads))
      assert.deepEqual(plain(current.calls.refreshes), plain(baseline.calls.refreshes))
      assert.deepEqual(comparableUpdates(current), comparableUpdates(baseline))
      assert.equal(current.calls.updates[0].many, false)
      assert.equal(current.calls.refreshes[0].body.scope, 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite', 'DEFAULT loop MAIN f67 omite Read aunque presentes, sin expansión Stage')
      current.health(); baseline.health()
    })
   }
  }
  for (const scopes of ['User.Read Mail.Read Calendars.Read', 'desconocido']) {
    test(`writer ${need || 'default'} rechaza ${scopes} igual MAIN f67 incluso flag1`, async () => {
      for (const h of [harness(), harness(true)]) {
        h.state.row!.scopes = scopes
        await assert.rejects(() => h.token(need))
        noRefresh(h)
      }
    })
  }
}
for (const production of ['0', '1']) {
  for (const flag of ['0', '1']) {
    test(`authorize/exchange pide sólo lectura, mantiene PKCE/state y resto del contrato MAINf67 prod=${production} flagRO=${flag}`, async () => {
      const current = harness()
      const baseline = harness(true)
      const authorizations = [] as any[]
      for (const h of [current, baseline]) {
        h.state.env.AREA1_M365_SOLO_LECTURA = flag
        h.state.env.AREA1_M365_PRODUCCION = production
        h.state.response.scope = h === current ? 'User.Read Mail.Read Calendars.Read' : 'User.Read Calendars.ReadWrite'
        const authorization = h.api.createOutlookAuthorization('https://staging.internetoperadores.com', ID, EMAIL, '/admin/crm/contactos')
        const url = new URL(authorization.url)
        assert.equal(url.searchParams.get('scope'), h === current
          ? 'offline_access User.Read Mail.Read Calendars.Read'
          : production === '1' ? 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite' : 'offline_access User.Read Calendars.ReadWrite')
        // La única diferencia autorizada es scope; PKCE/state siguen siendo aleatorios.
        for (const key of ['scope', 'state', 'code_challenge']) url.searchParams.delete(key)
        authorizations.push(url.toString())
        const cookie = h.api.readOutlookAuthorizationCookie(authorization.cookie)
        assert.equal(cookie.userId, ID)
        assert.equal(cookie.returnTo, '/admin/crm/contactos')
      }
      assert.equal(authorizations[0], authorizations[1])
      const exchanged = await current.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback')
      const legacy = await baseline.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback')
      assert.deepEqual(plain(exchanged), { accessToken: ACCESS, refreshToken: ROTATED, scopes: 'User.Read Mail.Read Calendars.Read' })
      assert.equal(legacy.scopes, 'User.Read Calendars.ReadWrite')
      assert.equal(current.calls.refreshes[0].body.scope, 'offline_access User.Read Mail.Read Calendars.Read')
      assert.deepEqual(plain(current.calls.refreshes).map((call: any) => ({ ...call, body: { ...call.body, scope: '[cambio autorizado]' } })),
        plain(baseline.calls.refreshes).map((call: any) => ({ ...call, body: { ...call.body, scope: '[cambio autorizado]' } })))
      current.health(); baseline.health()
    })
  }
}
for (const scopes of ['User.Read Calendars.ReadWrite', 'User.Read Mail.Send Mail.ReadWrite Calendars.ReadWrite', '', 'desconocido', 'User.Read Mail.Read Calendars.Read Mail.Send']) {
  test(`exchange sólo lectura rechaza consentimiento insuficiente o ampliado (${scopes || 'vacío'}) aunque flag1`, async () => {
    const h = harness()
    h.state.response.scope = scopes
    await assert.rejects(() => h.api.exchangeOutlookAuthorizationCode('code-local', 'verifier-local', 'https://staging.internetoperadores.com/api/admin/integraciones/outlook/callback'), /lectura/)
    assert.equal(h.calls.updates.length, 0)
    h.health()
  })
}
for (const need of ['correo', 'calendario'] as const) {
  for (const error of ['invalid_grant', 'temporarily_unavailable']) {
    test(`writer ${need} error ${error} misma política legacy runtime`, async () => {
      const current = harness()
      const baseline = harness(true)
      for (const h of [current, baseline]) {
        h.state.row!.scopes = 'offline_access User.Read Calendars.ReadWrite Mail.Send Mail.ReadWrite'
        h.state.status = 400; h.state.response = { error }
        await assert.rejects(() => h.token(need))
      }
      assert.deepEqual(comparableUpdates(current).map(u => ({ ...u, data: { ...u.data, ...(u.data.revocadoAt ? { refreshTokenCifrado: '[revocado aleatorio]' } : {}) } })),
        comparableUpdates(baseline).map(u => ({ ...u, data: { ...u.data, ...(u.data.revocadoAt ? { refreshTokenCifrado: '[revocado aleatorio]' } : {}) } })))
      current.health(); baseline.health()
    })
  }
}
test('status conserva lectura/mailRead/calendarRead, sin elevar mail/envios', async () => {
  const h = harness()
  h.state.row!.scopes = 'User.Read Mail.Read Calendars.Read'
  const result = await h.api.getOutlookConnectionStatus(ID)
  assert.equal(result.lectura, true)
  assert.equal(result.mailRead, true)
  assert.equal(result.calendarRead, true)
  assert.equal(result.mail, false)
  assert.equal(result.m365, false)
  assert.equal(result.envios, false)
  noRefresh(h)
})

async function main() {
  let passed = 0
  const failures: Array<{ name: string; error: string }> = []
  const filter = process.argv[2] ? new RegExp(process.argv[2]) : null
  const selected = filter ? tests.filter(item => filter.test(item.name)) : tests
  for (const item of selected) {
    try { await item.run(); passed++; console.log(`PASS ${item.name}`) }
    catch (error) {
      const message = String(error instanceof Error ? error.stack || error.message : error)
        .replaceAll(ACCESS, '[access fixture]').replaceAll(REFRESH, '[refresh fixture]').replaceAll(ROTATED, '[rotated fixture]').replaceAll(SECRET, '[secret fixture]')
      failures.push({ name: item.name, error: message })
      console.error(`FAIL ${item.name}: ${message}`)
    }
  }
  console.log(JSON.stringify({ baselineRef: ORIGINAL_REF, baselineHashes: BASE_HASHES, count: selected.length, selectedFilter: filter?.source ?? null, passed, failed: failures.length,
    isolation: 'VM helper y Graph reales; imports allowlist; Prisma/fetch memoria; crypto real; cero BD/red/OAuth/servicios/build', failures }, null, 2))
  if (failures.length) process.exitCode = 1
}
main().catch(error => { console.error(String(error)); process.exitCode = 1 })
