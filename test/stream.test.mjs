import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Sandbox } from '../dist/index.js'

const sse = (frames) => frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')

test('runStream calls back per frame and returns the collected result', async () => {
  const body = sse([
    { type: 'stdout', data: 'one\n' },
    { type: 'stderr', data: 'warn\n' },
    { type: 'stdout', data: 'two\n' },
    { type: 'exit', code: 3, truncated: false },
  ])
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init })
    if (url.endsWith('/exec/stream')) {
      // Split mid-frame to check that frames are reassembled across chunks.
      const enc = new TextEncoder()
      return new Response(new ReadableStream({
        start(c) { c.enqueue(enc.encode(body.slice(0, 15))); c.enqueue(enc.encode(body.slice(15))); c.close() },
      }), { status: 200 })
    }
    return new Response(JSON.stringify({ id: 'sb-1' }), { status: 200 })
  }
  const sbx = await Sandbox.connect('sb-1', { apiUrl: 'http://api', apiKey: 'k' })
  const seen = []
  const r = await sbx.runStream('make', { onStdout: (d) => seen.push(['out', d]), onStderr: (d) => seen.push(['err', d]) })
  assert.deepEqual(seen, [['out', 'one\n'], ['err', 'warn\n'], ['out', 'two\n']])
  assert.equal(r.stdout, 'one\ntwo\n')
  assert.equal(r.stderr, 'warn\n')
  assert.equal(r.exitCode, 3)
  assert.deepEqual(JSON.parse(calls.at(-1).init.body), { cmd: 'make', cwd: '', timeout: 60 })
})

test('create sends public only when asked', async () => {
  const bodies = []
  globalThis.fetch = async (url, init = {}) => {
    bodies.push(JSON.parse(init.body))
    return new Response(JSON.stringify({ id: 'sb-1' }), { status: 200 })
  }
  await Sandbox.create({ apiUrl: 'http://api', apiKey: 'k', public: true })
  await Sandbox.create({ apiUrl: 'http://api', apiKey: 'k' })
  assert.equal(bodies[0].public, true)
  assert.equal('public' in bodies[1], false)
})
