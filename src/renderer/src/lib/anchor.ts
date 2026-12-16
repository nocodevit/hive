import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

const GAP = 4
const EDGE = 8

export type Placed = { left: number; top?: number; bottom?: number; maxHeight: number; origin: string; width: number }

/** Where a popover fits: below its trigger, or above when there is more room there; never past the window. */
export function place(r: DOMRect, width: number, max: number): Placed {
  const below = window.innerHeight - r.bottom - GAP - EDGE
  const above = r.top - GAP - EDGE
  const down = below >= Math.min(max, above)
  const left = Math.max(EDGE, Math.min(r.left, window.innerWidth - width - EDGE))
  return down
    ? { left, top: r.bottom + GAP, maxHeight: Math.min(max, below), origin: 'top left', width }
    : { left, bottom: window.innerHeight - r.top + GAP, maxHeight: Math.min(max, above), origin: 'bottom left', width }
}

/** An open popover follows its trigger and closes on a click outside or Esc. Width: fixed, or at least the trigger's. */
export function useAnchored(open: boolean, close: () => void, trigger: RefObject<HTMLElement | null>, pop: RefObject<HTMLElement | null>, width: number | { min: number }, max: number) {
  const [pos, setPos] = useState<Placed | null>(null)
  useLayoutEffect(() => {
    if (!open || !trigger.current) { setPos(null); return }
    const update = () => {
      const r = trigger.current?.getBoundingClientRect()
      if (r) setPos(place(r, typeof width === 'number' ? width : Math.max(width.min, r.width), max))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [open])
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { const t = e.target as Node; if (!trigger.current?.contains(t) && !pop.current?.contains(t)) close() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); trigger.current?.focus() } }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc, true) }
  }, [open])
  return pos
}
