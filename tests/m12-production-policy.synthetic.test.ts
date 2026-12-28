import test from 'node:test'
import assert from 'node:assert/strict'
import { m12DeploymentEnabled, m12ProductionEnabled, m12StageEnabled } from '../lib/m12/policy'

// Perfil sintético: no conexión ni valores reales de infraestructura.
const production: Record<string, string | undefined> = {
  VERCEL: '1', VERCEL_ENV: 'production', NODE_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main',
  DATABASE_URL: 'postgresql://app@db.example.test/production_example',
}

test('el recorte Production exige el main real de Vercel y conserva el gate legacy cerrado', () => {
  assert.equal(m12ProductionEnabled(production), true)
  assert.equal(m12DeploymentEnabled(production), true)
  assert.equal(m12StageEnabled(production), false)
  assert.equal(m12DeploymentEnabled({}), false)
  assert.equal(m12DeploymentEnabled({ NODE_ENV: 'production' }), false)
})

test('Production M12 no abre destinos sin markers reales, otras ramas ni el Preview del candidato', () => {
  const rejected: Record<string, string | undefined>[] = [
    { VERCEL: undefined }, { VERCEL: '0' }, { VERCEL_ENV: undefined }, { VERCEL_ENV: 'preview' },
    { NODE_ENV: undefined }, { NODE_ENV: 'development' }, { VERCEL_GIT_COMMIT_REF: undefined },
    { VERCEL_GIT_COMMIT_REF: 'staging' }, { VERCEL_GIT_COMMIT_REF: 'rel/m12-production-selective-20261228' },
    { VERCEL_GIT_COMMIT_REF: 'rel/production-selective-20261228' }, { VERCEL_GIT_COMMIT_REF: 'feat/m17' },
  ]
  for (const change of rejected) {
    assert.equal(m12ProductionEnabled({ ...production, ...change }), false, JSON.stringify(change))
    assert.equal(m12DeploymentEnabled({ ...production, ...change }), false, JSON.stringify(change))
  }
})

test('Production M12 rechaza perfiles staging y URL ausente, inválida o con rol/base staging', () => {
  const rejected: Record<string, string | undefined>[] = [
    { FINANCE_STAGING_SANDBOX: '1' }, { DATABASE_URL: undefined }, { DATABASE_URL: '' },
    { DATABASE_URL: 'no-url' }, { DATABASE_URL: 'https://app@db.example.test/production_example' },
    { DATABASE_URL: 'postgresql://db.example.test/production_example' },
    { DATABASE_URL: 'postgresql://app@db.example.test/' },
    { DATABASE_URL: 'postgresql://io_staging_finanzas@db.example.test/production_example' },
    { DATABASE_URL: 'postgresql://app@db.example.test/io_staging_finanzas' },
    { DATABASE_URL: 'postgresql://io%5fstaging_finanzas@db.example.test/production_example' },
    { DATABASE_URL: 'postgresql://app@db.example.test/io%5fstaging_finanzas' },
  ]
  for (const change of rejected) {
    assert.equal(m12ProductionEnabled({ ...production, ...change }), false)
    assert.equal(m12DeploymentEnabled({ ...production, ...change }), false)
  }
})
