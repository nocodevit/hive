import { test, expect, ElectronApplication, Browser, Page } from '@playwright/test'
import { _electron as electron, chromium } from 'playwright'
import { join } from 'path'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

// Replies arrive while the phone is on another agent: going back shows them.
// Several messages in a row each get their own answer, in Lite too.
const PROJECT = join(__dirname, '..')
const BASE = 'http://127.0.0.1:17873'
let app: ElectronApplication, browser: Browser, phone: Page, root: string

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-rvb-'))
  const data = join(root, 'data')
  mkdirSync(data); mkdirSync(join(root, 'claude-home'))
  const fake = join(root, 'fake-claude')
  // Answers each message 6s later, one turn per message, in order.
  writeFileSync(fake, `#!${process.execPath}
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
let q = Promise.resolve(), n = 0
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  let j; try { j = JSON.parse(l) } catch { return }
  if (j.type !== 'user') return
  const text = (j.message.content.find(b => b.type === 'text') || {}).text || ''
  q = q.then(() => new Promise(r => setTimeout(r, 6000))).then(() => {
    if (!n++) out({ type: 'system', subtype: 'init', session_id: 's' + process.pid })
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Working on ' + text }] } })
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reply to ' + text }] } })
    out({ type: 'result', subtype: 'success' })
  })
})
`)
  chmodSync(fake, 0o755)
  const agent = (id: string, name: string, order: number) => ({ id, avatar: { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }, projectId: 'p1', zoneId: 'z1', name, role: 'Eng', type: 'non-coding', department: 'Non-R&D', group: '', order, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' })
  writeFileSync(join(data, 'data.json'), JSON.stringify({
    projects: [{ id: 'p1', name: 'Live', officePath: root, zones: [{ id: 'z1', name: 'src', path: root, type: 'non-rnd', hasGit: false }] }],
    agents: [agent('a1', 'Ann', 0), agent('a2', 'Ben', 1)],
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(PROJECT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17872', HIVE_REMOTE_VIEW_PORT: '17873', HIVE_DATA_DIR: data, HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  const hive = await app.firstWindow({ timeout: 60000 })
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

const open = async (name: string) => {
  const back = phone.getByRole('button', { name: 'Back to agents' })
  if (await back.isVisible()) await back.click()
  await phone.getByRole('navigation', { name: 'Tabs' }).getByRole('link', { name: /Agents/ }).click()
  await phone.getByRole('button', { name: new RegExp(name) }).click()
  await expect(phone.getByRole('region', { name: 'Chat' })).toBeVisible()
}
const say = async (text: string) => {
  await phone.getByLabel('Message').fill(text)
  await phone.getByRole('button', { name: /^(Start|Send)$/ }).click()
  await expect(phone.getByText(text, { exact: true }).last()).toBeVisible()
}
const chat = () => phone.getByRole('main')

test('a reply that comes while the phone is on another agent shows when it goes back', async () => {
  test.setTimeout(240000)
  await open('Ann')
  await say('hello Ann')
  await expect(phone.getByRole('status').filter({ hasText: /Sent|Received/ })).toBeVisible({ timeout: 90000 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  // Away from Ann's chat, her reply still comes in: a toast and a mark on her row.
  await expect(phone.getByRole('status').filter({ hasText: 'Ann replied · Reply to hello Ann' })).toBeVisible({ timeout: 15000 })
  await expect(phone.getByRole('button', { name: 'Ann, new reply' })).toBeVisible()
  await open('Ben')
  await say('hello Ben')
  await expect(chat().getByText('Reply to hello Ben')).toBeVisible({ timeout: 90000 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await open('Ann')
  await expect(chat().getByText('Reply to hello Ann')).toBeVisible({ timeout: 15000 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await expect(phone.getByRole('button', { name: /Reply to hello Ann/ })).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Ann, new reply' })).toHaveCount(0)
})

test('three messages in a row each keep their answer in Lite', async () => {
  test.setTimeout(120000)
  await open('Ann')
  await phone.getByRole('region', { name: 'Chat' }).getByRole('switch').click()
  for (const t of ['one', 'two', 'three']) await say(t)
  await expect(chat().getByText('Reply to three')).toBeVisible({ timeout: 60000 })
  for (const t of ['one', 'two', 'three']) await expect(chat().getByText('Reply to ' + t)).toBeVisible()
  await expect(chat().getByText('Working on two')).toHaveCount(0)
})
