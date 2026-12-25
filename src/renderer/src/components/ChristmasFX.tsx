import { useEffect, useRef } from 'react'
import { reducedMotion, useHolidayRest } from './holiday-rest'

/**
 * 🎄 The Christmas skin: red velvet around evergreen cards capped with snow, a
 * candy-cane message box, a lit village at the foot of the sidebar. Snow falls
 * behind the app, and every few minutes a sleigh dashes across the top.
 */

/** One repeating tile of soft flakes: [x%, y%, radius px, opacity]. */
const tile = (flakes: number[][]) => flakes.map(([x, y, r, a]) => `radial-gradient(circle at ${x}% ${y}%, rgba(255,255,255,${a}) 0, rgba(255,255,255,${a * 0.7}) ${r * 0.5}px, transparent ${r}px)`).join(',')
const FAR = tile([[12, 8, 1.6, 0.5], [38, 22, 1.3, 0.45], [71, 13, 1.7, 0.5], [90, 41, 1.3, 0.4], [22, 55, 1.6, 0.5], [55, 63, 1.4, 0.45], [81, 78, 1.7, 0.5], [35, 90, 1.4, 0.45]])
const MID = tile([[18, 14, 2.6, 0.6], [63, 31, 2.2, 0.55], [88, 62, 2.7, 0.6], [34, 71, 2.3, 0.5], [70, 92, 2.4, 0.55]])
const NEAR = tile([[27, 20, 4.4, 0.5], [76, 52, 3.8, 0.45], [45, 84, 4.6, 0.42]])

/** Snow lying along the top of every card. */
const SNOW_CAP = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 13" preserveAspectRatio="none"><path fill="#fbfeff" d="M0 0H240V6C228 6 224 9 212 9S196 5 184 5 170 12 156 12 138 6 124 6 108 10 94 10 78 5 64 5 48 11 34 11 14 6 0 6Z"/></svg>')

const CSS = `
[data-palette='christmas'] body { background:
  radial-gradient(760px 380px at 62% -12%, rgba(255,120,96,.55), transparent 70%),
  radial-gradient(620px 520px at 0% 38%, rgba(238,58,76,.55), transparent 72%),
  linear-gradient(180deg, #b01a30 0%, #8f1329 48%, #560a1c 100%) fixed }
[data-palette='christmas'] .hive-bar, [data-palette='christmas'] .hive-sidebar {
  --bg-secondary: #7c1024; --bg-tertiary: #8d162b; --bg-hover: rgba(255,226,190,.16); --bg-active: rgba(255,226,190,.26);
  --accent-subtle: rgba(255,226,190,.2); --border-default: rgba(255,214,150,.42); --border-subtle: rgba(255,214,150,.24);
  --text-secondary: #ffe9dc; --text-muted: #ffc9bd; --status-done: #e9a99f; --sidebar-active: rgba(255,226,190,.2) }
[data-palette='christmas'] .hive-card { border: 1px solid rgba(255,208,110,.6); background: linear-gradient(180deg, #1a7356 0, #125a45 52px, #0c4334 46%, #07301f 100%);
  box-shadow: 0 0 0 3px rgba(80,6,22,.35), 0 14px 34px rgba(50,0,12,.45) }
[data-palette='christmas'] .hive-card:not(.fixed) { position: relative }
[data-palette='christmas'] .hive-sidebar .hive-card { background: rgba(255,226,190,.2) }
[data-palette='christmas'] .hive-chat-root { background:
  radial-gradient(circle at 94% 62%, rgba(255,204,96,.20), transparent 90px),
  radial-gradient(circle at 82% 80%, rgba(255,214,120,.16), transparent 130px),
  radial-gradient(circle at 100% 86%, rgba(110,255,190,.20), transparent 150px),
  radial-gradient(circle at 3% 70%, rgba(110,255,190,.15), transparent 120px),
  radial-gradient(circle at 14% 92%, rgba(255,204,96,.17), transparent 120px),
  linear-gradient(180deg, #125a45 0, #0c4334 46%, #07301f 100%) !important }
[data-palette='christmas'] .hive-card.flex-col:not(.fixed)::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 13px; z-index: 1; pointer-events: none;
  background: url("${SNOW_CAP}") 0 0 / 240px 13px repeat-x; filter: drop-shadow(0 2px 2px rgba(0,30,20,.35)) }
[data-palette='christmas'] .hive-user-msg { background: linear-gradient(135deg, #cf2b40, #a01730) !important; border: 1px solid rgba(255,208,110,.6); box-shadow: 0 6px 16px rgba(0,0,0,.28) }
[data-palette='christmas'] .hive-composer { border: 4px solid transparent; background:
  linear-gradient(#0a3529, #0a3529) padding-box,
  repeating-linear-gradient(-45deg, #e0283f 0 11px, #fff7ec 11px 22px) border-box !important;
  box-shadow: 0 0 22px rgba(255,190,90,.28), 0 8px 22px rgba(0,0,0,.3) }
[data-palette='christmas'] .hive-composer:focus-within { box-shadow: 0 0 30px rgba(255,196,96,.5), 0 8px 22px rgba(0,0,0,.3) }
[data-palette='christmas'] .hive-sidebar-foot { border-color: transparent; --text-muted: #7a1029; --text-primary: #4a0818; --bg-hover: rgba(122,16,41,.1) }
[data-palette='christmas'] .hive-sidebar-list { margin-bottom: 104px }
@media (max-height: 640px) { [data-palette='christmas'] .hive-sidebar-list { margin-bottom: 0 } .xfx-town { clip-path: inset(186px 0 0) } }
.xfx-town { position: fixed; left: 0; bottom: 0; width: 1400px; height: 250px; z-index: -1; pointer-events: none }
.xfx-town .lamp { animation: xfx-lamp 3.4s ease-in-out infinite alternate } .xfx-town .lamp + .lamp { animation-delay: -1.7s }
@keyframes xfx-lamp { from { opacity: 1 } to { opacity: .25 } }
.holiday-rest .xfx-town .lamp { animation-play-state: paused }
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
      flight = s.animate([0, 0.25, 0.5, 0.75, 1].map((p, i) => ({ transform: `translate(${W + 40 - p * (W + 520)}px, ${[96, 62, 84, 56, 40][i]}px) rotate(${[3, -2, 2, -2, 3][i]}deg)`, easing: 'ease-in-out' })), 4000)
      flight.onfinish = () => { s.remove(); flight = null }
    }
    const next = () => { timer = window.setTimeout(() => { if (document.hasFocus()) fly(); next() }, 180_000 + Math.random() * 240_000) }
    next()
    ;(window as any).__hiveSleigh = fly
    return () => { clearTimeout(timer); flight?.cancel(); delete (window as any).__hiveSleigh }
  }, [])
  const pine = (x: number, y: number, s: number, fill: string) => <g transform={`translate(${x} ${y}) scale(${s})`}><path d="M0-92L20-58H11L30-30H18L40 0H-40L-18-30H-30L-11-58H-20Z" fill={fill} /><path d="M0-92L13-70C6-66-6-66-13-70ZM11-58L24-39C14-34 6-40 0-36S-14-34-24-39L-11-58C-4-54 4-54 11-58Z" fill="#fff" opacity=".7" /></g>
  const house = (x: number, y: number, w: number, wall: string) => <g transform={`translate(${x} ${y})`}><rect x="0" y="-34" width={w} height="36" fill={wall} /><path d={`M-7-32L${w / 2}-62L${w + 7}-32Z`} fill="#fdfcff" /><rect x={w - 16} y="-66" width="8" height="18" fill={wall} />{[8, w - 20].map(wx => <rect key={wx} x={wx} y="-24" width="12" height="13" rx="1.5" fill="#ffd66e" />)}</g>
  const snow = (f: string, s: number, t: number, w: number) => <i style={{ '--f': f, '--s': `${s}px`, '--t': `${t}s`, '--w': w } as React.CSSProperties} />
  return (
    <div aria-hidden data-testid="christmas-fx">
      <style>{CSS}</style>
      <div className="xfx">{snow(FAR, 260, 26, 8)}{snow(MID, 380, 24, 16)}{snow(NEAR, 560, 22, 26)}</div>
      <svg className="xfx-town" viewBox="0 0 1400 250">
        <path d="M0 250V150C90 96 180 110 280 146S470 90 600 128 860 92 1000 130 1260 90 1400 128V250Z" fill="#7a1029" />
        {pine(28, 184, 0.72, '#0f5a43')}{pine(146, 182, 0.6, '#0f5a43')}
        {house(62, 190, 62, '#4a0a1c')}
        <path d="M0 250V184C70 172 150 182 230 184S420 164 560 182 840 158 1000 184 1260 160 1400 182V250Z" fill="#e4f0f6" />
        {pine(196, 220, 1.05, '#0f6b4d')}
        {[0, 1].map(k => <g key={k} className="lamp">{[[196, 140], [184, 160], [205, 164], [196, 178], [174, 186], [214, 188], [186, 200], [205, 204], [166, 211], [225, 211]].filter((_, i) => i % 2 === k).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.4" fill={['#ffd257', '#ff4a60', '#8fe8ff'][i % 3]} />)}</g>)}
        <radialGradient id="xfx-star"><stop offset="0" stopColor="#ffe08a" stopOpacity=".85" /><stop offset="1" stopColor="#ffd257" stopOpacity="0" /></radialGradient><circle cx="196" cy="122" r="36" fill="url(#xfx-star)" /><path d="M196 110l4 8 9 1-6.500 6.500 2 9-8.500-4.500-8.500 4.500 2-9-6.500-6.500 9-1z" fill="#ffd257" />
        <path d="M0 250V200C70 192 150 212 300 222S520 200 700 218 1100 200 1400 216V250Z" fill="#fff" />
      </svg>
      <svg className="xfx-drift" viewBox="0 0 1200 16" preserveAspectRatio="none">
        <path d="M0 16V9C90 2 170 4 260 9S430 14 520 8 700 1 800 7s170 7 250 2 110-5 150-2v9z" fill="#cfe3e6" opacity=".55" />
        <path d="M0 16v-4c120-6 210-3 320 1s190-3 300-4 200 5 310 3 190-6 270-3v7z" fill="#f4fafb" />
      </svg>
      <div ref={layer} />
    </div>
  )
}
