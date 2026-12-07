import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { join } from 'path'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

const ROOT = join(__dirname, '..')
let app: ElectronApplication, hive: Page, dataDir: string

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'hive-e2e-search-'))
  const avatar = { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }
  const prefs = { autoRunClaude: false, startupCommand: '' }
  const agent = (id: string, name: string, projectId: string, order: number) => ({ avatar, id, projectId, zoneId: 'z1', name, role: 'Eng', type: 'non-coding', department: 'Engineering', group: '', order, status: 'done', soul: '', enabledSkills: [], preferences: prefs, model: 'inherit', effort: 'high' })
  writeFileSync(join(dataDir, 'data.json'), JSON.stringify({
    projects: [{ id: 'p1', name: 'Billing', folder: dataDir, zones: [] }, { id: 'p2', name: '物联网平台', folder: dataDir, zones: [] }],
    agents: [agent('a1', 'Alice', 'p1', 0), agent('a2', 'Bob', 'p1', 1), agent('a3', '小明', 'p2', 0)]
  }))
  execSync('npx electron-vite build', { cwd: ROOT, stdio: 'pipe', timeout: 60000 })
  app = await electron.launch({
    args: [join(ROOT, 'out', 'main', 'index.js')],
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17852', HIVE_REMOTE_VIEW_PORT: '17853', HIVE_DATA_DIR: dataDir }
  })
  hive = await app.firstWindow({ timeout: 60000 })
  await hive.waitForLoadState('domcontentloaded')
}, 180000)

test.afterAll(async () => {
  await app?.close().catch(() => {})
  rmSync(dataDir, { recursive: true, force: true })
})

test('sidebar search filters projects and agents by name; Esc clears', async () => {
  const search = hive.getByRole('searchbox', { name: 'Search projects or agents' })
  const project = (name: string) => hive.getByRole('button', { name: new RegExp(`(Expand|Collapse) ${name}`) })
  const agent = (name: string) => hive.getByRole('button', { name, exact: true })
  await expect(project('Billing')).toBeVisible({ timeout: 20000 })
  await expect(project('物联网平台')).toBeVisible()

  // An agent name: that agent and its project, opened.
  await search.fill('ali')
  await expect(agent('Alice')).toBeVisible()
  await expect(agent('Bob')).toHaveCount(0)
  await expect(project('物联网平台')).toHaveCount(0)
  if (process.env.RV_SHOTS) await hive.screenshot({ path: join(process.env.RV_SHOTS, 'hive-search.png') })

  // A project name: the project with all its agents. Chinese works.
  await search.fill('物联')
  await expect(project('物联网平台')).toBeVisible()
  await expect(agent('小明')).toBeVisible()
  await expect(project('Billing')).toHaveCount(0)

  await search.fill('zzz')
  await expect(hive.getByText('No project or agent matches')).toBeVisible()

  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(project('Billing')).toBeVisible()
  await expect(project('物联网平台')).toBeVisible()
})
