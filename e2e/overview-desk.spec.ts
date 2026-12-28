import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { execSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/** Overview as the decision desk: real chats (fake claude) that ask, want a tool, work and finish. */
const PROJECT = join(__dirname, '..')
let app: ElectronApplication, page: Page, root: string
const got = () => (existsSync(join(root, 'got')) ? readFileSync(join(root, 'got'), 'utf-8') : '')
const shot = async (n: string) => { if (process.env.DESK_SHOTS) await page.screenshot({ path: join(process.env.DESK_SHOTS, `${n}.png`) }) }

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-desk-'))
  const data = join(root, 'data'); mkdirSync(data)
  const fake = join(root, 'fake-claude')
  writeFileSync(fake, `#!${process.execPath}
if (!process.argv.includes('--print') && !process.argv.includes('-p')) { console.log('2.1.0'); process.exit(0) }
const fs = require('fs'), out = o => process.stdout.write(JSON.stringify(o) + '\\n')
const say = text => out({ type: 'assistant', session_id: 's1', message: { content: [{ type: 'text', text }] } })
const ask = { questions: [{ question: 'Which date format should the export use?', header: 'Format', multiSelect: false, options: [{ label: 'ISO 8601', description: '2026-12-28, sorts well' }, { label: 'Local', description: 'As the customer sees it' }] }] }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  fs.appendFileSync(${JSON.stringify(join(root, 'got'))}, l + '\\n')
  let j; try { j = JSON.parse(l) } catch { return }
  if (j.type === 'control_response') { say('Thanks, going on'); return out({ type: 'result', subtype: 'success', session_id: 's1' }) }
  if (j.type !== 'user') return
  const said = j.message.content.map(c => c.text || '').join('')
  out({ type: 'system', subtype: 'init', session_id: 's1' })
  if (said.includes('export')) { say('The export runs. One choice is left.'); out({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: ask } }) }
  else if (said.includes('Clean')) out({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf dist && npm run build' } } })
  else if (said.includes('search')) say('Reading the index code first.')
  else { say('Login works again. The cookie had the wrong domain; 14 tests pass.'); out({ type: 'result', subtype: 'success', session_id: 's1' }) }
})
`)
  chmodSync(fake, 0o755)
  const avatar = (c: string) => ({ skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: c, bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] })
  const names = ['Holly', 'Robin', 'Marco', 'Suki', 'Bob', 'Nina', 'Otto', 'Iris', 'Theo', 'Vera']
  writeFileSync(join(data, 'data.json'), JSON.stringify({
    projects: ['Shop', 'Website', 'Billing'].map((name, i) => ({ id: `p${i}`, name, officePath: root, zones: [{ id: `z${i}`, name: 'src', path: root, type: 'non-rnd', hasGit: false }] })),
    agents: names.map((name, i) => ({ id: `a${i}`, avatar: avatar(['#7c3aed', '#0ea5e9', '#22c55e', '#f59e0b'][i % 4]), projectId: `p${i % 3}`, zoneId: `z${i % 3}`, name, role: 'Eng', type: 'non-coding', department: 'Non-R&D', group: '', order: i, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' })),
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 90000 })
  app = await electron.launch({
    args: [join(PROJECT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17896', HIVE_DATA_DIR: data, HIVE_LIMITED: '1', HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  page = await app.firstWindow({ timeout: 60000 })
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {})
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => localStorage.setItem('hive:new-year-2027', '1'))
  await page.reload()
  await expect(page.getByText('Shop').first()).toBeVisible({ timeout: 30000 })
  const tell = (id: string, text: string) => page.evaluate(([i, t]) => (window as any).api.chat.discussWith(i, t), [id, text])
  expect(await Promise.all([tell('a0', 'Build the CSV export for orders'), tell('a1', 'Clean the build and make a new one'), tell('a2', 'Make product search faster'), tell('a3', 'Fix the login on Safari')])).toEqual(Array(4).fill({ ok: true }))
}, 240000)
test.afterAll(async () => {
  await app?.close().catch(() => {})
  if (root) rmSync(root, { recursive: true, force: true })
})

test('shows who needs a decision, who works and what was said', async () => {
  await page.getByRole('button', { name: /^Overview$/ }).click()
  await expect(page.getByRole('article', { name: 'Holly needs you' }).getByText('Which date format should the export use?')).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('article', { name: 'Robin needs you' }).getByText('rm -rf dist && npm run build')).toBeVisible()
  const activity = page.getByRole('region', { name: 'Activity' })
  await expect(activity.getByText('Make product search faster')).toBeVisible()
  await expect(activity.getByText(/Login works again/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Hive' }).getByRole('button', { name: /^Holly, Shop, Needs you/ })).toBeVisible()
  // One grid: who / what / time start at the same x in every row, faces are square, both columns start on one line.
  const lines = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('.ov-row')].map(r => [...r.children].filter(c => getComputedStyle(c).position !== 'absolute').map(c => c.getBoundingClientRect()))
    const x = (i: number) => new Set(rows.map(r => Math.round(r[i].left))).size
    const top = (n: string) => Math.round(document.querySelector(`section[aria-label="${n}"]`)!.getBoundingClientRect().top)
    return { rows: rows.length, x: [x(0), x(1), x(2)], end: new Set(rows.map(r => Math.round(r[4].right))).size, square: rows.every(r => Math.round(r[0].width) === 28 && Math.round(r[0].height) === 28), level: top('Decide') === top('Hive') }
  })
  await expect.poll(lines).toEqual({ rows: 4, x: [1, 1, 1], end: 1, square: true, level: true })
  // The sidebar says the same: Holly and Robin ask (their turns are still on), Suki replied.
  await expect(page.getByText('needs you', { exact: true })).toHaveCount(3, { timeout: 15000 })
  await shot('desk-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  for (const [skin, theme] of [['', 'light'], ['new-year', 'dark'], ['new-year', 'light'], ['new-year-blue', 'dark'], ['new-year-blue', 'light']]) {
    await page.evaluate(([s, t]) => { const r = document.documentElement; s ? r.setAttribute('data-palette', s) : r.removeAttribute('data-palette'); r.dataset.theme = t }, [skin, theme])
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
    await shot(`desk-${skin || 'violet'}-${theme}`)
  }
  await page.evaluate(() => { const r = document.documentElement; r.removeAttribute('data-palette'); r.dataset.theme = 'dark' })
})

test('answers a question and allows a tool without opening the chat', async () => {
  await page.getByRole('article', { name: 'Holly needs you' }).getByRole('button', { name: /^ISO 8601/ }).click()
  await expect.poll(got).toContain('"Which date format should the export use?":"ISO 8601"')
  await expect(page.getByRole('article', { name: 'Holly needs you' })).toHaveCount(0)
  await page.getByRole('article', { name: 'Robin needs you' }).getByRole('button', { name: 'Allow' }).click()
  await expect.poll(() => got().includes('"request_id":"p1"') && got().includes('"behavior":"allow"')).toBe(true)
  await expect(page.getByText('Nothing to decide')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Activity' }).getByRole('button', { name: 'Open Robin' })).toBeVisible()
})

test('a cell in the hive opens its agent', async () => {
  await page.getByRole('region', { name: 'Hive' }).getByRole('button', { name: /^Suki/ }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).not.toBeVisible()
  await expect(page.getByPlaceholder(/给 Suki 发消息/)).toBeVisible()
})
