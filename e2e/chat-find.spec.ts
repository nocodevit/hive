import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { join } from 'path'
import { execSync } from 'child_process'
import { mkdirSync, rmSync, existsSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'

const PROJECT_ROOT = join(__dirname, '..')
let app: ElectronApplication
let page: Page
let dataDir: string
let folder: string

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'hive-e2e-find-'))
  folder = mkdtempSync(join(tmpdir(), 'hive-e2e-find-proj-'))
  execSync('npx electron-vite build', { cwd: PROJECT_ROOT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(PROJECT_ROOT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17831', HIVE_DATA_DIR: dataDir }
  })
  page = await app.firstWindow({ timeout: 60000 })
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ ipcMain }, picked) => {
    try { ipcMain.removeHandler('dialog:selectFolder') } catch {}
    ipcMain.handle('dialog:selectFolder', async () => picked)
  }, folder)

  await page.getByRole('button', { name: 'Add Project' }).click()
  await page.getByRole('button', { name: 'Browse' }).first().click()
  await page.getByPlaceholder('My Project').fill('Find E2E')
  await page.getByRole('button', { name: 'Create Project' }).click()
  await page.getByText('Find E2E').first().click()
  await page.getByRole('button', { name: 'New Agent' }).click()
  await page.getByRole('button', { name: /Full-Stack Engineer/ }).first().click()
  await page.getByPlaceholder('e.g. Alex').fill('[TEST] Find')
  await page.getByRole('button', { name: 'Next: Skills' }).click()
  await page.getByRole('button', { name: 'Next: Settings' }).click()
  await page.getByRole('button', { name: 'Create Agent' }).click()
}, 180000)

test.afterAll(async () => {
  await app?.close().catch(() => {})
  for (const d of [dataDir, folder]) if (d && existsSync(d)) rmSync(d, { recursive: true, force: true })
})

test('header 🔍 opens find, counts and highlights the hit, Esc closes', async () => {
  await page.getByText('[TEST] Find').first().click()
  const start = page.getByRole('button', { name: /✦\s*Start new/ })
  if (await start.isVisible({ timeout: 8000 }).catch(() => false)) await start.click()
  await expect(page.getByText('New chat. Type below to begin.')).toBeVisible({ timeout: 15000 })

  await page.getByRole('button', { name: 'Find in chat' }).click()
  const box = page.getByPlaceholder('Find in chat')
  await expect(box).toBeFocused()
  await box.fill('type below')
  await expect(page.getByText('1/1')).toBeVisible()
  await expect.poll(() => page.evaluate(() => (CSS as any).highlights?.get('hive-find-current')?.size ?? 0)).toBe(1)

  await box.fill('nothing-here-xyz')
  await expect(page.getByText('No match')).toBeVisible()

  await box.press('Escape')
  await expect(box).toBeHidden()
  await expect.poll(() => page.evaluate(() => (CSS as any).highlights?.has('hive-find') ?? false)).toBe(false)
})

test('⌘F opens find in the visible chat', async () => {
  await page.keyboard.press('Meta+f')
  await expect(page.getByPlaceholder('Find in chat')).toBeFocused()
  await page.getByRole('button', { name: 'Close find' }).click()
  await expect(page.getByPlaceholder('Find in chat')).toBeHidden()
})
