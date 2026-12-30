import type { ReactNode } from 'react'
import { NoteTag } from '../../noteTag'
import { MONTHS, badgesOf, dayLabel, dayValue, num, unitOf, type Badge, type BadgeIcon, type YearReview } from '../../../../shared/year-review'

/** Every chart and list of the year in review, shared by the overview, the slides and the posters. */

export const hexagon = (x: number, y: number, r: number) =>
  [0, 1, 2, 3, 4, 5].map(i => { const a = (Math.PI / 3) * i - Math.PI / 2; return `${i ? 'L' : 'M'}${(x + r * Math.cos(a)).toFixed(1)} ${(y + r * Math.sin(a)).toFixed(1)}` }).join('') + 'Z'
const pad = (n: number) => String(n).padStart(2, '0')
export const one = (n: number, unit: string) => (n === 1 ? unit.replace(/s$/, '') : unit)
export const since = (r: YearReview) => { const m = r.months.findIndex(x => x.messages !== null); return m > 0 ? `since ${MONTHS[m]}` : '' }
export const clock = (t: string) => `${t.replace(/^0:/, '12:')} am`
export const gb = (b: number) => (b >= 1e8 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.max(b ? 1 : 0, Math.round(b / 1e6))} MB`)

export const Pane = ({ className = '', title, note, children }: { className?: string; title?: string; note?: string; children: ReactNode }) => (
  <section className={`yr-pane ov-panel ${className}`} aria-label={title}>
    {title && <h2>{title}{note && <small>{note}</small>}</h2>}
    {children}
  </section>
)

/** Each day a cell of the comb; four shades, split where the year itself splits. */
export function Heat({ r, from = 0, to = 11 }: { r: YearReview; from?: number; to?: number }) {
  const by = new Map(r.days.map(d => [d[0], dayValue(r, d)]))
  const sorted = [...by.values()].filter(Boolean).sort((a, b) => a - b)
  const cut = [0.35, 0.65, 0.9].map(q => sorted[Math.floor(q * (sorted.length - 1))] ?? 0)
  const cells: ReactNode[] = []
  const first = new Date(r.year, from, 1).getDay()
  let n = first, month = -1
  for (const d = new Date(r.year, from, 1); d.getFullYear() === r.year && d.getMonth() <= to; d.setDate(d.getDate() + 1), n++) {
    const iso = `${r.year}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, v = by.get(iso) ?? 0
    const x = 10 + Math.floor(n / 7) * 19 + ((n % 7) % 2) * 9.5, y = 28 + (n % 7) * 16.6
    if (d.getMonth() !== month) { month = d.getMonth(); cells.push(<text key={`m${month}`} x={x - 6} y="10">{MONTHS[month]}</text>) }
    cells.push(<path key={iso} className={`yr-hx l${v ? 1 + cut.filter(c => v > c).length : 0}`} d={hexagon(x, y, 9.6)}><title>{`${dayLabel(iso)}: ${num(v)} ${one(v, unitOf(r))}`}</title></path>)
  }
  return <svg viewBox={`0 0 ${Math.ceil(n / 7) * 19 + 16} 138`} width="100%" role="img" aria-label={`Every day of ${r.year}`}>{cells}</svg>
}

export const peakHour = (r: YearReview) => r.hours.indexOf(Math.max(...r.hours))
export function Hours({ r, height = 110 }: { r: YearReview; height?: number }) {
  const max = Math.max(1, ...r.hours), peak = peakHour(r)
  return (
    <svg viewBox={`0 0 360 ${height + 22}`} width="100%" role="img" aria-label="Work by hour of the day">
      {r.hours.map((v, h) => { const q = Math.max(2, (v / max) * (height - 16)); return <rect key={h} x={h * 15} y={height - q} width="11" height={q} rx="3" className={h === peak ? 'l4' : 'l2'}><title>{`${h}:00, ${num(v)}`}</title></rect> })}
      {[0, 6, 12, 18].map(h => <text key={h} x={h * 15} y={height + 17}>{h}:00</text>)}
      <text x={Math.max(34, peak * 15 + 11)} y="10" textAnchor="end" className="yr-strong">{peak}:00</text>
    </svg>
  )
}

export function Months({ r }: { r: YearReview }) {
  const f = Math.max(0, r.months.findIndex(m => m.projects || m.agents || m.activeDays)), ms = r.months.slice(f)
  const rows: [string, (number | null)[]][] = [
    ['New projects', ms.map(m => m.projects)], ['New agents', ms.map(m => m.agents)],
    ['Active days', ms.map(m => (!r.commits && m.messages === null ? null : m.activeDays))], ['Messages', ms.map(m => m.messages)]
  ]
  const step = Math.min(34, 334 / ms.length), w = step - 10
  return (
    <svg viewBox="0 0 430 236" width="100%" role="img" aria-label="Month by month">
      {rows.map(([name, a], i) => {
        const y = i * 54, max = Math.max(1, ...a.map(v => v ?? 0))
        return (
          <g key={name}>
            <text x="0" y={y + 36} className="yr-name">{name}</text>
            {a.map((v, j) => {
              const x = 96 + j * step, q = v ? Math.max(3, (v / max) * 28) : 0
              return v === null
                ? <path key={j} d={`M${x + w / 2 - 4} ${y + 45}h8`} className="yr-none"><title>No record</title></path>
                : <g key={j}><rect x={x} y={y + 46 - q} width={w} height={q} rx="4" className={v === max ? 'l4' : 'l2'} />{v > 0 && <text x={x + w / 2} y={y + 41 - q} textAnchor="middle" className={v === max ? 'yr-strong yr-s' : 'yr-s'}>{v > 999 ? `${(v / 1000).toFixed(1)}k` : v}</text>}</g>
            })}
          </g>
        )
      })}
      {ms.map((_, j) => <text key={j} x={96 + j * step + w / 2} y="228" textAnchor="middle" className={step < 28 ? 'yr-s' : ''}>{MONTHS[f + j]}</text>)}
    </svg>
  )
}

const Bar = ({ part }: { part: number }) => <i style={{ width: `calc((100% - 30px) * ${part})` }} />
export function Projects({ r }: { r: YearReview }) {
  const max = Math.max(1, r.topProjects[0]?.messages ?? 0), git = !!r.commits
  return (
    <div className={git ? 'yr-git' : ''}>
      <div className="yr-row head"><span /><span /><span>Messages</span><span>Chats</span>{git && <span>Commits</span>}</div>
      {r.topProjects.map((p, i) => (
        <div key={p.id} className="yr-row"><span className="k">{i + 1}</span><b title={`${p.name}, ${p.activeDays} active days`}>{p.name}</b><span>{num(p.messages)}</span><span>{gb(p.bytes)}</span>{git && <span>{p.commits ? num(p.commits) : ''}</span>}<Bar part={p.messages / max} /></div>
      ))}
    </div>
  )
}
export function Agents({ r }: { r: YearReview }) {
  const max = Math.max(1, r.topAgents[0]?.messages ?? 0)
  return (
    <>{r.topAgents.map((a, i) => (
      <div key={a.id} className="yr-row agent">
        <span className="k">{i + 1}</span>
        <div className="min-w-0"><div className="flex items-center gap-2 min-w-0"><b>{a.name}</b>{a.note && <NoteTag id={a.id} note={a.note} color={a.noteColor} solid={a.noteSolid} />}</div><small>{[a.role, a.project].filter(Boolean).join(' · ')}</small></div>
        <span>{num(a.messages)}</span><Bar part={a.messages / max} />
      </div>
    ))}</>
  )
}

const Lock = () => <svg viewBox="0 0 12 14" width="10" className="yr-lock" role="img" aria-label="Only on this Mac"><rect x="1.5" y="6" width="9" height="7" rx="1.5" /><path d="M3.5 6V4a2.5 2.5 0 0 1 5 0v2" /></svg>
/** The more it was said, the bigger it stands. Shared images leave the locked ones out. */
export function Words({ r, scale = 1, shared, max = 99 }: { r: YearReview; scale?: number; shared?: boolean; max?: number }) {
  const list = r.words.filter(w => !shared || !w.locked).slice(0, max), top = Math.max(1, ...list.map(w => w.n))
  return (
    <div className="yr-words">
      {list.map(w => { const q = w.n / top; return <span key={w.w} style={{ fontSize: Math.round((14 + Math.sqrt(q) * 26) * scale), color: `var(--${q > 0.75 ? 'accent' : q > 0.4 ? 'text-primary' : 'text-secondary'})` }}>{w.w}<sup>{num(w.n)}</sup>{w.locked && <Lock />}</span> })}
    </div>
  )
}

const ICON: Record<BadgeIcon, string> = {
  star: 'M29 22v22M18 33h22M21 25l16 16M37 25 21 41', moon: 'M36 38a12 12 0 1 1-9-16 10 10 0 0 0 9 16Z', flame: 'M20 41l6-7 5 4 8-14M33 24h6v6', bolt: 'M31 20 21 35h8l-2 11 10-15h-8Z',
  hive: 'M29 21l6 3.5v7L29 35l-6-3.5v-7ZM22 35l5 3v6M36 35l-5 3v6', box: 'M19 27l10-5 10 5v12l-10 5-10-5ZM19 27l10 5 10-5M29 32v12', chat: 'M19 24h20v14H28l-5 5v-5h-4Z', heat: 'M29 21v14M29 41v1.5', home: 'M19 32l10-9 10 9M22 30v13h14V30'
}
export const BadgeMark = ({ icon }: { icon: BadgeIcon }) => <svg viewBox="0 0 58 66" className="yr-mark" aria-hidden><path className="o" d={hexagon(29, 33, 28)} strokeLinejoin="round" /><path className="g" d={ICON[icon]} /></svg>
export const Badges = ({ r }: { r: YearReview }) => (
  <div className="yr-badges">{badgesOf(r).map((b: Badge) => <div key={b.title}><BadgeMark icon={b.icon} /><b>{b.title}{b.locked && <Lock />}</b>{b.note}</div>)}</div>
)

export const statsOf = (r: YearReview): [string, string][] => [
  ...(r.commits ? [[num(r.commits), one(r.commits, 'commits')] as [string, string]] : []),
  [num(r.messages), one(r.messages, 'messages')],
  [num(r.activeDays), one(r.activeDays, 'active days')],
  ...(r.commits ? [] : [[gb(r.bytes), 'of chats'] as [string, string]]),
  [num(r.agents), one(r.agents, 'agents')]
]
export function Facts({ r }: { r: YearReview }) {
  const f: [string, string][] = []
  if (r.top) f.push([dayLabel(r.top.date), `Busiest day, ${num(r.top.n)} ${one(r.top.n, unitOf(r))}`])
  f.push([`${r.streak} ${one(r.streak, 'days')}`, 'Longest streak'])
  if (r.latest) f.push([clock(r.latest.time), `Latest night, ${dayLabel(r.latest.date)}`])
  if (r.longestChat) f.push([`${r.longestChat.days} days`, `Longest chat, with ${r.longestChat.agent}`])
  return <div className="yr-facts">{f.map(([b, s]) => <div key={s}><b>{b}</b><small>{s}</small></div>)}</div>
}
