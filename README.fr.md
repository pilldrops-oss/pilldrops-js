[English](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.md) · [Español](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.es.md) · [Português](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.pt-BR.md) · [Deutsch](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.de.md) · **Français** · [日本語](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.ja.md)

# SDK JavaScript / TypeScript de PillDrops

Le client Node.js pour [PillDrops](https://github.com/pilldrops-oss/pilldrops),
un moteur auto-hébergé qui exécute du code non fiable dans des microVM isolées. Créez une
sandbox, exécutez-y des commandes et du code, déplacez des fichiers, démarrez un serveur et obtenez son
URL d’aperçu, mettez la sandbox en pause puis reprenez-la.

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## Se connecter

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

Vous auto-hébergez ? Pointez-le aussi vers votre propre serveur :

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

Les réglages viennent des options que vous passez, puis de `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY` (`E2B_*`, `SANDFORGE_*` et `SANDBOX_*` sont lues en
repli, donc le code écrit pour le SDK E2B fonctionne sans modification), puis de
`~/.sandforge/config.json`. Sans URL définie, il utilise `https://pilldrops.com`.

## Utilisation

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
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | une nouvelle sandbox ; `public: true` ouvre ses aperçus sans token |
| `Sandbox.connect(id)` · `Sandbox.list()` | une sandbox existante · toutes |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | le même résultat, la sortie étant transmise aux callbacks au fur et à mesure |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | fichiers et répertoires |
| `sb.url` · `sb.host(port)` | URL d’aperçu |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | cycle de vie |
| `sb.metrics()` | consommation de ressources |
| `buildImage(contextDir, tag)` | construit une image personnalisée à partir d’un Dockerfile ; lancez-la avec `Sandbox.create({ image })` |

## Agents

Les sandboxes créées à partir d’un template d’agent (`claude`, `codex`, ...) exécutent un agent de code avec lequel
vous discutez dans des chats. Cela suffit pour construire votre propre app de chat ou de génération de code.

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

`secretRefs` désigne les secrets du vault placés dans l’environnement de la sandbox. Enregistrez d’abord
la clé de votre modèle dans le vault.

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | met une tâche en file d’attente, diffuse sa sortie et se résout avec le tour terminé |
| `sb.agent.ask(message, opts?)` | met une tâche en file d’attente et rend la main aussitôt avec `{ turn_id, seq }` |
| `sb.agent.events({ sinceSeq?, signal? })` | itérateur asynchrone d’événements en direct (`turn.output`, `turn.finished`, `tool.started`, `approval.requested`, ...) ; break ou abort pour le fermer |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | un tour avec sa `response` et son `cost_usd` · tous, du plus récent au plus ancien · arrêter un tour en cours |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | chats, lus sans réveiller une sandbox en pause · renommer ou archiver |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | pour un chat démarré avec `repo` : commit, push de sa branche, ouverture d’une pull request GitHub ; `{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | appels d’outils en attente de validation en mode `guided` |
| `sb.agent.status()` | `{ agent, session }` : l’agent, puis l’état de la session, le tour en cours et la profondeur de la file |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | un token limité à cette sandbox (`agent:read`, `agent:write`, `agent:approve`, ...) ; `token.secret` n’est renvoyé qu’une fois |

`thread` vaut `latest` (par défaut), `new` ou l’id d’un chat pour poursuivre ce chat.
`new Agent(sandboxId)` atteint l’agent d’une sandbox existante sans `Sandbox.connect`.

Un chat peut travailler sur un repo. Il obtient son propre clone sur sa propre branche `claude/...`,
et ses modifications peuvent devenir une pull request. Définissez `GIT_TOKEN` dans la sandbox, par
exemple avec `secretRefs: ['GIT_TOKEN']` :

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

Donnez à un script, à un job de CI ou à un collègue un token plutôt que la clé de votre org. Un token
ne fonctionne que sur l’origine propre de la sandbox :

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

Cette origine ne répond aux navigateurs que depuis ses propres pages, donc une app web garde la
clé sur son serveur ; voir
[l’exemple de chat avec un agent](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat).

## Webhooks

Recevez un POST signé quand une sandbox de votre org change d’état. Ces appels utilisent la
clé API de l’org.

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
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | gérer les endpoints |
| `testWebhook(id)` | envoie une sonde signée : `{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | mettre en pause ou reprendre les livraisons |
| `listWebhookDeliveries()` | livraisons récentes, de la plus récente à la plus ancienne |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | `true` quand la signature correspond et que l’horodatage est récent |

Événements : `sandbox.created`, `sandbox.ended`, `sandbox.paused`, `sandbox.resumed`,
`sandbox.checkpointed`, `sandbox.forked`, `sandbox.restarted`, `sandbox.crashed`,
`sandbox.out_of_memory`, `sandbox.unreachable`. Le corps est
`{ id, type, at, sandbox: { id, template }, data }`. Les nouvelles tentatives réutilisent `id` (également dans
`x-pilldrops-delivery`), dédoublonnez donc sur cette valeur.

## Fonctions

Déployez un handler HTTP qui ajuste le nombre de réplicas à la demande. Ces appels utilisent la clé API
de l’org.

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
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | lire et supprimer |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | déployer ; `idle_timeout: 0` garde un réplica chaud |
| `updateFunction(name, changes)` | les champs omis gardent leur valeur ; `env: {}` vide l’env, `public: false` désactive l’appel sans clé |
| `invokeFunction(name, { path?, method?, headers?, body? })` | une `Response` fetch avec n’importe quel statut ; ne lève pas d’exception en cas d’erreur du handler |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | l’URL d’appel sans clé ; lève une exception si la fonction n’est pas publique |
| `renameFunction(name, newName)` | l’ancien nom reste appelable pendant 7 jours |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | déploiements du plus récent au plus ancien (le premier est celui qui tourne) ; le rollback lève une `ApiError` 409 quand ce code n’a pas été conservé |

## Build et tests

```bash
npm ci && npm run build && npm test
```

## Licence

[MIT](LICENSE).
