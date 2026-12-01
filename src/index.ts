/**
 * PillDrops — JavaScript/TypeScript SDK for AI-native sandboxes (pilldrops.com).
 *
 * ```ts
 * import { Sandbox } from '@pilldrops/sdk'
 *
 * const sb = await Sandbox.create({ template: 'python-3.11' })
 * const r = await sb.run("python3 -c 'print(2+2)'")
 * console.log(r.stdout)          // 4
 * await sb.upload('./app', 'app')
 * await sb.kill()
 *
 * // App server + public preview URL:
 * const app = await Sandbox.create({ template: 'node-20', start: 'npm run dev', ports: [3000] })
 * console.log(app.url)           // https://.../preview/<id>/3000/
 * ```
 *
 * Credentials resolve from (in order): explicit opts, PILLDROPS_API_URL/
 * PILLDROPS_API_KEY env (SANDFORGE_/E2B_/SANDBOX_ fallbacks), then
 * ~/.sandforge/config.json (written by `pilldrops login`); the URL defaults to https://pilldrops.com.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHmac, timingSafeEqual } from 'node:crypto'

/** An HTTP failure from the PillDrops API, with the status and the response body. */
export class ApiError extends Error {
  readonly status: number
  readonly body: string
  constructor(message: string, status: number, body: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

async function apiError(res: Response, message: (body: string) => string): Promise<ApiError> {
  const body = await res.text()
  return new ApiError(message(body), res.status, body)
}

export interface Config {
  apiUrl: string
  key: string
}

const DEFAULT_API_URL = 'https://pilldrops.com'

export function config(): Config {
  const env = (n: string) => process.env[n] || ''
  let apiUrl = env('PILLDROPS_API_URL') || env('SANDFORGE_API_URL') || env('E2B_API_URL') || env('SANDBOX_API_URL')
  let key = env('PILLDROPS_API_KEY') || env('SANDFORGE_API_KEY') || env('E2B_API_KEY') || env('SANDBOX_API_KEY')
  if (!apiUrl || !key) {
    try {
      const p = process.env.SANDFORGE_CONFIG || join(homedir(), '.sandforge', 'config.json')
      const c = JSON.parse(readFileSync(p, 'utf8'))
      apiUrl = apiUrl || c.api_url || ''
      key = key || c.key || ''
    } catch { /* not logged in — caller must pass creds */ }
  }
  return { apiUrl: (apiUrl || DEFAULT_API_URL).replace(/\/+$/, ''), key }
}

export interface CreateOptions {
  template?: string
  image?: string
  start?: string
  ports?: number[]
  env?: Record<string, string> | string[]
  vcpu?: number
  memMb?: number
  storageMb?: number
  timeout?: number
  /** Vault secrets put in the sandbox's environment by name, e.g. ANTHROPIC_API_KEY for an agent template. */
  secretRefs?: string[]
  /** The autonomy posture an agent template starts in. */
  agentMode?: AgentMode
  /** Previews open without a token, so the URL can be shared or opened in any browser. */
  public?: boolean
  apiUrl?: string
  apiKey?: string
}

export interface RunStreamOptions {
  cwd?: string
  timeout?: number
  env?: Record<string, string>
  onStdout?: (data: string) => void
  onStderr?: (data: string) => void
}

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number
  truncated: boolean
  readonly ok: boolean
}

function mkResult(d: any): ExecResult {
  const exitCode = d.exit_code ?? -1
  return {
    stdout: d.stdout ?? '',
    stderr: d.stderr ?? '',
    exitCode,
    truncated: d.truncated ?? false,
    get ok() { return exitCode === 0 },
  }
}

export class Sandbox {
  readonly id: string
  private base: string
  private key: string
  private info: any

  private constructor(id: string, base: string, key: string, info: any) {
    this.id = id
    this.base = base
    this.key = key
    this.info = info || {}
  }

  /** Public preview URL for the app port (undefined until a port is published). */
  get url(): string | undefined { return this.info.url || this.info.app_url }
  /** WebSocket URL for Chrome DevTools Protocol on `browser` sandboxes; it carries its own token. */
  get cdpUrl(): string | undefined { return this.info.cdp_url }
  get template(): string { return this.info.template || '' }
  get status(): string { return this.info.status || this.info.state || '' }

  static async create(opts: CreateOptions = {}): Promise<Sandbox> {
    const cfg = config()
    const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
    const key = opts.apiKey || cfg.key
    if (!base) throw new Error('no API URL — set PILLDROPS_API_URL to your PillDrops server')

    const body: Record<string, unknown> = { template: opts.template || 'python-3.11', client: 'sdk' }
    if (opts.image) body.image = opts.image
    if (opts.start) body.start = opts.start
    if (opts.ports?.length) body.ports = opts.ports
    if (opts.env) {
      body.env = Array.isArray(opts.env) ? opts.env
        : Object.entries(opts.env).map(([k, v]) => `${k}=${v}`)
    }
    if (opts.vcpu) body.vcpu = opts.vcpu
    if (opts.memMb) body.memory_mb = opts.memMb
    if (opts.storageMb) body.storage_mb = opts.storageMb
    if (opts.timeout) body.timeout = opts.timeout
    if (opts.secretRefs?.length) body.secret_refs = opts.secretRefs
    if (opts.agentMode) body.agent_mode = opts.agentMode
    if (opts.public) body.public = true

    const res = await fetch(`${base}/v1/sandboxes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
    })
    if (res.status === 401) throw await apiError(res, () => 'invalid API key — run `pilldrops login`')
    if (!res.ok) throw await apiError(res, (b) => `create failed (${res.status}): ${b}`)
    const data: any = await res.json()
    return new Sandbox(data.id, base, key, data)
  }

  private async req(method: string, path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      ...init,
      headers: { ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}), ...(init.headers || {}) },
    })
    if (res.status === 404) throw await apiError(res, () => `not found: ${path}`)
    if (!res.ok) throw await apiError(res, (b) => `${method} ${path} → ${res.status}: ${b.slice(0, 200)}`)
    return res
  }

  async run(cmd: string, cwd = '', timeout = 60,
            env?: Record<string, string>): Promise<ExecResult> {
    const body: Record<string, unknown> = { cmd, cwd, timeout }
    if (env && Object.keys(env).length) body.env = env  // per-command env (E2B envs= parity)
    const res = await this.req('POST', `/v1/sandboxes/${this.id}/exec`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return mkResult(await res.json())
  }

  /** Like run, but calls onStdout and onStderr with output as the command prints it. */
  async runStream(cmd: string, opts: RunStreamOptions = {}): Promise<ExecResult> {
    const body: Record<string, unknown> = { cmd, cwd: opts.cwd ?? '', timeout: opts.timeout ?? 60 }
    if (opts.env && Object.keys(opts.env).length) body.env = opts.env
    const res = await this.req('POST', `/v1/sandboxes/${this.id}/exec/stream`, {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const out = { stdout: '', stderr: '', exit_code: -1, truncated: false }
    let pending = ''
    const decoder = new TextDecoder()
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true })
      const events = pending.split('\n\n')
      pending = events.pop()!
      for (const event of events) {
        if (!event.startsWith('data: ')) continue
        const frame = JSON.parse(event.slice(6))
        if (frame.type === 'stdout') {
          out.stdout += frame.data
          opts.onStdout?.(frame.data)
        } else if (frame.type === 'stderr') {
          out.stderr += frame.data
          opts.onStderr?.(frame.data)
        } else if (frame.type === 'exit') {
          out.exit_code = frame.code
          out.truncated = frame.truncated
        } else if (frame.type === 'error') {
          throw new Error(`exec failed: ${frame.error}`)
        }
      }
    }
    return mkResult(out)
  }

  /** Public preview URL for any guest port (E2B getHost parity). Multi-port
   * sandboxes reach every bound port at <port>-<id>. */
  host(port: number): string {
    const u = this.url || ''
    const m = u.match(/^(https?):\/\/([^/]+)/)
    if (m) {
      const hostpart = m[2]
      const dot = hostpart.indexOf('.')
      if (dot > 0 && hostpart.slice(0, dot).includes('-')) {
        return `${m[1]}://${port}-${this.id}.${hostpart.slice(dot + 1)}`
      }
    }
    return `${this.base}/preview/${this.id}/${port}/`
  }

  /** Reattach to an existing sandbox by id (E2B Sandbox.connect parity). */
  static async connect(sandboxId: string, opts: { apiUrl?: string; apiKey?: string } = {}): Promise<Sandbox> {
    const cfg = config()
    const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
    const key = opts.apiKey || cfg.key
    const res = await fetch(`${base}/v1/sandboxes/${sandboxId}`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
    })
    if (res.status === 404) throw await apiError(res, () => `sandbox not found: ${sandboxId}`)
    if (!res.ok) throw await apiError(res, (b) => `connect failed (${res.status}): ${b}`)
    return new Sandbox(sandboxId, base, key, await res.json())
  }

  /** List the caller's sandboxes (E2B Sandbox.list parity). */
  static async list(opts: { apiUrl?: string; apiKey?: string } = {}): Promise<any[]> {
    const cfg = config()
    const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
    const key = opts.apiKey || cfg.key
    const res = await fetch(`${base}/v1/sandboxes`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
    })
    if (!res.ok) throw await apiError(res, (b) => `list failed (${res.status}): ${b}`)
    const data: any = await res.json()
    return Array.isArray(data) ? data : (data.sandboxes || [])
  }

  /** Write a snippet to a workspace file and run it. */
  async runCode(code: string, lang: 'python' | 'node' | 'bash' = 'python'): Promise<ExecResult> {
    const ext = { python: 'py', node: 'js', bash: 'sh' }[lang]
    const runner = { python: 'python3', node: 'node', bash: 'bash' }[lang]
    const name = `_sf_${Date.now()}.${ext}`
    await this.writeFile(name, code)
    return this.run(`${runner} ${name}`)
  }

  /** Write file content. Paths are relative to the sandbox home; an absolute path must be inside it. */
  async writeFile(path: string, content: string | Uint8Array): Promise<void> {
    await this.req('POST', `/v1/sandboxes/${this.id}/files?path=${encodeURIComponent(path)}`, {
      headers: { 'Content-Type': 'application/octet-stream' },
      body: content,
    })
  }

  async readFile(path: string): Promise<string> {
    const res = await this.req('GET', `/v1/sandboxes/${this.id}/files?path=${encodeURIComponent(path)}`)
    return res.text()
  }

  /** Upload a local file or directory (dir is tar-streamed). A relative remote is under the sandbox home. */
  async upload(local: string, remote: string): Promise<void> {
    const { statSync, readFileSync: rf } = await import('node:fs')
    if (statSync(local).isDirectory()) {
      // tar the dir locally (uses the system tar), upload, untar via exec.
      const tmpTar = execFileSync('mktemp', ['-t', 'sfupXXXX.tgz']).toString().trim()
      execFileSync('tar', ['-czf', tmpTar, '-C', local, '.'])
      const name = `_sf_up_${Date.now()}.tgz`
      await this.writeFile(name, rf(tmpTar))
      execFileSync('rm', ['-f', tmpTar])
      ;(await this.run(`mkdir -p ${remote} && tar -xzf ${name} -C ${remote} && rm -f ${name}`)).ok
    } else {
      await this.writeFile(remote, rf(local))
    }
  }

  async pause(): Promise<void> { await this.req('POST', `/v1/sandboxes/${this.id}/pause`) }
  async resume(): Promise<void> { await this.req('POST', `/v1/sandboxes/${this.id}/resume`) }
  async setTimeout(seconds: number): Promise<void> {
    await this.req('POST', `/v1/sandboxes/${this.id}/timeout`, {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds }),
    })
  }
  async metrics(): Promise<any> { return (await this.req('GET', `/v1/sandboxes/${this.id}/metrics`)).json() }

  /** The coding agent in this sandbox. Only sandboxes from an agent template have one. */
  get agent(): Agent { return new Agent(this.id, { apiUrl: this.base, apiKey: this.key }) }

  async kill(): Promise<void> {
    try { await this.req('DELETE', `/v1/sandboxes/${this.id}`) } catch { /* best effort */ }
  }
}

/**
 * Build a custom image from a local context (Dockerfile at its root) on the
 * fleet, returning the launchable tag for `Sandbox.create({ image })`.
 */
export async function buildImage(
  contextDir: string,
  tag: string,
  opts: { apiUrl?: string; apiKey?: string } = {},
): Promise<string> {
  const cfg = config()
  const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
  const key = opts.apiKey || cfg.key
  if (!base) throw new Error('no API URL — set PILLDROPS_API_URL to your PillDrops server')
  const { readFileSync } = await import('node:fs')
  const tmpTar = execFileSync('mktemp', ['-t', 'sfbuildXXXX.tgz']).toString().trim()
  execFileSync('tar', ['-czf', tmpTar, '-C', contextDir, '.'])
  const data = readFileSync(tmpTar)
  execFileSync('rm', ['-f', tmpTar])
  const res = await fetch(`${base}/v1/images/build?name=${encodeURIComponent(tag)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: data,
  })
  if (!res.ok) throw await apiError(res, (b) => `image build request failed (${res.status}): ${b.slice(0, 300)}`)
  const d: any = await res.json()
  if (!d.ok) throw new Error('image build failed:\n' + String(d.log || '').slice(-2000))
  return d.tag as string
}

export async function listTemplates(opts: { apiUrl?: string; apiKey?: string } = {}): Promise<any[]> {
  const cfg = config()
  const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
  const key = opts.apiKey || cfg.key
  const res = await fetch(`${base}/v1/templates`, { headers: key ? { Authorization: `Bearer ${key}` } : {} })
  return res.json() as Promise<any[]>
}

export type WebhookEvent =
  | 'sandbox.created' | 'sandbox.ended' | 'sandbox.paused' | 'sandbox.resumed'
  | 'sandbox.checkpointed' | 'sandbox.forked' | 'sandbox.restarted'
  | 'sandbox.crashed' | 'sandbox.out_of_memory' | 'sandbox.unreachable'

export interface Webhook {
  id: string
  sandbox_id: string
  org_id: string
  url: string
  events: WebhookEvent[]
  enabled: boolean
  consecutive_failures: number
  disabled_reason?: string
  created_at: string
  created_by?: string
  last_at?: string
  last_status?: number
}

export interface CreatedWebhook {
  webhook: Webhook
  /** Signs every delivery. Returned only here. */
  secret: string
  shown_once: boolean
  note: string
}

export interface WebhookTestResult {
  webhook_id: string
  status: number
  ok: boolean
  error?: string
  retryable?: boolean
}

export interface WebhookDelivery {
  id: string
  webhook_id: string
  sandbox_id: string
  org_id: string
  event_type: string
  event_seq: number
  attempts: number
  state: 'pending' | 'sent' | 'failed'
  last_status?: number
  last_error?: string
  next_at?: string
  created_at: string
  updated_at?: string
}

/** The JSON body of one delivery. `id` is the same on every retry. */
export interface WebhookPayload {
  id: string
  type: WebhookEvent
  at: string
  sandbox: { id: string; template?: string }
  data?: Record<string, unknown>
}

type ApiOptions = { apiUrl?: string; apiKey?: string }

function apiTarget(opts: ApiOptions): { base: string; key: string } {
  const cfg = config()
  const base = (opts.apiUrl || cfg.apiUrl).replace(/\/+$/, '')
  if (!base) throw new Error('no API URL — set PILLDROPS_API_URL to your PillDrops server')
  return { base, key: opts.apiKey || cfg.key }
}

async function apiReq(method: string, path: string, opts: ApiOptions, body?: unknown): Promise<any> {
  const { base, key } = apiTarget(opts)
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (res.status === 404) throw await apiError(res, () => `not found: ${path}`)
  if (!res.ok) throw await apiError(res, (b) => `${method} ${path} → ${res.status}: ${b.slice(0, 200)}`)
  return res.json()
}

/** List the org's webhooks. */
export async function listWebhooks(opts: ApiOptions = {}): Promise<Webhook[]> {
  return (await apiReq('GET', '/v1/webhooks', opts)).webhooks || []
}

/** Register an endpoint for sandbox lifecycle events. Store the returned secret: it is not shown again. */
export async function createWebhook(url: string, events: WebhookEvent[], opts: ApiOptions = {}): Promise<CreatedWebhook> {
  return apiReq('POST', '/v1/webhooks', opts, { url, events })
}

export async function deleteWebhook(id: string, opts: ApiOptions = {}): Promise<void> {
  await apiReq('DELETE', `/v1/webhooks/${encodeURIComponent(id)}`, opts)
}

/** Send one signed probe. A failing endpoint resolves with `ok: false`, it does not throw. */
export async function testWebhook(id: string, opts: ApiOptions = {}): Promise<WebhookTestResult> {
  return apiReq('POST', `/v1/webhooks/${encodeURIComponent(id)}/test`, opts)
}

export async function setWebhookEnabled(id: string, enabled: boolean, opts: ApiOptions = {}): Promise<{ id: string; enabled: boolean }> {
  return apiReq('POST', `/v1/webhooks/${encodeURIComponent(id)}/toggle`, opts, { enabled })
}

/** Recent deliveries, newest first. */
export async function listWebhookDeliveries(opts: ApiOptions = {}): Promise<WebhookDelivery[]> {
  return (await apiReq('GET', '/v1/webhooks/deliveries', opts)).deliveries || []
}

/**
 * Check a delivery against the `x-pilldrops-timestamp` and
 * `x-pilldrops-signature` headers. Pass the raw request body, not re-serialized
 * JSON. False for a bad signature or a timestamp more than `toleranceSeconds`
 * from now.
 */
export function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  signature: string,
  body: string | Uint8Array,
  toleranceSeconds = 300,
): boolean {
  if (!/^\d+$/.test(timestamp)) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > toleranceSeconds) return false
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex'))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export interface FunctionInfo {
  name: string
  template: string
  start: string
  port: number
  vcpu: number
  memory_mb: number
  max_replicas: number
  replica_concurrency: number
  /** Seconds; 0 keeps one replica warm. */
  idle_timeout: number
  /** Empty when the function needs a key to invoke. */
  public_id: string
  replicas: number
  invokes: number
  cold_starts: number
  refused: number
  last_invoked_at: number
  env: Record<string, string>
  created_at: number
  updated_at: number
}

export interface FunctionSpec {
  name: string
  start: string
  template?: string
  port?: number
  vcpu?: number
  memory_mb?: number
  max_replicas?: number
  replica_concurrency?: number
  idle_timeout?: number
  /** Invokable without a key at `publicInvokeUrl(fn)`. */
  public?: boolean
  env?: Record<string, string>
  files?: { path: string; content: string }[]
}

export interface FunctionDeployment {
  id: string
  at: number
  by: string
  files: number
  bytes: number
  /** The deployment this one restored, or empty. */
  rollback_of: string
}

const fnPath = (name: string) => `/v1/functions/${encodeURIComponent(name)}`

export async function listFunctions(opts: ApiOptions = {}): Promise<FunctionInfo[]> {
  return (await apiReq('GET', '/v1/functions', opts)).functions || []
}

export async function getFunction(name: string, opts: ApiOptions = {}): Promise<FunctionInfo> {
  return apiReq('GET', fnPath(name), opts)
}

export async function createFunction(spec: FunctionSpec, opts: ApiOptions = {}): Promise<FunctionInfo> {
  return apiReq('POST', '/v1/functions', opts, spec)
}

/** Omitted fields keep their stored value; `env: {}` clears env, `public: false` turns key-less invoke off. */
export async function updateFunction(name: string, changes: Partial<Omit<FunctionSpec, 'name'>>, opts: ApiOptions = {}): Promise<void> {
  await apiReq('PUT', fnPath(name), opts, changes)
}

export async function deleteFunction(name: string, opts: ApiOptions = {}): Promise<void> {
  await apiReq('DELETE', fnPath(name), opts)
}

/**
 * Call the function with the API key, POST unless `method` says otherwise. `path` (with any
 * query) is appended after `/invoke`. Resolves with the handler's response whatever its status.
 */
export async function invokeFunction(
  name: string,
  init: RequestInit & { path?: string } = {},
  opts: ApiOptions = {},
): Promise<Response> {
  const { base, key } = apiTarget(opts)
  const { path = '', ...rest } = init
  const headers = new Headers(rest.headers)
  if (key) headers.set('Authorization', `Bearer ${key}`)
  const sub = path.replace(/^\/+/, '')
  return fetch(`${base}${fnPath(name)}/invoke${sub ? '/' + sub : ''}`, { method: 'POST', ...rest, headers })
}

/** The old name keeps invoking until `old_name_forwards_until` (unix seconds), 7 days. */
export async function renameFunction(name: string, newName: string, opts: ApiOptions = {}): Promise<{ name: string; old_name_forwards_until: number }> {
  return apiReq('POST', `${fnPath(name)}/rename`, opts, { name: newName })
}

/** Newest first; the first entry is what runs. */
export async function listFunctionDeployments(name: string, opts: ApiOptions = {}): Promise<FunctionDeployment[]> {
  return (await apiReq('GET', `${fnPath(name)}/deployments`, opts)).deployments || []
}

/** Fails with a 409 ApiError when that deployment's code was not kept. */
export async function rollbackFunction(name: string, deploymentId: string, opts: ApiOptions = {}): Promise<void> {
  await apiReq('POST', `${fnPath(name)}/deployments/${encodeURIComponent(deploymentId)}/rollback`, opts)
}

/** The key-less invoke URL of a public function. Call it with plain `fetch`; never send the API key there. */
export function publicInvokeUrl(fn: Pick<FunctionInfo, 'public_id'> | string, apiUrl = config().apiUrl): string {
  const id = typeof fn === 'string' ? fn : fn.public_id
  if (!id) throw new Error('function is not public — update it with { public: true }')
  return `${apiUrl.replace(/\/+$/, '')}/v1/public/functions/${encodeURIComponent(id)}/invoke`
}

export type AgentMode = 'supervised' | 'guided' | 'autonomous'
export type AgentTurnState = 'queued' | 'running' | 'awaiting_approval' | 'done' | 'failed' | 'interrupted'

export interface AgentAskOptions {
  /** `latest` (default), `new`, or a chat id from `chats()` to continue that chat. */
  thread?: string
  mode?: AgentMode
  /** Jump the queue. */
  priority?: boolean
  /** false fails with a 409 instead of resuming a paused sandbox. */
  wake?: boolean
  /**
   * With `thread: 'new'`: clone this git URL for the chat, into its own folder on a new
   * `claude/...` branch. Uses the sandbox's `GIT_TOKEN` when set.
   */
  repo?: string
  /** Branch, tag or SHA to clone; the pull request targets it. */
  ref?: string
}

export interface AgentTurnAccepted {
  turn_id: string
  state: AgentTurnState
  /** Stream this turn with `events({ sinceSeq: seq })`. */
  seq: number
  woke_sandbox: boolean
  stream: { sse: string }
}

export interface AgentTurn {
  id: string
  request: string
  state: AgentTurnState
  mode: string
  thread?: string
  /** The id of the turn that started this chat. */
  chat?: string
  /** Where the chat runs: its own clone under /workspace when started with `repo`. */
  work_dir?: string
  queued_at: string
  started_at?: string
  ended_at?: string
  exit_code?: number
  error?: string
  /** The agent's answer. */
  response?: string
  cost_usd?: number
}

/** One journal record. Readers should ignore types they do not know. */
export interface AgentEvent {
  seq: number
  at: string
  /** e.g. turn.started, turn.output, turn.finished, turn.failed, tool.started, approval.requested */
  type: string
  turn_id?: string
  step?: number
  /** For turn.output: `{ text, stream }`. */
  payload?: any
}

export interface AgentChat {
  /** Send as `thread` to continue the chat. */
  id: string
  title: string
  turns: number
  state: AgentTurnState
  /** Absent when no turn reported a cost. */
  cost_usd?: number
  first_at: string
  last_at: string
  archived: boolean
}

export type AgentScope = 'agent:read' | 'agent:write' | 'agent:console' | 'agent:approve' | 'agent:files' | 'agent:admin'

const finalTurnEvents = new Set(['turn.finished', 'turn.failed', 'turn.interrupted'])

/**
 * The agent API of one sandbox. With an agent token from `createToken`, pass the
 * sandbox's own origin as `apiUrl`: `https://agent-<sandbox id>.pilldrops.app`.
 */
export class Agent {
  readonly sandboxId: string
  private opts: ApiOptions

  constructor(sandboxId: string, opts: ApiOptions = {}) {
    this.sandboxId = sandboxId
    this.opts = opts
  }

  // An agent token is honoured only on the sandbox's own origin, where the host names the sandbox.
  private path(sub: string): string {
    if (apiTarget(this.opts).key.startsWith('sfa_')) return `/v1/agent${sub}`
    return `/v1/sandboxes/${encodeURIComponent(this.sandboxId)}/agent${sub}`
  }

  /**
   * Queue a task and return at once. Use `run` to wait for the answer. Retries for up
   * to `startupWaitMs` while a just-created agent is still starting.
   */
  async ask(message: string, opts: AgentAskOptions & { startupWaitMs?: number } = {}): Promise<AgentTurnAccepted> {
    const { startupWaitMs = 60_000, ...body } = opts
    const deadline = Date.now() + startupWaitMs
    for (;;) {
      try {
        return await apiReq('POST', this.path('/turns'), this.opts, { message, ...body })
      } catch (err) {
        // A 503 agent_unreachable was never queued, so retrying cannot run the task twice.
        const starting = err instanceof ApiError && err.status === 503 && err.body.includes('agent_unreachable')
        if (!starting || Date.now() >= deadline) throw err
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
  }

  /** Queue a task and wait for it to end, passing each piece of output to `onText`. */
  async run(message: string, opts: AgentAskOptions & { startupWaitMs?: number; onText?: (text: string) => void } = {}): Promise<AgentTurn> {
    const { onText, ...ask } = opts
    const accepted = await this.ask(message, ask)
    for await (const ev of this.events({ sinceSeq: accepted.seq })) {
      if (ev.turn_id !== accepted.turn_id) continue
      if (ev.type === 'turn.output' && typeof ev.payload?.text === 'string') onText?.(ev.payload.text)
      if (finalTurnEvents.has(ev.type)) break
    }
    return this.turn(accepted.turn_id)
  }

  /**
   * Live events after `sinceSeq` (0 replays everything kept). The stream does not end
   * on its own: break out of the loop or abort `signal` to close it.
   */
  async *events(opts: { sinceSeq?: number; signal?: AbortSignal } = {}): AsyncGenerator<AgentEvent> {
    const { base, key } = apiTarget(this.opts)
    const path = `${this.path('/events')}?since_seq=${opts.sinceSeq ?? 0}`
    const abort = new AbortController()
    opts.signal?.addEventListener('abort', () => abort.abort(opts.signal?.reason), { once: true })
    const res = await fetch(`${base}${path}`, {
      headers: { Accept: 'text/event-stream', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      signal: abort.signal,
    })
    if (!res.ok) throw await apiError(res, (b) => `GET ${path} → ${res.status}: ${b.slice(0, 200)}`)
    if (!res.body) throw new Error(`GET ${path} returned no stream`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let end: number
        while ((end = buf.indexOf('\n\n')) >= 0) {
          const data = buf.slice(0, end).split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).replace(/^ /, ''))
            .join('\n')
          buf = buf.slice(end + 2)
          if (data) yield JSON.parse(data)
        }
      }
    } finally {
      abort.abort()
    }
  }

  async turn(turnId: string): Promise<AgentTurn> {
    return apiReq('GET', this.path(`/turns/${encodeURIComponent(turnId)}`), this.opts)
  }

  /** Newest first. */
  async turns(): Promise<AgentTurn[]> {
    return (await apiReq('GET', this.path('/turns'), this.opts)).turns || []
  }

  /** Stop a running turn; output so far is kept. */
  async interrupt(turnId: string, graceSeconds?: number): Promise<void> {
    await apiReq('POST', this.path(`/turns/${encodeURIComponent(turnId)}/interrupt`), this.opts,
      graceSeconds === undefined ? {} : { grace_seconds: graceSeconds })
  }

  /** Newest activity first, archived ones included. Answers without waking a paused sandbox. */
  async chats(): Promise<AgentChat[]> {
    return (await apiReq('GET', this.path('/chats'), this.opts)).chats || []
  }

  /**
   * For a chat started with `repo`: commit its changes, push its branch and open a
   * GitHub pull request with the sandbox's `GIT_TOKEN`.
   */
  async pullRequest(chatId: string, opts: { title?: string; body?: string; draft?: boolean } = {}): Promise<{ url: string; number: number; branch: string; base: string }> {
    return apiReq('POST', this.path(`/chats/${encodeURIComponent(chatId)}/pull-request`), this.opts, opts)
  }

  /** An empty title goes back to the chat's first message. */
  async updateChat(chatId: string, changes: { title?: string; archived?: boolean }): Promise<AgentChat> {
    return apiReq('PATCH', this.path(`/chats/${encodeURIComponent(chatId)}`), this.opts, changes)
  }

  /** `{ agent, session }`: which agent and whether it remembers chats, then session state, current turn and queue depth. */
  async status(): Promise<any> {
    return apiReq('GET', this.path('/status'), this.opts)
  }

  /** Pending and recent tool approvals (guided mode). A 501 ApiError means this agent cannot ask for approval. */
  async approvals(): Promise<any> {
    return apiReq('GET', this.path('/approvals'), this.opts)
  }

  /** Not answering before the timeout is a denial. `remember` wider than `once` covers the approval's whole signature. */
  async decide(approvalId: string, decision: 'allow' | 'deny', remember?: 'once' | 'session' | 'sandbox'): Promise<any> {
    return apiReq('POST', this.path(`/approvals/${encodeURIComponent(approvalId)}`), this.opts,
      remember ? { decision, remember } : { decision })
  }

  /**
   * A token for this sandbox only, to hand to a script, a CI job or a teammate instead
   * of the org key. Needs the org key. `secret` is returned only here.
   */
  async createToken(scopes: AgentScope[], opts: { label?: string; ttlSeconds?: number } = {}): Promise<{ token: { id: string; secret: string; [field: string]: any } }> {
    const body: Record<string, unknown> = { scopes }
    if (opts.label) body.label = opts.label
    if (opts.ttlSeconds) body.ttl_seconds = opts.ttlSeconds
    return apiReq('POST', this.path('/tokens'), this.opts, body)
  }
}
