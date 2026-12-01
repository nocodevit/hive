import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CHAT, CRUSH, FONT_MONO } from './crush-styles'

const HL_ALL = 'hive-find'
const HL_CUR = 'hive-find-current'

/** Every case-insensitive hit of `query` inside visible text under `root`, in document order. */
export function findRanges(root: HTMLElement, query: string): Range[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const out: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => {
      const p = n.parentElement
      if (!p || p.closest('[data-chat-find-skip]')) return NodeFilter.FILTER_REJECT
      if ((p as any).checkVisibility && !(p as any).checkVisibility()) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    }
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.nodeValue || '').toLowerCase()
    for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
      const r = document.createRange()
      r.setStart(n, i)
      r.setEnd(n, i + q.length)
      out.push(r)
    }
  }
  return out
}

function paint(all: Range[], cur: Range | undefined) {
  const reg = (globalThis as any).CSS?.highlights
  const H = (globalThis as any).Highlight
  if (!reg || !H) return
  if (all.length) reg.set(HL_ALL, new H(...all)); else reg.delete(HL_ALL)
  if (cur) reg.set(HL_CUR, new H(cur)); else reg.delete(HL_CUR)
}

/** Find bar for one chat: highlights hits in the timeline and scrolls to the current one. */
export function ChatFind({ scrollRef, version, onClose }: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  version: unknown
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [ranges, setRanges] = useState<Range[]>([])
  const [idx, setIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { inputRef.current?.focus() }, [])
  useEffect(() => {
    const focus = () => { inputRef.current?.focus(); inputRef.current?.select() }
    window.addEventListener('hive:chat-find-focus', focus)
    return () => window.removeEventListener('hive:chat-find-focus', focus)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => {
      const root = scrollRef.current
      const next = root ? findRanges(root, query) : []
      setRanges(next)
      setIdx(i => (next.length ? Math.min(i, next.length - 1) : 0))
    }, 120)
    return () => clearTimeout(t)
  }, [query, version, scrollRef])

  useEffect(() => { setIdx(0) }, [query])

  const cur = ranges[idx]
  useLayoutEffect(() => { paint(ranges, cur) }, [ranges, cur])
  useEffect(() => () => paint([], undefined), [])

  const scrolledKey = useRef('')
  useEffect(() => {
    const key = `${query}|${idx}`
    if (!cur || scrolledKey.current === key) return
    scrolledKey.current = key
    const el = cur.startContainer.parentElement
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [cur])

  const step = (d: number) => {
    if (!ranges.length) return
    setIdx(i => (i + d + ranges.length) % ranges.length)
  }

  const btn: React.CSSProperties = {
    background: 'transparent', border: 'none', color: CHAT.muted, cursor: 'pointer',
    width: 22, height: 22, borderRadius: 6, fontSize: 12, lineHeight: '22px', padding: 0
  }

  return (
    <div role="search" aria-label="Find in chat" data-chat-find-skip style={{
      position: 'absolute', top: 8, right: 28, zIndex: 20,
      display: 'flex', alignItems: 'center', gap: 4,
      padding: '4px 6px 4px 10px', borderRadius: 10,
      background: CHAT.surface, border: `1px solid ${CRUSH.Charcoal}`,
      boxShadow: '0 6px 20px rgba(0,0,0,.28)', fontFamily: FONT_MONO, fontSize: 12
    }}>
      <span aria-hidden style={{ color: CHAT.muted }}>⌕</span>
      <input
        ref={inputRef}
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1) }
        }}
        placeholder="Find in chat"
        aria-label="Find in chat"
        style={{
          width: 180, background: 'transparent', border: 'none', outline: 'none',
          color: CHAT.ink, fontFamily: FONT_MONO, fontSize: 12
        }}
      />
      <span aria-live="polite" style={{ color: query && !ranges.length ? CRUSH.Sriracha : CHAT.muted, minWidth: 44, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {query.trim() ? (ranges.length ? `${idx + 1}/${ranges.length}` : 'No match') : ''}
      </span>
      <button type="button" aria-label="Previous match" title="Previous (⇧↵)" style={btn} disabled={!ranges.length} onClick={() => step(-1)}>↑</button>
      <button type="button" aria-label="Next match" title="Next (↵)" style={btn} disabled={!ranges.length} onClick={() => step(1)}>↓</button>
      <button type="button" aria-label="Close find" title="Close (Esc)" style={btn} onClick={onClose}>✕</button>
    </div>
  )
}
