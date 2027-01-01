import { test, expect, ElectronApplication, Page, Browser } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'
import { join } from 'path'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

const ROOT = join(__dirname, '..')
const BASE = 'http://127.0.0.1:17843'
let app: ElectronApplication, hive: Page, browser: Browser, phone: Page, dataDir: string
const log = () => join(dataDir, 'chat-logs', 'chat-a1-1700000000000.jsonl')
const user = (text: string) => JSON.stringify({ _direction: 'stdin', type: 'user', message: { content: [{ type: 'text', text }] } })
const bot = (text: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'hive-e2e-rv-'))
  mkdirSync(join(dataDir, 'chat-logs'))
  writeFileSync(join(dataDir, 'data.json'), JSON.stringify({
    projects: [{ id: 'p1', name: 'Demo', folder: dataDir, zones: [] }],
    agents: [{ id: 'a1', name: 'Alice', projectId: 'p1', role: 'Dev', note: 'Login owner' }, { id: 'a2', name: 'Cody', projectId: 'p1', role: 'QA' }]
  }))
  writeFileSync(log(), [user('Fix the login bug'), bot('Done. <img src=x onerror="window.pwned=1"> Run `npm test`.')].join('\n') + '\n')
  // Cody: worked, then Hive restarted and resumed the chat; its new log holds no message yet.
  const spawned = (...args: string[]) => JSON.stringify({ _meta: 'spawn', args })
  writeFileSync(join(dataDir, 'chat-logs', 'chat-a2-1700000000000.jsonl'), [spawned('--print'), user('Check the release'), JSON.stringify({ ...JSON.parse(bot('Release looks good.')), session_id: 's9' })].join('\n') + '\n')
  writeFileSync(join(dataDir, 'chat-logs', 'chat-a2-1700000900000.jsonl'), [spawned('--print', '--resume', 's9'), JSON.stringify({ type: 'system', subtype: 'session_title_changed', session_id: 's9' })].join('\n') + '\n')
  execSync('npx electron-vite build', { cwd: ROOT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(ROOT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17842', HIVE_REMOTE_VIEW_PORT: '17843', HIVE_DATA_DIR: dataDir }
  })
  hive = await app.firstWindow({ timeout: 60000 })
  await hive.waitForLoadState('domcontentloaded')
  browser = await chromium.launch()
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: process.env.RV_DARK ? 'dark' : 'light' })).newPage()
}, 180000)

test.afterAll(async () => {
  await browser?.close()
  await app?.close().catch(() => {})
  rmSync(dataDir, { recursive: true, force: true })
})

test('off by default; pair; list, summary and live chat; remove', async () => {
  await expect(fetch(BASE)).rejects.toThrow()

  await hive.getByRole('button', { name: /settings/i }).last().click()
  const sw = hive.getByRole('switch', { name: 'See my agents from my phone or another Mac' })
  await sw.click()
  await hive.getByRole('button', { name: 'Pair a device' }).click()
  await expect(hive.getByRole('img', { name: 'Pairing QR code' })).toBeVisible()
  const code = (await hive.getByLabel('Pairing code value').innerText()).replace(/\D/g, '')

  await phone.goto(BASE)
  await phone.getByLabel('Pairing code').fill('00000000')
  await phone.getByRole('button', { name: 'Pair this device' }).click()
  await expect(phone.getByText('Wrong code.')).toBeVisible()
  await phone.goto('about:blank')
  await phone.goto(`${BASE}/#pair=${code}`)

  const tabs = phone.getByRole('navigation', { name: 'Tabs' })
  await expect(phone.getByRole('banner')).toContainText('Controlling', { timeout: 15000 })
  expect(phone.url()).not.toContain('pair')
  // Header flush with the top, tab bar floating just above the bottom, no page overflow.
  const fit = () => phone.evaluate(() => ({ top: document.querySelector('header')!.getBoundingClientRect().top, over: document.documentElement.scrollHeight - innerHeight }))
  expect(await fit()).toEqual({ top: 0, over: 0 })
  expect(await tabs.evaluate(n => innerHeight - n.getBoundingClientRect().bottom)).toBe(10)
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'home.png') })
  await tabs.getByRole('link', { name: /Todos/ }).click()
  await expect(phone.getByRole('heading', { name: 'Todos' })).toBeVisible()
  await expect(phone.getByRole('navigation', { name: 'Menu' })).toBeHidden()
  await tabs.getByRole('link', { name: /Home/ }).click()
  // The comb has a cell for every agent; Search opens the list.
  await expect(phone.getByRole('main').getByRole('link', { name: /^Alice/ })).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'comb.png') })
  await phone.getByRole('link', { name: 'Search', exact: true }).click()
  const alice = phone.getByRole('button', { name: /Alice/ })
  await expect(phone.getByRole('button', { name: /Butler/ })).toBeVisible()
  await expect(alice).toContainText('Fix the login bug')
  await expect(alice).toContainText('Done.')
  await expect(phone.getByRole('button', { name: /Cody/ })).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'list.png') })

  // A resumed chat with nothing new still shows its last task, here and after a refresh.
  const cody = phone.getByRole('button', { name: /Cody/ })
  await expect(cody).toContainText('Check the release')
  await cody.click()
  const last = phone.getByRole('main').getByText('Release looks good.')
  await expect(last).toBeVisible()
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await tabs.getByRole('link', { name: /Home/ }).click()
  await phone.evaluate(() => { (window as any).oldPage = true })
  await phone.getByRole('banner').getByRole('button', { name: 'Refresh this page' }).click()
  await expect.poll(() => phone.evaluate(() => (window as any).oldPage).catch(() => true)).toBeUndefined()
  await expect(phone.getByRole('banner')).toContainText('Controlling')
  await phone.getByRole('main').getByRole('link', { name: /^Cody/ }).click()
  await expect(last).toBeVisible()
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await tabs.getByRole('link', { name: /Home/ }).click()
  await phone.getByRole('link', { name: 'Search', exact: true }).click()

  await alice.click()
  await expect(phone.getByRole('main').getByText('Fix the login bug')).toBeVisible()
  writeFileSync(log(), [user('Fix the login bug'), bot('Done. <img src=x onerror="window.pwned=1"> Run `npm test`.'), bot('All **42** tests pass')].join('\n') + '\n')
  await expect(phone.getByRole('main').getByText('tests pass')).toBeVisible({ timeout: 10000 })
  expect(await phone.evaluate(() => (window as any).pwned)).toBeUndefined()
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'chat.png') })
  await phone.setViewportSize({ width: 1280, height: 800 })
  await expect(phone.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: /Cody/ })).toBeVisible()
  await expect(tabs).toBeHidden()
  expect(await fit()).toEqual({ top: 0, over: 0 })
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.RV_SHOTS) { await phone.screenshot({ path: join(process.env.RV_SHOTS, 'mac.png') }); await hive.screenshot({ path: join(process.env.RV_SHOTS, 'settings.png') }) }
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await expect(alice).toBeVisible()

  // Control: off by default, then on.
  const post = () => phone.evaluate(async () => {
    const r = await fetch('/api/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'nope', text: 'hi', id: 'e2e-1' }) })
    return { status: r.status, error: (await r.json()).error }
  })
  expect(await post()).toEqual({ status: 403, error: 'replies_off' })
  await hive.getByRole('switch', { name: 'Let paired devices control agents' }).click()
  await expect.poll(post).toEqual({ status: 409, error: 'no_such_agent' })
  await alice.click()
  await expect(phone.getByRole('button', { name: 'Start', exact: true })).toBeVisible()

  // The message box and an Approve card, with the list answer changed to a running agent.
  await phone.route('**/api/agents', async route => {
    const res = await route.fetch(); const j = await res.json()
    j.agents.find((a: any) => a.agentId === 'a1').state = 'idle'
    j.approvals = [{ id: 'ap1', kind: 'email.reply', title: 'Lin · Weekly report', name: 'Lin', rest: 'Weekly report', source: 'Email', them: 'Can you send the numbers?', subtitle: 'email reply', draft: 'Hi team, numbers attached.', action: 'Send' },
      { id: 'ap2', kind: 'dispatch.assign', title: 'Give Cody the docs task', name: 'Give Cody the docs task', rest: 'a long line that must not push the card wide, whatever the screen is', source: 'Assign', needs: true, subtitle: 'assign · from a very long sender address that must not push the card wide', draft: '', action: 'Assign' }]
    j.closed = [{ id: 'c1', kind: 'email.reply', title: 'Reply to the landlord', subtitle: 'email reply', status: 'rejected', at: Date.now() - 3600000, by: 'owner' }]
    await route.fulfill({ response: res, json: j })
  })
  const bodies: any[] = []
  let fail = true
  await phone.route('**/api/send', async route => {
    bodies.push(route.request().postDataJSON())
    if (fail) { fail = false; await route.abort() } else await route.fulfill({ json: { ok: true } })
  })
  const box = phone.getByLabel('Message')
  await expect(phone.getByRole('button', { name: 'Send', exact: true })).toBeVisible({ timeout: 10000 })
  await box.fill('Please add a test')
  await phone.getByRole('button', { name: 'Send', exact: true }).click()
  // The message shows at once with its state: not sent, retry, sent.
  await expect(box).toHaveValue('')
  await expect(phone.getByRole('status').filter({ hasText: 'Not sent. Try again.' })).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'reply.png') })
  await phone.getByRole('button', { name: 'Retry' }).click()
  await expect(phone.getByRole('status').filter({ hasText: 'Sent ✓' })).toBeVisible()
  expect(bodies).toHaveLength(2)
  expect(bodies[0].id).toBe(bodies[1].id)
  // Once it is in the agent's chat it is received; a refresh keeps the mark.
  writeFileSync(log(), [user('Fix the login bug'), bot('Done.'), bot('All **42** tests pass'), user('Please add a test')].join('\n') + '\n')
  await expect(phone.getByRole('status').filter({ hasText: 'Received ✓✓' })).toBeVisible({ timeout: 10000 })
  await phone.reload()
  await expect(phone.getByRole('status').filter({ hasText: 'Received ✓✓' })).toBeVisible({ timeout: 10000 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'received.png') })

  // A long draft in the box never covers the newest reply, and new replies still follow.
  const long = Array.from({ length: 30 }, (_, i) => bot('Step ' + i)), say = (...more: string[]) => writeFileSync(log(), [user('Please add a test'), ...long, ...more].join('\n') + '\n')
  say(bot('Newest reply'))
  await expect(phone.getByRole('region', { name: 'Chat' }).getByText('Newest reply')).toBeInViewport({ ratio: 1, timeout: 10000 })
  await box.fill(Array.from({ length: 8 }, (_, i) => 'draft line ' + i).join('\n'))
  await expect(phone.getByRole('region', { name: 'Chat' }).getByText('Newest reply')).toBeInViewport({ ratio: 1 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'long-draft.png') })
  say(bot('Newest reply'), bot('One more reply'))
  await expect(phone.getByRole('region', { name: 'Chat' }).getByText('One more reply')).toBeInViewport({ ratio: 1, timeout: 10000 })
  await box.fill('')
  // A tall question keeps what the agent said just before it on screen.
  const withAsk = async (route: any) => {
    const j = await (await route.fetch()).json()
    Object.assign(j.agents.find((a: any) => a.agentId === 'a1'), { state: 'needs', question: { requestId: 'q1', questions: [1, 2, 3].map(n => ({ question: 'Question ' + n + '?', header: 'Q' + n, multiSelect: false, options: ['Yes', 'No', 'Later'].map(label => ({ label, description: 'Why ' + label })) })) } })
    await route.fulfill({ json: j })
  }
  say(bot('Newest reply'), bot('Here is the draft to check'))
  await phone.route('**/api/agents', withAsk)
  await expect(phone.getByRole('region', { name: 'Chat' }).getByText('Question 1?')).toBeInViewport({ timeout: 10000 })
  await expect(phone.getByRole('region', { name: 'Chat' }).getByText('Here is the draft to check')).toBeInViewport({ ratio: 1 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'tall-ask.png') })
  await phone.unroute('**/api/agents', withAsk)
  // A long question on Home stays inside the screen, and who waits is lit (Butler too).
  const home = await phone.context().newPage()
  await home.setViewportSize({ width: 390, height: 844 })
  await home.route('**/api/agents', async route => {
    const j = await (await route.fetch()).json()
    for (const a of j.agents) if (a.agentId !== 'a2') Object.assign(a, { state: 'needs', question: { requestId: 'q-' + a.agentId, questions: [{ question: 'Should the release go out today or wait for the review? '.repeat(4), header: 'Q', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No' }] }] } })
    await route.fulfill({ json: j })
  })
  await home.goto(BASE)
  const waiting = home.getByRole('main').getByText(/Should the release go out/).first()
  await expect(waiting).toBeVisible({ timeout: 15000 })
  expect(await home.getByRole('main').evaluate(m => Math.max(...[...m.querySelectorAll('a, button')].map(n => n.getBoundingClientRect().right)))).toBeLessThanOrEqual(390)
  if (process.env.RV_SHOTS) await home.screenshot({ path: join(process.env.RV_SHOTS, 'home-needs.png') })
  await home.close()
  // Reading further up is kept when coming back to the chat.
  const chatNow = phone.getByRole('region', { name: 'Chat' })
  await expect(chatNow.getByText('Question 1?')).toBeHidden({ timeout: 10000 })
  await chatNow.getByText('Step 10', { exact: true }).scrollIntoViewIfNeeded()
  await expect(chatNow.getByText('Step 10', { exact: true })).toBeInViewport()
  await phone.waitForResponse(r => r.url().includes('/api/chat'))
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await phone.goto(BASE + '/#/a/a1')
  await expect(chatNow.getByText('Step 10', { exact: true })).toBeInViewport()

  const approved: any[] = []
  await phone.route('**/api/approve', async route => { approved.push(route.request().postDataJSON()); await route.fulfill({ json: { ok: true } }) })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await tabs.getByRole('link', { name: /Approve/ }).click()
  const card = phone.getByRole('group', { name: 'Approve: Lin · Weekly report' })
  await expect(card.getByText('Can you send the numbers?')).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'approve.png') })
  // Dispatch to an agent, and + Todo.
  const acts: any[] = []
  await phone.route('**/api/card', async route => { acts.push(route.request().postDataJSON()); await route.fulfill({ json: { ok: true } }) })
  await card.getByRole('button', { name: 'Dispatch Lin · Weekly report' }).click()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'dispatch.png') })
  await phone.getByRole('dialog').getByRole('button', { name: /Alice/ }).click()
  await expect(phone.getByRole('status').filter({ hasText: 'Dispatched to Alice' })).toBeVisible()
  await card.getByRole('button', { name: 'Add to Todo: Lin · Weekly report' }).click()
  await expect.poll(() => acts).toEqual([{ op: 'discuss', id: 'ap1', agentId: 'a1' }, { op: 'todo', id: 'ap1' }])
  // Discuss opens Butler's chat; the card goes there.
  await card.getByRole('button', { name: 'Discuss with Butler: Lin · Weekly report' }).click()
  await expect(phone).toHaveURL(/#\/a\/butler$/)
  await expect.poll(() => acts[2]).toEqual({ op: 'discuss', id: 'ap1' })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  // The edited text survives a poll and is what goes out.
  await card.getByRole('button', { name: 'Edit Lin · Weekly report' }).click()
  await card.getByRole('textbox').fill('Hi Lin, here they are.')
  await phone.waitForResponse(r => r.url().includes('/api/agents'))
  await expect(card.getByRole('textbox')).toHaveValue('Hi Lin, here they are.')
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'approve-edit.png') })
  await card.getByRole('button', { name: 'Send', exact: true }).click()
  await expect.poll(() => approved).toEqual([{ id: 'ap1', ok: true, draft: 'Hi Lin, here they are.' }])
  // Dismiss (named as on the Mac), then undo it.
  const reopened: any[] = []
  await phone.route('**/api/reopen', async route => { reopened.push(route.request().postDataJSON()); await route.fulfill({ json: { ok: true } }) })
  const cancel = phone.getByRole('button', { name: 'Dismiss Give Cody the docs task' })
  await expect(cancel).toHaveText('Cancel')
  await cancel.click()
  await expect.poll(() => approved).toContainEqual({ id: 'ap2', ok: false })
  await expect(phone.getByRole('status').filter({ hasText: 'Dismissed · Give Cody the docs task' })).toBeVisible()
  await phone.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => reopened).toEqual([{ id: 'ap2' }])
  // This week on the Approve page: a dismissed card can come back.
  await tabs.getByRole('link', { name: /Approve/ }).click()
  await expect(phone.getByText('This week · 1')).toBeVisible()
  await expect(phone.getByText('Needs your call · 1')).toBeVisible()
  await phone.getByRole('group', { name: 'Filter cards' }).getByRole('button', { name: /Email/ }).click()
  await expect(phone.getByText('Needs your call · 1')).toHaveCount(0)
  await phone.getByRole('group', { name: 'Filter cards' }).getByRole('button', { name: /All/ }).click()
  await phone.getByRole('button', { name: /Reply to the landlord.*Dismissed/ }).click()
  await expect(phone.getByRole('button', { name: 'Discuss with Butler: Reply to the landlord' })).toBeVisible()
  // Wide: the cards sit beside Butler's chat only; another agent's chat keeps two columns.
  await phone.setViewportSize({ width: 1400, height: 860 })
  const queue = phone.getByRole('complementary', { name: 'Approve queue' })
  await phone.goto(BASE + '/#/a/a1')
  await expect(phone.getByRole('region', { name: 'Chat' })).toBeVisible()
  await expect(queue).toBeHidden()
  await phone.goto(BASE + '/#/a/butler')
  await expect(queue.getByRole('group', { name: 'Approve: Lin · Weekly report' })).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'approve-wide.png') })
  await phone.goto(BASE + '/#/')
  await expect(queue).toBeHidden()
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.goto(BASE + '/#/approve')
  // A long subtitle on a small phone stays inside the screen.
  await phone.setViewportSize({ width: 320, height: 640 })
  expect(await phone.getByRole('main').evaluate(m => Math.max(...Array.from(m.querySelectorAll('article,[role=group],div')).map(e => e.getBoundingClientRect().right)) - innerWidth)).toBeLessThanOrEqual(0)
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.getByRole('button', { name: 'Reopen Reply to the landlord' }).click()
  await expect.poll(() => reopened).toEqual([{ id: 'ap2' }, { id: 'c1' }])
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'history.png') })
  await phone.unroute('**/api/reopen')
  await phone.unroute('**/api/agents')
  await phone.unroute('**/api/approve')
  await phone.unroute('**/api/card')

  // The agent's note shows; a chat seen before opens at once; light mode drops the tool steps.
  await tabs.getByRole('link', { name: /Home/ }).click()
  await phone.getByRole('link', { name: 'Search', exact: true }).click()
  const alice2 = phone.getByRole('button', { name: /Alice/ })
  await expect(alice2).toContainText('Login owner')
  const tool = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }] } })
  writeFileSync(log(), [user('Fix the login bug'), tool, bot('Step one'), bot('All done here')].join('\n') + '\n')
  await alice2.click()
  const main = phone.getByRole('main')
  await expect(main.getByText('All done here')).toBeVisible({ timeout: 10000 })
  await expect(main.getByText('Step one')).toBeVisible()
  await expect(main.getByText('Login owner')).toBeVisible()
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  let hold = true
  await phone.route('**/api/chat**', async route => { while (hold) await new Promise(r => setTimeout(r, 50)); await route.continue() })
  await phone.getByRole('button', { name: /Alice/ }).click()
  await expect(main.getByText('All done here')).toBeVisible({ timeout: 1000 })
  await expect(main.getByText('Loading…')).toBeHidden()
  hold = false
  await phone.unroute('**/api/chat**')
  const lite = phone.getByRole('region', { name: 'Chat' }).getByRole('switch', { name: 'Lite mode: final answers only' })
  await expect(lite).toHaveAttribute('aria-checked', 'false')
  const liteReq = phone.waitForRequest(r => r.url().includes('/api/chat') && r.url().includes('lite=1'))
  await lite.click()
  await liteReq
  await expect(main.getByText('Step one')).toBeHidden({ timeout: 10000 })
  await expect(main.getByText('All done here')).toBeVisible()
  await expect(main.getByText('Fix the login bug')).toBeVisible()
  await phone.reload()
  await expect(lite).toHaveAttribute('aria-checked', 'true')
  await expect(main.getByText('Step one')).toBeHidden()
  await expect(main.getByText('All done here')).toBeVisible({ timeout: 10000 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'lite.png') })
  await lite.click()
  await expect(main.getByText('Step one')).toBeVisible({ timeout: 10000 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()

  // Context used (Hive's own reading and tier) shows on the row and the chat head; Compact asks first, then posts.
  let a1State = 'off'
  await phone.route('**/api/agents', async route => {
    const j = await (await route.fetch()).json()
    for (const a of j.agents) if (a.agentId === 'a1') Object.assign(a, { ctx: 82, ctxTier: 'urgent', state: a1State })
    await route.fulfill({ json: j })
  })
  await tabs.getByRole('link', { name: /Home/ }).click()
  await phone.getByRole('link', { name: 'Search', exact: true }).click()
  await expect(phone.getByRole('button', { name: /Alice/ }).getByLabel('Context 82% used')).toBeVisible({ timeout: 10000 })
  await phone.getByRole('button', { name: /Alice/ }).click()
  const compactBtn = phone.getByRole('region', { name: 'Chat' }).getByRole('button', { name: 'Context 82% used. Compact' })
  await expect(compactBtn).toBeDisabled({ timeout: 10000 })
  a1State = 'idle'
  await expect(compactBtn).toBeEnabled({ timeout: 10000 })
  const compacts: unknown[] = []
  await phone.route('**/api/compact', async route => { compacts.push(route.request().postDataJSON()); await route.fulfill({ json: { ok: true } }) })
  await compactBtn.click()
  await expect(phone.getByRole('dialog', { name: /Compact Alice/ })).toBeVisible()
  await phone.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(phone.getByRole('dialog')).toHaveCount(0)
  expect(compacts).toEqual([])
  await compactBtn.click()
  await phone.getByRole('dialog', { name: /Compact/ }).getByRole('button', { name: 'Compact' }).click()
  await expect.poll(() => compacts).toEqual([{ agentId: 'a1' }])
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'ctx.png') })
  await phone.unroute('**/api/compact')
  await phone.unroute('**/api/agents')
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  // Update from the phone: asks first; says when Hive is already newest.
  const upd = phone.getByRole('banner').getByRole('button', { name: 'Update Hive' })
  await expect(upd).toBeVisible()
  await expect(phone.getByRole('banner')).toContainText(/v\d+\.\d+\.\d+/)
  await expect(phone.getByRole('banner').getByText(new URL(BASE).host).locator('visible=true')).toBeVisible()
  if (process.env.RV_SHOTS) {
    await phone.emulateMedia({ colorScheme: 'dark' }); await phone.screenshot({ path: join(process.env.RV_SHOTS, 'top-dark.png'), clip: { x: 0, y: 0, width: 390, height: 120 } })
    await phone.emulateMedia({ colorScheme: 'light' }); await phone.screenshot({ path: join(process.env.RV_SHOTS, 'top-light.png'), clip: { x: 0, y: 0, width: 390, height: 120 } })
    await phone.emulateMedia({ colorScheme: process.env.RV_DARK ? 'dark' : 'light' })
  }
  // A newer Hive seen by the update check: the button names it.
  await phone.route('**/api/agents', async route => { const j = await (await route.fetch()).json(); j.hive = { ...j.hive, update: '9.9.9' }; await route.fulfill({ json: j }) })
  await expect(phone.getByRole('banner').getByRole('button', { name: 'Update Hive to v9.9.9' })).toBeVisible()
  if (process.env.RV_SHOTS) {
    await phone.emulateMedia({ colorScheme: 'dark' }); await phone.screenshot({ path: join(process.env.RV_SHOTS, 'top-new-dark.png'), clip: { x: 0, y: 0, width: 390, height: 120 } })
    await phone.emulateMedia({ colorScheme: 'light' }); await phone.screenshot({ path: join(process.env.RV_SHOTS, 'top-new-light.png'), clip: { x: 0, y: 0, width: 390, height: 120 } })
    await phone.emulateMedia({ colorScheme: process.env.RV_DARK ? 'dark' : 'light' })
  }
  await phone.unroute('**/api/agents')
  await expect(phone.getByRole('banner').getByRole('button', { name: 'Update Hive', exact: true })).toBeVisible()
  const updates: unknown[] = []
  await phone.route('**/api/update', async route => { updates.push(1); await route.fulfill({ json: { ok: true, state: 'latest', version: '2.46.2' } }) })
  await upd.click()
  await phone.keyboard.press('Escape')
  await expect(phone.getByRole('dialog')).toHaveCount(0)
  expect(updates).toEqual([])
  await upd.click()
  await expect(phone.getByRole('dialog', { name: /Update Hive/ })).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'sure.png'), animations: 'disabled' })
  await phone.getByRole('dialog', { name: /Update Hive/ }).getByRole('button', { name: 'Update' }).click()
  await expect(phone.getByText('Hive is up to date (v2.46.2).')).toBeVisible()
  expect(updates).toEqual([1])
  await phone.unroute('**/api/update')

  // Search the agents by project or agent name: the phone Agents page, then the wide left menu.
  await tabs.getByRole('link', { name: /Home/ }).click()
  await phone.getByRole('link', { name: 'Search', exact: true }).click()
  const find = phone.getByRole('main').getByRole('searchbox', { name: 'Search projects or agents' })
  await find.pressSequentially('cod')
  await expect(phone.getByRole('main').getByRole('button', { name: /Cody/ })).toBeVisible()
  await expect(phone.getByRole('main').getByRole('button', { name: /Alice/ })).toHaveCount(0)
  await expect(find).toBeFocused()
  await find.fill('demo')
  await expect(phone.getByRole('main').getByRole('button', { name: /Alice/ })).toBeVisible()
  await find.fill('zzz')
  await expect(phone.getByRole('main').getByText('No project or agent matches.')).toBeVisible()
  await find.press('Escape')
  await expect(phone.getByRole('main').getByRole('button', { name: /Alice/ })).toBeVisible()
  await phone.setViewportSize({ width: 1280, height: 800 })
  const menu = phone.getByRole('navigation', { name: 'Menu' })
  await menu.getByRole('searchbox', { name: 'Search projects or agents' }).fill('ali')
  await expect(menu.getByRole('link', { name: /Alice/ })).toBeVisible()
  await expect(menu.getByRole('link', { name: /Cody/ })).toHaveCount(0)
  await expect(phone.getByRole('banner').getByText(new URL(BASE).host).locator('visible=true')).toBeVisible()
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'search-wide.png') })
  await menu.getByRole('searchbox', { name: 'Search projects or agents' }).fill('')
  await expect(menu.getByRole('link', { name: /Cody/ })).toBeVisible()
  await phone.setViewportSize({ width: 390, height: 844 })

  // Todos from the phone: add one, tick it done.
  await tabs.getByRole('link', { name: /Todos/ }).click()
  await phone.getByLabel('New todo').fill('Renew the domain')
  await phone.getByRole('button', { name: 'Add' }).click()
  const done = phone.getByRole('checkbox', { name: 'Done: Renew the domain' })
  await expect(done).toBeVisible({ timeout: 10000 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'todos.png') })
  await done.click()
  await expect.poll(() => hive.evaluate(async () => (await (window as any).api.todos.list()).find((t: any) => t.title === 'Renew the domain')?.status)).toBe('done')

  // The owner names the device.
  await hive.getByRole('button', { name: /^Rename / }).click()
  await hive.getByLabel('Device name').fill('My phone')
  await hive.getByLabel('Device name').press('Enter')
  await expect(hive.getByRole('button', { name: 'Remove My phone' })).toBeVisible()

  // The old pairing link opened again (history, a saved QR code): this phone is paired, so it just opens.
  await phone.goto('about:blank')
  await phone.goto(`${BASE}/#pair=${code}`)
  await expect(phone.getByRole('banner')).toContainText('Controlling', { timeout: 15000 })

  // A Home Screen icon has no cookies of its own at first; its start address brings the phone's pairing.
  const icon = await phone.evaluate(() => fetch('/manifest.webmanifest').then(r => r.json()).then(m => m.start_url as string))
  const homeScreen = await phone.context().browser()!.newContext()
  const app2 = await homeScreen.newPage()
  await app2.goto(BASE + icon)
  await expect(app2.getByRole('banner')).toContainText('Controlling', { timeout: 15000 })
  expect(app2.url()).not.toContain('join')
  await app2.reload()
  await expect(app2.getByRole('banner')).toContainText('Controlling', { timeout: 15000 })
  await homeScreen.close()

  // Scanning again in the same browser: the code closes, the list keeps one row and its name.
  await hive.getByRole('button', { name: 'Pair a device' }).click()
  const again = (await hive.getByLabel('Pairing code value').innerText()).replace(/\D/g, '')
  await phone.goto('about:blank')
  await phone.goto(`${BASE}/#pair=${again}`)
  await expect(phone.getByRole('banner')).toContainText('Controlling', { timeout: 15000 })
  await expect(hive.getByRole('img', { name: 'Pairing QR code' })).toBeHidden()
  await expect(hive.getByRole('button', { name: /^Remove / })).toHaveCount(1)
  await expect(hive.getByText(/My phone · (Chrome|Safari) · paired/)).toBeVisible()
  if (process.env.RV_SHOTS) await hive.screenshot({ path: join(process.env.RV_SHOTS, 'devices.png') })

  await hive.getByRole('button', { name: /^Remove / }).click()
  await expect(phone.getByText('Pair with Hive')).toBeVisible({ timeout: 10000 })
  await sw.click()
  await expect.poll(() => fetch(BASE).then(() => 'up', () => 'down')).toBe('down')
})
