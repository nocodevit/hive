const CSS = `
.hgs { position: relative; flex-shrink: 0; width: 30px; height: 30px; padding: 0; border: none; background: transparent; cursor: pointer }
.hgs:disabled { cursor: default }
.hgs svg { display: block; width: 100%; height: 100%; overflow: visible; transition: filter 150ms, opacity 150ms }
.hgs:disabled:not(.open) svg { filter: grayscale(.8); opacity: .5 }
.hgs .lid { transform-box: fill-box; transform-origin: 12% 100%; transition: transform 160ms cubic-bezier(.2,.8,.2,1) }
.hgs:not(:disabled):hover .lid { transform: translateY(-2px) rotate(-5deg) }
.hgs .light, .hgs .bit { opacity: 0; transform-box: fill-box; transform-origin: 50% 50% }
.hgs.open .box { animation: hgs-hop 420ms cubic-bezier(.34,1.56,.64,1) }
.hgs.open .lid { animation: hgs-lid 900ms cubic-bezier(.2,.8,.2,1) }
.hgs.open .light { animation: hgs-light 900ms ease-out }
.hgs.open .bit { animation: hgs-bit 800ms cubic-bezier(.15,.7,.3,1) 80ms }
@keyframes hgs-hop { 30% { transform: scale(1.08, .92) } 60% { transform: scale(.96, 1.05) } }
@keyframes hgs-lid { 0%, 100% { transform: none } 22%, 60% { transform: translate(-3px, -13px) rotate(-26deg) } }
@keyframes hgs-light { 0%, 100% { opacity: 0 } 25%, 55% { opacity: 1 } }
@keyframes hgs-bit { 0% { opacity: 0; transform: translate(0, 0) scale(.4) } 20% { opacity: 1 } 100% { opacity: 0; transform: translate(var(--x), var(--y)) scale(1.1) rotate(120deg) } }
@media (prefers-reduced-motion: reduce) { .hgs.open .box, .hgs.open .lid, .hgs.open .bit { animation: none } }
`
const BITS = [[-17, -24, '#f0c778'], [-7, -32, '#ff8088'], [4, -35, '#fff3d6'], [13, -29, '#74cf9b'], [21, -20, '#f0c778']] as const
const STAR = 'M20 12L21.2 15L24 16L21.2 17L20 20L18.8 17L16 16L18.8 15Z'

/** Send, Christmas style: a gift. When a message goes, the lid flips up, light and stars fly out, and it closes again. */
export function GiftSend({ enabled, lit, onPress }: { enabled: boolean; lit: boolean; onPress: () => void }) {
  return (
    <button onClick={() => { if (enabled) onPress() }} disabled={!enabled && !lit} title="Send (Enter)" aria-label="Send" className={`hgs${lit ? ' open' : ''}`}>
      <style>{CSS}</style>
      <svg viewBox="0 0 40 40" aria-hidden>
        <defs>
          <linearGradient id="hgs-box" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d24a55" /><stop offset="1" stopColor="#97262f" /></linearGradient>
          <linearGradient id="hgs-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fbe3a8" /><stop offset="1" stopColor="#d9a441" /></linearGradient>
          <radialGradient id="hgs-light"><stop offset="0" stopColor="#fff0bf" stopOpacity=".95" /><stop offset="1" stopColor="#ffcf6b" stopOpacity="0" /></radialGradient>
        </defs>
        <ellipse className="light" cx="20" cy="15" rx="20" ry="17" fill="url(#hgs-light)" />
        {BITS.map(([x, y, c]) => <path key={x} className="bit" d={STAR} fill={c} style={{ '--x': `${x}px`, '--y': `${y}px` } as React.CSSProperties} />)}
        <g className="box" style={{ transformBox: 'fill-box', transformOrigin: '50% 100%' }}>
          <rect x="6" y="18" width="28" height="19" rx="4" fill="url(#hgs-box)" /><rect x="17" y="18" width="6" height="19" fill="url(#hgs-gold)" />
        </g>
        <g className="lid">
          <path d="M20 11C15 3 8 5 10 9C11 11.5 16 11.5 20 11C25 3 32 5 30 9C29 11.5 24 11.5 20 11Z" fill="none" stroke="url(#hgs-gold)" strokeWidth="2.8" strokeLinejoin="round" />
          <rect x="4" y="11" width="32" height="8.5" rx="3" fill="#dc5862" /><rect x="17" y="11" width="6" height="8.5" fill="url(#hgs-gold)" />
        </g>
      </svg>
    </button>
  )
}
