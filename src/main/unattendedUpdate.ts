// Update without anyone at the Mac (./hive update, Remote View): the same
// download, check and install as the update window's buttons, run straight
// through. The relaunch resumes the open chats (installStagedAndQuit).

import { app } from 'electron'
import { fetchLatestRelease, pickDmgAsset } from './updater'
import { compareVersions } from './version'
import { bundlePathFromExe, selfInstallBlocker } from './selfUpdate'
import { downloadDmgWithProgress, installStagedAndQuit, type DownloadEvent } from './release-notes-window'

export type UpdateNowResult =
  | { ok: true; state: 'latest'; version: string }
  | { ok: true; state: 'installing'; version: string; from: string }
  | { ok: false; error: string }

export interface UpdateNowDeps {
  current: () => string
  blocker: () => string | null
  latest: typeof fetchLatestRelease
  download: (url: string, name: string, emit: (e: DownloadEvent) => void) => void
  install: (staged: { stagedApp: string; bundlePath: string }) => void
  /** Lets the answer reach the caller before Hive quits. */
  later: (fn: () => void) => void
}

const electronDeps = (): UpdateNowDeps => ({
  current: () => app.getVersion(),
  blocker: () => selfInstallBlocker({ platform: process.platform, packaged: app.isPackaged, bundlePath: bundlePathFromExe(app.getPath('exe')) }),
  latest: fetchLatestRelease,
  download: (url, name, emit) => downloadDmgWithProgress(url, name, emit, false),
  install: installStagedAndQuit,
  later: fn => { setTimeout(fn, 1500) }
})

let running: Promise<UpdateNowResult> | null = null

/** Resolves once the update is staged (Hive quits and reopens right after) or cannot be done. */
export function updateNow(deps: UpdateNowDeps = electronDeps()): Promise<UpdateNowResult> {
  if (!running) running = run(deps).finally(() => { running = null })
  return running
}

async function run(d: UpdateNowDeps): Promise<UpdateNowResult> {
  const blocked = d.blocker()
  if (blocked) return { ok: false, error: blocked }
  const current = d.current()
  const release = await d.latest()
  if (!release) return { ok: false, error: 'could not reach GitHub to check for updates' }
  const version = release.tag_name.replace(/^v/, '')
  if (compareVersions(release.tag_name, current) <= 0) return { ok: true, state: 'latest', version: current }
  const dmg = pickDmgAsset(release)
  if (!dmg) return { ok: false, error: `v${version} has no macOS download` }
  const done = await new Promise<Extract<DownloadEvent, { type: 'done' }>['payload']>(resolve =>
    d.download(dmg.url, dmg.name, e => { if (e.type === 'done') resolve(e.payload) }))
  if (!done.staged) return { ok: false, error: done.error || done.manual || 'the update could not be prepared' }
  const staged = done.staged
  d.later(() => d.install(staged))
  return { ok: true, state: 'installing', version, from: current }
}
