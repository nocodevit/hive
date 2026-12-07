import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
vi.mock('../release-notes-window', () => ({ downloadDmgWithProgress: vi.fn(), installStagedAndQuit: vi.fn() }))
import { updateNow, type UpdateNowDeps } from '../unattendedUpdate'
import { markResumeAfterUpdate, takeResumeAfterUpdate } from '../openChats'

const release = (tag: string, assets = [{ name: `Hive-${tag.slice(1)}-arm64.dmg`, browser_download_url: 'https://x/hive.dmg', size: 1 }]) => ({ tag_name: tag, assets } as any)
const staged = { stagedApp: '/Applications/.Hive-new.app', bundlePath: '/Applications/Hive.app' }
function deps(over: Partial<UpdateNowDeps> = {}) {
  const install = vi.fn()
  const later = vi.fn((fn: () => void) => fn())
  const download = vi.fn((_u: string, _n: string, emit: (e: any) => void) => emit({ type: 'done', payload: { staged } }))
  return { install, later, download, d: { current: () => '2.46.2', blocker: () => null, latest: async () => release('v2.46.3'), download, install, later, ...over } as UpdateNowDeps }
}

describe('updateNow (unattended update)', () => {
  it('a newer release: downloads, then installs after answering', async () => {
    const { d, install, download } = deps()
    expect(await updateNow(d)).toEqual({ ok: true, state: 'installing', version: '2.46.3', from: '2.46.2' })
    expect(download).toHaveBeenCalledWith('https://x/hive.dmg', 'Hive-2.46.3-arm64.dmg', expect.any(Function))
    expect(install).toHaveBeenCalledWith(staged)
  })
  it('already newest: nothing downloaded', async () => {
    const { d, download, install } = deps({ latest: async () => release('v2.46.2') })
    expect(await updateNow(d)).toEqual({ ok: true, state: 'latest', version: '2.46.2' })
    expect(download).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled()
  })
  it('cannot self-install, no network, no dmg, failed check: says why and installs nothing', async () => {
    const cases: Array<[Partial<UpdateNowDeps>, RegExp]> = [
      [{ blocker: () => 'this is a development build' }, /development build/],
      [{ latest: async () => null }, /could not reach GitHub/],
      [{ latest: async () => release('v2.46.3', []) }, /no macOS download/],
      [{ download: (_u, _n, emit) => emit({ type: 'done', payload: { manual: 'signed by a different developer' } }) }, /different developer/],
      [{ download: (_u, _n, emit) => emit({ type: 'done', payload: { error: 'HTTP 404' } }) }, /HTTP 404/]
    ]
    for (const [over, why] of cases) {
      const { d, install } = deps(over)
      const r = await updateNow(d)
      expect(r.ok).toBe(false)
      expect((r as { error: string }).error).toMatch(why)
      expect(install).not.toHaveBeenCalled()
    }
  })
  it('a second call while one runs joins it', async () => {
    let finish: (e: any) => void = () => {}
    const download = vi.fn((_u: string, _n: string, emit: (e: any) => void) => { finish = emit })
    const { d } = deps({ download })
    const a = updateNow(d), b = updateNow(d)
    await new Promise(r => setTimeout(r, 0))
    finish({ type: 'done', payload: { staged } })
    expect(await a).toEqual(await b)
    expect(download).toHaveBeenCalledTimes(1)
  })
})

describe('resume after update', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hive-rau-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  it('is taken once, right after the update', () => {
    markResumeAfterUpdate(dir, 1000)
    expect(takeResumeAfterUpdate(dir, 1000 + 60_000)).toBe(true)
    expect(takeResumeAfterUpdate(dir, 1000 + 60_000)).toBe(false)
  })
  it('a stale or broken mark does not resume, and is cleared', () => {
    markResumeAfterUpdate(dir, 1000)
    expect(takeResumeAfterUpdate(dir, 1000 + 31 * 60_000)).toBe(false)
    writeFileSync(join(dir, 'resume-after-update.json'), 'nope')
    expect(takeResumeAfterUpdate(dir)).toBe(false)
    expect(existsSync(join(dir, 'resume-after-update.json'))).toBe(false)
    expect(takeResumeAfterUpdate(dir)).toBe(false)
  })
})
