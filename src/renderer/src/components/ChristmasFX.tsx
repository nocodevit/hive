import { useCallback, useEffect, useRef } from 'react'
import { reducedMotion, useHolidayRest } from './holiday-rest'
import { glassCss, Lights, useFootCanvas, FOOT_W as W, FOOT_H as H } from './holiday-glass'

/**
 * 🎄 The Christmas skin: an emerald and rose aurora behind glass, ink black or frosted white, fine
 * snow, a tree of light points turning slowly at the foot of the sidebar, and
 * a beam running round the message box. Every few minutes nine lights, the
 * first one rose, dash across the top. Everything rests while Hive is not in use.
 */
interface Look { emerald: string; rose: string; ice: string; glowA: string; glowB: string; far: string; line: string; ground: string; card: string; composer: string; muted: string; base: string; snow: string; star: string }
const DARK: Look = { emerald: '46,230,166', rose: '255,126,176', ice: '150,205,255', glowA: '46,230,166', glowB: '255,126,176', far: '86,120,255', line: '235,250,245', ground: '#0a1012', card: '#0b1214', composer: '#0a1113', muted: '#a9bcb6', base: '#05080a', snow: '235,246,255', star: '#fff' }
const LIGHT: Look = { emerald: '10,160,112', rose: '226,74,136', ice: '62,136,214', glowA: '96,232,184', glowB: '255,150,194', far: '150,184,255', line: '20,70,56', ground: '#fbfefd', card: '#ffffff', composer: '#ffffff', muted: '#546b63', base: '#eaf5f1', snow: '118,160,176', star: 'rgb(226,74,136)' }

/** One repeating tile of snow: [x%, y%, radius px, opacity]. */
const tile = (flakes: number[][]) => (snow: string) => flakes.map(([x, y, r, a]) => `radial-gradient(circle at ${x}% ${y}%, rgba(${snow},${a}) ${r}px, transparent ${r + 0.5}px)`).join(',')
const FAR = tile([[12, 8, 0.6, 0.45], [38, 22, 0.5, 0.35], [71, 13, 0.6, 0.45], [90, 41, 0.5, 0.35], [22, 55, 0.6, 0.4], [55, 63, 0.5, 0.35], [81, 78, 0.6, 0.45], [35, 90, 0.5, 0.35]])
const NEAR = tile([[18, 14, 1, 0.6], [63, 31, 0.9, 0.5], [88, 62, 1.1, 0.6], [34, 71, 0.9, 0.5], [70, 92, 1, 0.55]])

const css = (l: Look) => glassCss({
  ...l, skin: 'christmas', light: l === LIGHT, a: l.emerald, b: l.rose,
  body: `radial-gradient(620px 300px at 30% -6%, rgba(${l.glowA},.62), transparent 72%),
  radial-gradient(680px 320px at 74% -10%, rgba(${l.glowB},.58), transparent 72%),
  radial-gradient(420px 420px at -4% 34%, rgba(${l.glowB},.34), transparent 72%),
  radial-gradient(460px 420px at 6% 104%, rgba(${l.glowA},.36), transparent 72%),
  radial-gradient(520px 520px at 104% 78%, rgba(${l.far},.40), transparent 72%),
  ${l.base}`
}) + `
.xfx { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none }
.xfx i { position: absolute; left: 0; right: 0; top: calc(-1 * var(--s)); bottom: 0; background-image: var(--f); background-size: var(--s) var(--s); animation: xfx-fall var(--t) linear infinite; will-change: transform }
@keyframes xfx-fall { to { transform: translateY(var(--s)) } }
.xfx-dash { position: fixed; left: 0; top: 0; z-index: 9990; pointer-events: none; will-change: transform }
.holiday-rest .xfx i { animation-play-state: paused }
@media (prefers-reduced-motion: reduce) { .xfx i { animation: none } }
`

export const FairyLights = ({ light }: { light: boolean }) => { const l = light ? LIGHT : DARK; return <Lights id="fairy-lights" colors={[l.emerald, l.rose, l.ice]} /> }

const TOP = 24, BASE = 150, TURNS = 8
const POINTS = Array.from({ length: 300 }, (_, i) => {
  const t = Math.sqrt((i + 1) / 300)
  return { a: t * TURNS * Math.PI * 2, r: 4 + t * 66, y: TOP + 8 + t * (BASE - TOP - 8), c: (i % 9 === 0 ? 'rose' : i % 13 === 0 ? 'ice' : 'emerald') as 'rose' | 'ice' | 'emerald', big: i % 9 === 0 || i % 13 === 0, p: i * 1.7 }
})

function drawTree(g: CanvasRenderingContext2D, now: number, l: Look) {
  const turn = now / 5200
  g.clearRect(0, 0, W, H)
  g.globalCompositeOperation = 'lighter'
  g.lineWidth = 0.6
  for (const [r, a] of [[78, 0.3], [94, 0.14]]) { g.strokeStyle = `rgba(${l.emerald},${a})`; g.beginPath(); g.ellipse(W / 2, BASE + 4, r, r * 0.2, 0, 0, 7); g.stroke() }
  let last: number[] | null = null
  for (const q of POINTS) {
    const z = Math.sin(q.a + turn), x = W / 2 + Math.cos(q.a + turn) * q.r, y = q.y + z * q.r * 0.2, near = (z + 1) / 2
    if (last) { g.strokeStyle = `rgba(${l.emerald},${0.07 + near * 0.26})`; g.beginPath(); g.moveTo(last[0], last[1]); g.lineTo(x, y); g.stroke() }
    last = [x, y]
    const lit = q.big ? 0.55 + 0.45 * Math.sin(now / 600 + q.p) : 1
    if (q.big) { g.fillStyle = `rgba(${l[q.c]},${(0.08 + near * 0.16) * lit})`; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill() }
    g.fillStyle = `rgba(${l[q.c]},${(0.22 + near * 0.78) * (0.4 + 0.6 * lit)})`
    g.beginPath(); g.arc(x, y, (q.big ? 1.5 : 0.75) * (0.7 + near * 0.5), 0, 7); g.fill()
  }
  const glow = g.createRadialGradient(W / 2, TOP, 0, W / 2, TOP, 22)
  glow.addColorStop(0, `rgba(${l.rose},.6)`); glow.addColorStop(1, `rgba(${l.rose},0)`)
  g.fillStyle = glow; g.fillRect(W / 2 - 22, TOP - 22, 44, 44)
  g.fillStyle = l.star
  g.beginPath()
  for (let i = 0; i < 8; i++) { const r = i % 2 ? 1.3 : i % 4 ? 6 : 10, a = i * Math.PI / 4 - Math.PI / 2; g.lineTo(W / 2 + Math.cos(a) * r, TOP + Math.sin(a) * r) }
  g.fill()
}

export function ChristmasFX({ light }: { light: boolean }) {
  const l = light ? LIGHT : DARK
  useHolidayRest()
  const layer = useRef<HTMLDivElement>(null), tree = useRef<HTMLCanvasElement>(null)
  useFootCanvas(tree, useCallback((g, now) => drawTree(g, now, l), [l]))
  useEffect(() => {
    if (reducedMotion()) return
    let timer = 0
    let flight: Animation | null = null
    const fly = () => {
      if (flight || !layer.current) return
      const s = document.createElement('div')
      s.className = 'xfx-dash'
      s.dataset.testid = 'sleigh'
      const dot = light ? `rgb(${l.emerald})` : '#fff'
      const dots = [0, 1, 2, 3].flatMap(i => [[26 + i * 15, 9], [30 + i * 15, 16]])
      s.innerHTML = `<svg width="420" height="26" style="display:block;overflow:visible"><defs><linearGradient id="xfx-tail"><stop stop-color="rgb(${l.emerald})" stop-opacity=".9"/><stop offset="1" stop-color="rgb(${l.emerald})" stop-opacity="0"/></linearGradient></defs>`
        + `<rect x="94" y="12" width="320" height="1.4" fill="url(#xfx-tail)"/><path d="M12 12.500H94" stroke="${dot}" stroke-width=".8"/>`
        + dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.700" fill="${dot}"/>`).join('')
        + `<circle cx="10" cy="12.500" r="8" fill="rgba(${l.rose},.35)"/><circle cx="10" cy="12.500" r="2.800" fill="rgb(${l.rose})"/><circle cx="94" cy="12.500" r="3.200" fill="${dot}"/></svg>`
      layer.current.append(s)
      const w = window.innerWidth
      flight = s.animate([{ transform: `translate(${w}px, 84px) rotate(3deg)` }, { transform: 'translate(-440px, 34px) rotate(3deg)' }], 1800)
      flight.onfinish = () => { s.remove(); flight = null }
    }
    const next = () => { timer = window.setTimeout(() => { if (document.hasFocus()) fly(); next() }, 180_000 + Math.random() * 240_000) }
    next()
    ;(window as any).__hiveSleigh = fly
    return () => { clearTimeout(timer); flight?.cancel(); delete (window as any).__hiveSleigh }
  }, [l])
  const snow = (f: string, s: number, t: number) => <i style={{ '--f': f, '--s': `${s}px`, '--t': `${t}s` } as React.CSSProperties} />
  return (
    <div aria-hidden data-testid="christmas-fx">
      <style>{css(l)}</style>
      <div className="xfx">{snow(FAR(l.snow), 260, 30)}{snow(NEAR(l.snow), 380, 24)}</div>
      <canvas ref={tree} className="hg-foot" />
      <div ref={layer} />
    </div>
  )
}
