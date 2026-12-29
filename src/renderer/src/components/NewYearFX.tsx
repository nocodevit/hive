import { useCallback, useEffect, useRef, useState } from 'react'
import { newYearOf, type NewYearPalette } from '../palette'
import { reducedMotion, useHolidayRest } from './holiday-rest'
import { glassCss, Lights, useFootCanvas, FOOT_W as W, FOOT_H as H } from './holiday-glass'

/**
 * 🎆 The New Year skin, in rose gold or ice blue and gold: light behind glass, dark or frosted white, the
 * coming year in light points at the foot of the sidebar, a countdown in the
 * title bar, a small, faint firework now and then (chat text stays readable),
 * and at midnight (or the first time Hive is looked at in the new year) a full
 * show with a greeting, once.
 */
interface Look { light: boolean; a: string; b: string; cream: string; spark: string; glowA: string; glowB: string; far: string; line: string; ground: string; card: string; composer: string; muted: string; base: string; veil: string; ink: string; dust: string; core: string; /** The skin's gold, when it must stay apart from its other color. */ year?: string }
const NIGHT = { light: false, veil: '8,6,9', ink: '#fff', dust: '255,238,220', core: '255,250,235' }
const DAY = { light: true, veil: '255,255,255', card: '#ffffff', composer: '#ffffff' }
const LOOKS: Record<NewYearPalette, { dark: Look; light: Look }> = {
  // Owner's rule: pink and gold, never a color mixed from them. Surfaces, glows and buttons are one or the other; a gradient between them passes through near-white, so no orange shows.
  'new-year': {
    dark: { ...NIGHT, a: '255,138,190', b: '255,138,190', cream: '255,222,125', spark: '255,214,234', year: '255,222,125', glowA: '236,64,150', glowB: '236,64,150', far: '236,64,150', dust: '255,236,180', core: '255,252,240', line: '255,236,246', ground: '#120c11', card: '#150e13', composer: '#130c11', muted: '#bfaab6', base: '#090508' },
    light: { ...DAY, a: '214,58,130', b: '214,58,130', cream: '250,190,40', spark: '236,120,176', year: '250,190,40', glowA: '255,150,200', glowB: '255,150,200', far: '255,150,200', line: '96,34,66', ground: '#fffcfe', muted: '#7c6070', base: '#fdf0f6', ink: '#43203a', dust: '255,206,70', core: '255,206,70' }
  },
  // Ice Gold keeps its mixed blue and warm gold light: the owner's choice, not an oversight.
  'new-year-blue': {
    dark: { ...NIGHT, a: '158,214,255', b: '255,213,142', cream: '255,240,212', spark: '176,190,255', glowA: '70,160,255', glowB: '255,186,84', far: '90,120,255', line: '232,244,255', ground: '#0a1018', card: '#0c121b', composer: '#0b1119', muted: '#aabccd', base: '#04080e' },
    light: { ...DAY, a: '46,130,206', b: '204,146,44', cream: '96,168,226', spark: '104,120,220', glowA: '142,206,255', glowB: '255,214,136', far: '170,190,255', line: '28,64,104', ground: '#fbfdff', muted: '#58708a', base: '#ecf4fb', ink: '#1c3a58', dust: '196,150,64', core: '46,130,206' }
  }
}
const lookOf = (skin: NewYearPalette, light: boolean) => LOOKS[skin][light ? 'light' : 'dark']

/** One repeating tile of gold dust: [x%, y%, radius px, opacity]. */
const dust = (l: Look) => [[8, 18, 0.9, 0.7], [31, 44, 0.6, 0.45], [52, 12, 1, 0.65], [74, 66, 0.7, 0.5], [90, 30, 0.9, 0.6], [20, 82, 0.8, 0.5], [62, 88, 0.6, 0.45], [43, 70, 0.5, 0.4]]
  .map(([x, y, r, a]) => `radial-gradient(circle at ${x}% ${y}%, rgba(${l.dust},${a}) ${r}px, transparent ${r + 0.5}px)`).join(',')

/** The middle of a pink-to-gold gradient. */
const PALE = '#fff8f4'
const css = (skin: NewYearPalette, l: Look) => glassCss({
  ...l, skin,
  body: l.year ? `radial-gradient(560px 460px at -8% 34%, rgba(${l.glowA},.34), transparent 72%),
  radial-gradient(620px 560px at 106% 62%, rgba(${l.glowB},.36), transparent 72%),
  ${l.base}` : `radial-gradient(640px 300px at 28% -6%, rgba(${l.glowA},.62), transparent 72%),
  radial-gradient(680px 320px at 76% -10%, rgba(${l.glowB},.54), transparent 72%),
  radial-gradient(420px 420px at -4% 36%, rgba(${l.glowB},.28), transparent 72%),
  radial-gradient(460px 420px at 6% 104%, rgba(${l.glowA},.36), transparent 72%),
  radial-gradient(520px 520px at 104% 78%, rgba(${l.far},.36), transparent 72%),
  ${l.base}`
}) + (l.year ? `
[data-palette='${skin}'] .hive-composer { background: linear-gradient(${l.composer}, ${l.composer}) padding-box, conic-gradient(from var(--hg-turn), rgb(${l.a}), ${PALE} 25%, rgb(${l.year}) 50%, ${PALE} 75%, rgb(${l.a})) border-box !important }
.hg-led i { background: radial-gradient(circle, ${l.light ? 'rgb(var(--c))' : '#fff'} 0, rgb(var(--c)) 1.8px, transparent 2.8px) calc(var(--k) * 32px) 50% / 96px 24px repeat-x; animation-name: nfx-led }
@keyframes nfx-led { 0%, 100% { opacity: 1 } 50% { opacity: .75 } }` : '') + `
[data-palette='${skin}'] { --ny-a: ${l.a}; --ny-b: ${l.b}; --ny-cream: ${l.cream}; --ny-spark: ${l.spark}; --ny-face: ${l.year ? `linear-gradient(135deg, rgb(${l.a}) 22%, ${PALE} 52%, rgb(${l.year}) 82%)` : `linear-gradient(135deg, rgb(${l.cream}), rgb(${l.a}) 50%, rgb(${l.b}))`} }
.nfx-dust { position: fixed; inset: 0; z-index: -1; pointer-events: none; background-image: ${dust(l)}; background-size: 340px 340px }
.nfx-sky { position: fixed; inset: 0; z-index: 9990; width: 100%; height: 100%; pointer-events: none }
.nfx-hello { position: fixed; inset: 0; z-index: 9991; pointer-events: none; display: grid; place-content: center; text-align: center; gap: 6px;
  background: radial-gradient(closest-side, rgba(${l.veil},.96), rgba(${l.veil},.88) 45%, transparent); animation: nfx-hello 7s ease-in-out forwards }
.nfx-hello strong { font-size: 128px; line-height: 1; font-weight: 300; letter-spacing: .06em; margin-right: -.06em; font-variant-numeric: tabular-nums; background: ${l.year ? `linear-gradient(100deg, rgb(${l.a}) 20%, ${PALE} 50%, rgb(${l.year}) 80%)` : `linear-gradient(100deg, rgb(${l.cream}), rgb(${l.a}) 45%, rgb(${l.b}))`}; -webkit-background-clip: text; color: transparent; filter: drop-shadow(0 0 30px rgba(${l.year ?? l.a},.45)) }
.nfx-hello span { font-size: 17px; font-weight: 500; letter-spacing: .08em; color: ${l.ink} }
@keyframes nfx-hello { 0% { opacity: 0; transform: scale(.94) } 10%, 82% { opacity: 1; transform: none } 100% { opacity: 0 } }
@media (prefers-reduced-motion: reduce) { .nfx-hello { animation-name: nfx-fade } }
@keyframes nfx-fade { 0%, 100% { opacity: 0 } 10%, 82% { opacity: 1 } }
`

/** Draws `count` fireworks over `ms`, then calls `done`; nothing runs between shows. */
function fireworks(canvas: HTMLCanvasElement, l: Look, count: number, ms: number, done: () => void): () => void {
  const HUES = l.year ? [l.year, l.a] : [l.cream, l.a, l.b, l.spark, l.b]
  const ctx = canvas.getContext('2d')!
  const dpr = window.devicePixelRatio || 1, W = window.innerWidth, H = window.innerHeight
  canvas.width = W * dpr
  canvas.height = H * dpr
  ctx.scale(dpr, dpr)
  ctx.lineCap = 'round'
  const shells = Array.from({ length: count }, (_, i) => {
    const hue = l.year ? HUES[i % 2] : HUES[Math.floor(Math.random() * HUES.length)], size = 110 + Math.random() * 80
    return {
      at: (ms * i) / count, x: W * (0.15 + Math.random() * 0.7), y: H * (0.14 + Math.random() * 0.26),
      sparks: Array.from({ length: 110 }, (_, k) => ({ a: (k / 110) * Math.PI * 2 + Math.random() * 0.1, r: size * (k % 3 ? 0.62 + Math.random() * 0.42 : 0.25 + Math.random() * 0.3), hue: l.year || k % 3 ? hue : HUES[0] }))
    }
  })
  const RISE = 650, BURST = 1500, t0 = performance.now()
  let frame = 0
  const draw = (now: number) => {
    const t = now - t0
    ctx.clearRect(0, 0, W, H)
    ctx.globalCompositeOperation = l.light ? 'source-over' : 'lighter'
    for (const s of shells) {
      const age = t - s.at
      if (age < 0 || age > RISE + BURST) continue
      if (age < RISE) {
        const p = 1 - (1 - age / RISE) ** 2, y = H + (s.y - H) * p
        const g = ctx.createLinearGradient(0, y, 0, y + 46)
        g.addColorStop(0, `rgba(${l.cream},.9)`)
        g.addColorStop(1, `rgba(${l.cream},0)`)
        ctx.strokeStyle = g
        ctx.lineWidth = 1.4
        ctx.beginPath(); ctx.moveTo(s.x, y); ctx.lineTo(s.x, y + 46); ctx.stroke()
        continue
      }
      const p = (age - RISE) / BURST
      const out = (q: number) => 1 - (1 - Math.max(0, q)) ** 3
      const alpha = p < 0.55 ? 1 : 1 - (p - 0.55) / 0.45
      if (p < 0.16) {
        const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 80)
        g.addColorStop(0, `rgba(${l.core},${(l.light ? 0.25 : 0.7) * (1 - p / 0.16)})`)
        g.addColorStop(1, `rgba(${l.core},0)`)
        ctx.fillStyle = g
        ctx.fillRect(s.x - 80, s.y - 80, 160, 160)
      }
      for (const k of s.sparks) {
        const at = (q: number) => [s.x + Math.cos(k.a) * k.r * out(q), s.y + Math.sin(k.a) * k.r * out(q) + 60 * q * q] as const
        const [x, y] = at(p), [bx, by] = at(p - 0.17)
        const g = ctx.createLinearGradient(bx, by, x, y)
        g.addColorStop(0, `rgba(${k.hue},0)`)
        g.addColorStop(1, `rgba(${k.hue},${alpha})`)
        ctx.strokeStyle = g
        ctx.lineWidth = 1.5
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(x, y); ctx.stroke()
        ctx.fillStyle = `rgba(${l.light ? k.hue : l.core},${alpha})`
        ctx.beginPath(); ctx.arc(x, y, 1.1, 0, 7); ctx.fill()
      }
    }
    if (t < ms + RISE + BURST) frame = requestAnimationFrame(draw)
    else done()
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}

export const GoldLights = ({ skin, light }: { skin: NewYearPalette; light: boolean }) => { const l = lookOf(skin, light); return <Lights id="gold-lights" colors={l.year ? [l.year, l.a, l.year, l.a].slice(0, 3) : [l.a, l.b, l.cream]} /> }

type Point = { x: number; y: number; z: number; c: 'a' | 'b' | 'left' | 'cream'; big: boolean; p: number }

/** The year as a cloud of light points: its digits, sampled on a grid, three layers deep. */
function yearPoints(year: number): Point[] {
  const c = document.createElement('canvas')
  c.width = 200; c.height = 80
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) return []
  g.font = '700 74px "Inter Tight", -apple-system, sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(String(year), 100, 42, 184)
  const ink = g.getImageData(0, 0, 200, 80).data
  const out: Point[] = []
  for (let y = 2; y < 80; y += 3) for (let x = 2; x < 200; x += 3) {
    if (ink[(y * 200 + x) * 4 + 3] < 130) continue
    const i = out.length
    out.push({ x: x - 100, y: y - 40, z: ((i * 7) % 3 - 1) * 4, c: x < 70 ? 'a' : x < 130 ? (x < 100 ? 'left' : 'cream') : 'b', big: i % 17 === 0, p: i * 1.7 })
  }
  return out
}

function drawYear(g: CanvasRenderingContext2D, now: number, points: Point[], l: Look) {
  const turn = Math.sin(now / 3800) * 0.42, cos = Math.cos(turn), sin = Math.sin(turn), FLOOR = 148, MID = 84
  const of = (c: Point['c']) => (l.year ? (c === 'a' || c === 'left' ? l.a : l.year) : l[c === 'left' ? 'cream' : c])
  g.clearRect(0, 0, W, H)
  g.globalCompositeOperation = 'lighter'
  g.lineWidth = 0.6
  for (const [r, a] of [[84, 0.34], [102, 0.16]]) { g.strokeStyle = `rgba(${of('a')},${a})`; g.beginPath(); g.ellipse(W / 2, FLOOR, r, r * 0.17, 0, 0, 7); g.stroke() }
  // Two lights run round the floor ring.
  for (const [k, c] of [[0, of('b')], [Math.PI, of('cream')]] as const) {
    const a = now / 2600 + k, x = W / 2 + Math.cos(a) * 84, y = FLOOR + Math.sin(a) * 84 * 0.17
    g.fillStyle = `rgba(${c},.25)`; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill()
    g.fillStyle = `rgb(${c})`; g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill()
  }
  for (const q of points) {
    const depth = q.x * sin + q.z * cos, near = Math.max(0, Math.min(1, (depth + 60) / 120)), s = 1 + depth / 480
    const x = W / 2 + (q.x * cos - q.z * sin) * s, y = MID + q.y * s
    const lit = q.big ? 0.55 + 0.45 * Math.sin(now / 600 + q.p) : 0.82
    if (q.big && !l.year) { g.fillStyle = `rgba(${of(q.c)},${0.2 * lit})`; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill() }
    g.fillStyle = `rgba(${of(q.c)},${l.year ? 0.9 + near * 0.1 : (l.light ? 0.85 + near * 0.15 : 0.55 + near * 0.45) * lit})`
    g.beginPath(); g.arc(x, y, (q.big ? 1.5 : l.light ? 1.15 : 0.95) * (0.75 + near * 0.45), 0, 7); g.fill()
    // Its reflection on the floor.
    g.fillStyle = `rgba(${of(q.c)},${0.09 * lit})`
    g.beginPath(); g.arc(x, FLOOR + (FLOOR - y) * 0.2 - 4, 0.9, 0, 7); g.fill()
  }
}

export function NewYearFX({ skin, light }: { skin: NewYearPalette; light: boolean }) {
  const l = lookOf(skin, light)
  useHolidayRest()
  const sky = useRef<HTMLDivElement>(null), foot = useRef<HTMLCanvasElement>(null), points = useRef<Point[] | null>(null)
  useFootCanvas(foot, useCallback((g, now) => drawYear(g, now, points.current ??= yearPoints(newYearOf()), l), [l]))
  const [hello, setHello] = useState<number | null>(null)
  useEffect(() => {
    let stop: (() => void) | null = null
    const show = (count: number, ms: number, faint = false) => {
      if (stop || !sky.current || reducedMotion()) return
      const c = document.createElement('canvas')
      c.className = 'nfx-sky'
      if (faint) c.style.opacity = '.4'
      sky.current.append(c)
      const end = fireworks(c, l, count, ms, () => { c.remove(); stop = null })
      stop = () => { end(); c.remove() }
    }
    let helloTimer = 0
    const greet = () => {
      const now = new Date(), key = `hive:new-year-greeted-${newYearOf(now)}`
      if (now.getMonth() !== 0 || document.hidden || localStorage.getItem(key)) return
      localStorage.setItem(key, '1')
      stop?.()
      stop = null
      setHello(newYearOf(now))
      helloTimer = window.setTimeout(() => setHello(null), 7000)
      show(16, 6500)
    }
    greet()
    const tick = setInterval(greet, 1000)
    let next = 0
    const nowAndThen = () => { next = window.setTimeout(() => { if (document.hasFocus()) show(2, 700, true); nowAndThen() }, 180_000 + Math.random() * 240_000) }
    nowAndThen()
    ;(window as any).__hiveFireworks = () => show(5, 1600)
    return () => { clearInterval(tick); clearTimeout(next); clearTimeout(helloTimer); stop?.(); delete (window as any).__hiveFireworks }
  }, [l])
  return (
    <div data-testid="new-year-fx">
      <style>{css(skin, l)}</style>
      <div className="nfx-dust" aria-hidden />
      <canvas ref={foot} className="hg-foot" aria-hidden />
      <div ref={sky} aria-hidden />
      {hello !== null && <div className="nfx-hello" role="status"><strong>{hello}</strong><span>新年快乐 · Happy New Year</span></div>}
    </div>
  )
}

/** "2027 in 1d 4h", "2027 in 09:59" in the last hour, then "2027". */
export function newYearText(now = new Date()): string {
  const year = newYearOf(now)
  const s = Math.ceil((new Date(year, 0, 1).getTime() - now.getTime()) / 1000)
  if (s <= 0) return `${year}`
  const two = (n: number) => String(n).padStart(2, '0')
  if (s < 3600) return `${year} in ${two(Math.floor(s / 60))}:${two(s % 60)}`
  const m = Math.ceil(s / 60), h = Math.floor(m / 60)
  return `${year} in ${h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${m % 60}m`}`
}

export function NewYearBadge() {
  const [text, setText] = useState(newYearText)
  useEffect(() => {
    const t = setInterval(() => setText(newYearText()), 1000)
    return () => clearInterval(t)
  }, [])
  return <>{text}</>
}
