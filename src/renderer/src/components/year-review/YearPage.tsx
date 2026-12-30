import { useEffect, useRef, useState, type ReactNode } from 'react'
import { badgesOf, dayLabel, num, unitOf, type YearReview, type YearStory } from '../../../../shared/year-review'
import '../../assets/year.css'
import { paint } from '../GlassFX'
import { Agents, Badges, Facts, Heat, Hours, Months, Pane, Projects, Words, clock, one, peakHour, since, statsOf } from './parts'
import { YearShare } from './YearShare'
import { useYearState } from './useYear'

type Writer = { story: YearStory | null; busy: boolean; error: string; write: () => void }

function Story({ r, w }: { r: YearReview; w: Writer }) {
  const [copied, setCopied] = useState(false)
  if (!w.story) return (
    <div className="yr-empty">
      <p>{w.busy ? 'Butler is writing. About a minute.' : 'Warm, inspiring, a little funny. Written from these numbers only, never your chats.'}</p>
      {w.error && <p role="alert" className="text-status-danger">Butler could not write it. Try again.</p>}
      <button className="yr-btn go" disabled={w.busy} onClick={w.write}>{w.busy ? 'Writing' : 'Write my year'}</button>
    </div>
  )
  const { story, next, stray, at } = w.story
  const copy = () => { void navigator.clipboard.writeText(`${story}\n\n${r.year + 1}\n${next.map(n => `- ${n}`).join('\n')}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  return (
    <div className="yr-story">
      {story.split(/\n\s*\n/).map(p => <p key={p}>{p}</p>)}
      <h3>For {r.year + 1}</h3>
      <ol>{next.map(n => <li key={n}>{n}</li>)}</ol>
      <div className="yr-ok">
        <span>{stray.length ? `Check these numbers: ${stray.join(', ')}` : `✓ Every number matches the count${new Date(at).toDateString() === new Date(r.countedAt).toDateString() ? '' : ` of ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`}`}</span>
        <button className="yr-btn sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        <button className="yr-btn sm" disabled={w.busy} onClick={w.write}>{w.busy ? 'Writing' : 'Write again'}</button>
        {w.error && <span role="alert" className="text-status-danger">Could not write it again.</span>}
      </div>
    </div>
  )
}

function Overview({ r, w }: { r: YearReview; w: Writer }) {
  return (
    <div className="yr-grid">
      <Pane className="hero"><div className="yr-num yr-year">{r.year}</div>{statsOf(r).map(([n, l]) => <div key={l}><span className="yr-num">{n}</span><small>{l === 'agents' ? `agents, ${r.projects} ${one(r.projects, 'projects')}` : l}</small></div>)}</Pane>
      <Pane className="s12" title="Every day" note={[unitOf(r), r.commits ? '' : since(r)].filter(Boolean).join(' ')}><div className="yr-heat"><Heat r={r} /><Facts r={r} /></div></Pane>
      <Pane className="s5" title="Most active projects" note={since(r)}><Projects r={r} /></Pane>
      <Pane className="s4" title="Month by month" note="still in Hive"><Months r={r} /></Pane>
      <Pane className="s3" title="When you work" note="local time"><Hours r={r} height={270} /></Pane>
      <Pane className="s7" title="Achievements"><Badges r={r} /></Pane>
      <Pane className="s5" title="What you said most" note={since(r)}><Words r={r} scale={1.1} /></Pane>
      <Pane className="s5" title="Agents you talked to most" note="messages"><Agents r={r} /></Pane>
      <Pane className="s7" title="Your year, by Butler"><Story r={r} w={w} /></Pane>
    </div>
  )
}

interface Slide { big: string; line: string; sub?: string; body: ReactNode; words?: boolean }
function slidesOf(r: YearReview, w: Writer): Slide[] {
  const main = r.commits ?? r.messages, p = r.topProjects[0], a = r.topAgents[0], said = r.words.find(x => !x.locked)
  const top = r.months.reduce((b, m, i) => (m.agents > r.months[b].agents ? i : b), 0)
  const out: (Slide | false)[] = [
    { big: num(main), line: `${unitOf(r)} in one year`, sub: r.top ? `${r.activeDays} active days. ${dayLabel(r.top.date)} was the busiest, with ${num(r.top.n)}.` : undefined, body: <div className="grid gap-5"><Heat r={r} to={5} /><Heat r={r} from={6} /></div> },
    !!p && { big: p.name, words: true, line: 'was your most active project', sub: `${num(p.messages)} messages on ${p.activeDays} days${p.commits ? `, ${num(p.commits)} commits` : ''}.`, body: <Projects r={r} /> },
    r.hours.some(Boolean) && { big: `${peakHour(r)}:00`, line: 'is when you work most', sub: r.latest ? `Your latest night ended at ${clock(r.latest.time)} on ${dayLabel(r.latest.date)}.` : undefined, body: <Hours r={r} height={190} /> },
    { big: num(r.agents), line: `${one(r.agents, 'agents')} in your Hive`, sub: `${r.projects} ${one(r.projects, 'projects')}.${r.months[top].agents ? ` ${new Date(r.year, top).toLocaleDateString('en-US', { month: 'long' })} brought the most new agents, ${r.months[top].agents}.` : ''}`, body: <Months r={r} /> },
    !!a && { big: a.name, words: true, line: 'is the agent you talked to most', sub: `${[a.role, a.project].filter(Boolean).join(' in ')}. ${num(a.messages)} messages.`, body: <Agents r={r} /> },
    !!said && { big: said.w, words: true, line: 'is what you said most', sub: `${num(said.n)} times.${r.words.some(x => x.locked) ? ' The loudest ones stay on this Mac.' : ''}`, body: <Words r={r} scale={1.1} /> },
    { big: String(badgesOf(r).length), line: one(badgesOf(r).length, 'achievements'), body: <Badges r={r} /> },
    { big: String(r.year), line: 'in Butler’s words', body: <><h2>Your year, by Butler</h2><Story r={r} w={w} /></> }
  ]
  return out.filter((s): s is Slide => !!s)
}

function Slides({ r, w, onDone }: { r: YearReview; w: Writer; onDone: () => void }) {
  const [at, setAt] = useState(0)
  const slides = slidesOf(r, w), last = at === slides.length - 1
  const go = (n: number) => (n >= slides.length ? onDone() : setAt(Math.max(0, n)))
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1) }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <div className="yr-slides">
      {slides.map((s, i) => (
        <section key={s.line} className={`yr-slide ${i === at ? 'on' : i < at ? 'was' : ''}`} {...(i === at ? {} : { inert: '' })} aria-label={`${s.big} ${s.line}`}>
          <div className="min-w-0"><div className={`yr-num big ${s.words || s.big.length > 6 ? 'w' : ''}`}>{s.big}</div><h3>{s.line}</h3>{s.sub && <p>{s.sub}</p>}</div>
          <Pane>{s.body}</Pane>
        </section>
      ))}
      <nav className="yr-pages" aria-label="Pages">
        <button className="yr-btn round" aria-label="Previous" disabled={!at} onClick={() => go(at - 1)}>‹</button>
        {slides.map((s, i) => <button key={s.line} className={`dot ${i === at ? 'on' : ''}`} aria-label={`Page ${i + 1}`} aria-current={i === at} onClick={() => setAt(i)} />)}
        <button className={`yr-btn ${last ? 'go' : 'round'}`} aria-label={last ? 'See it all' : 'Next'} onClick={() => go(at + 1)}>{last ? 'See it all' : '›'}</button>
      </nav>
    </div>
  )
}

/** 🏆 The year in Hive: page by page the first time, the overview from then on. */
export function YearPage({ year, onClose }: { year: number; onClose: () => void }) {
  const y = useYearState(year), r = y.state?.review
  const [slides, setSlides] = useState<boolean | null>(null), [share, setShare] = useState(false)
  const wall = useRef<HTMLCanvasElement>(null), page = useRef<HTMLDivElement>(null)
  useEffect(() => { if (y.state && slides === null) { setSlides(!y.state.seen); page.current?.focus() } }, [y.state, slides])
  const leave = () => { y.seen(); onClose() }
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; e.stopPropagation(); share ? setShare(false) : leave() }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  useEffect(() => {
    const c = wall.current
    if (!c) return
    const draw = () => paint(c)
    draw()
    const o = new MutationObserver(draw)
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette', 'data-theme', 'data-style'] })
    window.addEventListener('resize', draw)
    return () => { o.disconnect(); window.removeEventListener('resize', draw) }
  }, [])
  const w: Writer = { story: y.state?.story ?? null, busy: y.busy === 'write', error: y.busy ? '' : y.error, write: () => { void y.write() } }
  return (
    <div ref={page} tabIndex={-1} className="yr no-drag" role="dialog" aria-modal aria-label={`${year} in Hive`}>
      <canvas ref={wall} className="yr-wall" aria-hidden />
      <header className="yr-bar">
        <h1><span className="mr-2" aria-hidden>🎩</span>{year} in Hive</h1><small>Here until Jan 2</small>
        <span className="flex-1" />
        {slides === false && <button className="yr-btn" onClick={() => setSlides(true)}>Replay</button>}
        {r && <button className="yr-btn go" onClick={() => setShare(true)}>Save image</button>}
        <button className="yr-btn round" aria-label="Close" onClick={leave}>✕</button>
      </header>
      {r && slides !== null && (slides
        ? <Slides r={r} w={w} onDone={() => { y.seen(); setSlides(false) }} />
        : <main className="yr-scroll"><Overview r={r} w={w} /></main>)}
      {r && share && <YearShare r={r} onClose={() => setShare(false)} />}
    </div>
  )
}
