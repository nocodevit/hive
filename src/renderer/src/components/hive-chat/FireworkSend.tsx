const CSS = `
.hfs { position: relative; flex-shrink: 0; width: 30px; height: 30px; padding: 0; border: none; border-radius: 9px; cursor: pointer; color: var(--text-on-purple); background: linear-gradient(135deg, rgb(var(--ny-cream)), rgb(var(--ny-a)) 50%, rgb(var(--ny-b))); box-shadow: 0 0 18px -4px rgba(var(--ny-a),.85); transition: filter 150ms, box-shadow 150ms }
.hfs:not(:disabled):hover { filter: brightness(1.07) }
.hfs:disabled { cursor: default }
.hfs:disabled:not(.burst) { color: var(--text-muted); background: color-mix(in srgb, var(--text-primary) 8%, transparent); box-shadow: none }
.hfs svg { display: block; width: 100%; height: 100%; overflow: visible }
.hfs .rays { transform-origin: 15px 15px; transition: transform 200ms cubic-bezier(.2,.8,.2,1) }
.hfs:not(:disabled):hover .rays { transform: rotate(22.5deg) }
.hfs .spark { opacity: 0; stroke-dasharray: 5 20; stroke-dashoffset: 5 }
.hfs.burst .rays { animation: hfs-rays 700ms cubic-bezier(.2,.8,.2,1) }
.hfs.burst .spark { animation: hfs-spark 620ms cubic-bezier(.2,.7,.2,1) 60ms }
@keyframes hfs-rays { 0% { transform: scale(.3) } 100% { transform: rotate(45deg) } }
@keyframes hfs-spark { 0% { opacity: 1; stroke-dashoffset: 5 } 100% { opacity: 0; stroke-dashoffset: -14 } }
@media (prefers-reduced-motion: reduce) { .hfs.burst .rays, .hfs.burst .spark { animation: none } }
`
const COLORS = ['cream', 'a', 'b', 'spark'].map(c => `rgb(var(--ny-${c}))`)
const at = (deg: number, r: number) => `${(15 + Math.cos((deg * Math.PI) / 180) * r).toFixed(2)} ${(15 + Math.sin((deg * Math.PI) / 180) * r).toFixed(2)}`

/** Send, New Year style: a line-drawn firework on the skin's gold. When a message goes, it opens and its rays shoot out past the rim. */
export function FireworkSend({ enabled, lit, onPress }: { enabled: boolean; lit: boolean; onPress: () => void }) {
  return (
    <button onClick={() => { if (enabled) onPress() }} disabled={!enabled && !lit} title="Send (Enter)" aria-label="Send" className={`hfs${lit ? ' burst' : ''}`}>
      <style>{CSS}</style>
      <svg viewBox="0 0 30 30" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        {Array.from({ length: 12 }, (_, i) => <path key={i} className="spark" d={`M${at(i * 30 + 15, 14)}L${at(i * 30 + 15, 33)}`} style={{ stroke: COLORS[i % 4] }} />)}
        <g className="rays">{Array.from({ length: 8 }, (_, i) => <path key={i} d={`M${at(i * 45 - 90, 3.2)}L${at(i * 45 - 90, i % 2 ? 5.8 : 8)}`} />)}</g>
      </svg>
    </button>
  )
}
