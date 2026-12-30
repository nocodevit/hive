// 🏆 Year in review: counts in a worker, keeps the result in the data folder,
// has Butler write the letter, and turns a poster into a PNG.
import { app, BrowserWindow, type IpcMain } from 'electron'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Worker } from 'worker_threads'
import type { YearImage, YearState } from '../shared/year-review'
import type { HiveData, YearInput } from './yearReview'
import { writeStory } from './yearReviewStory'

export interface YearDeps {
  ipcMain: Pick<IpcMain, 'handle'>
  dataDir: string
  claudeDir: string
  data: () => HiveData
  runClaude: (prompt: string) => Promise<string>
  broadcast: (channel: string, value: unknown) => void
}

const okYear = (y: unknown): y is number => Number.isInteger(y) && (y as number) > 2000 && (y as number) < 2200

async function png(o: YearImage): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'hive-year-'))
  const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, javascript: false } })
  try {
    writeFileSync(join(dir, 'poster.html'), o.html)
    await win.loadFile(join(dir, 'poster.html'))
    const d = win.webContents.debugger
    d.attach('1.3')
    await d.sendCommand('Emulation.setDeviceMetricsOverride', { width: o.width, height: o.height, deviceScaleFactor: o.scale, mobile: false })
    const { data } = await d.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: o.width, height: o.height, scale: 1 }, captureBeyondViewport: true })
    return Buffer.from(data, 'base64')
  } finally {
    win.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
}

export function registerYearReviewIpc(deps: YearDeps) {
  const file = (year: number) => join(deps.dataDir, `year-review-${year}.json`)
  const read = (year: number): YearState => {
    try { return { review: null, story: null, seen: false, ...JSON.parse(readFileSync(file(year), 'utf8')) } } catch { return { review: null, story: null, seen: false } }
  }
  const save = (year: number, change: Partial<YearState>): YearState => {
    const next = { ...read(year), ...change }
    writeFileSync(`${file(year)}.tmp`, JSON.stringify(next))
    renameSync(`${file(year)}.tmp`, file(year))
    return next
  }
  let counting: Promise<YearState> | null = null, writing: Promise<YearState> | null = null

  const count = (year: number) => new Promise<YearState>((ok, no) => {
    const input: YearInput = { year, now: Date.now(), claudeDir: deps.claudeDir, data: deps.data() }
    const w = new Worker(join(__dirname, 'yearReviewWorker.js'), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 256 } })
    w.on('message', m => {
      if (m.progress) deps.broadcast('year:progress', m.progress)
      else if (m.review) ok(save(year, { review: m.review }))
      else no(new Error(m.error))
    })
    w.on('error', no)
    w.on('exit', () => no(new Error('The count stopped')))
  })
  const answer = async <T>(f: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
    try { return { ok: true, value: await f() } } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) } }
  }

  deps.ipcMain.handle('year:state', (_e, year) => (okYear(year) ? read(year) : null))
  deps.ipcMain.handle('year:seen', (_e, year) => (okYear(year) ? save(year, { seen: true }) : null))
  deps.ipcMain.handle('year:count', (_e, year) => answer(async () => {
    if (!okYear(year)) throw new Error('bad_input')
    return (counting ??= count(year).finally(() => { counting = null }))
  }))
  deps.ipcMain.handle('year:write', (_e, year) => answer(async () => {
    const review = okYear(year) ? read(year).review : null
    if (!review) throw new Error('Nothing counted yet')
    return (writing ??= writeStory(review, deps.runClaude).then(story => save(year, { story })).finally(() => { writing = null }))
  }))
  deps.ipcMain.handle('year:image', (_e, o: YearImage) => answer(async () => {
    if (typeof o?.html !== 'string' || !(o.width > 0 && o.width <= 2000 && o.height > 0 && o.height <= 2000 && [1, 2].includes(o.scale))) throw new Error('bad_input')
    const base = String(o.name).replace(/[^\w-]+/g, '-'), dir = app.getPath('downloads')
    const image = await png(o)
    let path = join(dir, `${base}.png`)
    for (let n = 2; existsSync(path); n++) path = join(dir, `${base}-${n}.png`)
    writeFileSync(path, image)
    return path
  }))
}
