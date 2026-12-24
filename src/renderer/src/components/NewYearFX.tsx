import { useEffect, useRef, useState } from 'react'
import { newYearOf } from '../palette'
import { reducedMotion, useHolidayRest } from './holiday-rest'

/**
 * 🎆 The New Year skin: a starry midnight ground, a countdown in the title
 * bar, a small, faint firework now and then (chat text stays readable), and at midnight (or the first time Hive
 * is looked at in the new year) a full show with a greeting, once.
 */

const star = (x: number, y: number, r: number, a: number) => `radial-gradient(circle at ${x}% ${y}%, rgba(255,246,220,${a}) 0, transparent ${r}px)`
const STARS = [star(8, 18, 1.4, 0.8), star(31, 44, 1.1, 0.6), star(52, 12, 1.6, 0.8), star(74, 66, 1.2, 0.6), star(90, 30, 1.5, 0.7), star(20, 82, 1.3, 0.6), star(62, 88, 1.1, 0.5)].join(',')

const CSS = `
[data-palette='new-year'] body { background:
  radial-gradient(900px 440px at 80% -10%, rgba(232,201,131,.20), transparent 70%),
  radial-gradient(800px 520px at 0% 100%, rgba(98,112,230,.24), transparent 70%),
  linear-gradient(180deg, #0d1530, #060a18) fixed }
[data-palette='new-year'] .hive-card { background: color-mix(in srgb, var(--bg-secondary) 92%, transparent); border-color: rgba(232,201,131,.18) }
.nfx-stars { position: fixed; inset: 0; z-index: -1; pointer-events: none; background-image: ${STARS}; background-size: 340px 340px }
.nfx-sky { position: fixed; inset: 0; z-index: 9990; width: 100%; height: 100%; pointer-events: none }
.nfx-hello { position: fixed; inset: 0; z-index: 9991; pointer-events: none; display: grid; place-content: center; text-align: center; gap: 6px;
  background: radial-gradient(closest-side, rgba(6,10,24,.96), rgba(6,10,24,.88) 45%, transparent); animation: nfx-hello 7s ease-in-out forwards }
.nfx-hello strong { font-size: 104px; line-height: 1; font-weight: 800; letter-spacing: .02em; background: linear-gradient(180deg, #fff4d2, #e8c983 55%, #b98a35); -webkit-background-clip: text; color: transparent; filter: drop-shadow(0 0 28px rgba(232,201,131,.45)) }
.nfx-hello span { font-size: 22px; font-weight: 600; color: #f6f2e8 }
@keyframes nfx-hello { 0% { opacity: 0; transform: scale(.94) } 10%, 82% { opacity: 1; transform: none } 100% { opacity: 0 } }
@media (prefers-reduced-motion: reduce) { .nfx-hello { animation-name: nfx-fade } }
@keyframes nfx-fade { 0%, 100% { opacity: 0 } 10%, 82% { opacity: 1 } }
`

const HUES = ['255,214,130', '255,140,150', '140,170,255', '150,240,200', '230,160,255']

/** Draws `count` fireworks over `ms`, then calls `done`; nothing runs between shows. */
function fireworks(canvas: HTMLCanvasElement, count: number, ms: number, done: () => void): () => void {
  const ctx = canvas.getContext('2d')!
  const dpr = window.devicePixelRatio || 1, W = window.innerWidth, H = window.innerHeight
  canvas.width = W * dpr
  canvas.height = H * dpr
  ctx.scale(dpr, dpr)
  ctx.lineCap = 'round'
  const shells = Array.from({ length: count }, (_, i) => {
    const hue = HUES[Math.floor(Math.random() * HUES.length)], size = 110 + Math.random() * 80
    return {
      at: (ms * i) / count, x: W * (0.15 + Math.random() * 0.7), y: H * (0.14 + Math.random() * 0.26),
      sparks: Array.from({ length: 110 }, (_, k) => ({ a: (k / 110) * Math.PI * 2 + Math.random() * 0.1, r: size * (k % 3 ? 0.62 + Math.random() * 0.42 : 0.25 + Math.random() * 0.3), hue: k % 3 ? hue : HUES[0] }))
    }
  })
  const RISE = 650, BURST = 1500, t0 = performance.now()
  let frame = 0
  const draw = (now: number) => {
    const t = now - t0
    ctx.clearRect(0, 0, W, H)
    ctx.globalCompositeOperation = 'lighter'
    for (const s of shells) {
      const age = t - s.at
      if (age < 0 || age > RISE + BURST) continue
      if (age < RISE) {
        const p = 1 - (1 - age / RISE) ** 2, y = H + (s.y - H) * p
        const g = ctx.createLinearGradient(0, y, 0, y + 46)
        g.addColorStop(0, 'rgba(255,232,180,.9)')
        g.addColorStop(1, 'rgba(255,232,180,0)')
        ctx.strokeStyle = g
        ctx.lineWidth = 2
        ctx.beginPath(); ctx.moveTo(s.x, y); ctx.lineTo(s.x, y + 46); ctx.stroke()
        continue
      }
      const p = (age - RISE) / BURST
      const out = (q: number) => 1 - (1 - Math.max(0, q)) ** 3
      const alpha = p < 0.55 ? 1 : 1 - (p - 0.55) / 0.45
      if (p < 0.16) {
        const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 80)
        g.addColorStop(0, `rgba(255,248,225,${0.7 * (1 - p / 0.16)})`)
        g.addColorStop(1, 'rgba(255,248,225,0)')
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
        ctx.lineWidth = 2.4
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(x, y); ctx.stroke()
        ctx.fillStyle = `rgba(255,250,235,${alpha})`
        ctx.beginPath(); ctx.arc(x, y, 1.3, 0, 7); ctx.fill()
      }
    }
    if (t < ms + RISE + BURST) frame = requestAnimationFrame(draw)
    else done()
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}

export function NewYearFX() {
  useHolidayRest()
  const sky = useRef<HTMLDivElement>(null)
  const [hello, setHello] = useState<number | null>(null)
  useEffect(() => {
    let stop: (() => void) | null = null
    const show = (count: number, ms: number, faint = false) => {
      if (stop || !sky.current || reducedMotion()) return
      const c = document.createElement('canvas')
      c.className = 'nfx-sky'
      if (faint) c.style.opacity = '.4'
      sky.current.append(c)
      const end = fireworks(c, count, ms, () => { c.remove(); stop = null })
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
  }, [])
  return (
    <div data-testid="new-year-fx">
      <style>{CSS}</style>
      <div className="nfx-stars" aria-hidden />
      <div ref={sky} aria-hidden />
      {hello !== null && <div className="nfx-hello" role="status"><strong>{hello}</strong><span>新年快乐 · Happy New Year</span></div>}
    </div>
  )
}

/** "🎆 2027 in 1d 4h", "🎆 2027 in 09:59" in the last hour, then "🎆 2027". */
export function newYearText(now = new Date()): string {
  const year = newYearOf(now)
  const s = Math.ceil((new Date(year, 0, 1).getTime() - now.getTime()) / 1000)
  if (s <= 0) return `🎆 ${year}`
  const two = (n: number) => String(n).padStart(2, '0')
  if (s < 3600) return `🎆 ${year} in ${two(Math.floor(s / 60))}:${two(s % 60)}`
  const m = Math.ceil(s / 60), h = Math.floor(m / 60)
  return `🎆 ${year} in ${h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${m % 60}m`}`
}

export function NewYearBadge() {
  const [text, setText] = useState(newYearText)
  useEffect(() => {
    const t = setInterval(() => setText(newYearText()), 1000)
    return () => clearInterval(t)
  }, [])
  return <>{text}</>
}
