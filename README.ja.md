[English](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.md) · [Español](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.es.md) · [Português](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.pt-BR.md) · [Deutsch](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.de.md) · [Français](https://github.com/pilldrops-oss/pilldrops-js/blob/main/README.fr.md) · **日本語**

# PillDrops JavaScript / TypeScript SDK

[PillDrops](https://github.com/pilldrops-oss/pilldrops) 用の Node.js クライアントです。
PillDrops は、信頼できないコードを隔離された microVM で実行するセルフホスト型のエンジンです。
サンドボックスを作成し、その中でコマンドやコードを実行し、ファイルを移動し、サーバーを起動してプレビューURLを取得し、
一時停止と再開ができます。

```bash
npm install @pilldrops/sdk          # Node 18+, ES modules
```

## サインイン

```bash
export PILLDROPS_API_KEY=sf_live_...                     # from pilldrops.com/dashboard
```

セルフホストしていますか？ その場合は自分のサーバーも指定します。

```bash
export PILLDROPS_API_URL=http://localhost:8080          # your PillDrops server
export PILLDROPS_API_KEY=$(cat /var/lib/sandboxd/bootstrap.key)
```

設定は、渡したオプション、次に `PILLDROPS_API_URL` /
`PILLDROPS_API_KEY`（`E2B_*`、`SANDFORGE_*`、`SANDBOX_*` もフォールバックとして読み込むため、
E2B SDK 向けに書いたコードはそのまま動きます）、最後に
`~/.sandforge/config.json` の順に解決されます。URL が設定されていない場合は `https://pilldrops.com` を使います。

## 使い方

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
| `Sandbox.create({ template, image, start, ports, env, vcpu, memMb, storageMb, timeout, public })` | 新しいサンドボックス。`public: true` にするとトークンなしでプレビューを開けます |
| `Sandbox.connect(id)` · `Sandbox.list()` | 既存のサンドボックス · すべてのサンドボックス |
| `sb.run(cmd, cwd?, timeout?)` · `sb.runCode(code, lang)` | `{ stdout, stderr, exitCode, truncated, ok }` |
| `sb.runStream(cmd, { cwd?, timeout?, env?, onStdout?, onStderr? })` | 同じ結果を返し、出力は表示されるそばからコールバックに渡されます |
| `sb.writeFile` · `sb.readFile` · `sb.upload(localDir, remoteDir)` | ファイルとディレクトリ |
| `sb.url` · `sb.host(port)` | プレビューURL |
| `sb.pause()` · `sb.resume()` · `sb.setTimeout(s)` · `sb.kill()` | ライフサイクル |
| `sb.metrics()` | リソース使用量 |
| `buildImage(contextDir, tag)` | Dockerfile からカスタムイメージをビルドします。`Sandbox.create({ image })` で起動します |

## エージェント

エージェントテンプレート（`claude`、`codex` など）から作ったサンドボックスでは、チャットで対話するコーディングエージェントが動きます。
これだけで独自のチャットアプリやコード生成アプリを作れます。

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

`secretRefs` には、サンドボックスの環境に入れる vault のシークレットを指定します。先に
モデルのキーを vault に保存してください。

| | |
|---|---|
| `sb.agent.run(message, { thread?, mode?, priority?, wake?, repo?, ref?, onText? })` | タスクをキューに入れ、出力をストリーミングし、完了したターンで解決します |
| `sb.agent.ask(message, opts?)` | タスクをキューに入れ、すぐに `{ turn_id, seq }` を返します |
| `sb.agent.events({ sinceSeq?, signal? })` | ライブイベント（`turn.output`、`turn.finished`、`tool.started`、`approval.requested` など）の非同期イテレーター。break または abort で閉じます |
| `sb.agent.turn(id)` · `sb.agent.turns()` · `sb.agent.interrupt(id, graceSeconds?)` | `response` と `cost_usd` を含む 1 つのターン · 新しい順のすべてのターン · 実行中のターンの停止 |
| `sb.agent.chats()` · `sb.agent.updateChat(id, { title?, archived? })` | 一時停止中のサンドボックスを起こさずに読めるチャット · 名前の変更またはアーカイブ |
| `sb.agent.pullRequest(chatId, { title?, body?, draft? })` | `repo` 付きで開始したチャットについて、コミットしてブランチを push し、GitHub のプルリクエストを作成します。`{ url, number, branch, base }` |
| `sb.agent.approvals()` · `sb.agent.decide(id, 'allow' \| 'deny', remember?)` | `guided` モードで承認待ちのツール呼び出し |
| `sb.agent.status()` | `{ agent, session }`：エージェント、次にセッションの状態、現在のターン、キューの深さ |
| `sb.agent.createToken(scopes, { label?, ttlSeconds? })` | このサンドボックス専用のトークン（`agent:read`、`agent:write`、`agent:approve` など）。`token.secret` は一度だけ返されます |

`thread` は `latest`（デフォルト）、`new`、または続けたいチャットの id です。
`new Agent(sandboxId)` を使うと、`Sandbox.connect` なしで既存のサンドボックスのエージェントにアクセスできます。

チャットはリポジトリ上で作業できます。チャットごとに専用の `claude/...` ブランチ上の専用クローンを持ち、
その変更をプルリクエストにできます。サンドボックスに `GIT_TOKEN` を設定してください。
たとえば `secretRefs: ['GIT_TOKEN']` を使います。

```ts
const turn = await sb.agent.run('fix the failing test', { thread: 'new', repo: 'https://github.com/you/app' })
const pr = await sb.agent.pullRequest(turn.chat!, { draft: true })
console.log(pr.url)
```

スクリプト、CI ジョブ、チームメイトには、組織のキーではなくトークンを渡してください。トークンは
サンドボックス自身のオリジンでのみ使えます。

```ts
const { token } = await sb.agent.createToken(['agent:read', 'agent:write'], { ttlSeconds: 3600 })
const agent = new Agent(sb.id, { apiUrl: `https://agent-${sb.id}.pilldrops.app`, apiKey: token.secret })
await agent.run('run the tests')
```

このオリジンはブラウザーに対して自身のページからのリクエストにしか応答しないため、Web アプリではキーを
サーバー側に置きます。詳しくは
[エージェントチャットのサンプル](https://github.com/pilldrops-oss/pilldrops-examples/tree/main/09-agent-chat)を参照してください。

## Webhook

組織内のサンドボックスの状態が変わると、署名付きの POST を受け取れます。これらには組織の
API キーが必要です。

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
| `listWebhooks()` · `createWebhook(url, events)` · `deleteWebhook(id)` | エンドポイントの管理 |
| `testWebhook(id)` | 署名付きのテストを 1 件送信します：`{ ok, status, error? }` |
| `setWebhookEnabled(id, enabled)` | 配信の一時停止または再開 |
| `listWebhookDeliveries()` | 最近の配信（新しい順） |
| `verifyWebhookSignature(secret, timestamp, signature, body, toleranceSeconds = 300)` | 署名が一致し、タイムスタンプが新しい場合に `true` |

イベント：`sandbox.created`、`sandbox.ended`、`sandbox.paused`、`sandbox.resumed`、
`sandbox.checkpointed`、`sandbox.forked`、`sandbox.restarted`、`sandbox.crashed`、
`sandbox.out_of_memory`、`sandbox.unreachable`。ボディは
`{ id, type, at, sandbox: { id, template }, data }` です。再試行では同じ `id` が使われる（
`x-pilldrops-delivery` にも入ります）ため、これで重複を除いてください。

## Functions

需要に応じてレプリカをスケールする HTTP ハンドラーをデプロイします。これらには組織の API キーが
必要です。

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
| `listFunctions()` · `getFunction(name)` · `deleteFunction(name)` | 取得と削除 |
| `createFunction({ name, start, template?, port?, vcpu?, memory_mb?, max_replicas?, replica_concurrency?, idle_timeout?, public?, env?, files? })` | デプロイ。`idle_timeout: 0` でレプリカを 1 つウォームに保ちます |
| `updateFunction(name, changes)` | 省略したフィールドは値を維持します。`env: {}` で env をクリアし、`public: false` でキーなしの呼び出しを無効にします |
| `invokeFunction(name, { path?, method?, headers?, body? })` | 任意のステータスを持つ fetch の `Response`。ハンドラーのエラーでは例外を投げません |
| `publicInvokeUrl(fn \| publicId, apiUrl?)` | キーなしで呼び出せる URL。関数が公開されていない場合は例外を投げます |
| `renameFunction(name, newName)` | 古い名前でも 7 日間は呼び出せます |
| `listFunctionDeployments(name)` · `rollbackFunction(name, deploymentId)` | 新しい順のデプロイ（先頭が実行中）。そのコードが保持されていない場合、ロールバックは 409 の `ApiError` を投げます |

## ビルドとテスト

```bash
npm ci && npm run build && npm test
```

## ライセンス

[MIT](LICENSE)。
