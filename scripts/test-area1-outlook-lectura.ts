/** CRM · lectura Outlook propia. Sólo funciones puras: sin red, BD, OAuth ni consentimiento. */
import assert from 'node:assert/strict'
import { m365SoloLecturaConfigurado, m365LecturaHabilitada, m365Habilitado, M365_SCOPES_LECTURA, tienePermiso, scopesParaRenovar, tipoConsultaOutlookFicha, m365FichaLecturaRequestAllowed } from '../lib/area1-m365'
let passed = 0
function test(name: string, fn: () => void) { fn(); passed++; console.log(`OK ${name}`) }
const prod = { VERCEL_ENV: 'production' }
const read = { ...prod, AREA1_M365_SOLO_LECTURA: '1' }
const endpoint = 'https://www.internetoperadores.com/api/admin/crm/empresas/empresa-fixture/correos-recibidos'
const req = (url = endpoint, method = 'GET', headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) => new Request(url, { method, headers })
test('puerta0 no abre lectura Production; literal1 la abre sin abrir M365 de escritura', () => {
  assert.equal(m365LecturaHabilitada(prod), false)
  for (const value of [undefined, '', '0', 'true', '01', ' 1', '1 ', '2']) assert.equal(m365SoloLecturaConfigurado({ ...prod, AREA1_M365_SOLO_LECTURA: value }), false)
  assert.equal(m365LecturaHabilitada(read), true); assert.equal(m365Habilitado(read), false)
})
test('mismo interruptor literal en staging; no cambia la compatibilidad heredada', () => {
  assert.equal(m365SoloLecturaConfigurado({ VERCEL_ENV: 'preview', AREA1_M365_SOLO_LECTURA: '1' }), true)
  assert.equal(m365LecturaHabilitada({ VERCEL_ENV: 'preview' }), true)
  assert.equal(m365LecturaHabilitada({ ...prod, AREA1_M365_PRODUCCION: '1' }), true)
})
test('scopes nuevos mínimos delegados sin escritura, envío, .Shared, .All ni .default', () => {
  assert.deepEqual([...M365_SCOPES_LECTURA], ['offline_access', 'User.Read', 'Mail.Read', 'Calendars.Read'])
  assert.ok(!M365_SCOPES_LECTURA.some(s => /Write|Send|Shared|All|default/i.test(s)))
})
test('Mail.Read/Calendars.Read autorizan únicamente necesidades de lectura', () => {
  const scopes = 'User.Read Mail.Read Calendars.Read'
  assert.equal(tienePermiso(scopes, 'correo-lectura'), true); assert.equal(tienePermiso(scopes, 'calendario-lectura'), true)
  assert.equal(tienePermiso(scopes, 'correo'), false); assert.equal(tienePermiso(scopes, 'calendario'), false)
})
test('scopes con URL y mayúsculas; ReadWrite histórico compatible sólo para leer, sin inferir Send', () => {
  assert.equal(tienePermiso('https://graph.microsoft.com/MAIL.READ', 'correo-lectura'), true)
  assert.equal(tienePermiso('Mail.ReadWrite Calendars.ReadWrite', 'correo-lectura'), true)
  assert.equal(tienePermiso('Mail.ReadWrite Calendars.ReadWrite', 'calendario-lectura'), true)
  assert.equal(tienePermiso('Mail.ReadWrite', 'correo'), false)
})
test('ReadBasic no cubre extracto; Shared no equivale a lectura propia y Send no permite leer', () => {
  for (const scopes of ['Mail.ReadBasic', 'Mail.Read.Shared', 'Mail.Send', '', null, undefined]) assert.equal(tienePermiso(scopes, 'correo-lectura'), false)
  for (const scopes of ['Calendars.ReadBasic', 'Calendars.Read.Shared', '', null, undefined]) assert.equal(tienePermiso(scopes, 'calendario-lectura'), false)
})
test('renovación de lectura sólo pide el scope ya concedido de esa necesidad', () => {
  const scopes = 'Mail.Send Mail.ReadWrite Mail.Read Calendars.ReadWrite Calendars.Read'
  assert.equal(scopesParaRenovar(scopes, 'correo-lectura'), 'offline_access User.Read Mail.Read')
  assert.equal(scopesParaRenovar(scopes, 'calendario-lectura'), 'offline_access User.Read Calendars.Read')
  assert.equal(scopesParaRenovar('Mail.ReadWrite Mail.Send', 'correo-lectura'), 'offline_access User.Read Mail.ReadWrite')
  assert.equal(scopesParaRenovar('Calendars.ReadWrite Mail.Send', 'calendario-lectura'), 'offline_access User.Read Calendars.ReadWrite')
  assert.equal(scopesParaRenovar('', 'correo-lectura'), 'offline_access User.Read')
})
test('renovación heredada conserva sus permisos y añade lectura sólo cuando ya consta', () => {
  assert.equal(scopesParaRenovar('Calendars.ReadWrite'), 'offline_access User.Read Calendars.ReadWrite')
  assert.equal(scopesParaRenovar('Mail.Read Calendars.Read'), 'offline_access User.Read Mail.Read Calendars.Read')
})
test('parser cerrado: correo sin query o literalcorreo; reuniones explícitas', () => {
  assert.equal(tipoConsultaOutlookFicha(new URL(endpoint)), 'correo')
  assert.equal(tipoConsultaOutlookFicha(new URL(endpoint + '?tipo=correo')), 'correo')
  assert.equal(tipoConsultaOutlookFicha(new URL(endpoint + '?tipo=reuniones')), 'reuniones')
})
test('duplicados, desconocidos, vacíos, selectores y hash rechazados', () => {
  for (const suffix of ['?tipo=', '?tipo=Correo', '?tipo=otro', '?tipo=correo&tipo=correo', '?tipo=correo&tipo=reuniones', '?usuarioId=3', '?as=3', '?tipo=reuniones&buzon=x', '#x']) assert.equal(tipoConsultaOutlookFicha(new URL(endpoint + suffix)), null, suffix)
})
test('propuesta exacta GET mismaweb/origen permite correo/reuniones, nunca escrituras', () => {
  for (const suffix of ['', '?tipo=correo', '?tipo=reuniones']) assert.equal(m365FichaLecturaRequestAllowed(req(endpoint + suffix), read), true)
  assert.equal(m365FichaLecturaRequestAllowed(req(endpoint, 'GET', { 'sec-fetch-site': 'same-origin', origin: 'https://www.internetoperadores.com' }), read), true)
  assert.equal(m365FichaLecturaRequestAllowed(req(endpoint.replace('www.', 'staging.')), read), true)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(m365FichaLecturaRequestAllowed(req(endpoint, method), read), false)
})
test('flag0, otrosorígenes, headersacciones y faltaSecFetchSite nunca son excepción', () => {
  assert.equal(m365FichaLecturaRequestAllowed(req(), prod), false)
  for (const headers of [{}, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-origin', origin: 'https://evil.invalid' }, { 'sec-fetch-site': 'same-origin', 'next-action': 'x' }]) assert.equal(m365FichaLecturaRequestAllowed(req(endpoint, 'GET', headers), read), false)
})
test('vecinos/envío/sync/import/Graph, pathnormalizado o codificado y origen no autorizado se quedan cerrados', () => {
  for (const url of [endpoint + '/enviar', endpoint.replace('correos-recibidos', 'correo'), endpoint.replace('correos-recibidos', 'send'), endpoint.replace('/empresas/', '/contactos/'), endpoint.replace('empresa-fixture', 'empresa%2Fotra'), endpoint.replace('empresa-fixture', 'empresa%2Efixture'), endpoint.replace('www.internetoperadores.com', 'evil.invalid'), endpoint.replace('https:', 'http:'), 'https://www.internetoperadores.com/api/admin/nominas/sync']) assert.equal(m365FichaLecturaRequestAllowed(req(url), read), false, url)
})
console.log(`\n${passed}/${passed} OK · sin servicios reales`)
