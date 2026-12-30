import { test, expect, ElectronApplication, Page } from '@playwright/test'
import { _electron as electron } from 'playwright'
import { execFileSync, execSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { claudeProjectSlug } from '../src/shared/claude-project-slug'

/** 🏆 The year in review: the card above the Butler chat, the slides, the overview, the letter, the image. */
const PROJECT = join(__dirname, '..')
const YEAR = 2025
let app: ElectronApplication, page: Page, root: string
const shot = async (n: string) => { if (process.env.YEAR_SHOTS) await page.screenshot({ path: join(process.env.YEAR_SHOTS, `${n}.png`) }) }
const at = (m: number, d: number, h: number, min = 0) => new Date(YEAR, m - 1, d, h, min)
const card = () => page.getByRole('region', { name: `Your ${YEAR} in Hive` })
const sheet = () => page.getByRole('dialog', { name: `${YEAR} in Hive`, exact: true })
const wear = async (skin: string, theme: string, style = 'glass') => {
  await page.evaluate(([s, t, y]) => { const r = document.documentElement; s ? r.setAttribute('data-palette', s) : r.removeAttribute('data-palette'); r.dataset.theme = t; y ? r.setAttribute('data-style', y) : r.removeAttribute('data-style') }, [skin, theme, style])
}
const openOn = async (iso: string) => {
  await page.clock.setSystemTime(new Date(iso))
  await page.reload()
  await expect(page.getByText('Shop').first()).toBeVisible({ timeout: 30000 })
  await page.getByRole('button', { name: /^Butler/ }).first().click()
  await expect(page.getByRole('complementary', { name: 'Butler panel' })).toBeVisible()
}

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'hive-e2e-year-'))
  const fake = join(root, 'fake-claude'), repo = join(root, 'shop'), docs = join(root, 'docs'), home = join(root, 'claude-home')
  for (const d of [repo, docs, home, join(root, 'downloads')]) mkdirSync(d)
  writeFileSync(fake, `#!${process.execPath}
if (!process.argv.includes('--print') && !process.argv.includes('-p')) { console.log('2.1.0'); process.exit(0) }
let t = ''
process.stdin.on('data', d => { t += d; if (process.argv.includes('stream-json')) t = '' }).on('end', () => {
  const n = /"commits": (\\d+)/.exec(t)
  if (t.includes('used numbers that are not in the facts')) console.log('You moved in with an empty hive and filled it, room by room. I kept the lights on and lost count of the tea.\\n\\nYou made ' + n[1] + ' commits, and every one of them moved something forward. That is a year to be proud of.\\n\\nThe best rooms are still empty. Bring the next idea in.\\n===NEXT===\\n- Shop took most of your year. Give Docs the first hour of every Monday.\\n- Your work grew towards the end of the year. Start the new one with its smallest open task.\\n- Evenings were your best time. Keep two of them free for something new.')
  else console.log('You made 99999 commits.\\n===NEXT===\\n- Rest.')
})
`)
  chmodSync(fake, 0o755)
  const git = (a: string[], env = {}) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe', env: { ...process.env, ...env } })
  git(['init', '-q']); git(['config', 'user.email', 'me@example.com']); git(['config', 'user.name', 'Me'])
  // One stream for fast-import: a year of commits without a thousand processes.
  let stream = '', n = 0
  const days: Date[] = []
  for (let d = at(3, 4, 21); d < at(12, 30, 0); d = new Date(+d + 86_400_000)) if ((d.getDate() * 7 + d.getMonth() * 3) % 5 < 3) days.push(d)
  for (const d of days) for (let i = 0; i <= (d.getDate() * d.getMonth()) % 9; i++) { const s = Math.floor(+d / 1000) + i * 600; stream += `commit refs/heads/main\nmark :${++n}\nauthor Me <me@example.com> ${s} +0000\ncommitter Me <me@example.com> ${s} +0000\ndata 1\nx\n${n > 1 ? `from :${n - 1}\n` : ''}\n` }
  execFileSync('git', ['-C', repo, 'fast-import', '--quiet'], { input: stream })
  const ms = (m: number, d: number, i = 0) => at(m, d, 10).getTime() + i
  const P = [`proj-${ms(3, 3)}`, `proj-${ms(6, 9)}`], names = ['Holly', 'Robin', 'Marco', 'Suki', 'Bob', 'Bob'], ids = names.map((_, i) => `agent-${ms(3 + i, 4, i)}`)
  const trees = names.map((_, i) => join(root, `tree-${i}`))
  const said = ['Why is the importer slow', 'Run the tests and ship it', '发布 the release, then update the design', 'damn, the importer again', 'Check the design on a phone', 'ship the importer']
  names.forEach((_, i) => {
    mkdirSync(trees[i])
    const dir = join(home, 'projects', claudeProjectSlug(trees[i])); mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `s${i}.jsonl`), days.slice(40).flatMap((d, k) => k % (i + 1) ? [] : said.map((t, q) => JSON.stringify({ type: 'user', uuid: `${i}-${k}-${q}`, timestamp: new Date(+d + q * 60_000).toISOString(), message: { role: 'user', content: t } }))).join('\n') + '\n')
  })
  const avatar = { skinTone: '#f5d0a9', hairStyle: 'short', hairColor: '#2c1810', topStyle: 'tee', topColor: '#7c3aed', bottomStyle: 'pants', bottomColor: '#1e293b', hat: 'none', accessories: [] }
  writeFileSync(join(root, 'data.json'), JSON.stringify({
    projects: [{ id: P[0], name: 'Shop', officePath: repo, zones: [{ id: 'z0', name: 'src', path: repo, type: 'rnd', hasGit: true }] }, { id: P[1], name: 'Docs', officePath: docs, zones: [{ id: 'z1', name: 'src', path: docs, type: 'non-rnd', hasGit: false }] }],
    agents: names.map((name, i) => ({ id: ids[i], avatar, projectId: P[i % 2], zoneId: `z${i % 2}`, worktreePath: trees[i], name, role: ['Engineering', 'QA', 'Design'][i % 3], note: i === 0 ? 'checkout' : '', type: 'non-coding', department: 'Non-R&D', group: '', order: i, status: 'done', soul: '', enabledSkills: [], preferences: { autoRunClaude: false, startupCommand: '' }, model: 'inherit', effort: 'high' })),
    appPrefs: { autoRunClaude: false, maxLogs: 100, continueSession: false }
  }))
  execSync('npx electron-vite build', { cwd: PROJECT, stdio: 'pipe', timeout: 90000 })
  app = await electron.launch({ args: [join(PROJECT, 'out', 'main', 'index.js')], env: { ...process.env, NODE_ENV: 'test', HEADLESS: '1', HIVE_PORT: '17893', HIVE_DATA_DIR: root, HIVE_CLAUDE_BIN: fake, CLAUDE_CONFIG_DIR: home } })
  await app.evaluate(({ app: a }, dir) => a.setPath('downloads', dir), join(root, 'downloads'))
  page = await app.firstWindow({ timeout: 60000 })
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {})
  await page.evaluate(() => { localStorage.setItem('hive:new-year-2027', '1'); localStorage.setItem('hive:palette', 'neon-purple') })
}, 240000)
test.afterAll(async () => {
  await app?.close().catch(() => {})
  if (root) rmSync(root, { recursive: true, force: true })
})

test('the card is there until Jan 2 ends, above the chat', async () => {
  await openOn(`${YEAR + 1}-01-03T00:00:10`)
  await expect(card()).toHaveCount(0)
  await openOn(`${YEAR + 1}-01-02T23:58:00`)
  await expect(card()).toBeVisible()
  await openOn(`${YEAR}-12-30T10:00:00`)
  await expect(card()).toContainText('Here until Jan 2')
  await wear('', 'dark'); await shot('1-card')
})

test('Open counts, then the pages turn, and end on the overview', async () => {
  await card().getByRole('button', { name: /Open/ }).click()
  await expect(sheet()).toBeVisible({ timeout: 30000 })
  const commits = JSON.parse(readFileSync(join(root, `year-review-${YEAR}.json`), 'utf8')).review.commits
  expect(commits).toBe(Number(execFileSync('git', ['-C', join(root, 'shop'), 'rev-list', '--count', 'main']).toString()))
  await expect(sheet().getByRole('heading', { name: 'commits in one year' })).toBeVisible()
  await shot('2-slide-1')
  for (let i = 2; i <= 8; i++) {
    await page.keyboard.press('ArrowRight')
    await expect(sheet().getByRole('button', { name: `Page ${i}`, exact: true })).toHaveAttribute('aria-current', 'true')
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
    await shot(`2-slide-${i}`)
  }
  await sheet().getByRole('button', { name: 'See it all' }).click()
  await expect(sheet().getByRole('region', { name: 'Every day' })).toBeVisible()
  await expect(sheet().getByRole('region', { name: 'Agents you talked to most' })).toContainText('Engineering · Shop')
  await shot('3-overview')
})

test('the letter: a wrong number is sent back once; advice for next year', async () => {
  const letter = sheet().getByRole('region', { name: 'Your year, by Butler' })
  await letter.getByRole('button', { name: 'Write my year' }).click()
  await expect(letter).toContainText('Every number matches the count', { timeout: 20000 })
  await expect(letter).toContainText(`For ${YEAR + 1}`)
  await expect(letter.getByRole('listitem')).toHaveCount(3)
  await expect(letter).not.toContainText('99999')
  await letter.scrollIntoViewIfNeeded(); await shot('4-letter')
})

test('every size of the image fits, never holds a locked word, and is saved at its real size', async () => {
  await sheet().getByRole('button', { name: 'Save image' }).click()
  const box = page.getByRole('dialog', { name: 'Save image' }), poster = page.getByTestId('year-poster')
  const fits = () => poster.evaluate(p => {
    const b = p.getBoundingClientRect(), k = b.width / (p as HTMLElement).offsetWidth
    const kids = [...p.children].filter(c => !c.classList.contains('silk')).map(c => c.getBoundingClientRect())
    const out = [...p.querySelectorAll('span,b,small,svg')].filter(e => { const r = e.getBoundingClientRect(); return r.right > b.right + 1 || r.left < b.left - 1 }).map(e => e.textContent)
    return { over: Math.max(0, (p.scrollHeight - p.clientHeight)), overlap: kids.some((r, i) => i > 0 && r.top < kids[i - 1].bottom - k), out }
  })
  for (const size of ['X / Twitter', 'Instagram', 'A4']) {
    await box.getByRole('button', { name: size }).click()
    for (const [n, w] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      for (const [name, on] of [['Project names', n], ['Hot words', w]] as const) {
        const t = box.getByRole('switch', { name }); if ((await t.getAttribute('aria-checked') === 'true') !== !!on) await t.click()
      }
      expect({ size, n, w, ...(await fits()) }).toEqual({ size, n, w, over: 0, overlap: false, out: [] })
      await expect(poster).not.toContainText('damn')
      await shot(`5-${size.split(' ')[0]}-${n}${w}`)
    }
    await box.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(box.getByRole('status')).toContainText('Saved to Downloads', { timeout: 20000 })
  }
  const png = (f: string) => { const b = readFileSync(join(root, 'downloads', f)); if (process.env.YEAR_SHOTS) writeFileSync(join(process.env.YEAR_SHOTS, `6-${f}`), b); return [b.readUInt32BE(16), b.readUInt32BE(20)] }
  expect(png(`Hive-${YEAR}-X.png`)).toEqual([1600, 900])
  expect(png(`Hive-${YEAR}-Instagram.png`)).toEqual([1080, 1350])
  expect(png(`Hive-${YEAR}-A4.png`)).toEqual([2480, 3508])
  // The saved picture has the colors of the screen: accent cells, nothing left black.
  for (const f of ['X', 'Instagram', 'A4']) {
    const url = `data:image/png;base64,${readFileSync(join(root, 'downloads', `Hive-${YEAR}-${f}.png`)).toString('base64')}`
    const c = await page.evaluate(async u => {
      const i = new Image(); i.src = u; await i.decode()
      const g = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d')!
      g.drawImage(i, 0, 0)
      const d = g.getImageData(0, Math.round(i.height * 0.3), i.width, Math.round(i.height * 0.35)).data
      const e = document.createElement('i'); e.style.color = 'var(--accent)'; document.documentElement.append(e)
      const a = getComputedStyle(e).color.match(/\d+/g)!.map(Number); e.remove()
      let black = 0, accent = 0
      for (let k = 0; k < d.length; k += 4) { if (d[k] + d[k + 1] + d[k + 2] < 6) black++; if (Math.abs(d[k] - a[0]) + Math.abs(d[k + 1] - a[1]) + Math.abs(d[k + 2] - a[2]) < 12) accent++ }
      return { black, accent: accent > 2000 }
    }, url)
    expect({ f, ...c }).toEqual({ f, black: 0, accent: true })
  }
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect(sheet()).toBeVisible()
})

test('every look; then the card is one line and opens the overview at once', async () => {
  for (const [skin, theme, style] of [['', 'light', 'glass'], ['new-year', 'dark', 'glass'], ['new-year-blue', 'light', 'glass'], ['tech-blue', 'dark', '']]) { await wear(skin, theme, style); await shot(`7-${skin || 'purple'}-${theme}${style ? '' : '-plain'}`) }
  await wear('', 'dark')
  await page.keyboard.press('Escape')
  await expect(sheet()).toHaveCount(0)
  await expect(card()).not.toContainText('Here until Jan 2')
  await shot('8-card-small')
  await card().getByRole('button', { name: /Open/ }).click()
  await expect(sheet().getByRole('region', { name: 'Every day' })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('without a git folder nothing speaks of commits', async () => {
  const f = join(root, 'data.json'), d = JSON.parse(readFileSync(f, 'utf8'))
  d.projects[0].zones[0].type = 'non-rnd'
  writeFileSync(f, JSON.stringify(d)); rmSync(join(root, `year-review-${YEAR}.json`))
  await openOn(`${YEAR}-12-31T10:00:00`)
  await card().getByRole('button', { name: /Open/ }).click()
  await expect(sheet().getByRole('heading', { name: 'messages in one year' })).toBeVisible({ timeout: 30000 })
  await expect(sheet()).not.toContainText(/commit/i)
  await sheet().getByRole('button', { name: 'Page 8', exact: true }).click()
  await sheet().getByRole('button', { name: 'See it all' }).click()
  await expect(sheet().getByRole('region', { name: 'Every day' })).toBeVisible()
  await expect(sheet()).not.toContainText(/commit/i)
  await shot('9-no-commits')
  await sheet().getByRole('button', { name: 'Save image' }).click()
  const box = page.getByRole('dialog', { name: 'Save image' }), poster = page.getByTestId('year-poster')
  for (const size of ['X / Twitter', 'Instagram', 'A4']) {
    await box.getByRole('button', { name: size }).click()
    await expect(poster).toContainText('of chats')
    await expect(poster).not.toContainText(/commit/i)
    expect(await poster.evaluate(p => {
      const kids = [...p.children].filter(c => !c.classList.contains('silk')).map(c => c.getBoundingClientRect()), b = p.getBoundingClientRect()
      return { over: p.scrollHeight - p.clientHeight, overlap: kids.some((r, i) => i > 0 && r.top < kids[i - 1].bottom - 1), out: [...p.querySelectorAll('span,b,small')].filter(e => e.getBoundingClientRect().right > b.right).map(e => e.textContent) }
    })).toEqual({ over: 0, overlap: false, out: [] })
    await shot(`9-${size.split(' ')[0]}`)
  }
  await box.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(box.getByRole('status')).toContainText('Saved to Downloads', { timeout: 20000 })
  expect(existsSync(join(root, 'downloads', `Hive-${YEAR}-A4-2.png`))).toBe(true)
})
