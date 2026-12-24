import { useEffect, useRef } from 'react'
import { reducedMotion, useHolidayRest } from './holiday-rest'

/**
 * 🎄 The Christmas skin: snow falls behind the app (never over text; it shows
 * in the sidebar, the title bar and faintly through the cards), a snowdrift
 * lies along the bottom edge, and every few minutes a sleigh crosses the top.
 */

/** One repeating tile of soft flakes: [x%, y%, radius px, opacity]. */
const tile = (flakes: number[][]) => flakes.map(([x, y, r, a]) => `radial-gradient(circle at ${x}% ${y}%, rgba(255,255,255,${a}) 0, rgba(255,255,255,${a * 0.7}) ${r * 0.5}px, transparent ${r}px)`).join(',')
const FAR = tile([[12, 8, 1.6, 0.5], [38, 22, 1.3, 0.45], [71, 13, 1.7, 0.5], [90, 41, 1.3, 0.4], [22, 55, 1.6, 0.5], [55, 63, 1.4, 0.45], [81, 78, 1.7, 0.5], [35, 90, 1.4, 0.45]])
const MID = tile([[18, 14, 2.6, 0.6], [63, 31, 2.2, 0.55], [88, 62, 2.7, 0.6], [34, 71, 2.3, 0.5], [70, 92, 2.4, 0.55]])
const NEAR = tile([[27, 20, 4.4, 0.5], [76, 52, 3.8, 0.45], [45, 84, 4.6, 0.42]])

const CSS = `
[data-palette='christmas'] body { background:
  radial-gradient(900px 420px at 78% -8%, rgba(63,143,108,.34), transparent 70%),
  radial-gradient(700px 460px at 0% 100%, rgba(150,50,62,.20), transparent 70%),
  linear-gradient(180deg, #0c1f1a, #071210) fixed }
[data-palette='christmas'] .hive-card { background: color-mix(in srgb, var(--bg-secondary) 90%, transparent); border-color: rgba(240,199,120,.16) }
.xfx { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none }
.xfx i { position: absolute; left: -60px; right: -60px; top: calc(-1 * var(--s)); bottom: 0; background-image: var(--f); background-size: var(--s) var(--s); animation: xfx-fall var(--t) linear infinite; will-change: transform }
@keyframes xfx-fall { 0% { transform: translate(0, 0) } 25% { transform: translate(calc(var(--w) * 1px), calc(var(--s) * .25)) } 50% { transform: translate(0, calc(var(--s) * .5)) } 75% { transform: translate(calc(var(--w) * -1px), calc(var(--s) * .75)) } 100% { transform: translate(0, var(--s)) } }
.holiday-rest .xfx i { animation-play-state: paused }
.xfx-drift { position: fixed; left: 0; right: 0; bottom: 0; height: 16px; width: 100%; z-index: 30; pointer-events: none; filter: drop-shadow(0 -2px 6px rgba(220,240,255,.25)) }
.xfx-sleigh { position: fixed; left: 0; top: 0; z-index: 9990; pointer-events: none; white-space: nowrap; font-size: 30px; line-height: 1; will-change: transform; filter: drop-shadow(0 6px 8px rgba(0,0,0,.45)) }
.xfx-sleigh b { display: inline-block; font-weight: 400; animation: xfx-trot .5s ease-in-out infinite alternate }
.xfx-sleigh b:nth-child(2) { animation-delay: -.17s } .xfx-sleigh b:nth-child(3) { animation-delay: -.34s }
.xfx-sleigh .sled { position: relative; margin-left: 10px; font-size: 40px; animation: none }
.xfx-sleigh .sled u { position: absolute; left: 9px; top: -13px; font-size: 24px; text-decoration: none }
.xfx-sleigh .sled u + u { left: 27px; top: -6px; font-size: 17px }
.xfx-sleigh::after { content: ''; position: absolute; left: 100%; top: 40%; width: 220px; height: 10px; background: linear-gradient(90deg, rgba(255,224,150,.75), transparent); filter: blur(4px); border-radius: 9px }
@keyframes xfx-trot { from { transform: translateY(0) rotate(-3deg) } to { transform: translateY(-5px) rotate(4deg) } }
@media (prefers-reduced-motion: reduce) { .xfx i, .xfx-sleigh b { animation: none } }
`

export function ChristmasFX() {
  useHolidayRest()
  const layer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (reducedMotion()) return
    let timer = 0
    let flight: Animation | null = null
    const fly = () => {
      if (flight || !layer.current) return
      const s = document.createElement('div')
      s.className = 'xfx-sleigh'
      s.innerHTML = '<b>🦌</b><b>🦌</b><b>🦌</b><b class="sled">🛷<u>🎅</u><u>🎁</u></b>'
      layer.current.append(s)
      const W = window.innerWidth
      flight = s.animate([0, 0.25, 0.5, 0.75, 1].map((p, i) => ({ transform: `translate(${W + 40 - p * (W + 520)}px, ${[96, 62, 84, 56, 40][i]}px) rotate(${[3, -2, 2, -2, 3][i]}deg)`, easing: 'ease-in-out' })), 9000)
      flight.onfinish = () => { s.remove(); flight = null }
    }
    const next = () => { timer = window.setTimeout(() => { if (document.hasFocus()) fly(); next() }, 180_000 + Math.random() * 240_000) }
    next()
    ;(window as any).__hiveSleigh = fly
    return () => { clearTimeout(timer); flight?.cancel(); delete (window as any).__hiveSleigh }
  }, [])
  const snow = (f: string, s: number, t: number, w: number) => <i style={{ '--f': f, '--s': `${s}px`, '--t': `${t}s`, '--w': w } as React.CSSProperties} />
  return (
    <div aria-hidden data-testid="christmas-fx">
      <style>{CSS}</style>
      <div className="xfx">{snow(FAR, 260, 26, 8)}{snow(MID, 380, 24, 16)}{snow(NEAR, 560, 22, 26)}</div>
      <svg className="xfx-drift" viewBox="0 0 1200 16" preserveAspectRatio="none">
        <path d="M0 16V9C90 2 170 4 260 9S430 14 520 8 700 1 800 7s170 7 250 2 110-5 150-2v9z" fill="#cfe3e6" opacity=".55" />
        <path d="M0 16v-4c120-6 210-3 320 1s190-3 300-4 200 5 310 3 190-6 270-3v7z" fill="#f4fafb" />
      </svg>
      <div ref={layer} />
    </div>
  )
}
