import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Sandbox } from '../dist/index.js'

test('a browser sandbox exposes its CDP URL', async () => {
  const cdp = 'wss://8000-sb-1.example.app/cdp?token=t'
  globalThis.fetch = async () => new Response(JSON.stringify({ id: 'sb-1', template: 'browser', status: 'running', cdp_url: cdp }), { status: 200 })
  const sbx = await Sandbox.connect('sb-1', { apiUrl: 'http://api', apiKey: 'k' })
  assert.equal(sbx.cdpUrl, cdp)
})
