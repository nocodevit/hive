import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { join } from 'path'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { execSync } from 'child_process'

// Sign out of Claude from a chat's menu, then in again (fake claude: no browser, no real login).
const PROJECT = join(__dirname, '..')
let app: ElectronApplication, hive: Page, root: string
const runs = () => (existsSync(join(root, 'runs')) ? readFileSync(join(root, 'runs'), 'utf-8') : '')

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-signin-'))
  const data = join(root, 'data')
  mkdirSync(data); mkdirSync(join(root, 'claude-home'))
  const fake = join(root, 'fake-claude')
  writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), args = process.argv.slice(2).join(' ')
fs.appendFileSync(${JSON.stringify(join(root, 'runs'))}, args + '\\n')
if (args.startsWith('auth logout')) process.exit(0)
if (args.startsWith('auth login')) {
  process.stdout.write('Paste code here if prompted > ')
  process.stdin.once('data', d => process.exit(String(d).trim() === 'good' ? 0 : 1))
} else require('readline').createInterface({ input: process.stdin }).on('line', l => {
  if (JSON.parse(l).type !== 'user') return
  fs.writeFileSync(${JSON.stringify(join(root, 'got'))}, l)
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }) + '\\n' + JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1' }) + '\\n')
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
    env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17872', HIVE_REMOTE_VIEW_PORT: '17873', HIVE_DATA_DIR: data, HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: join(root, 'claude-home') }
  })
  hive = await app.firstWindow({ timeout: 60000 })
  await expect(hive.getByText('Live').first()).toBeVisible({ timeout: 30000 })
}, 240000)

test.afterAll(async () => {
  await app?.close().catch(() => {})
  rmSync(root, { recursive: true, force: true })
})

test('⋮ → Sign out of Claude: confirm, then the sign-in dialog; a wrong code fails, Retry works, then the session restarts', async () => {
  await hive.getByRole('button', { name: 'Expand Live' }).click()
  await hive.getByText('Missy', { exact: true }).first().click()
  await hive.getByRole('button', { name: /Start new/ }).click()
  const box = hive.getByPlaceholder(/给 Missy 发消息/)
  await box.fill('hello'); await box.press('Enter')
  await expect.poll(() => existsSync(join(root, 'got'))).toBe(true)
  await hive.getByRole('button', { name: 'More session actions' }).click()
  await hive.getByText('Sign out of Claude…').click()
  await hive.getByRole('button', { name: 'Cancel' }).click()
  expect(runs()).not.toContain('auth logout')
  await hive.getByRole('button', { name: 'More session actions' }).click()
  if (process.env.RV_SHOTS) await hive.screenshot({ path: join(process.env.RV_SHOTS, 'signout-menu.png') })
  await hive.getByText('Sign out of Claude…').click()
  await hive.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(hive.getByText('🔒 Sign in to Claude')).toBeVisible()
  expect(runs()).toContain('auth logout')
  await hive.getByRole('button', { name: 'Sign in →' }).click()
  const code = hive.getByPlaceholder(/Paste the code from your browser/)
  await expect(code).toBeVisible()
  expect(runs()).toContain('auth login')
  await code.fill('bad'); await code.press('Enter')
  await expect(hive.getByText('✕ Sign-in failed')).toBeVisible()
  await hive.getByRole('button', { name: 'Retry' }).click()
  await code.fill('good'); await code.press('Enter')
  await expect(hive.getByText('✓ Signed in')).toBeVisible()
  if (process.env.RV_SHOTS) await hive.screenshot({ path: join(process.env.RV_SHOTS, 'signin.png') })
  const starts = () => runs().split('\n').filter(l => l.includes('--print')).length, before = starts()
  await hive.getByRole('button', { name: 'Restart session' }).click()
  await expect(hive.getByText('✓ Signed in')).toBeHidden()
  await expect.poll(starts, { timeout: 15000 }).toBeGreaterThan(before)
})
