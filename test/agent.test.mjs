import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Agent, ApiError, Sandbox } from '../dist/index.js'

const agent = new Agent('sb-1', { apiUrl: 'http://api', apiKey: 'k' })

function fakeFetch(reply, status = 200) {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body), auth: init.headers.Authorization })
    return new Response(JSON.stringify(reply), { status })
  }
  return calls
}

// Serves the SSE chunks for the events URL and `turn` for everything else.
function fakeStream(chunks, turn) {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) })
    if (init.method === 'POST') return new Response(JSON.stringify({ turn_id: 't-2', state: 'queued', seq: 7 }), { status: 202 })
    if (!url.includes('/events')) return new Response(JSON.stringify(turn))
    const body = new ReadableStream({
      start(c) {
        for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk))
        c.close()
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  }
  return calls
}

const sse = (ev) => `id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`

test('agent methods send the right requests', async () => {
  const base = 'http://api/v1/sandboxes/sb-1/agent'

  let calls = fakeFetch({ turn_id: 't-1', state: 'queued', seq: 3 }, 202)
  assert.equal((await agent.ask('hi', { thread: 'new', wake: false })).turn_id, 't-1')
  assert.deepEqual(calls[0], { url: `${base}/turns`, method: 'POST', body: { message: 'hi', thread: 'new', wake: false }, auth: 'Bearer k' })

  calls = fakeFetch({ turns: [{ id: 't-1' }] })
  assert.deepEqual(await agent.turns(), [{ id: 't-1' }])
  assert.equal(calls[0].url, `${base}/turns`)

  calls = fakeFetch({ id: 't-1', response: 'ok' })
  assert.equal((await agent.turn('t-1')).response, 'ok')
  assert.equal(calls[0].url, `${base}/turns/t-1`)

  calls = fakeFetch({ status: 'interrupting' })
  await agent.interrupt('t-1', 5)
  assert.deepEqual(calls[0], { url: `${base}/turns/t-1/interrupt`, method: 'POST', body: { grace_seconds: 5 }, auth: 'Bearer k' })

  calls = fakeFetch({ chats: [{ id: 't-1', title: 'hi' }] })
  assert.deepEqual(await agent.chats(), [{ id: 't-1', title: 'hi' }])
  assert.equal(calls[0].url, `${base}/chats`)

  calls = fakeFetch({ id: 't-1', archived: true })
  await agent.updateChat('t-1', { archived: true })
  assert.deepEqual(calls[0], { url: `${base}/chats/t-1`, method: 'PATCH', body: { archived: true }, auth: 'Bearer k' })

  calls = fakeFetch({ decision: 'allow' })
  await agent.decide('ap-1', 'allow')
  assert.deepEqual(calls[0], { url: `${base}/approvals/ap-1`, method: 'POST', body: { decision: 'allow' }, auth: 'Bearer k' })

  calls = fakeFetch({ token: { id: 'tok-1', secret: 's' } }, 201)
  assert.equal((await agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })).token.secret, 's')
  assert.deepEqual(calls[0], {
    url: `${base}/tokens`, method: 'POST', body: { scopes: ['agent:read', 'agent:write'], ttl_seconds: 3600 }, auth: 'Bearer k',
  })
})

test('events parses frames split across chunks and skips keepalives', async () => {
  const one = sse({ seq: 1, type: 'turn.started', turn_id: 't-1' })
  const two = sse({ seq: 2, type: 'turn.output', turn_id: 't-1', payload: { text: 'a\nb' } })
  const calls = fakeStream([one.slice(0, 9), one.slice(9) + ': keepalive\n\n' + two.slice(0, 20), two.slice(20)])
  const seen = []
  for await (const ev of agent.events({ sinceSeq: 0 })) seen.push(ev)
  assert.deepEqual(seen.map((ev) => ev.seq), [1, 2])
  assert.equal(seen[1].payload.text, 'a\nb')
  assert.equal(calls[0].url, 'http://api/v1/sandboxes/sb-1/agent/events?since_seq=0')
})

test('run streams only its own turn and returns the finished turn', async () => {
  const calls = fakeStream([
    sse({ seq: 8, type: 'turn.output', turn_id: 't-1', payload: { text: 'other turn' } }),
    sse({ seq: 9, type: 'turn.output', turn_id: 't-2', payload: { text: 'hel' } }),
    sse({ seq: 10, type: 'turn.output', turn_id: 't-2', payload: { text: 'lo' } }),
    sse({ seq: 11, type: 'turn.finished', turn_id: 't-2' }),
    sse({ seq: 12, type: 'turn.output', turn_id: 't-2', payload: { text: 'after the end' } }),
  ], { id: 't-2', state: 'done', response: 'hello' })
  let text = ''
  const turn = await agent.run('say hello', { thread: 'new', onText: (t) => { text += t } })
  assert.equal(text, 'hello')
  assert.equal(turn.response, 'hello')
  assert.deepEqual(calls.map((c) => c.url), [
    'http://api/v1/sandboxes/sb-1/agent/turns',
    'http://api/v1/sandboxes/sb-1/agent/events?since_seq=7',
    'http://api/v1/sandboxes/sb-1/agent/turns/t-2',
  ])
  assert.deepEqual(calls[0].body, { message: 'say hello', thread: 'new' })
})

test('agent errors carry the status', async () => {
  fakeFetch({ error: 'sandbox not found', code: 'not_found' }, 404)
  await assert.rejects(agent.chats(), (err) => err instanceof ApiError && err.status === 404)
})

test('ask waits for a starting agent and gives up on other errors', async () => {
  const starting = JSON.stringify({ code: 'agent_unreachable', error: 'the agent supervisor is not answering' })
  let tries = 0
  globalThis.fetch = async () => {
    tries++
    return tries < 3 ? new Response(starting, { status: 503 }) : new Response(JSON.stringify({ turn_id: 't-1', seq: 1 }), { status: 202 })
  }
  assert.equal((await agent.ask('hi')).turn_id, 't-1')
  assert.equal(tries, 3)

  tries = 0
  fakeFetch({ code: 'payment_required', error: 'spend cap' }, 402)
  await assert.rejects(agent.ask('hi'), (err) => err.status === 402)

  globalThis.fetch = async () => { tries++; return new Response(starting, { status: 503 }) }
  await assert.rejects(agent.ask('hi', { startupWaitMs: 0 }), (err) => err.status === 503)
  assert.equal(tries, 1)
})

test('create sends the agent options', async () => {
  const calls = fakeFetch({ id: 'sb-2' }, 201)
  const sb = await Sandbox.create({ template: 'claude', secretRefs: ['ANTHROPIC_API_KEY'], agentMode: 'autonomous', apiUrl: 'http://api', apiKey: 'k' })
  assert.deepEqual(calls[0].body, { template: 'claude', client: 'sdk', secret_refs: ['ANTHROPIC_API_KEY'], agent_mode: 'autonomous' })
  assert.equal(sb.agent.sandboxId, 'sb-2')
})

test('an agent token talks to the sandbox origin', async () => {
  const origin = new Agent('sb-1', { apiUrl: 'https://agent-sb-1.example.app', apiKey: 'sfa_tok' })
  const calls = fakeFetch({ chats: [] })
  await origin.chats()
  assert.deepEqual(calls[0], { url: 'https://agent-sb-1.example.app/v1/agent/chats', method: 'GET', body: undefined, auth: 'Bearer sfa_tok' })
})

test('a chat can start on a repo and become a pull request', async () => {
  const base = 'http://api/v1/sandboxes/sb-1/agent'
  let calls = fakeFetch({ turn_id: 't-1', state: 'queued', seq: 3 }, 202)
  await agent.ask('fix the build', { thread: 'new', repo: 'https://github.com/acme/app', ref: 'main' })
  assert.deepEqual(calls[0].body, { message: 'fix the build', thread: 'new', repo: 'https://github.com/acme/app', ref: 'main' })

  calls = fakeFetch({ url: 'https://github.com/acme/app/pull/7', number: 7, branch: 'claude/fix-a1', base: 'main' }, 201)
  assert.equal((await agent.pullRequest('t-1', { draft: true })).number, 7)
  assert.deepEqual(calls[0], { url: `${base}/chats/t-1/pull-request`, method: 'POST', body: { draft: true }, auth: 'Bearer k' })
})
