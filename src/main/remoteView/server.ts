// Remote view: a small read-only web page (agents, summaries, chats) the owner
// opens from a phone or another Mac over Tailscale.
//   - Its own listener on 127.0.0.1, so the status server's routes are never
//     reachable from outside. `tailscale serve` puts HTTPS in front of it.
//   - GET only, except the POSTs: /api/pair, and while the owner allows control (off by
//     default) /api/send (starts the chat when it is off), /api/answer (a question),
//     /api/permit (allow/deny a tool) and /api/approve (an Approve card), /api/reopen (a dismissed card back).
//   - Each device pairs once with a short-lived code shown in Hive and gets an
//     HttpOnly cookie; only the cookie's hash is stored, and it can be revoked.
// Settings: <data>/remote-view.json { enabled, replies, devices }

import type { HandoffPicks } from '../../shared/handoff-goals'
import type { HandoffState } from '../handoff-supervisor'
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import type { OpenPermission, OpenQuestion } from './questions'
import type { IncomingMessage, ServerResponse } from 'http'

/**
 * `via`: the browser or app it last opened the page with. `joinHash`: the pass its Home Screen icon carries;
 * iOS gives an icon storage of its own, so without it a phone paired in Safari has to pair again in the icon.
 */
export interface RemoteDevice { id: string; name: string; via?: string; hash: string; joinHash?: string; pairedAt: number; lastSeen: number }
export interface RemoteViewSettings { enabled: boolean; replies: boolean; devices: RemoteDevice[] }
export interface ViewAgent {
  agentId: string; agent: string; project: string; role: string
  /** The owner's note on the agent in Hive (the sidebar tag). */
  note?: string
  state: 'needs' | 'working' | 'idle' | 'off'
  /** Tool permission asks waiting on the owner. */
  permissions: Omit<OpenPermission, 'input'>[]
  /** The question it waits on, answered from the page. */
  question?: { requestId: string; questions: OpenQuestion['questions'] }
  task: string; reply: string; ask: string; updatedAt: number
  /** Version of its chat (same as ViewChat.version), so the page knows which chats to fetch in the background. */
  rev?: string
  /** Context used, in percent; absent when unknown. */
  ctx?: number
  /** Hive's Compact-button tier for ctx. */
  ctxTier?: 'normal' | 'warn' | 'urgent'
  /** A /compact is running. */
  compacting?: boolean
  /** A Handoff (/goal run), going on or just ended. */
  handoff?: ViewHandoff
}
export interface ViewHandoff { runId: string; status: HandoffState['status']; turns: number; cost: number; elapsedMs: number; goals: string[]; reason?: string; asks?: boolean }
export const viewHandoff = (h: HandoffState | undefined): ViewHandoff | undefined => h && {
  runId: h.runId, status: h.status, turns: h.turnCount, cost: h.totalCostUsd, elapsedMs: h.elapsedMs,
  goals: (h.goals ?? []).map(g => g.slice(0, 3000)), reason: h.stopReason?.slice(0, 1500), asks: !!h.askedQuestion || undefined
}
/** The page's Handoff form; null when it is not one. */
export function readPicks(v: any): HandoffPicks | null {
  const text = (x: unknown, max: number) => (x === undefined ? '' : typeof x === 'string' && x.length <= max ? x : null)
  const keys = (x: unknown) => (Array.isArray(x) && x.length <= 20 && x.every(k => typeof k === 'string') ? x as string[] : null)
  const presets = keys(v?.presets), reminders = keys(v?.reminders)
  const feature = text(v?.specify?.feature, 2000), customRule = text(v?.customRule, 500), test = text(v?.test, 40), testCustom = text(v?.testCustom, 300), free = text(v?.free, 4000)
  if (!presets || !reminders || feature === null || customRule === null || test === null || testCustom === null || free === null) return null
  return { presets, reminders, specify: { feature }, customRule, test, testCustom, free }
}
export interface ViewChat { agent: string; version: string; items: { role: string; text: string }[] }
type ChatItem = ViewChat['items'][number]
/** Longest agent note the page shows and saves. */
export const NOTE_MAX = 1000
/** One version per state of a chat log. */
export const chatRev = (log: string, st: { size: number; mtimeMs: number }) => createHash('sha256').update(`${log}:${st.size}:${st.mtimeMs}`).digest('hex').slice(0, 16)
/** Lite: the owner's messages and the last thing the agent said in each turn; no tool steps. */
export function liteItems(items: ChatItem[]): ChatItem[] {
  const out: ChatItem[] = []
  let last: ChatItem | null = null
  // A turn ends at its result, so messages sent in a row each keep their own answer.
  for (const i of items) {
    if (i.role === 'user') { if (last) out.push(last); last = null; out.push(i) }
    else if (i.role === 'assistant') last = i
    else if (i.role === 'result') { if (last) out.push(last); last = null }
  }
  if (last) out.push(last)
  return out
}
export interface ViewTodo {
  id: string; title: string; status: 'open' | 'done' | 'dropped'; priority: 1 | 2 | 3; due?: string; createdAt: number; closedAt?: number
  assignee?: { agentId: string; agent: string; project: string }
  work?: { state: string; text: string }
}
/** An Approve card as Hive's own list shows it; the rules are shared/approval-card.ts. */
export interface ViewApproval {
  id: string; kind: string; title: string; subtitle: string; draft: string; action: string; createdAt?: number
  name?: string; rest?: string; source?: string
  /** The owner must decide (else it is ready to send). */
  needs?: boolean
  /** Answered with a line to Butler, who writes the reply. */
  decide?: boolean
  /** May go out without a text. */
  bare?: boolean
  about?: string; them?: string; sent?: string; sentBy?: string; call?: string
  /** Assign: the agent and others that could. */
  agent?: string; others?: string[]
  /** The Jira ticket. */
  link?: { key: string; url: string }
  edited?: number; inTodo?: boolean
}
/** A card closed this week: approved, dismissed or failed. */
export interface ViewClosed { id: string; kind: string; title: string; subtitle: string; status: 'approved' | 'rejected' | 'failed'; at: number; by?: 'owner' | 'butler'; error?: string; why?: string; draft?: string }
type Result = { ok: boolean; error?: string }
export interface ViewSource {
  agents(): ViewAgent[]
  chat(agentId: string, lite: boolean): ViewChat | null
  approvals(): ViewApproval[]
  send(agentId: string, text: string): Promise<Result>
  /** Starts a /compact and returns at once; the agent row shows it running. */
  compact(agentId: string): Result
  /** Hands a goal off: the agent works until it holds or a limit is hit. Starts the chat when it is off. */
  handoff(agentId: string, picks: HandoffPicks, rope: string): Promise<Result>
  stopHandoff(agentId: string): Result
  /** Changes the owner's note on an agent; '' removes it. Answers once Hive has saved it. */
  setNote(agentId: string, note: string): Promise<Result>
  /** Installs the newest Hive; answers once staged, then Hive restarts. */
  update(): Promise<{ ok: boolean; error?: string; state?: 'latest' | 'installing'; version?: string }>
  /** The running Hive and a newer one seen by the update check. */
  hive(): { version: string; update?: string }
  answer(agentId: string, requestId: string, answers: unknown): Result
  permit(agentId: string, requestId: string, allow: boolean): Result
  approve(id: string, ok: boolean, draft?: string): Promise<Result>
  /** Takes a card (waiting or closed) to Butler's chat, or to an agent's. */
  discuss(id: string, agentId?: string): Promise<Result>
  /** The owner's answer on a needs-you email card; Butler writes the reply. */
  answerCard(id: string, text: string): Promise<Result>
  cardTodo(id: string): Result
  closed(): ViewClosed[]
  reopen(id: string): Result
  todos(): ViewTodo[]
  addTodo(title: string, due?: string): Result
  setTodo(id: string, done: boolean): Result
}

export const COOKIE = 'hive_view'
export const CODE_TTL_MS = 5 * 60_000
const MAX_TRIES = 5
export const MAX_SEND = 8000
const MAX_BODY = 40_000

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
/** The icon's pass, made from the browser's own token; both belong to one device and are removed together. */
const joinPass = (token: string) => sha(`home-screen:${token}`)
const owner = (devices: RemoteDevice[], token: string) => { const h = sha(token); return devices.find(d => same(d.hash, h) || (!!d.joinHash && same(d.joinHash, h))) }
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export function readViewSettings(file: string): RemoteViewSettings {
  if (!existsSync(file)) return { enabled: false, replies: false, devices: [] }
  try {
    const j = JSON.parse(readFileSync(file, 'utf-8'))
    const devices = (Array.isArray(j.devices) ? j.devices : []).filter((d: any) => d && typeof d.id === 'string' && typeof d.hash === 'string')
    return { enabled: j.enabled === true, replies: j.replies === true, devices }
  } catch { return { enabled: false, replies: false, devices: [] } }
}

export function writeViewSettings(file: string, s: RemoteViewSettings): void {
  writeFileSync(file + '.tmp', JSON.stringify(s, null, 2), { mode: 0o600 })
  renameSync(file + '.tmp', file)
}

export function deviceName(ua: string): string {
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows PC'
  return 'Device'
}

/** What the page is open in: the Home Screen / Dock app says so itself, a browser is read from its user agent. */
export function deviceVia(ua: string, app: boolean): string {
  if (app) return /iPhone|iPad|Android/.test(ua) ? 'Home Screen' : /Macintosh/.test(ua) ? 'Dock' : 'App'
  if (/Edg/.test(ua)) return 'Edge'
  if (/CriOS|Chrome/.test(ua)) return 'Chrome'
  if (/FxiOS|Firefox/.test(ua)) return 'Firefox'
  if (/Safari/.test(ua)) return 'Safari'
  return ''
}

/** Pairing codes and paired devices. A code works once, for 5 minutes, and dies after 5 wrong tries. */
export function createPairing(file: string, now: () => number = Date.now) {
  let code: { value: string; expires: number; tries: number } | null = null
  const load = () => readViewSettings(file)
  return {
    newCode(): { code: string; expires: number } {
      code = { value: String(randomInt(0, 1e8)).padStart(8, '0'), expires: now() + CODE_TTL_MS, tries: 0 }
      return { code: code.value, expires: code.expires }
    },
    cancel() { code = null },
    /** `had`: the cookie this browser already holds; a paired browser that pairs again keeps its one record. */
    redeem(input: string, ua: string, had = '', app = false): { ok: true; token: string } | { ok: false; error: 'no_code' | 'wrong_code' } {
      if (!code || now() > code.expires) { code = null; return { ok: false, error: 'no_code' } }
      if (!same(sha(input.replace(/\D/g, '')), sha(code.value))) {
        if (++code.tries >= MAX_TRIES) code = null
        return { ok: false, error: 'wrong_code' }
      }
      code = null
      const s = load()
      const via = deviceVia(ua, app)
      const old = had && owner(s.devices, had)
      const token = old ? had : randomBytes(32).toString('hex')
      if (old) Object.assign(old, { via, pairedAt: now(), lastSeen: now() })
      else s.devices.push({ id: randomBytes(6).toString('hex'), name: deviceName(ua), via, hash: sha(token), pairedAt: now(), lastSeen: now() })
      writeViewSettings(file, s)
      return { ok: true, token }
    },
    check(token: string, ua = '', app = false): boolean {
      if (!token) return false
      const s = load()
      const d = owner(s.devices, token)
      if (!d) return false
      if (now() - d.lastSeen > 60_000 || d.via === undefined) { d.lastSeen = now(); d.via = deviceVia(ua, app); writeViewSettings(file, s) }
      return true
    },
    /** The pass for the Home Screen icon of the browser holding `token`; '' when it is not paired. */
    join(token: string): string {
      const s = load()
      const d = token && owner(s.devices, token)
      if (!d) return ''
      // Asked from the icon itself: it already holds the pass.
      if (!same(d.hash, sha(token))) return token
      const pass = joinPass(token)
      if (!d.joinHash) { d.joinHash = sha(pass); writeViewSettings(file, s) }
      return pass
    },
    /** The owner's own name for a device ("Kim's iPhone"); empty keeps the old one. */
    rename(id: string, name: string): boolean {
      const clean = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40)
      const s = load()
      const d = s.devices.find(x => x.id === id)
      if (!d || !clean) return false
      d.name = clean
      writeViewSettings(file, s)
      return true
    },
    revoke(id: string) {
      const s = load()
      writeViewSettings(file, { ...s, devices: s.devices.filter(d => d.id !== id) })
    }
  }
}
export type Pairing = ReturnType<typeof createPairing>

export function cookieToken(header: string | undefined): string {
  for (const part of (header || '').split(';')) {
    const [k, v] = part.trim().split('=')
    if (k === COOKIE) return v || ''
  }
  return ''
}

export interface HandlerDeps {
  /** Host names this page answers to; anything else is refused (DNS rebinding). */
  hosts(): string[]
  pairing: Pairing
  source: ViewSource
  /** The owner's switch, read on every call. */
  replies(): boolean
  files: Record<string, { type: string; body: string | Buffer }>
  onPaired?(): void
  /** The Mac this page controls, shown in its top bar. */
  machine?: string
}

// Fonts come from Google Fonts, as in the Hive window; nothing else leaves the tailnet.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function createViewHandler(deps: HandlerDeps) {
  // A phone that lost the answer may send the same message again: it goes in once.
  const sent: string[] = []
  const inFlight = new Set<string>()
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra
      })
      res.end(body)
    }
    const json = (status: number, body: unknown, extra?: Record<string, string>) => send(status, 'application/json', JSON.stringify(body), extra)
    try {
      const host = (req.headers.host || '').toLowerCase()
      if (!deps.hosts().includes(host)) return json(403, { ok: false, error: 'bad_host' })
      const url = new URL(req.url || '/', 'http://view.local')
      const path = url.pathname
      const ua = String(req.headers['user-agent'] || ''), app = req.headers['x-hive-app'] === '1'

      if (path === '/api/pair' || path === '/api/send' || path === '/api/answer' || path === '/api/permit' || path === '/api/approve' || path === '/api/card' || path === '/api/reopen' || path === '/api/todo' || path === '/api/compact' || path === '/api/handoff' || path === '/api/note' || path === '/api/update') {
        if (req.method !== 'POST') return json(405, { ok: false, error: 'method' })
        // Only this page may post: browsers always send Origin on a POST.
        const origin = req.headers.origin || ''
        if (origin !== `https://${host}` && origin !== `http://${host}`) return json(403, { ok: false, error: 'bad_origin' })
        if (path !== '/api/pair') {
          if (!deps.pairing.check(cookieToken(req.headers.cookie), ua, app)) return json(401, { ok: false, error: 'not_paired' })
          if (!deps.replies()) return json(403, { ok: false, error: 'replies_off' })
        }
        let raw = ''
        req.setEncoding('utf8')
        for await (const chunk of req) { raw += chunk; if (raw.length > MAX_BODY) return json(413, { ok: false, error: 'too_large' }) }
        let body: any
        try { body = JSON.parse(raw) } catch { return json(400, { ok: false, error: 'bad_json' }) }
        if (path === '/api/answer') {
          if (typeof body?.agentId !== 'string' || typeof body?.requestId !== 'string') return json(400, { ok: false, error: 'bad_request' })
          const r = deps.source.answer(body.agentId, body.requestId, body.answers)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/permit') {
          if (typeof body?.agentId !== 'string' || typeof body?.requestId !== 'string' || typeof body?.allow !== 'boolean') return json(400, { ok: false, error: 'bad_request' })
          const r = deps.source.permit(body.agentId, body.requestId, body.allow)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/todo') {
          if (body?.op === 'add') {
            const title = typeof body.title === 'string' ? body.title.trim() : ''
            if (!title || title.length > 200) return json(400, { ok: false, error: 'bad_request' })
            const r = deps.source.addTodo(title, typeof body.due === 'string' ? body.due : undefined)
            return json(r.ok ? 200 : 409, r)
          }
          if (body?.op === 'status' && typeof body.id === 'string' && typeof body.done === 'boolean') {
            const r = deps.source.setTodo(body.id, body.done)
            return json(r.ok ? 200 : 409, r)
          }
          return json(400, { ok: false, error: 'bad_request' })
        }
        if (path === '/api/approve') {
          if (typeof body?.id !== 'string' || typeof body?.ok !== 'boolean' || (body.draft !== undefined && typeof body.draft !== 'string')) return json(400, { ok: false, error: 'bad_request' })
          const r = await deps.source.approve(body.id, body.ok, body.draft)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/card') {
          const bad = () => json(400, { ok: false, error: 'bad_request' })
          if (typeof body?.id !== 'string') return bad()
          let r: Result
          if (body.op === 'discuss') {
            if (body.agentId !== undefined && typeof body.agentId !== 'string') return bad()
            r = await deps.source.discuss(body.id, body.agentId)
          } else if (body.op === 'answer') {
            if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 2000) return bad()
            r = await deps.source.answerCard(body.id, body.text.trim())
          } else if (body.op === 'todo') r = deps.source.cardTodo(body.id)
          else return bad()
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/reopen') {
          if (typeof body?.id !== 'string') return json(400, { ok: false, error: 'bad_request' })
          const r = deps.source.reopen(body.id)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/update') {
          const r = await deps.source.update().catch(() => ({ ok: false, error: 'update_failed' }))
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/note') {
          if (typeof body?.agentId !== 'string' || typeof body?.note !== 'string' || body.note.trim().length > NOTE_MAX) return json(400, { ok: false, error: 'bad_request' })
          const r = await deps.source.setNote(body.agentId, body.note.trim()).catch(() => ({ ok: false, error: 'not_saved' }))
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/handoff') {
          const picks = body?.op === 'start' ? readPicks(body.picks) : null
          if (typeof body?.agentId !== 'string' || (body.op !== 'stop' && (!picks || typeof body.rope !== 'string'))) return json(400, { ok: false, error: 'bad_request' })
          const r = picks ? await deps.source.handoff(body.agentId, picks, body.rope).catch(() => ({ ok: false, error: 'no_session' })) : deps.source.stopHandoff(body.agentId)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/compact') {
          if (typeof body?.agentId !== 'string') return json(400, { ok: false, error: 'bad_request' })
          const r = deps.source.compact(body.agentId)
          return json(r.ok ? 200 : 409, r)
        }
        if (path === '/api/send') {
          const text = typeof body?.text === 'string' ? body.text.trim() : ''
          const id = typeof body?.id === 'string' ? body.id : ''
          if (!text || !id || id.length > 64 || typeof body?.agentId !== 'string') return json(400, { ok: false, error: 'bad_request' })
          if (text.length > MAX_SEND) return json(413, { ok: false, error: 'too_large' })
          if (sent.includes(id)) return json(200, { ok: true })
          // A retry while the first try is still starting the chat waits for nothing and says so.
          if (inFlight.has(id)) return json(409, { ok: false, error: 'in_progress' })
          inFlight.add(id)
          const r = await deps.source.send(body.agentId, text).catch(() => ({ ok: false, error: 'no_session' })).finally(() => inFlight.delete(id))
          if (r.ok) { sent.push(id); if (sent.length > 200) sent.shift() }
          return json(r.ok ? 200 : 409, r)
        }
        const pass = typeof body?.join === 'string' ? body.join : ''
        const r = !pass ? deps.pairing.redeem(String(body?.code ?? ''), ua, cookieToken(req.headers.cookie), app)
          : deps.pairing.check(pass, ua, app) ? { ok: true as const, token: pass } : { ok: false as const, error: 'not_paired' }
        if (!r.ok) return json(401, r)
        if (!pass) deps.onPaired?.()
        const secure = origin.startsWith('https:') ? '; Secure' : ''
        return json(200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}` })
      }

      if (req.method !== 'GET') return json(405, { ok: false, error: 'method' })
      if (path.startsWith('/api/')) {
        if (!deps.pairing.check(cookieToken(req.headers.cookie), ua, app)) return json(401, { ok: false, error: 'not_paired' })
        if (path === '/api/agents') return json(200, { ok: true, agents: deps.source.agents(), approvals: deps.source.approvals(), closed: deps.source.closed(), replies: deps.replies(), machine: deps.machine || 'Mac', hive: deps.source.hive() })
        if (path === '/api/todos') return json(200, { ok: true, todos: deps.source.todos() })
        if (path === '/api/chat') {
          const chat = deps.source.chat(url.searchParams.get('agentId') || '', url.searchParams.get('lite') === '1')
          if (!chat) return json(404, { ok: false, error: 'no_such_agent' })
          if (url.searchParams.get('v') === chat.version) return json(200, { ok: true, same: true })
          return json(200, { ok: true, ...chat })
        }
        return json(404, { ok: false, error: 'not_found' })
      }
      if (path === '/manifest.webmanifest') {
        const pass = deps.pairing.join(cookieToken(req.headers.cookie))
        if (pass) return send(200, deps.files[path].type, JSON.stringify({ ...JSON.parse(String(deps.files[path].body)), start_url: `/#join=${pass}` }))
      }
      const f = Object.prototype.hasOwnProperty.call(deps.files, path) ? deps.files[path] : undefined
      if (f) return send(200, f.type, f.body)
      json(404, { ok: false, error: 'not_found' })
    } catch (e) {
      console.log(`[remote-view] ${e instanceof Error ? e.message : e}`)
      if (!res.headersSent) json(500, { ok: false, error: 'internal' })
    }
  }
}
