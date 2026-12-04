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
    agents: [{ id: 'a1', name: 'Alice', projectId: 'p1', role: 'Dev' }, { id: 'a2', name: 'Cody', projectId: 'p1', role: 'QA' }]
  }))
  writeFileSync(log(), [user('Fix the login bug'), bot('Done. <img src=x onerror="window.pwned=1"> Run `npm test`.')].join('\n') + '\n')
  execSync('npx electron-vite build', { cwd: ROOT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(ROOT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17842', HIVE_REMOTE_VIEW_PORT: '17843', HIVE_DATA_DIR: dataDir }
  })
  hive = await app.firstWindow({ timeout: 60000 })
  await hive.waitForLoadState('domcontentloaded')
  browser = await chromium.launch()
  phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage()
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

  const alice = phone.getByRole('button', { name: /Alice/ })
  await expect(alice).toContainText('Fix the login bug')
  await expect(alice).toContainText('Done.')
  await expect(phone.getByRole('button', { name: /Cody/ })).toBeVisible()
  expect(phone.url()).not.toContain('pair')
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'list.png') })

  await alice.click()
  await expect(phone.getByRole('main').getByText('Fix the login bug')).toBeVisible()
  writeFileSync(log(), [user('Fix the login bug'), bot('Done. <img src=x onerror="window.pwned=1"> Run `npm test`.'), bot('All **42** tests pass')].join('\n') + '\n')
  await expect(phone.getByRole('main').getByText('tests pass')).toBeVisible({ timeout: 10000 })
  expect(await phone.evaluate(() => (window as any).pwned)).toBeUndefined()
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.RV_SHOTS) await phone.screenshot({ path: join(process.env.RV_SHOTS, 'chat.png') })
  await phone.setViewportSize({ width: 1280, height: 800 })
  await expect(phone.getByRole('button', { name: /Cody/ })).toBeVisible()
  if (process.env.RV_SHOTS) { await phone.screenshot({ path: join(process.env.RV_SHOTS, 'mac.png') }); await hive.screenshot({ path: join(process.env.RV_SHOTS, 'settings.png') }) }
  await phone.setViewportSize({ width: 390, height: 844 })
  await phone.getByRole('button', { name: 'Back to agents' }).click()
  await expect(alice).toBeVisible()

  await hive.getByRole('button', { name: /^Remove / }).click()
  await expect(phone.getByText('Pair with Hive')).toBeVisible({ timeout: 10000 })
  await sw.click()
  await expect.poll(() => fetch(BASE).then(() => 'up', () => 'down')).toBe('down')
})
