import { useCallback, useEffect, useState } from 'react'
import { reviewYear, type YearProgress, type YearState } from '../../../../shared/year-review'

/** The year on offer now, or null outside Dec 20 – Jan 2. Leaves by itself at midnight. */
export function useOpenYear(): number | null {
  const [year, setYear] = useState(() => reviewYear())
  useEffect(() => {
    const look = () => setYear(reviewYear())
    const t = setInterval(look, 30_000)
    window.addEventListener('focus', look)
    return () => { clearInterval(t); window.removeEventListener('focus', look) }
  }, [])
  return year
}

const CHANGED = 'hive:year-changed'
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

export function useYearState(year: number | null) {
  const [state, setState] = useState<YearState | null>(null)
  const [progress, setProgress] = useState<YearProgress | null>(null)
  const [busy, setBusy] = useState<'count' | 'write' | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (year === null) return
    const load = () => { void window.api.year.state(year).then(setState).catch(() => {}) }
    load()
    window.addEventListener(CHANGED, load)
    const off = window.api.year.onProgress(setProgress)
    return () => { window.removeEventListener(CHANGED, load); off() }
  }, [year])

  const run = useCallback(async (kind: 'count' | 'write') => {
    if (year === null) return false
    setBusy(kind); setError('')
    const r = await window.api.year[kind](year)
    setBusy(null); setProgress(null)
    if (r.ok) window.dispatchEvent(new Event(CHANGED))
    else setError(r.error)
    return r.ok
  }, [year])
  /** Counted today: open at once. Otherwise count first (a few seconds). */
  const ready = !!state?.review && sameDay(state.review.countedAt, Date.now())
  const seen = useCallback(() => { if (year !== null) void window.api.year.seen(year).then(() => window.dispatchEvent(new Event(CHANGED))) }, [year])
  return { state, progress, busy, error, ready, count: () => run('count'), write: () => run('write'), seen }
}
