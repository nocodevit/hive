import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { execSync } from 'child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/** 💧 Liquid Glass: the title bar button, every palette, and nothing covered or out of place. */
const PROJECT = join(__dirname, '..')
let app: ElectronApplication, page: Page, root: string
const shot = async (n: string) => { if (process.env.GLASS_SHOTS) await page.screenshot({ path: join(process.env.GLASS_SHOTS, `${n}.png`) }) }
const style = () => page.evaluate(() => document.documentElement.dataset.style || '')
const glass = () => page.getByRole('button', { name: 'Liquid Glass', exact: true })
const settled = () => page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
const wear = async (skin: string, theme: string) => {
  await page.evaluate(([s, t]) => { const r = document.documentElement; s ? r.setAttribute('data-palette', s) : r.removeAttribute('data-palette'); r.dataset.theme = t }, [skin, theme])
  await settled()
}

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-glass-'))
  const fake = join(root, 'fake-claude')
  writeFileSync(fake, `#!${process.execPath}
if (!process.argv.includes('--print') && !process.argv.includes('-p')) { console.log('2.1.0'); process.exit(0) }
const out = o => process.stdout.write(JSON.stringify(o) + '\\n')
const ask = { questions: [{ question: 'Which date format should the export use?', header: 'Format', multiSelect: false, options: [{ label: 'ISO 8601', description: '2026-12-28, sorts well' }, { label: 'Local', description: 'As the customer sees it' }] }] }
require('readline').createInterface({ input: process.stdin }).on('line', l => {
  const j = JSON.parse(l)
  if (j.type === 'control_response') return out({ type: 'result', subtype: 'success', session_id: 's1' })
  if (j.type !== 'user') return
  const said = j.message.content.map(c => c.text || '').join('')
  out({ type: 'system', subtype: 'init', session_id: 's1' })
  if (said.includes('export')) return out({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: ask } })
  const text = 'The importer now reads both files.\\n\\n- **orders.csv**: 1,204 rows\\n- **stock.csv**: 311 rows\\n\\n' + Array.from({ length: 14 }, (_, i) => 'Step ' + (i + 1) + ': checked the totals against the ledger and wrote the difference to the report.').join('\\n\\n') + '\\n\\nAll 42 tests pass.'
  out({ type: 'assistant', session_id: 's1', message: { id: 'm1', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', session_id: 's1' })
})
`)
  chmodSync(fake, 0o755)
  const avatar = { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }
  writeFileSync(join(root, 'data.json'), JSON.stringify({
    projects: ['Shop', 'Website'].map((name, i) => ({ id: `p${i}`, name, officePath: root, zones: [{ id: `z${i}`, name: 'src', path: root, type: 'non-rnd', hasGit: false }] })),
    agents: ['Holly', 'Robin', 'Marco', 'Suki'].map((name, i) => ({ id: `a${i}`, avatar, projectId: `p${i % 2}`, zoneId: `z${i % 2}`, name, role: 'Eng', type: 'non-coding', department: 'Non-R&D', group: '', order: i, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' })),
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 90000 })
  app = await electron.launch({
    args: [join(PROJECT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17895', HIVE_DATA_DIR: root, HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  page = await app.firstWindow({ timeout: 60000 })
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {})
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => { localStorage.setItem('hive:new-year-2027', '1'); localStorage.setItem('hive:palette', 'neon-purple') })
  await page.reload()
  await expect(page.getByText('Shop').first()).toBeVisible({ timeout: 30000 })
  const toDark = page.getByTitle('Switch to dark mode')
  if (await toDark.isVisible()) await toDark.click()
}, 240000)
test.afterAll(async () => {
  await app?.close().catch(() => {})
  if (root) rmSync(root, { recursive: true, force: true })
})

test('both buttons sit at the top right, on every screen', async () => {
  const theme = page.getByTitle('Switch to light mode')
  const right = () => page.evaluate(() => window.innerWidth)
  for (const b of [glass(), theme]) {
    const box = (await b.boundingBox())!
    expect(box.y + box.height).toBeLessThan(44)
    expect(box.x).toBeGreaterThan(await right() - 100)
  }
  await page.getByRole('button', { name: /^Overview$/ }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await theme.click()                     // a real click: nothing lies over the bar
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  await page.getByTitle('Switch to dark mode').click()
  await page.getByRole('button', { name: 'Close Overview' }).click()
})

test('glass is on by default; one click turns it off, that is remembered, one click turns it on', async () => {
  await expect(glass()).toHaveAttribute('aria-pressed', 'true')
  await glass().click()
  await expect.poll(style).toBe('')
  await page.reload()
  await expect(page.getByText('Shop').first()).toBeVisible({ timeout: 30000 })
  await expect(glass()).toHaveAttribute('aria-pressed', 'false')
  await glass().click()
  await expect.poll(style).toBe('glass')
  await expect(page.getByTestId('glass-fx')).toBeAttached()
  await page.reload()
  await expect(page.getByText('Shop').first()).toBeVisible({ timeout: 30000 })
  await expect(glass()).toHaveAttribute('aria-pressed', 'true')
  await glass().click()
  await expect.poll(style).toBe('')
  await expect(page.getByTestId('glass-fx')).toHaveCount(0)
  await glass().click()
  const toDark = page.getByTitle('Switch to dark mode')
  if (await toDark.isVisible()) await toDark.click()
})

test('chat: the composer stays below the reply, menus open where you click', async () => {
  await page.getByRole('button', { name: 'Expand Shop' }).click()
  await page.getByText('Holly', { exact: true }).first().click()
  await page.getByRole('button', { name: /Start new/ }).click()
  const box = page.getByPlaceholder(/给 Holly 发消息/)
  await box.fill('Read both files')
  await box.press('Enter')
  const last = page.getByText('All 42 tests pass.')
  await expect(last).toBeVisible({ timeout: 15000 })
  await settled()
  const end = (await last.boundingBox())!, field = (await box.boundingBox())!
  expect(end.y + end.height).toBeLessThan(field.y)
  // What the text lies on is as light or dark as the theme: nothing dark shows through.
  const ground = async () => {
    const png = (await page.screenshot({ clip: { x: end.x + 260, y: end.y, width: 40, height: 12 } })).toString('base64')
    return page.evaluate(async b => {
      const im = new Image(); im.src = `data:image/png;base64,${b}`; await im.decode()
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height
      const g = c.getContext('2d')!; g.drawImage(im, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let n = 0; for (let i = 0; i < d.length; i += 4) n += (d[i] + d[i + 1] + d[i + 2]) / 3
      return n / (d.length / 4)
    }, png)
  }
  const mark = () => page.getByTestId('hive-mark').evaluate(e => getComputedStyle(e).color)
  const colors = new Set<string>()
  for (const s of ['', 'tech-blue', 'future-pink', 'new-year', 'new-year-blue']) {
    await wear(s, 'light'); expect(await ground(), `${s} light`).toBeGreaterThan(225)
    await wear(s, 'dark'); expect(await ground(), `${s} dark`).toBeLessThan(60)
    colors.add(await mark())
  }
  expect(colors.size).toBe(5)   // the mark wears each palette's own color
  // Every pane has round corners, the sidebar too.
  expect(await page.evaluate(() => ['.hive-sidebar', '.hive-frame > .hive-card'].map(q => getComputedStyle(document.querySelector(q)!, '::before').borderRadius))).toEqual(['22px', '22px'])
  // The pane must not become the frame of the fixed menus inside it.
  const row = page.getByText('Shop', { exact: true }).first()
  const r = (await row.boundingBox())!
  await row.click({ button: 'right' })
  const item = page.getByRole('button', { name: /Restart all/ })
  await expect(item).toBeVisible()
  const m = (await item.boundingBox())!
  expect(Math.abs(m.x - r.x)).toBeLessThan(150)
  await shot('menu')
  await page.keyboard.press('Escape')
  await page.mouse.click(900, 20)
  await expect(item).toHaveCount(0)
  for (const [s, t] of [['', 'dark'], ['', 'light'], ['tech-blue', 'dark'], ['future-pink', 'dark'], ['future-pink', 'light'], ['new-year', 'dark'], ['new-year', 'light'], ['new-year-blue', 'dark'], ['new-year-blue', 'light']]) { await wear(s, t); await shot(`chat-${s || 'violet'}-${t}`) }
  await wear('', 'dark')
})

/** Cost of the glass while the chat scrolls: a real window, invisible to the owner. GLASS_PERF=1 only. */
test('smoothness and power, glass on and off', async () => {
  test.skip(!process.env.GLASS_PERF)
  test.setTimeout(90000)
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setOpacity(0); w.setIgnoreMouseEvents(true); w.showInactive() })
  const measure = async (move: boolean) => {
    await app.evaluate(({ app }) => { app.getAppMetrics() })
    const f = await page.evaluate(async (move) => {
      const pane = [...document.querySelectorAll<HTMLElement>('.hive-chat-root *')].filter(e => e.scrollHeight > e.clientHeight + 10 && getComputedStyle(e).overflowY === 'auto').sort((a, b) => b.clientHeight - a.clientHeight)[0]
      const gaps: number[] = []; let t0 = performance.now(); const end = t0 + 5000
      if (!move) { await new Promise(r => setTimeout(r, 5000)); return { fps: 0, slow: 0, scrolled: !!pane } }
      await new Promise<void>(done => { const step = (t: number) => { gaps.push(t - t0); t0 = t; if (pane) pane.scrollTop = pane.scrollHeight * (0.5 + 0.5 * Math.sin(t / 400)); window.dispatchEvent(new PointerEvent('pointermove', { clientX: 700 + 500 * Math.sin(t / 500), clientY: 300 })); t < end ? requestAnimationFrame(step) : done() }; requestAnimationFrame(step) })
      gaps.shift(); gaps.shift()
      return { fps: Math.round(1000 * gaps.length / gaps.reduce((a, b) => a + b, 0)), slow: gaps.filter(g => g > 34).length, scrolled: !!pane }
    }, move)
    const m = await app.evaluate(({ app }) => app.getAppMetrics().filter(m => m.type === 'GPU' || m.type === 'Tab').map(m => `${m.type} ${m.cpu.percentCPUUsage.toFixed(1)}%`))
    return JSON.stringify({ ...f, cpu: m })
  }
  for (const on of [true, false]) {
    if ((await style() === 'glass') !== on) await glass().click()
    await settled()
    console.log(`PERF glass=${on} scroll`, await measure(true))
    console.log(`PERF glass=${on} still `, await measure(false))
  }
  await glass().click()
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.hide(); w.setOpacity(1); w.setIgnoreMouseEvents(false) })
})

test('Overview: the desk lies on the light, not on the page behind it', async () => {
  await page.evaluate(() => (window as any).api.chat.discussWith('a1', 'Build the export'))
  await page.getByRole('button', { name: /^Overview$/ }).click()
  await expect(page.getByRole('article', { name: 'Robin needs you' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByPlaceholder(/给 Holly 发消息/)).not.toBeVisible()
  for (const [s, t] of [['', 'dark'], ['', 'light'], ['tech-blue', 'light'], ['future-pink', 'dark'], ['new-year', 'dark'], ['new-year', 'light'], ['new-year-blue', 'dark']]) { await wear(s, t); await shot(`desk-${s || 'violet'}-${t}`) }
  await wear('', 'dark')
  await page.getByRole('article', { name: 'Robin needs you' }).getByRole('button', { name: /^Local/ }).click()
  await expect(page.getByRole('article', { name: 'Robin needs you' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Butler', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Butler panel' })).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Butler panel' }).getByRole('heading', { name: /Butler/ })).toBeVisible()
  await settled()
  await shot('butler')
  await page.getByRole('button', { name: 'Butler', exact: true }).click()
  await page.getByRole('button', { name: 'Close Overview' }).click()
})

test('it is also a choice in Settings, and every palette can wear it', async () => {
  await page.getByRole('button', { name: 'App Settings' }).click()
  await expect(page.getByLabel('Style section').getByRole('button', { name: /Liquid Glass/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Palette section').scrollIntoViewIfNeeded()
  await shot('settings')
  await page.getByLabel('Palette section').getByRole('button', { name: /Botanic/ }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.palette)).toBe('botanic')
  await expect.poll(style).toBe('glass')
  await page.mouse.click(20, 450)
  await expect(page.getByLabel('Palette section')).toHaveCount(0)
  await settled()
  await shot('botanic')
})
