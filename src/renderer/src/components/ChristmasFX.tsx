import { useEffect, useRef } from 'react'
import { reducedMotion, useHolidayRest } from './holiday-rest'

/**
 * 🎄 The Christmas skin: an emerald and rose aurora behind dark glass, fine
 * snow, a tree of light points turning slowly at the foot of the sidebar, and
 * a beam running round the message box. Every few minutes nine lights, the
 * first one rose, dash across the top. Everything rests while Hive is not in use.
 */
const EMERALD = '46,230,166', ROSE = '255,126,176', ICE = '150,205,255'

/** One repeating tile of snow: [x%, y%, radius px, opacity]. */
const tile = (flakes: number[][]) => flakes.map(([x, y, r, a]) => `radial-gradient(circle at ${x}% ${y}%, rgba(235,246,255,${a}) ${r}px, transparent ${r + 0.5}px)`).join(',')
const FAR = tile([[12, 8, 0.6, 0.45], [38, 22, 0.5, 0.35], [71, 13, 0.6, 0.45], [90, 41, 0.5, 0.35], [22, 55, 0.6, 0.4], [55, 63, 0.5, 0.35], [81, 78, 0.6, 0.45], [35, 90, 0.5, 0.35]])
const NEAR = tile([[18, 14, 1, 0.6], [63, 31, 0.9, 0.5], [88, 62, 1.1, 0.6], [34, 71, 0.9, 0.5], [70, 92, 1, 0.55]])

/** A card's ground. The chat sits 52px down its card and paints the same light, so the two meet without a seam. */
const aurora = (y: number) => `radial-gradient(75% 360px at 10% ${y}px, rgba(${EMERALD},.24), transparent 78%), radial-gradient(75% 360px at 94% ${y}px, rgba(${ROSE},.21), transparent 78%), #0a1012`

const CSS = `
@property --xfx-turn { syntax: '<angle>'; inherits: false; initial-value: 0deg }
[data-palette='christmas'] body { background:
  radial-gradient(620px 300px at 30% -6%, rgba(${EMERALD},.62), transparent 72%),
  radial-gradient(680px 320px at 74% -10%, rgba(${ROSE},.58), transparent 72%),
  radial-gradient(420px 420px at -4% 34%, rgba(${ROSE},.34), transparent 72%),
  radial-gradient(460px 420px at 6% 104%, rgba(${EMERALD},.36), transparent 72%),
  radial-gradient(520px 520px at 104% 78%, rgba(86,120,255,.40), transparent 72%),
  #05080a fixed }
[data-palette='christmas'] .hive-bar, [data-palette='christmas'] .hive-sidebar {
  --bg-secondary: #0a1012; --bg-hover: rgba(235,250,245,.09); --bg-active: rgba(235,250,245,.15); --accent-subtle: rgba(${EMERALD},.15);
  --border-default: rgba(235,250,245,.15); --text-muted: #a9bcb6 }
[data-palette='christmas'] .hive-card { border: 1px solid rgba(235,250,245,.13); background: ${aurora(0)};
  box-shadow: inset 0 1px 0 rgba(255,255,255,.10), 0 18px 50px rgba(0,0,0,.45) }
[data-palette='christmas'] .hive-card.fixed { background: #0b1214 }
[data-palette='christmas'] .hive-chat-root { background: ${aurora(-52)} !important }
[data-palette='christmas'] .hive-card.fixed .hive-chat-root { background: #0b1214 !important }
[data-palette='christmas'] .hive-user-msg { background: rgba(${ROSE},.13) !important; box-shadow: inset 0 0 0 1px rgba(${ROSE},.36) }
[data-palette='christmas'] .hive-composer { border: 1px solid transparent; animation: xfx-beam 9s linear infinite; background:
  linear-gradient(#0a1113, #0a1113) padding-box,
  conic-gradient(from var(--xfx-turn), rgba(${EMERALD},.28), rgb(${EMERALD}) 12%, rgba(${EMERALD},.28) 26%, rgba(${ROSE},.28) 50%, rgb(${ROSE}) 62%, rgba(${ROSE},.28) 76%, rgba(${EMERALD},.28)) border-box !important;
  box-shadow: -10px 10px 40px -24px rgba(${EMERALD},.6), 10px -10px 40px -24px rgba(${ROSE},.6) }
[data-palette='christmas'] .hive-composer:focus-within { box-shadow: -12px 12px 48px -22px rgba(${EMERALD},.8), 12px -12px 48px -22px rgba(${ROSE},.8) }
[data-palette='christmas'] .hive-sidebar-foot { border-color: rgba(235,250,245,.10) }
@keyframes xfx-beam { to { --xfx-turn: 360deg } }
.xfx { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none }
.xfx i { position: absolute; left: 0; right: 0; top: calc(-1 * var(--s)); bottom: 0; background-image: var(--f); background-size: var(--s) var(--s); animation: xfx-fall var(--t) linear infinite; will-change: transform }
@keyframes xfx-fall { to { transform: translateY(var(--s)) } }
.xfx-tree { position: fixed; bottom: 58px; width: 220px; height: 178px; z-index: -1; pointer-events: none }
@media (min-height: 700px) { [data-palette='christmas'] .hive-sidebar-list { margin-bottom: 182px } }
@media (max-height: 699px) { .xfx-tree { display: none } }
.xfx-dash { position: fixed; left: 0; top: 0; z-index: 9990; pointer-events: none; will-change: transform }
.xfx-led { position: relative; flex: 1 1 0; min-width: 0; height: 100%; overflow: hidden; pointer-events: none; -webkit-mask-image: linear-gradient(90deg, transparent, #000 48px, #000 calc(100% - 48px), transparent) }
.xfx-led::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: rgba(235,250,245,.16) }
.xfx-led i { position: absolute; inset: 0; background: radial-gradient(circle, #fff 0, rgb(var(--c)) 1.6px, rgba(var(--c),.34) 2.6px, transparent 9px) calc(var(--k) * 32px) 50% / 96px 24px repeat-x; animation: xfx-led 3.6s ease-in-out calc(var(--k) * 1.2s - 3.6s) infinite }
@keyframes xfx-led { 0%, 100% { opacity: 1 } 50% { opacity: .22 } }
.holiday-rest .xfx i, .holiday-rest .xfx-led i, .holiday-rest .hive-composer { animation-play-state: paused }
@media (prefers-reduced-motion: reduce) { .xfx i, .xfx-led i, [data-palette='christmas'] .hive-composer { animation: none } }
`

/** A row of tiny lights on a hairline, in the empty middle of the title bar. */
export const FairyLights = () => (
  <div className="xfx-led" aria-hidden data-testid="fairy-lights">
    {[EMERALD, ROSE, ICE].map((c, k) => <i key={k} style={{ '--c': c, '--k': k } as React.CSSProperties} />)}
  </div>
)

const W = 220, H = 178, TOP = 24, BASE = 150, TURNS = 8
const POINTS = Array.from({ length: 300 }, (_, i) => {
  const t = Math.sqrt((i + 1) / 300)
  return { a: t * TURNS * Math.PI * 2, r: 4 + t * 66, y: TOP + 8 + t * (BASE - TOP - 8), c: i % 9 === 0 ? ROSE : i % 13 === 0 ? ICE : EMERALD, big: i % 9 === 0 || i % 13 === 0, p: i * 1.7 }
})

function drawTree(g: CanvasRenderingContext2D, now: number) {
  const turn = now / 5200
  g.clearRect(0, 0, W, H)
  g.globalCompositeOperation = 'lighter'
  g.lineWidth = 0.6
  for (const [r, a] of [[78, 0.3], [94, 0.14]]) { g.strokeStyle = `rgba(${EMERALD},${a})`; g.beginPath(); g.ellipse(W / 2, BASE + 4, r, r * 0.2, 0, 0, 7); g.stroke() }
  let last: number[] | null = null
  for (const q of POINTS) {
    const z = Math.sin(q.a + turn), x = W / 2 + Math.cos(q.a + turn) * q.r, y = q.y + z * q.r * 0.2, near = (z + 1) / 2
    if (last) { g.strokeStyle = `rgba(${EMERALD},${0.07 + near * 0.26})`; g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(x, y); g.stroke() }
    last = [x, y]
    const lit = q.big ? 0.55 + 0.45 * Math.sin(now / 600 + q.p) : 1
    if (q.big) { g.fillStyle = `rgba(${q.c},${(0.08 + near * 0.16) * lit})`; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill() }
    g.fillStyle = `rgba(${q.c},${(0.22 + near * 0.78) * (0.4 + 0.6 * lit)})`
    g.beginPath(); g.arc(x, y, (q.big ? 1.5 : 0.75) * (0.7 + near * 0.5), 0, 7); g.fill()
  }
  const glow = g.createRadialGradient(W / 2, TOP, 0, W / 2, TOP, 22)
  glow.addColorStop(0, `rgba(${ROSE},.6)`); glow.addColorStop(1, `rgba(${ROSE},0)`)
  g.fillStyle = glow; g.fillRect(W / 2 - 22, TOP - 22, 44, 44)
  g.fillStyle = '#fff'
  g.beginPath()
  for (let i = 0; i < 8; i++) { const r = i % 2 ? 1.3 : i % 4 ? 6 : 10, a = i * Math.PI / 4 - Math.PI / 2; g.lineTo(W / 2 + Math.cos(a) * r, TOP + Math.sin(a) * r) }
  g.fill()
}

export function ChristmasFX() {
  useHolidayRest()
  const layer = useRef<HTMLDivElement>(null), tree = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = tree.current!, g = c.getContext('2d')
    if (!g) return
    const k = Math.max(2, window.devicePixelRatio || 1)
    c.width = W * k; c.height = H * k; g.scale(k, k)
    const draw = () => {
      const bar = document.querySelector<HTMLElement>('.hive-sidebar')
      c.style.left = `${((bar?.offsetWidth ?? 264) - W) / 2}px`
      drawTree(g, performance.now())
    }
    draw()
    if (reducedMotion()) return
    const timer = window.setInterval(() => { if (!document.documentElement.classList.contains('holiday-rest')) draw() }, 42)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (reducedMotion()) return
    let timer = 0
    let flight: Animation | null = null
    const fly = () => {
      if (flight || !layer.current) return
      const s = document.createElement('div')
      s.className = 'xfx-dash'
      s.dataset.testid = 'sleigh'
      const dots = [0, 1, 2, 3].flatMap(i => [[26 + i * 15, 9], [30 + i * 15, 16]])
      s.innerHTML = `<svg width="420" height="26" style="display:block;overflow:visible"><defs><linearGradient id="xfx-tail"><stop stop-color="rgb(${EMERALD})" stop-opacity=".9"/><stop offset="1" stop-color="rgb(${EMERALD})" stop-opacity="0"/></linearGradient></defs>`
        + `<rect x="94" y="12" width="320" height="1.4" fill="url(#xfx-tail)"/><path d="M12 12.500H94" stroke="rgba(255,255,255,.35)" stroke-width=".8"/>`
        + dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.700" fill="#fff"/>`).join('')
        + `<circle cx="10" cy="12.500" r="8" fill="rgba(${ROSE},.35)"/><circle cx="10" cy="12.500" r="2.800" fill="rgb(${ROSE})"/><circle cx="94" cy="12.500" r="3.200" fill="#fff"/></svg>`
      layer.current.append(s)
      const w = window.innerWidth
      flight = s.animate([{ transform: `translate(${w}px, 84px) rotate(3deg)` }, { transform: 'translate(-440px, 34px) rotate(3deg)' }], 1800)
      flight.onfinish = () => { s.remove(); flight = null }
    }
    const next = () => { timer = window.setTimeout(() => { if (document.hasFocus()) fly(); next() }, 180_000 + Math.random() * 240_000) }
    next()
    ;(window as any).__hiveSleigh = fly
    return () => { clearTimeout(timer); flight?.cancel(); delete (window as any).__hiveSleigh }
  }, [])
  const snow = (f: string, s: number, t: number) => <i style={{ '--f': f, '--s': `${s}px`, '--t': `${t}s` } as React.CSSProperties} />
  return (
    <div aria-hidden data-testid="christmas-fx">
      <style>{CSS}</style>
      <div className="xfx">{snow(FAR, 260, 30)}{snow(NEAR, 380, 24)}</div>
      <canvas ref={tree} className="xfx-tree" />
      <div ref={layer} />
    </div>
  )
}
