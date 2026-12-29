import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { join } from 'path'
import { execSync } from 'child_process'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'

/**
 * 🌿 Botanic: a calm green palette, easy on the eyes in light and dark, on a
 * greenhouse photo (dark: one of four dark garden photos) behind frosted-glass cards.
 * Easy on the eyes = no pure white or pure black ground, and body text that
 * reads well (≥ 7:1) without glaring (≤ 15:1, pure black on white is 21:1).
 */

const PROJECT_ROOT = join(__dirname, '..')
let app: ElectronApplication
let page: Page
let dataDir: string

const launch = async () => {
  app = await electron.launch({
    args: [join(PROJECT_ROOT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17897', HIVE_DATA_DIR: dataDir }
  })
  page = await app.firstWindow({ timeout: 60000 })
  await page.waitForLoadState('domcontentloaded')
}

test.beforeAll(async () => {
  execSync('npx electron-vite build', { cwd: PROJECT_ROOT, stdio: 'pipe', timeout: 90000 })
  dataDir = mkdtempSync(join(tmpdir(), 'hive-e2e-botanic-'))
  await launch()
})

test.afterAll(async () => {
  await app?.close().catch(() => {})
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

const look = () => page.evaluate(() => {
  const cs = getComputedStyle(document.documentElement)
  const hex = (v: string) => { const h = cs.getPropertyValue(v).trim().replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) }
  const lum = (rgb: number[]) => { const [r, g, b] = rgb.map(c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a: string, b: string) => { const [x, y] = [lum(hex(a)), lum(hex(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  return {
    theme: document.documentElement.dataset.theme,
    palette: document.documentElement.dataset.palette,
    grounds: ['--bg-primary', '--bg-secondary'].map(v => cs.getPropertyValue(v).trim().toLowerCase()),
    text: ratio('--text-primary', '--bg-secondary'),
    muted: ratio('--text-muted', '--bg-secondary'),
  }
})

const checkComfort = async () => {
  const l = await look()
  expect(l.palette).toBe('botanic')
  for (const g of l.grounds) expect(['#ffffff', '#000000']).not.toContain(g)
  expect(l.text).toBeGreaterThanOrEqual(7)
  expect(l.text).toBeLessThanOrEqual(15)
  expect(l.muted).toBeGreaterThanOrEqual(3.5)
  return l.theme
}

test('Settings › Theme palette › Botanic: comfortable in both light and dark, and it sticks', async () => {
  await page.getByRole('button', { name: 'App Settings' }).click()
  const section = page.getByLabel('Palette section')
  await section.scrollIntoViewIfNeeded()
  await section.getByRole('button', { name: /Botanic/ }).click()
  await expect(section.getByRole('button', { name: /Botanic/ })).toHaveAttribute('aria-pressed', 'true')

  const first = await checkComfort()
  await page.screenshot({ path: test.info().outputPath(`botanic-${first}.png`) })
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: /Switch to (light|dark) mode/ }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(first)
  const second = await checkComfort()
  await page.screenshot({ path: test.info().outputPath(`botanic-${second}.png`) })

  await app.close()
  await launch()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.palette)).toBe('botanic')
})

test('the ground: greenhouse photo in light, a dark garden at night, behind frosted-glass cards and sidebar', async () => {
  await expect(page.getByTestId('botanic-fx')).toBeAttached()
  // Botanic's own frosted cards; the rest of this file runs under Liquid Glass, the default.
  const glass = page.getByRole('button', { name: 'Liquid Glass', exact: true })
  await glass.click()
  await expect(glass).toHaveAttribute('aria-pressed', 'false')
  const ground = () => page.evaluate(() => {
    const card = getComputedStyle(document.querySelector('.hive-card')!)
    const side = getComputedStyle(document.querySelector('.hive-sidebar')!)
    return { theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundImage, card: [card.backgroundColor, card.backdropFilter], side: [side.backgroundColor, side.backdropFilter] }
  })
  const seen = new Map<string, string>()
  for (let i = 0; i < 2; i++) {
    const g = await ground()
    expect(g.bg).toMatch(/url\(/)
    for (const [color, blur] of [g.card, g.side]) {
      const a = Number(color.match(/[\d.]+/g)![3])
      expect(a).toBeGreaterThan(0.3)
      expect(a).toBeLessThan(0.7)
      expect(blur).toContain('blur(14px)')
    }
    seen.set(g.theme!, g.bg)
    // The photo loaded (not a broken url).
    await expect.poll(() => page.evaluate(src => new Promise<number>(res => { const im = new Image(); im.onload = () => res(im.naturalWidth); im.onerror = () => res(0); im.src = src }), g.bg.slice(5, -2))).toBeGreaterThan(1000)
    await page.screenshot({ path: test.info().outputPath(`botanic-ground-${g.theme}.png`) })
    await page.getByRole('button', { name: /Switch to (light|dark) mode/ }).click()
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).not.toBe(g.theme)
  }
  expect(new Set(seen.values()).size).toBe(2)
  // Nothing drawn over the app: what's under the pointer is the app's own button.
  const box = (await page.getByRole('button', { name: 'Add Project' }).boundingBox())!
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.hive-sidebar') ? 'app' : 'other', [box.x + 10, box.y + box.height / 2])).toBe('app')
  await glass.click()
})

const lights = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition()?.y)

test('the top menu sits midway between the window edge and the cards, traffic lights with it', async () => {
  const menu = (await page.getByRole('button', { name: 'Butler', exact: true }).last().boundingBox())!
  const card = await page.evaluate(() => document.querySelector('.hive-card')!.getBoundingClientRect().top)
  const above = menu.y, below = card - (menu.y + menu.height)
  expect(Math.abs(above - below)).toBeLessThanOrEqual(1)
  expect(below).toBeLessThanOrEqual(16)
  if (process.platform === 'darwin') await expect.poll(lights).toBe(18)
})

test('dark: the photo button shows the next garden photo on each click, and it is remembered', async () => {
  if (await page.evaluate(() => document.documentElement.dataset.theme) !== 'dark') {
    await page.getByRole('button', { name: /Switch to dark mode/ }).click()
  }
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundImage)
  const photo = page.getByRole('button', { name: /^Garden photo:/ })
  await expect(photo).toHaveAttribute('aria-label', 'Garden photo: Jungle')
  const seen = new Set<string>()
  for (let i = 0; i < 4; i++) {
    seen.add(await bg())
    const before = await photo.getAttribute('aria-label')
    await photo.click()
    await expect(photo).not.toHaveAttribute('aria-label', before!)
  }
  expect(seen.size).toBe(4)
  await expect(photo).toHaveAttribute('aria-label', 'Garden photo: Jungle')
  await photo.click()
  expect(await page.evaluate(() => localStorage.getItem('hive:botanic-backdrop'))).toBe('understory')
  await page.getByRole('button', { name: /Switch to light mode/ }).click()
  await expect(photo).toHaveCount(0)
  await page.getByRole('button', { name: /Switch to dark mode/ }).click()
})

test('switching away from Botanic takes the garden with it', async () => {
  await page.getByRole('button', { name: 'App Settings' }).click()
  const section = page.getByLabel('Palette section')
  await section.scrollIntoViewIfNeeded()
  await section.getByRole('button', { name: /Neon Purple/ }).click()
  await expect(page.getByTestId('botanic-fx')).toHaveCount(0)
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).toBe('none')
  if (process.platform === 'darwin') await expect.poll(lights).toBe(10)
})
