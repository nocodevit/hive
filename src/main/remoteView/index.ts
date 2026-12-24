import { createServer, type Server } from 'http'
import { join } from 'path'
import { createPairing, createViewHandler, readViewSettings, writeViewSettings, type ViewSource } from './server'
import { SERVE_ERROR_TEXT, serveOff, serveOn } from './serve'
import html from './web/index.html?raw'
import js from './web/app.js?raw'
import css from './web/app.css?raw'
import manifest from './web/manifest.webmanifest?raw'
import hex from './web/hex.svg?raw'
import icon from './web/icon.png?inline'
import { searchScript } from '../../shared/sidebar-search'
import { handoffScript } from '../../shared/handoff-goals'

export const REMOTE_VIEW_PORT = Number(process.env.HIVE_REMOTE_VIEW_PORT) || 17741

const FILES = {
  '/': { type: 'text/html; charset=utf-8', body: html },
  '/app.js': { type: 'text/javascript; charset=utf-8', body: js },
  '/search.js': { type: 'text/javascript; charset=utf-8', body: searchScript() },
  '/handoff.js': { type: 'text/javascript; charset=utf-8', body: handoffScript() },
  '/app.css': { type: 'text/css; charset=utf-8', body: css },
  '/hex.svg': { type: 'image/svg+xml', body: hex },
  '/manifest.webmanifest': { type: 'application/manifest+json', body: manifest },
  '/icon.png': { type: 'image/png', body: Buffer.from(icon.slice(icon.indexOf(',') + 1), 'base64') }
}

export interface RemoteViewState {
  enabled: boolean
  replies: boolean
  url: string
  error: string
  devices: { id: string; name: string; via?: string; pairedAt: number; lastSeen: number }[]
}

export function createRemoteView(deps: { dataDir: string; source: ViewSource; onChange(): void; /** Off in tests: no real `tailscale serve`. */ tailscale: boolean; machine?: string }) {
  const file = join(deps.dataDir, 'remote-view.json')
  const pairing = createPairing(file)
  const local = `127.0.0.1:${REMOTE_VIEW_PORT}`
  let server: Server | null = null
  let host = ''
  let error = ''

  const state = (): RemoteViewState => {
    const s = readViewSettings(file)
    const url = !server ? '' : deps.tailscale ? (host ? `https://${host}` : '') : `http://${local}`
    return { enabled: s.enabled, replies: s.replies, url, error, devices: s.devices.map(({ id, name, via, pairedAt, lastSeen }) => ({ id, name, via, pairedAt, lastSeen })) }
  }
  const handler = createViewHandler({
    hosts: () => (deps.tailscale ? (host ? [host] : []) : [local]),
    replies: () => readViewSettings(file).replies,
    pairing, source: deps.source, files: FILES, onPaired: () => deps.onChange(), machine: deps.machine
  })

  async function up(): Promise<void> {
    error = ''
    if (!server) {
      const s = createServer((req, res) => { void handler(req, res) })
      const ok = await new Promise<boolean>(r => { s.once('error', () => r(false)); s.listen(REMOTE_VIEW_PORT, '127.0.0.1', () => r(true)) })
      if (!ok) { error = `Port ${REMOTE_VIEW_PORT} is already in use.`; return }
      server = s
    }
    if (!deps.tailscale) return
    const r = await serveOn(REMOTE_VIEW_PORT)
    // A failed re-check keeps the address that worked: a hiccup must not lock paired devices out.
    if ('error' in r) error = SERVE_ERROR_TEXT[r.error]; else host = r.host
  }
  async function down(): Promise<void> {
    pairing.cancel()
    server?.closeAllConnections()
    server?.close()
    server = null
    host = ''
    error = ''
    if (deps.tailscale) await serveOff(REMOTE_VIEW_PORT)
  }
  // On/off clicks and the retry timer never overlap.
  let queue: Promise<unknown> = Promise.resolve()
  const run = (f: () => Promise<void>) => (queue = queue.then(f, f).then(deps.onChange, deps.onChange))

  return {
    state,
    start: () => { if (readViewSettings(file).enabled) void run(up) },
    // Also picks up a renamed machine: the address follows the new name.
    retry: () => { if (readViewSettings(file).enabled && (!server || deps.tailscale)) void run(up) },
    async setEnabled(on: boolean) {
      writeViewSettings(file, { ...readViewSettings(file), enabled: on })
      await run(on ? up : down)
      return state()
    },
    setReplies(on: boolean) { writeViewSettings(file, { ...readViewSettings(file), replies: on }); deps.onChange(); return state() },
    newCode: () => pairing.newCode(),
    revoke(id: string) { pairing.revoke(id); deps.onChange(); return state() },
    rename(id: string, name: string) { pairing.rename(id, name); deps.onChange(); return state() }
  }
}
