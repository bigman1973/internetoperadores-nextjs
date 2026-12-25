import test from 'node:test'
import assert from 'node:assert/strict'
import { readM12Mailbox, type M12MailboxProviders } from './outlook'

function fixture() {
  const calls: string[] = []
  const providers: M12MailboxProviders = {
    identity: async () => { calls.push('identity'); return { id: 7, activo: true, email: 'own@example.com' } },
    status: async () => { calls.push('status'); return { enabled: true, connected: true, lectura: true, mailRead: true, email: 'own@example.com' } },
    addresses: async () => { calls.push('addresses'); return ['persisted@example.net'] },
    token: async email => { calls.push('token'); return { accessToken: 'FAKE-NOT-A-SECRET', mailbox: email } },
    messages: async (token, addresses, since) => { calls.push('messages'); assert.equal(token, 'FAKE-NOT-A-SECRET'); assert.deepEqual(addresses, ['persisted@example.net']); assert.ok(since instanceof Date); return { ok: true, correos: [{ id: 'fake1', recibido: '2026-12-20T10:00:00Z', asunto: 'Respuesta real del proveedor falso', extracto: 'Prueba', de: 'persisted@example.net', deNombre: 'Contacto' }] } },
  }
  return { providers, calls }
}

test('impersonation denegada antes de identidad, conexión, token y Graph', async () => {
  const { providers, calls } = fixture()
  await assert.rejects(readM12Mailbox(7, true, providers), { status: 403 })
  assert.deepEqual(calls, [])
})

test('conexión sin Mail.Read queda invisible y no obtiene token ni direcciones', async () => {
  const { providers, calls } = fixture()
  providers.status = async () => ({ enabled: true, connected: true, lectura: true, mailRead: false, email: 'own@example.com' })
  assert.deepEqual(await readM12Mailbox(7, false, providers), { visible: false, eventos: [] })
  assert.deepEqual(calls, ['identity'])
})

test('identidad inactiva o buzón distinto no accede a correo', async () => {
  const first = fixture()
  first.providers.identity = async () => ({ id: 7, activo: false, email: 'own@example.com' })
  await assert.rejects(readM12Mailbox(7, false, first.providers), { status: 403 })
  assert.deepEqual(first.calls, [])
  const second = fixture()
  second.providers.status = async () => ({ enabled: true, connected: true, lectura: true, mailRead: true, email: 'other@example.com' })
  assert.equal((await readM12Mailbox(7, false, second.providers)).visible, false)
  assert.deepEqual(second.calls, ['identity'])
})

test('reutiliza correo propio real y nunca entrega el token en DTO', async () => {
  const { providers, calls } = fixture()
  const result = await readM12Mailbox(7, false, providers, new Date('2026-12-24T00:00:00Z'))
  assert.equal(result.visible, true)
  assert.equal(result.eventos[0].titulo, 'Respuesta real del proveedor falso')
  assert.match(result.aviso!, /Cobertura parcial/)
  assert.ok(!JSON.stringify(result).includes('FAKE-NOT-A-SECRET'))
  assert.deepEqual(calls, ['identity', 'status', 'addresses', 'token', 'messages'])
})

test('fallo del proveedor devuelve error seguro sin texto de credenciales', async () => {
  const { providers } = fixture()
  providers.token = async () => { throw new Error('token=FAKE-NOT-A-SECRET') }
  await assert.rejects(readM12Mailbox(7, false, providers), error => {
    assert.equal((error as { status: number }).status, 503)
    assert.ok(!(error as Error).message.includes('FAKE-NOT-A-SECRET'))
    return true
  })
})
