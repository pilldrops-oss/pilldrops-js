**English** · [Español](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.es.md) · [Português](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.pt-BR.md) · [Deutsch](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.de.md) · [Français](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.fr.md) · [日本語](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.ja.md)

# PillDrops JavaScript / TypeScript SDK

The Node.js client for [PillDrops](https://github.com/pilldrops-oss/pilldrops),
a self-hosted engine that runs untrusted code in isolated microVMs. Create a
sandbox, run commands and code in it, move files, start a server and get its
preview URL, pause and resume it.

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## Sign in

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

Self-hosting? Point it at your own server too:

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

Settings resolve from the options you pass, then `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY` (`E2B_*`, `SANDFORGE_*` and `SANDBOX_*` are read as
fallbacks, so code written for the E2B SDK runs unchanged), then
`~/.sandforge/config.json`. With no URL set, it uses `https://pilldrops.com`.

## Use it

```ts
import { Sandbox } from '@pilldrops/sdk'

const sb = await Sandbox.create({ template: 'python-3.11' })
try {
  console.log((await sb.run("python3 -c 'print(6*7)'")).stdout)   // 42
  await sb.writeFile('app/main.py', "print('hello')")              // relative to the sandbox home
  console.log((await sb.run('python3 app/main.py')).stdout)        // hello
  await sb.pause()
  await sb.resume()                                                // same memory, same processes
} finally {
  await sb.kill()
}

// A server, reachable at a preview URL
const app = await Sandbox.create({ template: 'node-20', start: 'npm start', ports: [3000] })
console.log(app.url, app.host(3000))
```

| | |
|---|---|
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | a new sandbox; `public: true` opens its previews without a token |
| `Sandbox.connect(id)` · `Sandbox.list()` | an existing one · all of them |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | the same result, with output passed to the callbacks as it is printed |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | files and directories |
| `sb.url` · `sb.host(port)` | preview URLs |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | lifecycle |
| `sb.metrics()` | resource use |
| `buildImage(contextDir, tag)` | build a custom image from a Dockerfile; launch it with `Sandbox.create({ image })` |

## Agents

Sandboxes from an agent template (`claude`, `codex`, ...) run a coding agent you
talk to in chats. This is enough to build your own chat or code-generation app.

```ts
import { Sandbox } from '@pilldrops/sdk'

const sb = await Sandbox.create({ template: 'claude', secretRefs: ['ANTHROPIC_API_KEY'], agentMode: 'autonomous' })

const turn = await sb.agent.run('write a fizzbuzz in fizz.py and run it', {
  thread: 'new',
  onText: (text) => process.stdout.write(text),       // live output
})
console.log(turn.state, turn.response, turn.cost_usd)

await sb.agent.run('now make it go to 30', { thread: turn.chat })   // same chat, same memory
console.log(await sb.agent.chats())                                   // title, turns, state, cost
```

`secretRefs` names vault secrets put in the sandbox's environment. Save your
model key in the vault first.

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | queue a task, stream its output, resolve with the finished turn |
| `sb.agent.ask(message, opts?)` | queue a task and return at once with `{ turn_id, seq }` |
| `sb.agent.events({ sinceSeq?, signal? })` | async iterator of live events (`turn.output`, `turn.finished`, `tool.started`, `approval.requested`, ...); break or abort to close it |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | one turn with its `response` and `cost_usd` · all, newest first · stop a running one |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | chats, read without waking a paused sandbox · rename or archive |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | for a chat started with `repo`: commit, push its branch, open a GitHub pull request; `{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | tool calls waiting for review in `guided` mode |
| `sb.agent.status()` | `{ agent, session }`: the agent, then session state, current turn, queue depth |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | a token for this sandbox only (`agent:read`, `agent:write`, `agent:approve`, ...); `token.secret` is returned once |

`thread` is `latest` (the default), `new`, or a chat id to continue that chat.
`new Agent(sandboxId)` reaches an existing sandbox's agent without `Sandbox.connect`.

A chat can work on a repo. It gets its own clone on its own `claude/...` branch,
and its changes can become a pull request. Set `GIT_TOKEN` in the sandbox, for
example with `secretRefs: ['GIT_TOKEN']`:

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

Give a script, a CI job or a teammate a token instead of your org key. A token
works only on the sandbox's own origin:

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

That origin answers browsers only from its own pages, so a web app keeps the
key on its server; see the
[agent chat example](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat).

## Webhooks

Get a signed POST when a sandbox in your org changes state. These take the org
API key.

```ts
import { createWebhook, verifyWebhookSignature } from '@pilldrops/sdk'

const { webhook, secret } = await createWebhook('https://example.com/hook', ['sandbox.ended'])
// store `secret` now: it is returned only here

// in your endpoint, with the raw request body
const ok = verifyWebhookSignature(secret, req.headers['x-pilldrops-timestamp'],
  req.headers['x-pilldrops-signature'], rawBody)
```

| | |
|---|---|
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | manage endpoints |
| `testWebhook(id)` | send one signed probe: `{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | pause or resume deliveries |
| `listWebhookDeliveries()` | recent deliveries, newest first |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | `true` when the signature matches and the timestamp is fresh |

Events: `sandbox.created`, `sandbox.ended`, `sandbox.paused`, `sandbox.resumed`,
`sandbox.checkpointed`, `sandbox.forked`, `sandbox.restarted`, `sandbox.crashed`,
`sandbox.out_of_memory`, `sandbox.unreachable`. The body is
`{ id, type, at, sandbox: { id, template }, data }`. Retries reuse `id` (also in
`x-pilldrops-delivery`), so dedupe on it.

## Functions

Deploy an HTTP handler that scales replicas on demand. These take the org API
key.

```ts
import { createFunction, invokeFunction, publicInvokeUrl } from '@pilldrops/sdk'

const fn = await createFunction({
  name: 'hello', template: 'node-20', start: 'node index.js', port: 3000, public: true,
  files: [{ path: 'index.js', content: "require('http').createServer((q, r) => r.end('hi')).listen(3000)" }],
})

const res = await invokeFunction('hello', { path: '/greet?to=you' })   // the handler's own Response
console.log(res.status, await res.text())

await fetch(publicInvokeUrl(fn))                                       // public: no key needed
```

| | |
|---|---|
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | read and remove |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | deploy; `idle_timeout: 0` keeps one replica warm |
| `updateFunction(name, changes)` | omitted fields keep their value; `env: {}` clears env, `public: false` turns key-less invoke off |
| `invokeFunction(name, { path?, method?, headers?, body? })` | a fetch `Response` with any status; it does not throw on a handler error |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | the key-less invoke URL; throws when the function is not public |
| `renameFunction(name, newName)` | the old name keeps invoking for 7 days |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | deployments newest first (the first runs); rollback throws a 409 `ApiError` when that code was not kept |

## Build and test

```bash
npm ci && npm run build && npm test
```

## License

[MIT](LICENSE).
