const CSS = `
.hfs { position: relative; flex-shrink: 0; width: 30px; height: 30px; padding: 0; border: none; background: transparent; cursor: pointer }
.hfs:disabled { cursor: default }
.hfs svg { display: block; width: 100%; height: 100%; overflow: visible; transition: filter 150ms, opacity 150ms }
.hfs:disabled:not(.burst) svg { filter: grayscale(.8); opacity: .5 }
.hfs .rays { transform-origin: 20px 20px; transition: transform 220ms cubic-bezier(.3,1.25,.5,1) }
.hfs:not(:disabled):hover .rays { transform: rotate(22.5deg) scale(1.08) }
.hfs .spark { opacity: 0; transform-origin: 20px 20px }
.hfs .ring { opacity: 0; transform-origin: 20px 20px }
.hfs.burst .rays { animation: hfs-rays 900ms cubic-bezier(.2,.8,.2,1) }
.hfs.burst .spark { animation: hfs-spark 800ms cubic-bezier(.1,.7,.3,1) }
.hfs.burst .ring { animation: hfs-ring 600ms ease-out }
@keyframes hfs-rays { 0% { transform: scale(.4) } 30% { transform: scale(1.3) } 100% { transform: rotate(45deg) scale(1) } }
@keyframes hfs-spark { 0% { opacity: 0; transform: scale(.3) } 20% { opacity: 1 } 100% { opacity: 0; transform: translateY(5px) scale(1.75) } }
@keyframes hfs-ring { from { opacity: .9; transform: scale(.8) } to { opacity: 0; transform: scale(1.7) } }
@media (prefers-reduced-motion: reduce) { .hfs.burst .rays, .hfs.burst .spark, .hfs.burst .ring { animation: none } .hfs.burst .ring { opacity: .8 } }
`
const COLORS = ['#ffd98a', '#ff9aa4', '#a9b8ff', '#9df0cb']
const at = (deg: number, r: number) => `${(20 + Math.cos((deg * Math.PI) / 180) * r).toFixed(2)} ${(20 + Math.sin((deg * Math.PI) / 180) * r).toFixed(2)}`

/** Send, New Year style: a midnight-blue button with a gold firework. When a message goes, it bursts out past the rim. */
export function FireworkSend({ enabled, lit, onPress }: { enabled: boolean; lit: boolean; onPress: () => void }) {
  return (
    <button onClick={() => { if (enabled) onPress() }} disabled={!enabled && !lit} title="Send (Enter)" aria-label="Send" className={`hfs${lit ? ' burst' : ''}`}>
      <style>{CSS}</style>
      <svg viewBox="0 0 40 40" aria-hidden>
        <defs>
          <radialGradient id="hfs-sky" cx=".35" cy=".28" r=".9"><stop offset="0" stopColor="#4a5cb8" /><stop offset="1" stopColor="#141d48" /></radialGradient>
          <linearGradient id="hfs-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fbeabf" /><stop offset="1" stopColor="#b98a35" /></linearGradient>
        </defs>
        <circle className="ring" cx="20" cy="20" r="18" fill="none" stroke="#f3dca0" strokeWidth="2" />
        <circle cx="20" cy="20" r="18" fill="url(#hfs-sky)" stroke="url(#hfs-rim)" strokeWidth="2" />
        <g className="rays" stroke="#f8dc9a" strokeWidth="2.2" strokeLinecap="round">
          {Array.from({ length: 8 }, (_, i) => <path key={i} d={`M${at(i * 45, 4.5)}L${at(i * 45, i % 2 ? 8.5 : 11.5)}`} />)}
          <circle cx="20" cy="20" r="1.8" fill="#fff6dc" stroke="none" />
        </g>
        {Array.from({ length: 12 }, (_, i) => <path key={i} className="spark" d={`M${at(i * 30 + 15, 15)}L${at(i * 30 + 15, i % 2 ? 19 : 22)}`} stroke={COLORS[i % 4]} strokeWidth="2.2" strokeLinecap="round" />)}
      </svg>
    </button>
  )
}
