import { test } from 'node:test'
import assert from 'node:assert/strict'
import { config } from '../dist/index.js'

const NAMES = ['PILLDROPS', 'SANDFORGE', 'E2B', 'SANDBOX'].flatMap((p) => [`${p}_API_URL`, `${p}_API_KEY`])

function withEnv(vars, fn) {
  const saved = { ...process.env }
  for (const n of NAMES) delete process.env[n]
  process.env.SANDFORGE_CONFIG = '/nonexistent/config.json'
  Object.assign(process.env, vars)
  try { return fn() } finally { process.env = saved }
}

test('a key alone talks to the hosted API', () => {
  withEnv({ PILLDROPS_API_KEY: 'sf_live_x' }, () => {
    assert.deepEqual(config(), { apiUrl: 'https://pilldrops.com', key: 'sf_live_x' })
  })
})

test('PILLDROPS_API_URL still points it at a self-hosted server', () => {
  withEnv({ PILLDROPS_API_URL: 'http://localhost:8080/', PILLDROPS_API_KEY: 'k' }, () => {
    assert.equal(config().apiUrl, 'http://localhost:8080')
  })
})
