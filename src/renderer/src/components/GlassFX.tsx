import { useEffect, useRef } from 'react'
import '../assets/glass.css'
import { reducedMotion } from './holiday-rest'

/**
 * 💧 The light behind the Liquid Glass style (assets/glass.css): two soft glows
 * and folded lines in the palette's own colors, painted once and again only
 * when the window, the palette or light/dark changes; and the lens at the edge
 * of the sidebar that bends them. Nothing here runs while Hive sits still.
 */

const rgbOf = (token: string) => {
  const i = document.createElement('i')
  i.style.color = `var(${token}, var(--accent-muted))`
  document.documentElement.append(i)
  const rgb = getComputedStyle(i).color.match(/[\d.]+/g)?.slice(0, 3).join(',') ?? '0,0,0'
  i.remove()
  return rgb
}

/** Also the ground of the year in review and its posters (year-review/), at their own size. */
export function paint(c: HTMLCanvasElement, W = window.innerWidth, H = window.innerHeight, k = Math.min(2, window.devicePixelRatio || 1)) {
  const g = c.getContext('2d')
  if (!g) return
  c.width = W * k; c.height = H * k
  g.scale(k, k)
  g.fillStyle = `rgb(${rgbOf('--sidebar-bg')})`
  g.fillRect(0, 0, W, H)
  const glow = (x: number, y: number, r: number, rgb: string, a: number) => {
    const q = g.createRadialGradient(x, y, 0, x, y, r)
    q.addColorStop(0, `rgba(${rgb},${a})`)
    q.addColorStop(1, `rgba(${rgb},0)`)
    g.fillStyle = q
    g.fillRect(0, 0, W, H)
  }
  const a = rgbOf('--lg-glow-a'), b = rgbOf('--lg-glow-b')
  const day = document.documentElement.dataset.theme === 'light' ? 2.6 : 1   // the same light needs more color on white
  glow(W * 0.04, H * 0.1, W * 0.42, a, 0.3 * day)
  glow(W * 0.98, H * 0.95, W * 0.48, b, 0.3 * day)
  glow(W * 0.62, -H * 0.1, W * 0.38, a, 0.2 * day)
  g.strokeStyle = `rgb(${rgbOf('--accent')})`
  for (let f = 0; f < 3; f++) {
    const base = [0.24, 0.62, 0.98][f] * H, amp = [0.2, 0.17, 0.2][f] * H
    for (let n = 0; n < 34; n++) {
      const q = n / 33
      g.globalAlpha = 0.4 * Math.sin(Math.PI * q) ** 2 + 0.02
      g.lineWidth = n % 11 === 5 ? 1.5 : 1
      g.beginPath()
      for (let x = -20; x <= W + 20; x += 12) {
        const u = x / W
        const y = base + Math.sin(u * 4.6 + f * 2.1 + q * 1.3) * amp * (0.45 + q * 0.75) + Math.sin(u * 9 + f + q * 2.4) * amp * 0.16 + (q - 0.5) * 70
        x < 0 ? g.moveTo(x, y) : g.lineTo(x, y)
      }
      g.stroke()
    }
  }
}

const EDGE = 26, RADIUS = 22, INSET = 6

/** How far each point of a w × h pane shifts what lies behind it: a round bevel along the edge, as an image for feDisplacementMap. */
function lens(w: number, h: number): string | null {
  const k = 0.5, W = Math.ceil(w * k), H = Math.ceil(h * k)
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')
  if (!g || !W || !H) return null
  const im = g.createImageData(W, H), d = im.data
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i + 0.5) / k - w / 2, y = (j + 0.5) / k - h / 2, qx = Math.abs(x) - w / 2 + RADIUS, qy = Math.abs(y) - h / 2 + RADIUS
    let nx = 0, ny = 0, s: number
    if (qx > 0 && qy > 0) { const l = Math.hypot(qx, qy); s = l - RADIUS; nx = qx / l; ny = qy / l }
    else if (qx > qy) { s = qx - RADIUS; nx = 1 }
    else { s = qy - RADIUS; ny = 1 }
    const t = Math.max(0, Math.min(1, 1 + s / EDGE)), m = 1 - Math.sqrt(1 - t * t), o = (j * W + i) * 4
    d[o] = 128 - Math.sign(x) * nx * m * 127
    d[o + 1] = 128 - Math.sign(y) * ny * m * 127
    d[o + 2] = 128
    d[o + 3] = 255
  }
  g.putImageData(im, 0, 0)
  return c.toDataURL()
}

export function GlassFX({ wall }: { wall: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), filter = useRef<SVGFilterElement>(null)

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    let timer = 0
    const draw = () => paint(c)
    const later = () => { clearTimeout(timer); timer = window.setTimeout(draw, 80) }
    draw()
    const o = new MutationObserver(draw)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette', 'data-theme', 'data-style'] })
    window.addEventListener('resize', later)
    return () => { clearTimeout(timer); o.disconnect(); window.removeEventListener('resize', later) }
  }, [wall])

  useEffect(() => {
    const pane = document.querySelector<HTMLElement>('.hive-sidebar'), f = filter.current
    if (!pane || !f) return
    let timer = 0
    const bend = () => {
      const w = pane.offsetWidth - INSET, h = pane.offsetHeight, map = lens(w, h)
      if (!map) return
      const size = { x: '0', y: '0', width: String(w), height: String(h) }
      for (const el of [f, f.querySelector('feImage')!]) for (const [k, v] of Object.entries(size)) el.setAttribute(k, v)
      f.querySelector('feImage')!.setAttribute('href', map)
      pane.style.setProperty('--lg-bend', 'url(#hive-lens)')
    }
    const o = new ResizeObserver(() => { clearTimeout(timer); timer = window.setTimeout(bend, 80) })
    o.observe(pane)
    let frame = 0
    const turn = (e: PointerEvent) => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        const at = `${(290 + (e.clientX / window.innerWidth) * 50 + (e.clientY / window.innerHeight) * 20).toFixed(1)}deg`
        document.querySelectorAll<HTMLElement>('.hive-sidebar, .ov-panel').forEach(p => p.style.setProperty('--lg-turn', at))
      })
    }
    if (!reducedMotion()) window.addEventListener('pointermove', turn, { passive: true })
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); o.disconnect(); window.removeEventListener('pointermove', turn); pane.style.removeProperty('--lg-bend'); pane.style.removeProperty('--lg-turn') }
  }, [])

  return (
    <div data-testid="glass-fx" aria-hidden>
      {wall && <canvas ref={canvas} className="lg-wall" />}
      <svg width="0" height="0" className="absolute">
        <filter ref={filter} id="hive-lens" filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
          <feImage preserveAspectRatio="none" result="lens" />
          <feDisplacementMap in="SourceGraphic" in2="lens" scale={EDGE * 3.4} xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
    </div>
  )
}
