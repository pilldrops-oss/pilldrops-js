[English](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.md) · [Español](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.es.md) · [Português](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.pt-BR.md) · **Deutsch** · [Français](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.fr.md) · [日本語](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.ja.md)

# PillDrops JavaScript / TypeScript SDK

Der Node.js-Client für [PillDrops](https://github.com/pilldrops-oss/pilldrops),
eine Engine zum Selbsthosten, die nicht vertrauenswürdigen Code in isolierten microVMs ausführt. Erstelle eine
Sandbox, führe darin Befehle und Code aus, verschiebe Dateien, starte einen Server und hol dir seine
Preview-URL, pausiere die Sandbox und setze sie fort.

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## Anmelden

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

Du hostest selbst? Richte es zusätzlich auf deinen eigenen Server aus:

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

Einstellungen kommen zuerst aus den Optionen, die du übergibst, dann aus `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY` (`E2B_*`, `SANDFORGE_*` und `SANDBOX_*` werden als
Fallback gelesen, sodass Code für das E2B SDK unverändert läuft), dann aus
`~/.sandforge/config.json`. Ist keine URL gesetzt, wird `https://pilldrops.com` verwendet.

## Verwenden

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
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | eine neue Sandbox; `public: true` öffnet ihre Previews ohne Token |
| `Sandbox.connect(id)` · `Sandbox.list()` | eine bestehende · alle |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | dasselbe Ergebnis, die Ausgabe geht schon beim Schreiben an die Callbacks |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | Dateien und Verzeichnisse |
| `sb.url` · `sb.host(port)` | Preview-URLs |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | Lebenszyklus |
| `sb.metrics()` | Ressourcenverbrauch |
| `buildImage(contextDir, tag)` | baut ein eigenes Image aus einem Dockerfile; starte es mit `Sandbox.create({ image })` |

## Agents

Sandboxes aus einem Agent-Template (`claude`, `codex`, ...) führen einen Coding-Agent aus, mit dem
du in Chats sprichst. Das reicht, um deine eigene Chat- oder Codegenerierungs-App zu bauen.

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

`secretRefs` nennt Secrets aus dem Vault, die in die Umgebung der Sandbox gelegt werden. Speichere
deinen Modell-Key zuerst im Vault.

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | stellt eine Aufgabe in die Warteschlange, streamt ihre Ausgabe und liefert den fertigen Turn |
| `sb.agent.ask(message, opts?)` | stellt eine Aufgabe in die Warteschlange und kehrt sofort mit `{ turn_id, seq }` zurück |
| `sb.agent.events({ sinceSeq?, signal? })` | asynchroner Iterator über Live-Events (`turn.output`, `turn.finished`, `tool.started`, `approval.requested`, ...); mit break oder abort schließen |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | ein Turn mit `response` und `cost_usd` · alle, neueste zuerst · einen laufenden stoppen |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | Chats, gelesen ohne eine pausierte Sandbox zu wecken · umbenennen oder archivieren |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | für einen mit `repo` gestarteten Chat: committen, seinen Branch pushen, einen GitHub-Pull-Request öffnen; `{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | Tool-Aufrufe, die im Modus `guided` auf Freigabe warten |
| `sb.agent.status()` | `{ agent, session }`: der Agent, dann Session-Status, aktueller Turn und Länge der Warteschlange |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | ein Token nur für diese Sandbox (`agent:read`, `agent:write`, `agent:approve`, ...); `token.secret` wird nur einmal zurückgegeben |

`thread` ist `latest` (Standard), `new` oder eine Chat-ID, um diesen Chat fortzusetzen.
`new Agent(sandboxId)` erreicht den Agent einer bestehenden Sandbox ohne `Sandbox.connect`.

Ein Chat kann an einem Repo arbeiten. Er bekommt seinen eigenen Clone auf seinem eigenen Branch `claude/...`,
und seine Änderungen können zu einem Pull Request werden. Setze `GIT_TOKEN` in der Sandbox, zum
Beispiel mit `secretRefs: ['GIT_TOKEN']`:

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

Gib einem Skript, einem CI-Job oder einer Person aus deinem Team einen Token statt des Keys deiner Org. Ein Token
funktioniert nur auf dem eigenen Origin der Sandbox:

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

Dieser Origin antwortet Browsern nur von seinen eigenen Seiten aus, daher behält eine Web-App den
Key auf ihrem Server; siehe das
[Beispiel für einen Agent-Chat](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat).

## Webhooks

Erhalte einen signierten POST, wenn eine Sandbox in deiner Org ihren Zustand ändert. Diese Aufrufe nutzen den
API-Key der Org.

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
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | Endpoints verwalten |
| `testWebhook(id)` | sendet einen signierten Test: `{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | Zustellungen pausieren oder fortsetzen |
| `listWebhookDeliveries()` | letzte Zustellungen, neueste zuerst |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | `true`, wenn die Signatur passt und der Zeitstempel aktuell ist |

Events: `sandbox.created`, `sandbox.ended`, `sandbox.paused`, `sandbox.resumed`,
`sandbox.checkpointed`, `sandbox.forked`, `sandbox.restarted`, `sandbox.crashed`,
`sandbox.out_of_memory`, `sandbox.unreachable`. Der Body ist
`{ id, type, at, sandbox: { id, template }, data }`. Wiederholungen verwenden dieselbe `id` (auch in
`x-pilldrops-delivery`), dedupliziere also anhand dieser.

## Functions

Deploye einen HTTP-Handler, der Replikas nach Bedarf skaliert. Diese Aufrufe nutzen den API-Key
der Org.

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
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | lesen und entfernen |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | deployen; `idle_timeout: 0` hält eine Replika warm |
| `updateFunction(name, changes)` | weggelassene Felder behalten ihren Wert; `env: {}` leert env, `public: false` schaltet den Aufruf ohne Key ab |
| `invokeFunction(name, { path?, method?, headers?, body? })` | eine fetch-`Response` mit beliebigem Status; wirft bei einem Handler-Fehler keine Exception |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | die URL für den Aufruf ohne Key; wirft, wenn die Function nicht öffentlich ist |
| `renameFunction(name, newName)` | der alte Name funktioniert 7 Tage lang weiter |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | Deployments, neueste zuerst (das erste läuft); der Rollback wirft einen `ApiError` 409, wenn dieser Code nicht aufbewahrt wurde |

## Bauen und testen

```bash
npm ci && npm run build && npm test
```

## Lizenz

[MIT](LICENSE).
