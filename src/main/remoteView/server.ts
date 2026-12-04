// Remote view: a small read-only web page (agents, summaries, chats) the owner
// opens from a phone or another Mac over Tailscale.
//   - Its own listener on 127.0.0.1, so the status server's routes are never
//     reachable from outside. `tailscale serve` puts HTTPS in front of it.
//   - GET only, except /api/pair, /api/send and /api/answer. Those type into a chat that is
//     already running or answer its question, only while the owner allows replies (off by default).
//   - Each device pairs once with a short-lived code shown in Hive and gets an
//     HttpOnly cookie; only the cookie's hash is stored, and it can be revoked.
// Settings: <data>/remote-view.json { enabled, replies, devices }

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import type { OpenQuestion } from './questions'
import type { IncomingMessage, ServerResponse } from 'http'

export interface RemoteDevice { id: string; name: string; hash: string; pairedAt: number; lastSeen: number }
export interface RemoteViewSettings { enabled: boolean; replies: boolean; devices: RemoteDevice[] }
export interface ViewAgent {
  agentId: string; agent: string; project: string; role: string
  state: 'needs' | 'working' | 'idle' | 'off'
  /** A permission card is open: it is answered on the Mac. */
  blocked: boolean
  /** The question it waits on, answered from the page. */
  question?: { requestId: string; questions: OpenQuestion['questions'] }
  task: string; reply: string; ask: string; updatedAt: number
}
export interface ViewChat { agent: string; version: string; items: { role: string; text: string }[] }
export interface ViewSource { agents(): ViewAgent[]; chat(agentId: string): ViewChat | null; approvals(): string[]; send(agentId: string, text: string): { ok: boolean; error?: string }; answer(agentId: string, requestId: string, answers: unknown): { ok: boolean; error?: string } }

export const COOKIE = 'hive_view'
export const CODE_TTL_MS = 5 * 60_000
const MAX_TRIES = 5
export const MAX_SEND = 8000
const MAX_BODY = 40_000

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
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
    redeem(input: string, ua: string): { ok: true; token: string } | { ok: false; error: 'no_code' | 'wrong_code' } {
      if (!code || now() > code.expires) { code = null; return { ok: false, error: 'no_code' } }
      if (!same(sha(input.replace(/\D/g, '')), sha(code.value))) {
        if (++code.tries >= MAX_TRIES) code = null
        return { ok: false, error: 'wrong_code' }
      }
      code = null
      const token = randomBytes(32).toString('hex')
      const s = load()
      s.devices.push({ id: randomBytes(6).toString('hex'), name: deviceName(ua), hash: sha(token), pairedAt: now(), lastSeen: now() })
      writeViewSettings(file, s)
      return { ok: true, token }
    },
    check(token: string): boolean {
      if (!token) return false
      const s = load()
      const h = sha(token)
      const d = s.devices.find(x => same(x.hash, h))
      if (!d) return false
      if (now() - d.lastSeen > 60_000) { d.lastSeen = now(); writeViewSettings(file, s) }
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
}

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function createViewHandler(deps: HandlerDeps) {
  // A phone that lost the answer may send the same message again: it goes in once.
  const sent: string[] = []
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

      if (path === '/api/pair' || path === '/api/send' || path === '/api/answer') {
        if (req.method !== 'POST') return json(405, { ok: false, error: 'method' })
        // Only this page may post: browsers always send Origin on a POST.
        const origin = req.headers.origin || ''
        if (origin !== `https://${host}` && origin !== `http://${host}`) return json(403, { ok: false, error: 'bad_origin' })
        if (path !== '/api/pair') {
          if (!deps.pairing.check(cookieToken(req.headers.cookie))) return json(401, { ok: false, error: 'not_paired' })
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
        if (path === '/api/send') {
          const text = typeof body?.text === 'string' ? body.text.trim() : ''
          const id = typeof body?.id === 'string' ? body.id : ''
          if (!text || !id || id.length > 64 || typeof body?.agentId !== 'string') return json(400, { ok: false, error: 'bad_request' })
          if (text.length > MAX_SEND) return json(413, { ok: false, error: 'too_large' })
          if (sent.includes(id)) return json(200, { ok: true })
          const r = deps.source.send(body.agentId, text)
          if (r.ok) { sent.push(id); if (sent.length > 200) sent.shift() }
          return json(r.ok ? 200 : 409, r)
        }
        const r = deps.pairing.redeem(String(body?.code ?? ''), String(req.headers['user-agent'] || ''))
        if (!r.ok) return json(401, r)
        deps.onPaired?.()
        const secure = origin.startsWith('https:') ? '; Secure' : ''
        return json(200, { ok: true }, { 'Set-Cookie': `${COOKIE}=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}` })
      }

      if (req.method !== 'GET') return json(405, { ok: false, error: 'method' })
      if (path.startsWith('/api/')) {
        if (!deps.pairing.check(cookieToken(req.headers.cookie))) return json(401, { ok: false, error: 'not_paired' })
        if (path === '/api/agents') return json(200, { ok: true, agents: deps.source.agents(), approvals: deps.source.approvals(), replies: deps.replies() })
        if (path === '/api/chat') {
          const chat = deps.source.chat(url.searchParams.get('agentId') || '')
          if (!chat) return json(404, { ok: false, error: 'no_such_agent' })
          if (url.searchParams.get('v') === chat.version) return json(200, { ok: true, same: true })
          return json(200, { ok: true, ...chat })
        }
        return json(404, { ok: false, error: 'not_found' })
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
