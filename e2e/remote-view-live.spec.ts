import { test, expect, ElectronApplication, Page, Browser } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'
import { join } from 'path'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

// A chat that is off (fake claude): the phone starts it with a message, allows or
// denies a tool and answers a question.
const PROJECT = join(__dirname, '..')
const BASE = 'http://127.0.0.1:17863'
let app: ElectronApplication, hive: Page, browser: Browser, phone: Page, root: string
const got = () => (existsSync(join(root, 'got')) ? readFileSync(join(root, 'got'), 'utf-8') : '')

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-rvl-'))
  const data = join(root, 'data')
  mkdirSync(data); mkdirSync(join(root, 'claude-home'))
  const fake = join(root, 'fake-claude')
  writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), out = o => process.stdout.write(JSON.stringify(o) + '\\n')
const input = { questions: [
  { question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }] },
  { question: 'Which sizes?', header: 'Size', multiSelect: true, options: [{ label: 'Small' }, { label: 'Large' }] }] }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  fs.appendFileSync(${JSON.stringify(join(root, 'got'))}, l + '\\n')
  let j; try { j = JSON.parse(l) } catch { return }
  if (j.type === 'user') {
    out({ type: 'system', subtype: 'init', session_id: 's1' })
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'rm -rf build' } }] } })
    out({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf build' } } })
  } else if (j.type === 'control_response' && j.response.request_id === 'p1') {
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] } })
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input }] } })
    out({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input } })
  } else if (j.type === 'control_response' && j.response.request_id === 'q1') {
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } })
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Thanks, painting now' }] } })
    out({ type: 'result', subtype: 'success' })
  }
})
`)
  chmodSync(fake, 0o755)
  writeFileSync(join(data, 'data.json'), JSON.stringify({
    projects: [{ id: 'p1', name: 'Live', officePath: root, zones: [{ id: 'z1', name: 'src', path: root, type: 'non-rnd', hasGit: false }] }],
    agents: [{ id: 'a1', avatar: { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }, projectId: 'p1', zoneId: 'z1', name: 'Missy', role: 'Eng', type: 'non-coding', department: 'Non-R&D', group: '', order: 0, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' }],
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(PROJECT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17862', HIVE_REMOTE_VIEW_PORT: '17863', HIVE_DATA_DIR: data, HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  hive = await app.firstWindow({ timeout: 60000 })
  await expect(hive.getByText('Live').first()).toBeVisible({ timeout: 30000 })
  const code = await hive.evaluate(async () => {
    await (window as any).api.remoteView.setEnabled(true)
    await (window as any).api.remoteView.setReplies(true)
    return (await (window as any).api.remoteView.newCode()).code
  })
  browser = await chromium.launch()
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await phone.goto(`${BASE}/#pair=${code}`)
}, 240000)

test.afterAll(async () => {
  await browser?.close()
  await app?.close().catch(() => {})
  rmSync(root, { recursive: true, force: true })
})

test('start from the phone, allow a tool, question out, answer in', async () => {
  await phone.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: /Home/ }).click()
  await phone.getByRole('link', { name: 'Search', exact: true }).click()
  await phone.getByRole('button', { name: /Missy/ }).click()
  await phone.getByLabel('Message').fill('paint the wall')
  await phone.getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(got, { timeout: 60000 }).toContain('paint the wall')

  const perm = phone.getByRole('group', { name: 'Permission: Bash' })
  await expect(perm.getByText('rm -rf build')).toBeVisible({ timeout: 15000 })
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'permit.png') })
  await perm.getByRole('button', { name: 'Allow' }).click()
  await expect.poll(got).toContain('"request_id":"p1","response":{"behavior":"allow","updatedInput":{"command":"rm -rf build"}}')

  const ask = phone.getByRole('form', { name: 'Question' })
  await expect(ask.getByText('Which color?')).toBeVisible({ timeout: 15000 })
  await expect(perm).toBeHidden()
  // The question sits in the conversation after the last turn, not over it.
  const lastTurn = await phone.getByRole('main').getByText('AskUserQuestion').boundingBox()
  const askBox = await ask.boundingBox()
  expect(askBox!.y).toBeGreaterThanOrEqual(lastTurn!.y + lastTurn!.height)
  // ...and scrolls with it: its scroll box also holds the turns.
  expect(await ask.evaluate(f => { let n = f.parentElement; while (n && getComputedStyle(n).overflowY !== 'auto') n = n.parentElement; return !!n && n.textContent!.includes('paint the wall') })).toBe(true)
  await ask.getByRole('button', { name: /Blue/ }).click()
  await ask.getByRole('button', { name: 'Answer' }).click()
  await expect(phone.getByText('Answer every question.')).toBeVisible()
  // A refresh of the page data does not lose the pick.
  await phone.waitForResponse(r => r.url().includes('/api/agents'))
  await expect(ask.getByRole('button', { name: /Blue/ })).toHaveAttribute('aria-pressed', 'true')
  await ask.getByRole('button', { name: 'Large' }).click()
  await ask.getByLabel('Your own answer: Which sizes?').fill('Huge')
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'ask.png') })
  await ask.getByRole('button', { name: 'Answer' }).click()

  await expect.poll(got).toContain('"answers":{"Which color?":"Blue","Which sizes?":["Large","Huge"]}')
  await expect(phone.getByRole('main').getByText('Thanks, painting now')).toBeVisible({ timeout: 15000 })
  await expect(ask).toBeHidden()
})

test('a question answered on the Mac leaves the phone; a late answer is refused', async () => {
  await phone.getByLabel('Message', { exact: true }).fill('again')
  await phone.getByRole('button', { name: 'Send', exact: true }).click()
  const perm = phone.getByRole('group', { name: 'Permission: Bash' })
  await perm.getByRole('button', { name: 'Deny' }).click({ timeout: 15000 })
  await expect.poll(got).toContain('"behavior":"deny"')
  const ask = phone.getByRole('form', { name: 'Question' })
  await expect(ask).toBeVisible({ timeout: 15000 })
  await hive.evaluate(() => (window as any).api.chat.respondPermission('chat-a1', 'q1', 'allow', { questions: [], answers: {} }))
  const late = await phone.evaluate(async () => {
    const r = await fetch('/api/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'a1', requestId: 'q1', answers: ['Red', ['Small']] }) })
    return { status: r.status, error: (await r.json()).error }
  })
  expect(late).toEqual({ status: 409, error: 'already_answered' })
  await expect(ask).toBeHidden({ timeout: 10000 })
})

test('Butler is first in the list; a message starts its chat', async () => {
  await phone.goto(BASE + '/#/agents')
  // Butler sits above every agent, under Assistant.
  await expect(phone.getByRole('main').getByRole('button').first()).toContainText('Butler')
  await phone.setViewportSize({ width: 1280, height: 800 })
  const menu = phone.getByRole('navigation', { name: 'Menu' })
  // Home, Approve, Todos, then Butler before any agent.
  await expect(menu.getByRole('link').nth(3)).toContainText('Butler')
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: /Butler/ }).click()
  await phone.getByLabel('Message').fill('hello butler')
  await phone.getByRole('button', { name: 'Start', exact: true }).click()
  await expect.poll(got, { timeout: 60000 }).toContain('hello butler')
})
