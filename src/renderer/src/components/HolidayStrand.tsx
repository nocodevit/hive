import type { ReactNode } from 'react'

const STEP = 26, SWAG = 104, WIDTH = 2080
/** The wire hangs in swags pinned every SWAG px; how low it is at x. */
const wireY = (x: number) => { const t = (x % SWAG) / SWAG; return 5 + 36 * t * (1 - t) }
const WIRE = Array.from({ length: WIDTH / SWAG }, (_, i) => `M${i * SWAG} 5Q${(i + 0.5) * SWAG} 23 ${(i + 1) * SWAG} 5`).join('')
const SPOTS = Array.from({ length: WIDTH / STEP - 1 }, (_, i) => { const x = (i + 0.5) * STEP; return { i, x, y: wireY(x) } })

const CSS = `
.hst { position: relative; flex: 1 1 0; min-width: 0; height: 100%; overflow: hidden; pointer-events: none;
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 28px, #000 calc(100% - 28px), transparent) }
.hst svg { position: absolute; left: 0; top: 0 }
.hst .glow { animation: hst-glow var(--t) ease-in-out infinite; animation-delay: var(--d); will-change: opacity }
@keyframes hst-glow { 0%, 100% { opacity: 1 } 50% { opacity: .12 } }
.holiday-rest .hst .glow { animation-play-state: paused }
@media (prefers-reduced-motion: reduce) { .hst .glow { animation: none; opacity: .8 } }
`

/** Hangs in the empty middle of the title bar. Each color glows on a layer of its own, so twinkling repaints nothing. */
function Strand({ id, wire, colors, seconds, bulb }: { id: string; wire: string; colors: string[]; seconds: number; bulb: (color: string) => ReactNode }) {
  return (
    <div className="hst" aria-hidden data-testid={id}>
      <style>{CSS}</style>
      <svg width={WIDTH} height="44">
        <path d={WIRE} fill="none" stroke={wire} strokeWidth="1.2" />
        {SPOTS.map(s => <g key={s.i} transform={`translate(${s.x} ${s.y})`}>{bulb(colors[s.i % colors.length])}</g>)}
      </svg>
      {colors.map((c, k) => (
        <svg key={k} className="glow" width={WIDTH} height="44" style={{ '--t': `${seconds + k * 0.7}s`, '--d': `${-k * 1.3}s` } as React.CSSProperties}>
          <defs><radialGradient id={`${id}-${k}`}><stop offset="0" stopColor={c} stopOpacity=".75" /><stop offset=".45" stopColor={c} stopOpacity=".22" /><stop offset="1" stopColor={c} stopOpacity="0" /></radialGradient></defs>
          {SPOTS.filter(s => s.i % colors.length === k).map(s => (
            <g key={s.i} transform={`translate(${s.x} ${s.y + 8})`}><circle r="13" fill={`url(#${id}-${k})`} /><circle r="1.6" cy="-1" fill="#fffdf4" /></g>
          ))}
        </svg>
      ))}
    </div>
  )
}

export const FairyLights = () => (
  <Strand id="fairy-lights" wire="#3d6b58" seconds={3.2} colors={['#ffd27a', '#ff6b6b', '#6fe3a5', '#8cc8ff']}
    bulb={c => <><rect x="-2" y="0" width="4" height="3.4" rx="1" fill="#5b7f6e" /><path d="M0 3C3.6 3 4.4 6 4 8.4C3.6 11 1.6 13 0 14C-1.6 13-3.6 11-4 8.4C-4.4 6-3.6 3 0 3Z" fill={c} opacity=".82" /></>} />
)

export const GoldGarland = () => (
  <Strand id="gold-garland" wire="#8a7440" seconds={4} colors={['#f3dca0', '#aab6ff']}
    bulb={c => <><path d="M0 0V4" stroke="#8a7440" /><path d="M0 3.4C.7 6.6 1.6 7.4 4.6 8.2C1.6 9 .7 9.9 0 13C-.7 9.9-1.6 9-4.6 8.2C-1.6 7.4-.7 6.6 0 3.4Z" fill={c} /></>} />
)
