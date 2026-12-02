[English](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.md) · **Español** · [Português](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.pt-BR.md) · [Deutsch](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.de.md) · [Français](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.fr.md) · [日本語](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.ja.md)

# SDK de JavaScript / TypeScript de PillDrops

El cliente de Node.js para [PillDrops](https://github.com/pilldrops-oss/pilldrops),
un motor autoalojado que ejecuta código no confiable en microVMs aisladas. Crea un
sandbox, ejecuta comandos y código en él, mueve archivos, inicia un servidor y obtén su
preview URL, pausa y reanuda el sandbox.

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## Iniciar sesión

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

¿Lo autoalojas? Apúntalo también a tu propio servidor:

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

La configuración se toma de las opciones que pasas, luego de `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY` (`E2B_*`, `SANDFORGE_*` y `SANDBOX_*` se leen como
respaldo, así que el código escrito para el SDK de E2B funciona sin cambios) y luego de
`~/.sandforge/config.json`. Si no hay URL configurada, usa `https://pilldrops.com`.

## Úsalo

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
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | un sandbox nuevo; `public: true` abre sus previews sin token |
| `Sandbox.connect(id)` · `Sandbox.list()` | uno existente · todos |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | el mismo resultado, con la salida pasada a los callbacks a medida que se imprime |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | archivos y directorios |
| `sb.url` · `sb.host(port)` | preview URLs |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | ciclo de vida |
| `sb.metrics()` | uso de recursos |
| `buildImage(contextDir, tag)` | construye una imagen personalizada a partir de un Dockerfile; lánzala con `Sandbox.create({ image })` |

## Agentes

Los sandboxes creados desde una plantilla de agente (`claude`, `codex`, ...) ejecutan un agente de código con el que
hablas en chats. Esto basta para construir tu propia app de chat o de generación de código.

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

`secretRefs` nombra secretos del vault que se ponen en el entorno del sandbox. Guarda primero
la clave de tu modelo en el vault.

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | encola una tarea, transmite su salida y resuelve con el turno terminado |
| `sb.agent.ask(message, opts?)` | encola una tarea y regresa de inmediato con `{ turn_id, seq }` |
| `sb.agent.events({ sinceSeq?, signal? })` | iterador asíncrono de eventos en vivo (`turn.output`, `turn.finished`, `tool.started`, `approval.requested`, ...); usa break o abort para cerrarlo |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | un turno con su `response` y su `cost_usd` · todos, del más reciente al más antiguo · detiene uno en curso |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | chats, leídos sin despertar un sandbox en pausa · renombrar o archivar |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | para un chat iniciado con `repo`: hace commit, hace push de su rama y abre un pull request en GitHub; `{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | llamadas a herramientas en espera de revisión en el modo `guided` |
| `sb.agent.status()` | `{ agent, session }`: el agente y luego el estado de la sesión, el turno actual y la profundidad de la cola |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | un token solo para este sandbox (`agent:read`, `agent:write`, `agent:approve`, ...); `token.secret` se devuelve una sola vez |

`thread` es `latest` (el valor predeterminado), `new` o el id de un chat para continuar ese chat.
`new Agent(sandboxId)` llega al agente de un sandbox existente sin `Sandbox.connect`.

Un chat puede trabajar en un repo. Obtiene su propio clon en su propia rama `claude/...`,
y sus cambios pueden convertirse en un pull request. Define `GIT_TOKEN` en el sandbox, por
ejemplo con `secretRefs: ['GIT_TOKEN']`:

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

Dale a un script, a un job de CI o a alguien de tu equipo un token en lugar de la clave de tu org. Un token
solo funciona en el origen propio del sandbox:

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

Ese origen solo responde a navegadores desde sus propias páginas, así que una app web guarda la
clave en su servidor; consulta el
[ejemplo de chat con agente](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat).

## Webhooks

Recibe un POST firmado cuando un sandbox de tu org cambia de estado. Estas llamadas usan la
API key de la org.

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
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | gestionar endpoints |
| `testWebhook(id)` | envía una prueba firmada: `{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | pausar o reanudar las entregas |
| `listWebhookDeliveries()` | entregas recientes, de la más reciente a la más antigua |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | `true` cuando la firma coincide y el timestamp es reciente |

Eventos: `sandbox.created`, `sandbox.ended`, `sandbox.paused`, `sandbox.resumed`,
`sandbox.checkpointed`, `sandbox.forked`, `sandbox.restarted`, `sandbox.crashed`,
`sandbox.out_of_memory`, `sandbox.unreachable`. El cuerpo es
`{ id, type, at, sandbox: { id, template }, data }`. Los reintentos reutilizan `id` (también en
`x-pilldrops-delivery`), así que deduplica con él.

## Funciones

Despliega un handler HTTP que escala réplicas según la demanda. Estas llamadas usan la API key
de la org.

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
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | leer y eliminar |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | desplegar; `idle_timeout: 0` mantiene una réplica caliente |
| `updateFunction(name, changes)` | los campos omitidos conservan su valor; `env: {}` borra el env, `public: false` desactiva la invocación sin clave |
| `invokeFunction(name, { path?, method?, headers?, body? })` | un `Response` de fetch con cualquier status; no lanza una excepción ante un error del handler |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | la URL de invocación sin clave; lanza una excepción si la función no es pública |
| `renameFunction(name, newName)` | el nombre anterior sigue invocando durante 7 días |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | despliegues del más reciente al más antiguo (el primero es el que corre); el rollback lanza un `ApiError` 409 cuando ese código no se conservó |

## Compilar y probar

```bash
npm ci && npm run build && npm test
```

## Licencia

[MIT](LICENSE).
