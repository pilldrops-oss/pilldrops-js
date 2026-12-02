[English](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.md) · [Español](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.es.md) · **Português** · [Deutsch](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.de.md) · [Français](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.fr.md) · [日本語](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.ja.md)

# SDK JavaScript / TypeScript do PillDrops

O cliente Node.js para o [PillDrops](https://github.com/pilldrops-oss/pilldrops),
um motor que você hospeda por conta própria e que roda código não confiável em microVMs isoladas. Crie um
sandbox, rode comandos e código nele, mova arquivos, inicie um servidor e obtenha a
URL de preview dele, pause e retome o sandbox.

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## Entrar

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

Faz self-host? Aponte também para o seu próprio servidor:

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

As configurações vêm das opções que você passa, depois de `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY` (`E2B_*`, `SANDFORGE_*` e `SANDBOX_*` são lidas como
fallback, então código escrito para o SDK da E2B roda sem mudanças) e depois de
`~/.sandforge/config.json`. Sem URL definida, ele usa `https://pilldrops.com`.

## Como usar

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
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | um novo sandbox; `public: true` abre os previews dele sem token |
| `Sandbox.connect(id)` · `Sandbox.list()` | um existente · todos eles |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | o mesmo resultado, com a saída passada aos callbacks à medida que é impressa |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | arquivos e diretórios |
| `sb.url` · `sb.host(port)` | URLs de preview |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | ciclo de vida |
| `sb.metrics()` | uso de recursos |
| `buildImage(contextDir, tag)` | cria uma imagem personalizada a partir de um Dockerfile; inicie com `Sandbox.create({ image })` |

## Agentes

Sandboxes criados a partir de um template de agente (`claude`, `codex`, ...) rodam um agente de código com quem
você conversa em chats. Isso basta para criar seu próprio app de chat ou de geração de código.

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

`secretRefs` indica secrets do vault colocados no ambiente do sandbox. Salve antes
a chave do seu modelo no vault.

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | enfileira uma tarefa, transmite a saída dela e resolve com o turno concluído |
| `sb.agent.ask(message, opts?)` | enfileira uma tarefa e retorna na hora com `{ turn_id, seq }` |
| `sb.agent.events({ sinceSeq?, signal? })` | iterador assíncrono de eventos ao vivo (`turn.output`, `turn.finished`, `tool.started`, `approval.requested`, ...); use break ou abort para fechá-lo |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | um turno com a `response` e o `cost_usd` dele · todos, do mais recente ao mais antigo · interrompe um em andamento |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | chats, lidos sem acordar um sandbox pausado · renomear ou arquivar |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | para um chat iniciado com `repo`: faz commit, faz push da branch dele e abre um pull request no GitHub; `{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | chamadas de ferramenta aguardando revisão no modo `guided` |
| `sb.agent.status()` | `{ agent, session }`: o agente e, em seguida, o estado da sessão, o turno atual e o tamanho da fila |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | um token só para este sandbox (`agent:read`, `agent:write`, `agent:approve`, ...); `token.secret` é retornado uma única vez |

`thread` é `latest` (o padrão), `new` ou o id de um chat para continuar esse chat.
`new Agent(sandboxId)` acessa o agente de um sandbox existente sem `Sandbox.connect`.

Um chat pode trabalhar em um repo. Ele ganha o próprio clone na própria branch `claude/...`,
e as mudanças dele podem virar um pull request. Defina `GIT_TOKEN` no sandbox, por
exemplo com `secretRefs: ['GIT_TOKEN']`:

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

Dê a um script, a um job de CI ou a alguém do time um token em vez da chave da sua org. Um token
só funciona na origem do próprio sandbox:

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

Essa origem só responde a navegadores a partir das próprias páginas, então um app web mantém a
chave no servidor dele; veja o
[exemplo de chat com agente](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat).

## Webhooks

Receba um POST assinado quando um sandbox da sua org mudar de estado. Estas chamadas usam a
API key da org.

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
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | gerenciar endpoints |
| `testWebhook(id)` | envia um teste assinado: `{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | pausar ou retomar as entregas |
| `listWebhookDeliveries()` | entregas recentes, da mais recente à mais antiga |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | `true` quando a assinatura confere e o timestamp é recente |

Eventos: `sandbox.created`, `sandbox.ended`, `sandbox.paused`, `sandbox.resumed`,
`sandbox.checkpointed`, `sandbox.forked`, `sandbox.restarted`, `sandbox.crashed`,
`sandbox.out_of_memory`, `sandbox.unreachable`. O corpo é
`{ id, type, at, sandbox: { id, template }, data }`. As novas tentativas reutilizam o `id` (também em
`x-pilldrops-delivery`), então use-o para eliminar duplicatas.

## Funções

Faça o deploy de um handler HTTP que escala réplicas sob demanda. Estas chamadas usam a API key
da org.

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
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | ler e remover |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | deploy; `idle_timeout: 0` mantém uma réplica aquecida |
| `updateFunction(name, changes)` | campos omitidos mantêm o valor; `env: {}` limpa o env, `public: false` desativa a invocação sem chave |
| `invokeFunction(name, { path?, method?, headers?, body? })` | uma `Response` do fetch com qualquer status; não lança exceção em erro do handler |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | a URL de invocação sem chave; lança exceção quando a função não é pública |
| `renameFunction(name, newName)` | o nome antigo continua invocando por 7 dias |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | deploys do mais recente ao mais antigo (o primeiro é o que roda); o rollback lança um `ApiError` 409 quando esse código não foi mantido |

## Build e testes

```bash
npm ci && npm run build && npm test
```

## Licença

[MIT](LICENSE).
