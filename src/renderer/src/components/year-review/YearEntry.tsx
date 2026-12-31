import { hexagon } from '../../../../shared/hexagon'
import { useOpenYear, useYearState } from './useYear'

/** 🏆 The way into the year in review: pinned above the Butler chat until Jan 2. */
export function YearEntry({ onOpen }: { onOpen: () => void }) {
  const year = useOpenYear()
  const y = useYearState(year)
  if (year === null || !y.state) return null
  const small = y.state.seen && !y.busy && !y.error
  const open = async () => { if (y.ready || await y.count()) onOpen() }
  const p = y.progress, part = p?.total ? p.done / p.total : 0
  // Commits take the first tenth of the bar, the chats the rest.
  const done = !p ? 0 : p.step === 'commits' ? part * 0.1 : 0.1 + part * 0.9
  const gb = (n: number) => (n / 1e9).toFixed(1)
  return (
    <section aria-label={`Your ${year} in Hive`} className={`mx-3 mt-1 mb-1 rounded-xl bg-accent-subtle flex flex-col gap-2 ${small ? 'px-3 py-1.5' : 'px-3 py-2.5'}`}>
      <div className="flex items-center gap-3">
        <svg viewBox="0 0 58 66" width={small ? 16 : 34} className="flex-shrink-0 text-accent" aria-hidden>
          <path d={hexagon(29, 33, 30, { soft: 0.31 })} fill="currentColor" />
          {!small && <text x="29" y="40" textAnchor="middle" fontSize="19" fontWeight="700" fill="var(--text-on-purple)">{String(year).slice(2)}</text>}
        </svg>
        <div className="flex-1 min-w-0">
          <b className={`block font-semibold text-text-primary truncate ${small ? 'text-[13px]' : 'text-[14px]'}`}>{y.busy ? 'Counting your year' : `Your ${year} in Hive`}</b>
          {!small && (
            <span className="block text-[12px] text-text-secondary truncate">
              {y.error ? 'Could not count, try again' : !y.busy ? 'Here until Jan 2' : p?.step === 'chats' ? `Chats, ${gb(p.done)} of ${gb(p.total)} GB` : 'Commits'}
            </span>
          )}
        </div>
        {y.busy
          ? <span className="font-mono text-[12px] text-text-secondary tabular-nums">{Math.round(done * 100)}%</span>
          : <button onClick={() => { void open() }} title={y.error || undefined} aria-label={`Open your ${year} in Hive`} className={`rounded-lg bg-accent text-text-on-purple text-[12px] font-semibold cursor-pointer ${small ? 'px-2.5 py-0.5' : 'px-3 py-1'}`}>Open</button>}
      </div>
      {y.busy && <div role="progressbar" aria-valuenow={Math.round(done * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Counting your year" className="h-1 rounded-full bg-bg-secondary overflow-hidden"><i className="block h-full w-full bg-accent origin-left transition-transform duration-200" style={{ transform: `scaleX(${done})` }} /></div>}
    </section>
  )
}
