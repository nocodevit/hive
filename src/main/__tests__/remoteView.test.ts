import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, request, type Server } from 'http'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CODE_TTL_MS, COOKIE, cookieToken, createPairing, createViewHandler, readViewSettings } from '../remoteView/server'
import { serveOff, serveOn } from '../remoteView/serve'

let dir: string, file: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hive-rv-')); file = join(dir, 'remote-view.json') })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('pairing', () => {
  it('a code works once and stores only a hash', () => {
    const p = createPairing(file)
    const { code } = p.newCode()
    const r = p.redeem(`${code.slice(0, 4)} ${code.slice(4)}`, 'iPhone')
    expect(r.ok).toBe(true)
    const token = (r as { token: string }).token
    expect(p.check(token)).toBe(true)
    expect(readFileSync(file, 'utf-8')).not.toContain(token)
    expect(p.redeem(code, 'x')).toEqual({ ok: false, error: 'no_code' })
  })
  it('expires, and dies after 5 wrong tries', () => {
    let t = 0
    const p = createPairing(file, () => t)
    let c = p.newCode().code
    t = CODE_TTL_MS + 1
    expect(p.redeem(c, '')).toEqual({ ok: false, error: 'no_code' })
    c = p.newCode().code
    for (let i = 0; i < 5; i++) expect(p.redeem('bad', '')).toEqual({ ok: false, error: 'wrong_code' })
    expect(p.redeem(c, '')).toEqual({ ok: false, error: 'no_code' })
  })
  it('a removed device is refused', () => {
    const p = createPairing(file)
    const r = p.redeem(p.newCode().code, 'Macintosh') as { token: string }
    p.revoke(readViewSettings(file).devices[0].id)
    expect(p.check(r.token)).toBe(false)
    expect(p.check('')).toBe(false)
  })
  it('reads the cookie', () => expect(cookieToken(`a=1; ${COOKIE}=abc`)).toBe('abc'))
})

describe('http', () => {
  let server: Server, port = 0
  const pairing = () => createPairing(file)
  let p: ReturnType<typeof createPairing>
  let replies = false
  const send = vi.fn((_id: string, _t: string): { ok: boolean; error?: string } => ({ ok: true }))
  beforeEach(async () => {
    replies = false; send.mockClear(); p = pairing()
    const h = createViewHandler({
      hosts: () => [`127.0.0.1:${port}`], replies: () => replies, pairing: p, files: { '/': { type: 'text/html', body: 'page' } },
      source: { agents: () => [], approvals: () => [], send, chat: id => (id === 'a1' ? { agent: 'Bob', version: 'v1', items: [{ role: 'user', text: 'hi' }] } : null) }
    })
    server = createServer((q, s) => void h(q, s))
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
    port = (server.address() as { port: number }).port
  })
  afterEach(() => { server.closeAllConnections(); server.close() })
  const call = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<{ status: number; headers: any; text: string }>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: o.headers }, res => {
        let text = ''; res.on('data', c => { text += c }); res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }))
      })
      r.on('error', reject); r.end(o.body)
    })
  const pair = async (origin = `http://127.0.0.1:${port}`) =>
    call('/api/pair', { method: 'POST', headers: { origin }, body: JSON.stringify({ code: p.newCode().code }) })

  it('serves the page but no data without pairing', async () => {
    expect((await call('/')).text).toBe('page')
    expect((await call('/api/agents')).status).toBe(401)
    expect((await call('/api/chat?agentId=a1')).status).toBe(401)
  })
  it('sends only when paired, allowed and from this page; a repeat goes in once', async () => {
    const origin = `http://127.0.0.1:${port}`
    const body = JSON.stringify({ agentId: 'a1', text: ' 你好 ', id: 'm1' })
    const post = (headers: Record<string, string>, b = body) => call('/api/send', { method: 'POST', headers, body: b })
    expect((await post({ origin })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect(JSON.parse((await post({ origin, cookie })).text).error).toBe('replies_off')
    replies = true
    expect((await post({ cookie })).status).toBe(403)
    expect((await post({ cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect((await post({ origin, cookie }, JSON.stringify({ agentId: 'a1', text: ' ', id: 'x' }))).status).toBe(400)
    expect((await post({ origin, cookie }, JSON.stringify({ agentId: 'a1', text: 'x'.repeat(8001), id: 'x' }))).status).toBe(413)
    expect(send).not.toHaveBeenCalled()
    send.mockReturnValueOnce({ ok: false, error: 'no_session' })
    expect((await post({ origin, cookie })).status).toBe(409)
    expect((await post({ origin, cookie })).status).toBe(200)
    expect((await post({ origin, cookie })).status).toBe(200)
    expect(send.mock.calls).toEqual([['a1', '你好'], ['a1', '你好']])
  })
  it('refuses another host and another origin', async () => {
    expect((await call('/', { headers: { host: 'evil.example' } })).status).toBe(403)
    expect((await pair('https://evil.example')).status).toBe(403)
  })
  it('pairs, then reads; nothing can be written', async () => {
    const r = await pair()
    expect(r.status).toBe(200)
    expect(r.headers['set-cookie'][0]).toMatch(/HttpOnly; SameSite=Strict/)
    const cookie = r.headers['set-cookie'][0].split(';')[0]
    expect((await call('/api/agents', { headers: { cookie } })).status).toBe(200)
    expect(JSON.parse((await call('/api/chat?agentId=a1', { headers: { cookie } })).text).items).toHaveLength(1)
    expect(JSON.parse((await call('/api/chat?agentId=a1&v=v1', { headers: { cookie } })).text).same).toBe(true)
    expect((await call('/api/chat?agentId=nope', { headers: { cookie } })).status).toBe(404)
    for (const path of ['/chat/send', '/api/chat', '/hooks']) expect((await call(path, { method: 'POST', headers: { cookie } })).status).toBe(405)
    expect((await call('/agents', { headers: { cookie } })).status).toBe(404)
    expect((await call('/constructor')).status).toBe(404)
  })
})

describe('tailscale serve', () => {
  const host = 'mac.tail1.ts.net'
  const fake = (serve: unknown, status: unknown = { BackendState: 'Running', Self: { DNSName: host + '.' }, CertDomains: [host] }) =>
    vi.fn(async (a: string[]) => ({ ok: true, out: a[0] === 'status' ? JSON.stringify(status) : a[1] === 'status' ? JSON.stringify(serve) : '' }))
  const web = (Proxy: string) => ({ TCP: { '443': { HTTPS: true } }, Web: { [`${host}:443`]: { Handlers: { '/': { Proxy } } } } })
  const last = (f: ReturnType<typeof fake>) => f.mock.calls.at(-1)![0]

  it('serves, in the tailnet only', async () => {
    const f = fake({})
    expect(await serveOn(17741, f)).toEqual({ ok: true, host })
    expect(last(f)).toEqual(['serve', '--bg', '--https=443', 'http://127.0.0.1:17741'])
  })
  it('never replaces or removes someone else’s entry', async () => {
    const f = fake(web('http://127.0.0.1:3000'))
    expect(await serveOn(17741, f)).toEqual({ ok: false, error: 'port_taken' })
    await serveOff(17741, f)
    expect(f.mock.calls.every(c => c[0].includes('status'))).toBe(true)
  })
  it('turns off its own', async () => {
    const f = fake(web('http://127.0.0.1:17741'))
    await serveOff(17741, f)
    expect(last(f)).toEqual(['serve', '--https=443', 'off'])
  })
  it('says what is missing', async () => {
    expect(await serveOn(1, fake({}, { BackendState: 'Stopped' }))).toEqual({ ok: false, error: 'not_connected' })
    expect(await serveOn(1, fake({}, { BackendState: 'Running', Self: { DNSName: host + '.' }, CertDomains: null }))).toEqual({ ok: false, error: 'no_https' })
    expect(await serveOn(1, async () => ({ ok: false, out: 'missing' }))).toEqual({ ok: false, error: 'tailscale_missing' })
  })
})
