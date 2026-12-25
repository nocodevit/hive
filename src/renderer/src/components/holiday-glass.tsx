import { useEffect, type CSSProperties, type RefObject } from 'react'
import { reducedMotion } from './holiday-rest'

/** The dark-glass look the Christmas and New Year skins share. Colors are "r,g,b"; a glow is its color made richer, since gold spread thin on black turns brown. */
export interface Glass { skin: string; a: string; b: string; glowA?: string; glowB?: string; light: boolean; line: string; ground: string; card: string; composer: string; muted: string; body: string }

export function glassCss({ skin, a, b, glowA = a, glowB = b, light: day, line, ground, card, composer, muted, body }: Glass): string {
  const on = `[data-palette='${skin}']`
  // The chat sits 52px down its card and paints the same light, so the two meet without a seam.
  const light = (y: number) => `radial-gradient(75% 360px at 10% ${y}px, rgba(${glowA},.24), transparent 78%), radial-gradient(75% 360px at 94% ${y}px, rgba(${glowB},.21), transparent 78%), ${ground}`
  return `
@property --hg-turn { syntax: '<angle>'; inherits: false; initial-value: 0deg }
${on} body { background: ${body} fixed }
${on} .hive-bar, ${on} .hive-sidebar {
  --bg-secondary: ${ground}; --bg-hover: rgba(${line},.09); --bg-active: rgba(${line},.15); --accent-subtle: rgba(${a},.15);
  --border-default: rgba(${line},.15); --text-muted: ${muted} }
${on} .hive-card { border: 1px solid rgba(${line},.13); background: ${light(0)};
  box-shadow: ${day ? `inset 0 1px 0 #fff, 0 14px 40px -12px rgba(${line},.22)` : 'inset 0 1px 0 rgba(255,255,255,.10), 0 18px 50px rgba(0,0,0,.45)'} }
${on} .hive-card.fixed { background: ${card} }
${on} .hive-chat-root { background: ${light(-52)} !important }
${on} .hive-card.fixed .hive-chat-root { background: ${card} !important }
${on} .hive-user-msg { background: rgba(${b},.13) !important; box-shadow: inset 0 0 0 1px rgba(${b},.36) }
${on} .hive-composer { border: 1px solid transparent; animation: hg-beam 9s linear infinite; background:
  linear-gradient(${composer}, ${composer}) padding-box,
  conic-gradient(from var(--hg-turn), rgba(${a},.28), rgb(${a}) 12%, rgba(${a},.28) 26%, rgba(${b},.28) 50%, rgb(${b}) 62%, rgba(${b},.28) 76%, rgba(${a},.28)) border-box !important;
  box-shadow: -10px 10px 40px -24px rgba(${a},.6), 10px -10px 40px -24px rgba(${b},.6) }
${on} .hive-composer:focus-within { box-shadow: -12px 12px 48px -22px rgba(${a},.8), 12px -12px 48px -22px rgba(${b},.8) }
${on} .hive-sidebar-foot { border-color: rgba(${line},.10) }
@keyframes hg-beam { to { --hg-turn: 360deg } }
.hg-foot { position: fixed; bottom: 58px; width: ${FOOT_W}px; height: ${FOOT_H}px; z-index: -1; pointer-events: none }
@media (min-height: 700px) { ${on} .hive-sidebar-list { margin-bottom: 182px } }
@media (max-height: 699px) { .hg-foot { display: none } }
.hg-led { position: relative; flex: 1 1 0; min-width: 0; height: 100%; overflow: hidden; pointer-events: none; -webkit-mask-image: linear-gradient(90deg, transparent, #000 48px, #000 calc(100% - 48px), transparent) }
.hg-led::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: rgba(${line},.16) }
.hg-led i { position: absolute; inset: 0; background: radial-gradient(circle, ${day ? 'rgb(var(--c))' : '#fff'} 0, rgb(var(--c)) 1.6px, rgba(var(--c),.34) 2.6px, transparent 9px) calc(var(--k) * 32px) 50% / 96px 24px repeat-x; animation: hg-led 3.6s ease-in-out calc(var(--k) * 1.2s - 3.6s) infinite }
@keyframes hg-led { 0%, 100% { opacity: 1 } 50% { opacity: .22 } }
.holiday-rest .hg-led i, .holiday-rest .hive-composer { animation-play-state: paused }
@media (prefers-reduced-motion: reduce) { .hg-led i, ${on} .hive-composer { animation: none } }
`
}

/** A row of tiny lights on a hairline, in the empty middle of the title bar. */
export const Lights = ({ id, colors }: { id: string; colors: string[] }) => (
  <div className="hg-led" aria-hidden data-testid={id}>
    {colors.map((c, k) => <i key={k} style={{ '--c': c, '--k': k } as CSSProperties} />)}
  </div>
)

export const FOOT_W = 220, FOOT_H = 178

/** Draws the light sculpture at the foot of the sidebar, centered in it; rests with the skin. */
export function useFootCanvas(ref: RefObject<HTMLCanvasElement | null>, paint: (g: CanvasRenderingContext2D, now: number) => void) {
  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')
    if (!g) return
    const k = Math.max(2, window.devicePixelRatio || 1)
    c.width = FOOT_W * k; c.height = FOOT_H * k; g.scale(k, k)
    const draw = () => {
      const bar = document.querySelector<HTMLElement>('.hive-sidebar')
      c.style.left = `${((bar?.offsetWidth ?? 264) - FOOT_W) / 2}px`
      paint(g, performance.now())
    }
    draw()
    if (reducedMotion()) return
    const timer = window.setInterval(() => { if (!document.documentElement.classList.contains('holiday-rest')) draw() }, 42)
    return () => clearInterval(timer)
  }, [ref, paint])
}
