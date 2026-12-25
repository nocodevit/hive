const CSS = `
.hgs { position: relative; flex-shrink: 0; width: 30px; height: 30px; padding: 0; border: none; border-radius: 9px; cursor: pointer; color: #03150e; background: linear-gradient(135deg, #2ee6a6, #7fd8c8 55%, #ff8fbb); box-shadow: 0 0 18px -4px rgba(46,230,166,.8); transition: filter 150ms, box-shadow 150ms }
.hgs:not(:disabled):hover { filter: brightness(1.1) }
.hgs:disabled { cursor: default }
.hgs:disabled:not(.open) { color: var(--text-muted); background: color-mix(in srgb, var(--text-primary) 8%, transparent); box-shadow: none }
.hgs svg { display: block; width: 100%; height: 100%; overflow: visible }
.hgs .lid { transform-box: fill-box; transform-origin: 0 100%; transition: transform 160ms cubic-bezier(.2,.8,.2,1) }
.hgs:not(:disabled):hover .lid { transform: translateY(-1px) }
.hgs .ray { opacity: 0; stroke-dasharray: 5 20; stroke-dashoffset: 5 }
.hgs.open .lid { animation: hgs-lid 700ms cubic-bezier(.2,.8,.2,1) }
.hgs.open .ray { animation: hgs-ray 620ms cubic-bezier(.2,.7,.2,1) 60ms }
@keyframes hgs-lid { 0%, 100% { transform: none } 25%, 60% { transform: translateY(-3px) rotate(-14deg) } }
@keyframes hgs-ray { 0% { opacity: 1; stroke-dashoffset: 5 } 100% { opacity: 0; stroke-dashoffset: -12 } }
@media (prefers-reduced-motion: reduce) { .hgs.open .lid, .hgs.open .ray { animation: none } }
`
const RAYS = [['M9 7L1-6', '#2ee6a6'], ['M12.500 5L9-11', '#96cdff'], ['M17.500 5L21-11', '#ffd9e8'], ['M21 7L29-6', '#ff7eb0']] as const

/** Send, Christmas style: a line-drawn gift. When a message goes, the lid lifts and four rays shoot out. */
export function GiftSend({ enabled, lit, onPress }: { enabled: boolean; lit: boolean; onPress: () => void }) {
  return (
    <button onClick={() => { if (enabled) onPress() }} disabled={!enabled && !lit} title="Send (Enter)" aria-label="Send" className={`hgs${lit ? ' open' : ''}`}>
      <style>{CSS}</style>
      <svg viewBox="0 0 30 30" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {RAYS.map(([d, c]) => <path key={d} className="ray" d={d} stroke={c} />)}
        <path d="M9 15V21.500H21V15M15 15V21.500" />
        <g className="lid"><path d="M7.500 11.500H22.500V15H7.500ZM15 11.500C12.500 11.500 10.500 10.500 11 8.700S14.200 8 15 11.500C15.800 8 18.500 7 19 8.700S17.500 11.500 15 11.500Z" /></g>
      </svg>
    </button>
  )
}
