import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { join } from 'path'
import { execSync } from 'child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'

/** 🎄 Christmas (Dec 20 – 26) and 🎆 New Year (Dec 27 – Jan 5), with the page's clock set to the day. */

const PROJECT = join(__dirname, '..')
let app: ElectronApplication, page: Page, root: string
const shot = async (name: string) => { if (process.env.HOLIDAY_SHOTS) await page.screenshot({ path: join(process.env.HOLIDAY_SHOTS, `${name}.png`) }) }
/** The same screen in light mode, then back to dark. */
const shotLight = async (name: string) => {
  await page.getByTitle('Switch to light mode').click()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light')
  await page.evaluate(() => { const w = window as any; (w.__hiveFireworks ?? w.__hiveSleigh)() })
  await page.evaluate(() => new Promise(r => setTimeout(r, (window as any).__hiveFireworks ? 1500 : 700)))
  await shot(name)
  await page.getByTitle('Switch to dark mode').click()
}
const palette = () => page.evaluate(() => document.documentElement.dataset.palette || '')
const openOn = async (iso: string) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.clock.setSystemTime(new Date(iso))
  await page.reload()
  await expect(page.getByText('Workshop').first()).toBeVisible({ timeout: 30000 })
  // Electron can ignore the emulated scheme on a load and follow this Mac instead.
  const toDark = page.getByTitle('Switch to dark mode')
  if (await toDark.isVisible()) await toDark.click()
  await expect(page.getByTitle('Switch to light mode')).toBeVisible()
}

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-holiday-'))
  const fake = join(root, 'claude.cjs')
  writeFileSync(fake, `#!/usr/bin/env node
if (!process.argv.includes('--print') && !process.argv.includes('-p')) { console.log('2.1.0'); process.exit(0) }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  if (JSON.parse(l).type !== 'user') return
  const text = 'The importer now reads both files.\\n\\n- **orders.csv**: 1,204 rows\\n- **stock.csv**: 311 rows\\n\\nAll 42 tests pass.'
  for (const e of [{ type: 'system', subtype: 'init', session_id: 's1' }, { type: 'assistant', session_id: 's1', message: { id: 'm1', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] } }, { type: 'result', subtype: 'success', session_id: 's1' }]) process.stdout.write(JSON.stringify(e) + '\\n')
})
`)
  chmodSync(fake, 0o755)
  const avatar = { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }
  const agent = (id: string, name: string) => ({ id, avatar, projectId: 'p1', zoneId: 'z1', name, role: 'Eng', type: 'non-coding', department: 'Non-R&D', group: '', order: 0, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' })
  writeFileSync(join(root, 'data.json'), JSON.stringify({
    projects: [{ id: 'p1', name: 'Workshop', officePath: root, zones: [{ id: 'z1', name: 'src', path: root, type: 'non-rnd', hasGit: false }] }],
    agents: [agent('a1', 'Holly'), agent('a2', 'Robin')],
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 90000 })
  app = await electron.launch({
    args: [join(PROJECT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17898', HIVE_DATA_DIR: root, HIVE_LIMITED: '1', HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  page = await app.firstWindow({ timeout: 60000 })
  await page.setViewportSize({ width: 1360, height: 860 }).catch(() => {})
}, 240000)

test.afterAll(async () => {
  await app?.close().catch(() => {})
  if (root) rmSync(root, { recursive: true, force: true })
})

test('Christmas: goes on by itself; snow stays behind the app; the gift sends', async () => {
  await openOn('2026-12-25T10:00:00')
  await expect.poll(palette).toBe('christmas')
  await expect(page.getByLabel('Christmas limited skin')).toHaveText('CHRISTMAS')
  await expect(page.getByTestId('fairy-lights')).toBeVisible()

  await page.getByRole('button', { name: 'Expand Workshop' }).click()
  await page.getByText('Holly', { exact: true }).first().click()
  await page.getByRole('button', { name: /Start new/ }).click()
  const input = page.getByPlaceholder(/给 Holly 发消息/)
  await input.fill('Import both files and run the tests')
  await shot('christmas-ready')
  const send = page.getByRole('button', { name: 'Send', exact: true })
  const box = await send.boundingBox()
  expect([box!.width, box!.height]).toEqual([30, 30])
  await send.click()
  await page.evaluate(() => new Promise(r => setTimeout(r, 250)))
  if (process.env.HOLIDAY_SHOTS) await page.screenshot({ path: join(process.env.HOLIDAY_SHOTS, 'gift-open.png'), clip: { x: box!.x - 60, y: box!.y - 50, width: 130, height: 100 } })
  await expect(page.getByText('All 42 tests pass.')).toBeVisible({ timeout: 15000 })
  await page.evaluate(() => (window as any).__hiveSleigh())
  await expect(page.getByTestId('sleigh')).toBeAttached()
  await shot('christmas-chat')
  await expect(page.getByTestId('sleigh')).toHaveCount(0)
  await shotLight('christmas-light')
  // Whatever is drawn never takes a click.
  expect(await page.getByTestId('christmas-fx').evaluate(n => [...n.querySelectorAll('div, i, svg, canvas')].filter(e => (e as HTMLElement).className !== '' && getComputedStyle(e).pointerEvents !== 'none').length)).toBe(0)
})

test('the season changes while Hive is open: Christmas becomes New Year with a countdown', async () => {
  await openOn('2026-12-26T23:59:30')
  await expect.poll(palette).toBe('christmas')
  await page.clock.setSystemTime(new Date('2026-12-27T00:00:10'))
  await page.clock.runFor(61_000)
  await expect.poll(palette).toBe('new-year')
  await expect(page.getByLabel('New Year Rose Gold limited skin')).toHaveText(/^2027 in 4d 2\dh/)
  await page.clock.resume()
  await page.getByText('Holly', { exact: true }).first().or(page.getByRole('button', { name: 'Expand Workshop' })).first().click()
  await page.getByText('Holly', { exact: true }).first().click()
  const start = page.getByRole('button', { name: /Start new|Continue/ }).first(), input = page.getByPlaceholder(/给 Holly 发消息/)
  await expect(start.or(input).first()).toBeVisible()
  if (await start.isVisible()) await start.click()
  await input.fill('Happy new year')
  const b = (await page.getByRole('button', { name: 'Send', exact: true }).boundingBox())!
  expect([b.width, b.height]).toEqual([30, 30])
  await input.press('Enter')
  await page.evaluate(() => new Promise(r => setTimeout(r, 220)))
  if (process.env.HOLIDAY_SHOTS) await page.screenshot({ path: join(process.env.HOLIDAY_SHOTS, 'firework-send.png'), clip: { x: b.x - 60, y: b.y - 50, width: 130, height: 100 } })
  await page.evaluate(() => (window as any).__hiveFireworks())
  await expect(page.locator('canvas.nfx-sky')).toBeAttached()
  await page.evaluate(() => new Promise(r => setTimeout(r, 1500)))
  await shot('new-year')
  await shotLight('new-year-light')
})

test('New Year in ice blue and gold is one click away in Settings', async () => {
  await page.getByRole('button', { name: 'App Settings' }).click()
  await page.getByLabel('Palette section').getByRole('button', { name: /Ice Gold/ }).click()
  await expect.poll(palette).toBe('new-year-blue')
  await shot('settings')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByLabel('New Year Ice Gold limited skin')).toHaveText(/^2027 in 4d 2\dh/)
  await page.evaluate(() => (window as any).__hiveFireworks())
  await page.evaluate(() => new Promise(r => setTimeout(r, 1500)))
  await page.getByPlaceholder(/给 Holly 发消息/).fill('Happy new year').catch(() => {})
  await shot('new-year-blue')
  await shotLight('new-year-blue-light')
  await page.evaluate(() => localStorage.setItem('hive:palette', 'new-year'))
})

test('in the new year: the greeting shows once, with fireworks', async () => {
  await openOn('2027-01-01T00:00:01')
  await expect(page.getByText('新年快乐 · Happy New Year')).toBeVisible()
  await page.evaluate(() => new Promise(r => setTimeout(r, 2200)))
  await shot('midnight')
  await expect(page.getByText('新年快乐 · Happy New Year')).toHaveCount(0, { timeout: 15000 })
  await openOn('2027-01-01T09:00:00')
  await expect(page.getByLabel('New Year Rose Gold limited skin')).toHaveText('2027')
  await expect(page.getByText('新年快乐 · Happy New Year')).toHaveCount(0)
})

test('after the season Hive goes back to the palette from before', async () => {
  await openOn('2027-01-06T09:00:00')
  await expect.poll(palette).toBe('')
  await expect(page.getByTestId('new-year-fx')).toHaveCount(0)
})
