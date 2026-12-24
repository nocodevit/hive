import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createServer, request, type Server } from 'http'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CODE_TTL_MS, COOKIE, cookieToken, createPairing, createViewHandler, deviceVia, liteItems, readViewSettings, writeViewSettings } from '../remoteView/server'
import { buildAnswers, createQuestionWatch } from '../remoteView/questions'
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
  it('the owner names a device; blank or unknown changes nothing', () => {
    const p = createPairing(file)
    p.redeem(p.newCode().code, 'iPhone')
    const id = readViewSettings(file).devices[0].id
    expect(p.rename(id, "  Kim's\nphone  ")).toBe(true)
    expect(readViewSettings(file).devices[0].name).toBe("Kim'sphone")
    expect(p.rename(id, '   ')).toBe(false)
    expect(p.rename('nope', 'x')).toBe(false)
    expect(p.rename(id, 'x'.repeat(80))).toBe(true)
    expect(readViewSettings(file).devices[0].name).toHaveLength(40)
  })
  it('a paired browser that pairs again keeps its one record and name; another browser gets its own', () => {
    let at = 1000
    const p = createPairing(file, () => at)
    const { token } = p.redeem(p.newCode().code, 'iPhone Safari') as { token: string }
    p.rename(readViewSettings(file).devices[0].id, 'My phone')
    at = 2000
    expect(p.redeem(p.newCode().code, 'iPhone Safari', token)).toEqual({ ok: true, token })
    expect(readViewSettings(file).devices).toMatchObject([{ name: 'My phone', via: 'Safari', pairedAt: 2000 }])
    p.redeem(p.newCode().code, 'iPhone', '', true)
    expect(readViewSettings(file).devices.map(d => d.via)).toEqual(['Safari', 'Home Screen'])
  })
  it('the cookie of a removed device does not bring it back', () => {
    const p = createPairing(file)
    const { token } = p.redeem(p.newCode().code, 'iPhone') as { token: string }
    p.revoke(readViewSettings(file).devices[0].id)
    const again = p.redeem(p.newCode().code, 'iPhone', token) as { token: string }
    expect(again.token).not.toBe(token)
    expect(p.check(token)).toBe(false)
  })
  it('a device paired before this label existed gets it on its next visit', () => {
    const p = createPairing(file)
    const { token } = p.redeem(p.newCode().code, 'iPhone') as { token: string }
    const s = readViewSettings(file)
    delete s.devices[0].via
    writeViewSettings(file, s)
    p.check(token, 'iPhone', true)
    expect(readViewSettings(file).devices[0].via).toBe('Home Screen')
  })
  it('the Home Screen icon shares the pairing of the browser it was made in, and goes with it', () => {
    const p = createPairing(file)
    const { token } = p.redeem(p.newCode().code, 'iPhone') as { token: string }
    const pass = p.join(token)
    expect(pass).toMatch(/^[0-9a-f]{64}$/)
    expect(pass).not.toBe(token)
    expect([p.join(token), p.join(pass)]).toEqual([pass, pass])
    expect(p.check(pass, 'iPhone', true)).toBe(true)
    expect(readFileSync(file, 'utf-8')).not.toContain(pass)
    // Pairing again from the icon keeps the one device.
    p.redeem(p.newCode().code, 'iPhone', pass, true)
    expect(readViewSettings(file).devices).toHaveLength(1)
    expect(p.check(token)).toBe(true)
    p.revoke(readViewSettings(file).devices[0].id)
    expect([p.check(token), p.check(pass), p.join(token), p.join('')]).toEqual([false, false, '', ''])
  })
  it('names the browser or app', () => {
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
    expect(deviceVia(ios + 'Version/18.0 Mobile/15E148 Safari/604.1', false)).toBe('Safari')
    expect(deviceVia(ios + 'CriOS/130.0 Mobile/15E148 Safari/604.1', false)).toBe('Chrome')
    expect(deviceVia(ios + 'Mobile/15E148', true)).toBe('Home Screen')
    expect(deviceVia('Mozilla/5.0 (Macintosh) Chrome/130 Safari/537.36 Edg/130', false)).toBe('Edge')
    expect(deviceVia('Mozilla/5.0 (Macintosh) Safari/605', true)).toBe('Dock')
  })
  it('reads the cookie', () => expect(cookieToken(`a=1; ${COOKIE}=abc`)).toBe('abc'))
})

describe('http', () => {
  let server: Server, port = 0
  const pairing = () => createPairing(file)
  let p: ReturnType<typeof createPairing>
  let replies = false
  const answer = vi.fn((_a: string, _r: string, _x: unknown): { ok: boolean; error?: string } => ({ ok: true }))
  const send = vi.fn(async (_id: string, _t: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const permit = vi.fn((_a: string, _r: string, _y: boolean): { ok: boolean; error?: string } => ({ ok: true }))
  const todo = vi.fn((): { ok: boolean; error?: string } => ({ ok: true }))
  const discuss = vi.fn(async (_id: string, _to?: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const answerCard = vi.fn(async (_id: string, _t: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const cardTodo = vi.fn((_id: string): { ok: boolean; error?: string } => ({ ok: true }))
  const approve = vi.fn(async (_id: string, _ok: boolean, _draft?: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const reopen = vi.fn((_id: string): { ok: boolean; error?: string } => ({ ok: true }))
  const compact = vi.fn((_id: string): { ok: boolean; error?: string } => ({ ok: true }))
  const handoff = vi.fn(async (_id: string, _p: unknown, _r: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const stopHandoff = vi.fn((_id: string): { ok: boolean; error?: string } => ({ ok: true }))
  const setNote = vi.fn(async (_id: string, _n: string): Promise<{ ok: boolean; error?: string }> => ({ ok: true }))
  const update = vi.fn(async (): Promise<{ ok: boolean; error?: string; state?: 'latest' | 'installing'; version?: string }> => ({ ok: true, state: 'latest', version: '2.46.2' }))
  const closed = [{ id: 'c1', kind: 'email.reply', title: 'Old reply', subtitle: 'email', status: 'rejected' as const, at: 5, by: 'owner' as const }]
  beforeEach(async () => {
    replies = false; todo.mockClear(); send.mockClear(); permit.mockClear(); approve.mockClear(); reopen.mockClear(); compact.mockClear(); update.mockClear(); setNote.mockClear(); discuss.mockClear(); answerCard.mockClear(); cardTodo.mockClear(); p = pairing()
    const h = createViewHandler({
      hosts: () => [`127.0.0.1:${port}`], replies: () => replies, pairing: p, files: { '/': { type: 'text/html', body: 'page' } },
      source: { agents: () => [], approvals: () => [], closed: () => closed, reopen, compact, handoff, stopHandoff, update, setNote, hive: () => ({ version: '2.47.0', update: '2.48.0' }), send, answer, permit, approve, discuss, answerCard, cardTodo, todos: () => [{ id: 't1', title: 'Renew', status: 'open', priority: 2, createdAt: 1 }], addTodo: todo, setTodo: todo, chat: (id, lite) => (id === 'a1' ? { agent: 'Bob', version: lite ? 'v1-lite' : 'v1', items: [{ role: 'user', text: 'hi' }] } : null) }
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
  it('a handoff: paired and allowed only, a well-formed form, start and stop', async () => {
    const origin = `http://127.0.0.1:${port}`
    const picks = { presets: ['plan'], reminders: ['code-quality'], specify: { feature: '' }, customRule: '', test: 'local', testCustom: '', free: '' }
    const start = { op: 'start', agentId: 'a1', rope: 'normal', picks }
    const post = (body: unknown, cookie = '') => call('/api/handoff', { method: 'POST', headers: { origin, cookie }, body: JSON.stringify(body) })
    expect((await post(start)).status).toBe(401)
    const cookie = String((await pair()).headers['set-cookie']).split(';')[0]
    expect((await post(start, cookie)).status).toBe(403)
    replies = true
    expect((await post(start, cookie)).status).toBe(200)
    expect(handoff).toHaveBeenCalledWith('a1', picks, 'normal')
    for (const bad of [{ ...start, picks: undefined }, { ...start, rope: 1 }, { ...start, agentId: 1 }, { ...start, picks: { ...picks, presets: 'plan' } }, { ...start, picks: { ...picks, free: 'x'.repeat(4001) } }, {}]) expect((await post(bad, cookie)).status).toBe(400)
    expect(handoff).toHaveBeenCalledTimes(1)
    expect((await post({ op: 'stop', agentId: 'a1' }, cookie)).status).toBe(200)
    stopHandoff.mockReturnValueOnce({ ok: false, error: 'handoff_over' })
    expect((await post({ op: 'stop', agentId: 'a1' }, cookie)).status).toBe(409)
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
    send.mockResolvedValueOnce({ ok: false, error: 'no_session' })
    expect((await post({ origin, cookie })).status).toBe(409)
    expect((await post({ origin, cookie })).status).toBe(200)
    expect((await post({ origin, cookie })).status).toBe(200)
    expect(send.mock.calls).toEqual([['a1', '你好'], ['a1', '你好']])
  })
  it('a retry while a chat is still starting is not counted as sent', async () => {
    const origin = `http://127.0.0.1:${port}`
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    replies = true
    let finish!: (r: { ok: boolean; error?: string }) => void
    send.mockImplementationOnce(() => new Promise(r => { finish = r }))
    const body = JSON.stringify({ agentId: 'a1', text: 'hi', id: 'slow' })
    const go = () => call('/api/send', { method: 'POST', headers: { origin, cookie }, body })
    const first = go()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(JSON.parse((await go()).text).error).toBe('in_progress')
    finish({ ok: false, error: 'no_session' })
    expect((await first).status).toBe(409)
    expect((await go()).status).toBe(200)
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('answers a question only when paired and allowed', async () => {
    const origin = `http://127.0.0.1:${port}`
    const post = (headers: Record<string, string>, b: unknown = { agentId: 'a1', requestId: 'r1', answers: ['Red'] }) => call('/api/answer', { method: 'POST', headers, body: JSON.stringify(b) })
    expect((await post({ origin })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await post({ origin, cookie })).status).toBe(403)
    replies = true
    expect((await post({ cookie })).status).toBe(403)
    expect((await post({ origin, cookie }, { agentId: 'a1' })).status).toBe(400)
    expect(answer).not.toHaveBeenCalled()
    expect((await post({ origin, cookie })).status).toBe(200)
    expect(answer).toHaveBeenCalledWith('a1', 'r1', ['Red'])
  })
  it('allows or denies a tool and approves a card only when paired and allowed', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (path: string, headers: Record<string, string>, b: unknown) => call(path, { method: 'POST', headers, body: JSON.stringify(b) })
    const perm = { agentId: 'a1', requestId: 'p1', allow: false }, card = { id: 'ap1', ok: true }
    expect((await go('/api/permit', { origin }, perm)).status).toBe(401)
    expect((await go('/api/approve', { origin }, card)).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await go('/api/permit', { origin, cookie }, perm)).status).toBe(403)
    expect((await go('/api/approve', { origin, cookie }, card)).status).toBe(403)
    replies = true
    expect((await go('/api/permit', { cookie }, perm)).status).toBe(403)
    expect((await go('/api/permit', { origin, cookie }, { agentId: 'a1', requestId: 'p1', allow: 'yes' })).status).toBe(400)
    expect((await go('/api/approve', { origin, cookie }, { id: 'ap1' })).status).toBe(400)
    expect(permit).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled()
    expect((await go('/api/permit', { origin, cookie }, perm)).status).toBe(200)
    expect(permit).toHaveBeenCalledWith('a1', 'p1', false)
    approve.mockResolvedValueOnce({ ok: false, error: 'not_pending' })
    expect((await go('/api/approve', { origin, cookie }, card)).status).toBe(409)
    expect((await go('/api/approve', { origin, cookie }, card)).status).toBe(200)
    expect(approve).toHaveBeenCalledWith('ap1', true, undefined)
  })
  it('closed cards: listed with the agents; reopen only when control is on', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (headers: Record<string, string>, b: unknown) => call('/api/reopen', { method: 'POST', headers, body: JSON.stringify(b) })
    expect((await go({ origin }, { id: 'c1' })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect(JSON.parse((await call('/api/agents', { headers: { cookie } })).text).closed).toEqual(closed)
    expect(JSON.parse((await call('/api/agents', { headers: { cookie } })).text).hive).toEqual({ version: '2.47.0', update: '2.48.0' })
    expect((await go({ origin, cookie }, { id: 'c1' })).status).toBe(403)
    replies = true
    expect((await go({ cookie }, { id: 'c1' })).status).toBe(403)
    expect((await go({ origin, cookie }, { id: 1 })).status).toBe(400)
    expect(reopen).not.toHaveBeenCalled()
    reopen.mockReturnValueOnce({ ok: false, error: 'already_answered' })
    expect((await go({ origin, cookie }, { id: 'c1' })).status).toBe(409)
    expect((await go({ origin, cookie }, { id: 'c1' })).status).toBe(200)
    expect(reopen).toHaveBeenCalledWith('c1')
  })
  it('compact: only when paired, allowed and from this page', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (headers: Record<string, string>, b: unknown) => call('/api/compact', { method: 'POST', headers, body: JSON.stringify(b) })
    expect((await go({ origin }, { agentId: 'a1' })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await go({ origin, cookie }, { agentId: 'a1' })).status).toBe(403)
    replies = true
    expect((await go({ cookie }, { agentId: 'a1' })).status).toBe(403)
    expect((await go({ origin, cookie }, { agentId: 1 })).status).toBe(400)
    expect((await call('/api/compact', { headers: { cookie } })).status).toBe(405)
    expect(compact).not.toHaveBeenCalled()
    compact.mockReturnValueOnce({ ok: false, error: 'busy' })
    expect(JSON.parse((await go({ origin, cookie }, { agentId: 'a1' })).text).error).toBe('busy')
    expect((await go({ origin, cookie }, { agentId: 'a1' })).status).toBe(200)
    expect(compact).toHaveBeenLastCalledWith('a1')
  })
  it('card: edited text, discuss, answer and todo; only when paired, allowed and from this page', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (path: string, headers: Record<string, string>, b: unknown) => call(path, { method: 'POST', headers, body: JSON.stringify(b) })
    const talk = { op: 'discuss', id: 'ap1' }
    expect((await go('/api/card', { origin }, talk)).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await go('/api/card', { origin, cookie }, talk)).status).toBe(403)
    replies = true
    expect((await go('/api/card', { cookie }, talk)).status).toBe(403)
    for (const bad of [{ op: 'discuss' }, { op: 'x', id: 'ap1' }, { op: 'answer', id: 'ap1', text: ' ' }, { op: 'discuss', id: 'ap1', agentId: 5 }]) expect((await go('/api/card', { origin, cookie }, bad)).status).toBe(400)
    expect((await go('/api/approve', { origin, cookie }, { id: 'ap1', ok: true, draft: 7 })).status).toBe(400)
    expect(discuss).not.toHaveBeenCalled(); expect(answerCard).not.toHaveBeenCalled(); expect(approve).not.toHaveBeenCalled()
    expect((await go('/api/card', { origin, cookie }, talk)).status).toBe(200)
    expect(discuss).toHaveBeenLastCalledWith('ap1', undefined)
    await go('/api/card', { origin, cookie }, { ...talk, agentId: 'a1' })
    expect(discuss).toHaveBeenLastCalledWith('ap1', 'a1')
    await go('/api/card', { origin, cookie }, { op: 'answer', id: 'ap1', text: ' Yes, Friday ' })
    expect(answerCard).toHaveBeenCalledWith('ap1', 'Yes, Friday')
    await go('/api/card', { origin, cookie }, { op: 'todo', id: 'ap1' })
    expect(cardTodo).toHaveBeenCalledWith('ap1')
    await go('/api/approve', { origin, cookie }, { id: 'ap1', ok: true, draft: 'My words' })
    expect(approve).toHaveBeenLastCalledWith('ap1', true, 'My words')
  })
  it('note: only when paired, allowed and from this page; trimmed, empty removes it', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (headers: Record<string, string>, b: unknown) => call('/api/note', { method: 'POST', headers, body: JSON.stringify(b) })
    expect((await go({ origin }, { agentId: 'a1', note: 'x' })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await go({ origin, cookie }, { agentId: 'a1', note: 'x' })).status).toBe(403)
    replies = true
    expect((await go({ cookie }, { agentId: 'a1', note: 'x' })).status).toBe(403)
    expect((await go({ origin, cookie }, { agentId: 'a1' })).status).toBe(400)
    expect((await go({ origin, cookie }, { agentId: 'a1', note: 'x'.repeat(1001) })).status).toBe(400)
    expect(setNote).not.toHaveBeenCalled()
    expect((await go({ origin, cookie }, { agentId: 'a1', note: ' Billing owner ' })).status).toBe(200)
    expect(setNote).toHaveBeenLastCalledWith('a1', 'Billing owner')
    expect((await go({ origin, cookie }, { agentId: 'a1', note: '' })).status).toBe(200)
    expect(setNote).toHaveBeenLastCalledWith('a1', '')
  })
  it('update: only when paired, allowed and from this page', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (headers: Record<string, string>) => call('/api/update', { method: 'POST', headers, body: '{}' })
    expect((await go({ origin })).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect((await go({ origin, cookie })).status).toBe(403)
    replies = true
    expect((await go({ cookie })).status).toBe(403)
    expect(update).not.toHaveBeenCalled()
    expect(JSON.parse((await go({ origin, cookie })).text)).toEqual({ ok: true, state: 'latest', version: '2.46.2' })
    update.mockResolvedValueOnce({ ok: false, error: 'this is a development build' })
    expect((await go({ origin, cookie })).status).toBe(409)
  })
  it('todos: read when paired, written only when control is on', async () => {
    const origin = `http://127.0.0.1:${port}`
    const go = (headers: Record<string, string>, b: unknown) => call('/api/todo', { method: 'POST', headers, body: JSON.stringify(b) })
    expect((await call('/api/todos')).status).toBe(401)
    const cookie = (await pair()).headers['set-cookie'][0].split(';')[0]
    expect(JSON.parse((await call('/api/todos', { headers: { cookie } })).text).todos[0].title).toBe('Renew')
    expect((await go({ origin, cookie }, { op: 'add', title: 'x' })).status).toBe(403)
    replies = true
    for (const bad of [{ op: 'add', title: ' ' }, { op: 'add', title: 'x'.repeat(201) }, { op: 'status', id: 't1' }, { op: 'drop', id: 't1' }]) expect((await go({ origin, cookie }, bad)).status).toBe(400)
    expect(todo).not.toHaveBeenCalled()
    expect((await go({ origin, cookie }, { op: 'add', title: ' Renew the domain ' })).status).toBe(200)
    expect(todo).toHaveBeenLastCalledWith('Renew the domain', undefined)
    expect((await go({ origin, cookie }, { op: 'status', id: 't1', done: true })).status).toBe(200)
    expect(todo).toHaveBeenLastCalledWith('t1', true)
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
    expect(JSON.parse((await call('/api/chat?agentId=a1&v=v1&lite=1', { headers: { cookie } })).text).version).toBe('v1-lite')
    expect((await call('/api/chat?agentId=nope', { headers: { cookie } })).status).toBe(404)
    for (const path of ['/chat/send', '/api/chat', '/hooks']) expect((await call(path, { method: 'POST', headers: { cookie } })).status).toBe(405)
    expect((await call('/agents', { headers: { cookie } })).status).toBe(404)
    expect((await call('/constructor')).status).toBe(404)
  })
})

describe('lite mode', () => {
  it('keeps the owner messages and the last answer of each turn, no tool steps', () => {
    const items = [
      { role: 'user', text: 'a' }, { role: 'assistant', text: 'thinking' }, { role: 'tool', text: 'Bash · ls' }, { role: 'assistant', text: 'done a' }, { role: 'result', text: 'turn complete' },
      { role: 'user', text: 'b' }, { role: 'tool', text: 'Read' },
      { role: 'user', text: 'c' }, { role: 'assistant', text: 'so far' }
    ]
    expect(liteItems(items)).toEqual([{ role: 'user', text: 'a' }, { role: 'assistant', text: 'done a' }, { role: 'user', text: 'b' }, { role: 'user', text: 'c' }, { role: 'assistant', text: 'so far' }])
    expect(liteItems([])).toEqual([])
  })
  it('messages sent in a row each keep their answer: a turn ends at its result', () => {
    const items = [
      { role: 'user', text: 'one' }, { role: 'user', text: 'two' }, { role: 'user', text: 'three' },
      { role: 'assistant', text: 'on one' }, { role: 'assistant', text: 'reply one' }, { role: 'result', text: 'turn complete' },
      { role: 'assistant', text: 'reply two' }, { role: 'result', text: 'turn complete' },
      { role: 'tool', text: 'Read' }, { role: 'assistant', text: 'reply three' }
    ]
    expect(liteItems(items).map(i => i.text)).toEqual(['one', 'two', 'three', 'reply one', 'reply two', 'reply three'])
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
  it('follows a renamed machine: moves only its own entry', async () => {
    const old = (Proxy: string) => ({ TCP: { '443': { HTTPS: true } }, Web: { 'old.tail1.ts.net:443': { Handlers: { '/': { Proxy } } } } })
    const f = fake(old('http://127.0.0.1:17741'))
    expect(await serveOn(17741, f)).toEqual({ ok: true, host })
    expect(f.mock.calls.map(c => c[0].join(' '))).toEqual(['status --json', 'serve status --json', 'serve --https=443 off', 'serve --bg --https=443 http://127.0.0.1:17741'])
    const g = fake(old('http://127.0.0.1:3000'))
    expect(await serveOn(17741, g)).toEqual({ ok: false, error: 'port_taken' })
    expect(g.mock.calls.every(c => c[0].includes('status'))).toBe(true)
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

describe('questions', () => {
  const ask = (id: string) => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [
    { question: 'Color?', header: 'C', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] },
    { question: 'Sizes?', header: 'S', multiSelect: true, options: [{ label: 'S' }, { label: 'L' }] }
  ] } } })
  it('opens on the ask and closes when answered, withdrawn or the turn ends', () => {
    const w = createQuestionWatch()
    w.onEvent('c', ask('r1'))
    expect(w.question('c')?.requestId).toBe('r1')
    // Other work in the same turn does not close it, nor does an old answer.
    w.onEvent('c', { type: 'stream_event' }); w.onEvent('c', { type: 'user' }); w.closed('c', 'old')
    expect(w.question('c')).toBeTruthy()
    w.closed('c', 'r1'); expect(w.question('c')).toBeUndefined()
    for (const end of [{ type: 'result' }, { type: 'system', subtype: 'init' }, { type: 'control_cancel_request', request_id: 'r2' }]) {
      w.onEvent('c', ask('r2')); w.onEvent('c', end); expect(w.question('c')).toBeUndefined()
    }
    w.onEvent('c', { type: 'control_request', request_id: 'p', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: {} } })
    expect(w.question('c')).toBeUndefined()
  })
  it('tracks each tool permission ask until answered, withdrawn or the turn ends', () => {
    const w = createQuestionWatch()
    const perm = (id: string, command: string) => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } } })
    w.onEvent('c', perm('p1', 'ls')); w.onEvent('c', perm('p2', 'rm -rf build'))
    expect(w.permissions('c').map(p => [p.requestId, p.hint])).toEqual([['p1', 'ls'], ['p2', 'rm -rf build']])
    expect(w.permission('c', 'p2')?.input).toEqual({ command: 'rm -rf build' })
    w.closed('c', 'p1'); expect(w.permissions('c').map(p => p.requestId)).toEqual(['p2'])
    w.onEvent('c', { type: 'control_cancel_request', request_id: 'p2' }); expect(w.permissions('c')).toEqual([])
    w.onEvent('c', perm('p3', 'x')); w.onEvent('c', { type: 'result' }); expect(w.permissions('c')).toEqual([])
  })
  it('builds claude’s answers, all or nothing', () => {
    const w = createQuestionWatch(); w.onEvent('c', ask('r1')); const q = w.question('c')!
    expect(buildAnswers(q, ['Blue', ['S', 'my own']])).toEqual({ 'Color?': 'Blue', 'Sizes?': ['S', 'my own'] })
    for (const bad of [null, [], ['Blue'], ['', ['S']], ['Blue', []], [['Blue'], ['S']], ['Blue', 'S'], ['x'.repeat(2001), ['S']]]) expect(buildAnswers(q, bad)).toBeNull()
  })
})
