// `tailscale serve`: HTTPS inside the owner's tailnet → the local page. Never funnel (public).
import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { TAILSCALE_PATHS } from '../remote'

export type ServeError = 'tailscale_missing' | 'not_connected' | 'no_https' | 'port_taken' | 'serve_failed'
export const SERVE_ERROR_TEXT: Record<ServeError, string> = {
  tailscale_missing: 'Tailscale is not installed on this Mac.',
  not_connected: 'Tailscale is not connected. Open it and connect.',
  no_https: 'HTTPS is off. In the Tailscale admin page › DNS, turn on HTTPS Certificates.',
  port_taken: 'Tailscale already serves something else at this address. Turn that off first.',
  serve_failed: 'Tailscale could not start serving the page.'
}
export type Run = (args: string[]) => Promise<{ ok: boolean; out: string }>

export const tailscaleRun: Run = args => new Promise(resolve => {
  const bin = TAILSCALE_PATHS.find(p => existsSync(p))
  if (!bin) return resolve({ ok: false, out: 'missing' })
  execFile(bin, args, { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }, (err, out, stderr) => resolve({ ok: !err, out: err ? `${out}${stderr}` : out }))
})

const parse = (s: string): any => { try { return JSON.parse(s) } catch { return null } }

/** What serves the root of `host`:443 now; undefined when nothing does. */
export function rootProxy(config: any, host: string): string | undefined {
  const root = config?.Web?.[`${host}:443`]?.Handlers?.['/']
  return root ? String(root.Proxy ?? 'other') : undefined
}

/** Port 443 serves nothing but this page, under any name. `cfg` is tailscale's untyped JSON. */
function onlyOurs(cfg: any, target: string): boolean {
  const tcp = cfg?.TCP?.['443']
  if (!tcp || tcp.HTTPS !== true || tcp.TCPForward) return false
  const web = Object.entries(cfg?.Web ?? {}).filter(([k]) => k.endsWith(':443'))
  return web.length > 0 && web.every(([, v]: [string, any]) => {
    const h = Object.keys(v?.Handlers ?? {})
    return h.length === 1 && h[0] === '/' && v.Handlers['/'].Proxy === target
  })
}

export async function serveOn(port: number, run: Run = tailscaleRun): Promise<{ ok: true; host: string } | { ok: false; error: ServeError }> {
  const st = await run(['status', '--json'])
  if (st.out === 'missing') return { ok: false, error: 'tailscale_missing' }
  const j = parse(st.out)
  if (j?.BackendState !== 'Running') return { ok: false, error: 'not_connected' }
  const host = String(j?.Self?.DNSName || '').replace(/\.$/, '').toLowerCase()
  if (!host || !Array.isArray(j.CertDomains) || !j.CertDomains.includes(host)) return { ok: false, error: 'no_https' }
  const target = `http://127.0.0.1:${port}`
  const cfgRun = await run(['serve', 'status', '--json'])
  const cfg = parse(cfgRun.out)
  if (!cfgRun.ok || !cfg) return { ok: false, error: 'serve_failed' }
  const cur = rootProxy(cfg, host)
  if (cur === target) return { ok: true, host }
  if (cur) return { ok: false, error: 'port_taken' }
  if (cfg.TCP?.['443']) {
    // The machine was renamed: our own entry is still under the old name. Move it.
    if (!onlyOurs(cfg, target)) return { ok: false, error: 'port_taken' }
    await run(['serve', '--https=443', 'off'])
  }
  const r = await run(['serve', '--bg', '--https=443', target])
  return r.ok ? { ok: true, host } : { ok: false, error: 'serve_failed' }
}

/** Removes only the entry that points at this page. */
export async function serveOff(port: number, run: Run = tailscaleRun): Promise<void> {
  const st = parse((await run(['status', '--json'])).out)
  const host = String(st?.Self?.DNSName || '').replace(/\.$/, '').toLowerCase()
  const cfg = parse((await run(['serve', 'status', '--json'])).out)
  if (rootProxy(cfg, host) === `http://127.0.0.1:${port}`) await run(['serve', '--https=443', 'off'])
}
