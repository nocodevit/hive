// Hive's own dropdown and date field: never the system ones (docs/design.md, "No native UI").

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { popover } from '../lib/motion'
import { useAnchored } from '../lib/anchor'

export type Option<T extends string> = { value: T; label: ReactNode; text?: string }

const FIELD = 'inline-flex items-center justify-between gap-2 cursor-pointer text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-50 disabled:cursor-default'
const POP = 'z-[120] overflow-y-auto rounded-xl bg-bg-secondary border border-border shadow-e3 p-1'
const Chevron = ({ open }: { open: boolean }) => (
  <svg aria-hidden viewBox="0 0 12 12" className={`w-3 h-3 flex-shrink-0 text-text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4.5l3 3 3-3" /></svg>
)
const textOf = (o: Option<string>) => o.text ?? (typeof o.label === 'string' ? o.label : String(o.value))

/** A dropdown: the field shows the choice; the list opens below it (keys: arrows, Enter, Esc, first letter). */
export function Select<T extends string>({ value, options, onChange, label, placeholder = 'Choose…', className = '', disabled = false }: {
  value: T | ''; options: Option<T>[]; onChange: (v: T) => void; label: string; placeholder?: string; className?: string; disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const pos = useAnchored(open, () => setOpen(false), trigger, list, { min: 160 }, 300)
  const at = options.findIndex(o => o.value === value)
  const show = () => { setActive(Math.max(0, at)); setOpen(true) }
  const pick = (o: Option<T>) => { setOpen(false); trigger.current?.focus(); if (o.value !== value) onChange(o.value) }
  useEffect(() => { if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView?.({ block: 'nearest' }) }, [open, active])
  const keys = (e: React.KeyboardEvent) => {
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show() } return }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(options.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); setActive(e.key === 'Home' ? 0 : options.length - 1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[active]) pick(options[active]) }
    else if (e.key === 'Tab') setOpen(false)
    else if (e.key.length === 1) {
      const k = e.key.toLowerCase(), n = options.length
      for (let s = 1; s <= n; s++) { const i = (active + s) % n; if (textOf(options[i]).toLowerCase().startsWith(k)) { setActive(i); break } }
    }
  }
  return (
    <>
      <button ref={trigger} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${active}` : undefined} disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={keys} className={`${FIELD} ${className}`}>
        <span className={`min-w-0 truncate ${at < 0 ? 'text-text-muted' : ''}`}>{at < 0 ? placeholder : options[at].label}</span>
        <Chevron open={open} />
      </button>
      {createPortal(
        <AnimatePresence>{open && pos && (
          <motion.div ref={list} id={id} role="listbox" aria-label={label} {...popover(pos.origin)}
            style={{ transformOrigin: pos.origin, position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight, minWidth: pos.width, maxWidth: 420 }}
            className={POP}>
            {options.map((o, i) => (
              <div key={o.value} id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value}
                onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(o)}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer ${i === active ? 'bg-bg-hover' : ''} ${o.value === value ? 'text-text-primary font-semibold' : 'text-text-secondary'}`}>
                <span className="flex-1 min-w-0">{o.label}</span>
                {o.value === value && <svg aria-hidden viewBox="0 0 12 12" className="w-3 h-3 flex-shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5l2.3 2.3 4.7-5" /></svg>}
              </div>
            ))}
          </motion.div>
        )}</AnimatePresence>,
        document.body
      )}
    </>
  )
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null }
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

/** A date ('YYYY-MM-DD', '' = none): the field shows it; a month opens below (arrows move by day/week, Enter picks). */
export function DateField({ value, onChange, label, placeholder = 'Date', className = '' }: {
  value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string
}) {
  const [open, setOpen] = useState(false)
  const today = new Date()
  const [focus, setFocus] = useState(() => parse(value) ?? today)
  const trigger = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const pos = useAnchored(open, () => setOpen(false), trigger, pop, 252, 340)
  const chosen = parse(value)
  const show = () => { setFocus(chosen ?? new Date()); setOpen(true) }
  const pick = (v: string) => { setOpen(false); trigger.current?.focus(); onChange(v) }
  useEffect(() => { if (open) pop.current?.querySelector<HTMLElement>(`[data-d="${iso(focus)}"]`)?.focus() }, [open, focus])
  const first = new Date(focus.getFullYear(), focus.getMonth(), 1)
  const start = addDays(first, -((first.getDay() + 6) % 7))
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const keys = (e: React.KeyboardEvent) => {
    const by: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (by[e.key]) { e.preventDefault(); setFocus(f => addDays(f, by[e.key])) }
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); setFocus(f => new Date(f.getFullYear(), f.getMonth() + (e.key === 'PageUp' ? -1 : 1), Math.min(f.getDate(), 28))) }
  }
  const month = (n: number) => setFocus(f => new Date(f.getFullYear(), f.getMonth() + n, 1))
  const nav = 'w-7 h-7 grid place-items-center rounded-lg text-text-muted hover:bg-bg-hover hover:text-text-primary cursor-pointer'
  const quick = 'flex-1 h-7 rounded-lg text-[12px] text-text-secondary hover:bg-bg-hover cursor-pointer'
  return (
    <>
      <button ref={trigger} type="button" aria-label={chosen ? `${label}: ${chosen.toDateString()}` : label} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); show() } }}
        className={`${FIELD} ${className}`}>
        <span className={`min-w-0 truncate font-mono tabular-nums ${chosen ? '' : 'text-text-muted font-sans'}`}>{chosen ? value.slice(5).replace('-', '/') : placeholder}</span>
        <svg aria-hidden viewBox="0 0 14 14" className="w-3.5 h-3.5 flex-shrink-0 text-text-muted" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"><rect x="1.5" y="2.5" width="11" height="10" rx="2" /><path d="M1.5 5.5h11M4.5 1v3M9.5 1v3" /></svg>
      </button>
      {createPortal(
        <AnimatePresence>{open && pos && (
          <motion.div ref={pop} role="dialog" aria-label={label} {...popover(pos.origin)} onKeyDown={keys}
            style={{ transformOrigin: pos.origin, position: 'fixed', left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width }}
            className={`${POP} !p-2`}>
            <div className="flex items-center gap-1 mb-1">
              <button type="button" aria-label="Previous month" onClick={() => month(-1)} className={nav}>‹</button>
              <div className="flex-1 text-center text-[13px] font-semibold text-text-primary" aria-live="polite">{focus.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</div>
              <button type="button" aria-label="Next month" onClick={() => month(1)} className={nav}>›</button>
            </div>
            <div role="grid" className="grid grid-cols-7 gap-0.5 text-center">
              {WEEK.map(w => <div key={w} className="text-[10.5px] text-text-muted py-1">{w}</div>)}
              {days.map(d => {
                const v = iso(d), sel = value === v, now = v === iso(today), out = d.getMonth() !== focus.getMonth()
                return (
                  <button key={v} type="button" data-d={v} tabIndex={v === iso(focus) ? 0 : -1} aria-label={d.toDateString()} aria-pressed={sel}
                    onClick={() => pick(v)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(v) } }}
                    className={`h-8 rounded-lg text-[12.5px] tabular-nums cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60
                      ${sel ? 'bg-accent text-text-on-purple font-semibold' : now ? 'text-accent font-semibold hover:bg-bg-hover' : out ? 'text-text-muted/50 hover:bg-bg-hover' : 'text-text-primary hover:bg-bg-hover'}`}>
                    {d.getDate()}
                  </button>
                )
              })}
            </div>
            <div className="flex gap-1 mt-1.5 pt-1.5 border-t border-border">
              <button type="button" onClick={() => pick(iso(today))} className={quick}>Today</button>
              <button type="button" onClick={() => pick(iso(addDays(today, 1)))} className={quick}>Tomorrow</button>
              {value && <button type="button" onClick={() => pick('')} className={quick}>Clear</button>}
            </div>
          </motion.div>
        )}</AnimatePresence>,
        document.body
      )}
    </>
  )
}
