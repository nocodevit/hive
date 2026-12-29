// Overview — the owner's decision desk across all projects.
//   1) Decide: what agents ask (question, permission) and Butler's approve cards, answered right here
//   2) Activity: newest first, what each agent was told and what it said last
//   3) The hive: every agent as a cell, as in Remote View
// The rows come from main's viewAgents(), the same source Remote View reads.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import type { ViewAgent } from '../../../main/remoteView/server'
import { nameOf, needsYou, restOf, type ApprovalCard } from '../../../shared/approval-card'
import hexUrl from '../../../main/remoteView/web/hex.svg?url'
import type { Agent, Project } from '../types'
import { row as rowMotion } from '../lib/motion'
import { AvatarPreview } from './AvatarEditor'
import { confirmDialog } from './ConfirmDialog'

interface OverviewPageProps {
  projects: Project[]
  agents: Agent[]
  activeTerminals: Set<string>
  activeHandoffAgentIds: Set<string>
  onOpenAgent: (agent: Agent) => void
  onOpenButler: (tab?: 'approve') => void
  onCloseSession: (agentId: string) => void | Promise<void>
  onSwitchProject: (projectId: string) => void
  onClose: () => void
}

/** decide: blocked until the owner answers. replied: its turn ended, the owner reads. */
export type Kind = 'decide' | 'working' | 'replied' | 'idle' | 'off'
export function kindOf(a: ViewAgent): Kind {
  if (a.state !== 'needs') return a.state
  return a.question || a.permissions.length || a.ask ? 'decide' : 'replied'
}

const DAY = 86_400_000
const POLL_MS = 2000
const WHY: Record<string, string> = { already_answered: 'Already answered', bad_answer: 'Answer every question', no_session: 'Chat is not running' }
const LABEL: Record<Kind, string> = { decide: 'Needs you', working: 'Working', replied: 'Replied', idle: 'Idle', off: 'Off' }
const TONE: Record<Kind, string> = { decide: 'text-status-waiting', working: 'text-status-working', replied: 'text-status-waiting', idle: 'text-text-muted', off: 'text-text-muted' }
const DOT: Record<Kind, string> = { decide: 'bg-status-waiting', working: 'bg-status-working', replied: 'ring-[1.5px] ring-inset ring-status-waiting', idle: 'bg-status-done', off: 'bg-status-done' }

function ago(ms: number): string {
  if (!ms) return ''
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

function useDesk() {
  const [rows, setRows] = useState<ViewAgent[] | null>(null)
  const [cards, setCards] = useState<ApprovalCard[]>([])
  const last = useRef('')
  const refresh = useCallback(async () => {
    const next = await window.api.overview.agents().catch(() => null)
    const key = JSON.stringify(next)
    if (!next || key === last.current) return
    last.current = key
    setRows(next)
  }, [])
  useEffect(() => {
    void refresh()
    const t = setInterval(() => { if (!document.hidden) void refresh() }, POLL_MS)
    return () => clearInterval(t)
  }, [refresh])
  useEffect(() => {
    let live = true
    void window.api.approvals.list().then(l => { if (live) setCards(l as ApprovalCard[]) }).catch(() => {})
    const off = window.api.approvals.onChange(l => setCards(l as ApprovalCard[]))
    return () => { live = false; off() }
  }, [])
  return { rows, cards, refresh }
}

export function OverviewPage(p: OverviewPageProps) {
  const { onClose } = p
  const { rows, cards, refresh } = useDesk()
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const all = (rows ?? []).map(a => ({ a, kind: kindOf(a) }))
  const byTime = [...all].sort((x, y) => y.a.updatedAt - x.a.updatedAt)
  const of = (k: Kind) => byTime.filter(x => x.kind === k)
  // The one that has waited longest is first.
  const decide = of('decide').reverse()
  const recent = byTime.filter(x => x.kind === 'idle' || (x.kind === 'off' && Date.now() - x.a.updatedAt < DAY))
  const agentOf = (id: string) => p.agents.find(x => x.id === id)
  const open = (id: string) => {
    if (id === 'butler') return p.onOpenButler()
    const a = agentOf(id)
    if (a) p.onOpenAgent(a)
  }
  const total = decide.length + (cards.length ? 1 : 0)
  // Only panes that are open and not in the middle of something.
  const ready = p.agents.filter(a => p.activeTerminals.has(a.id) && all.some(x => x.a.agentId === a.id && (x.kind === 'replied' || x.kind === 'idle')))
  const closeReady = async () => {
    const ok = await confirmDialog({ title: `Close ${ready.length} ready session${ready.length > 1 ? 's' : ''}?`, message: 'Agents that work or ask you something stay open. Click an agent to start it again.', confirmLabel: 'Close all ready', cancelLabel: 'Keep' })
    if (!ok) return
    // An agent may have started a turn while the box was open.
    const now = await window.api.overview.agents()
    for (const a of ready) if (now.some(x => x.agentId === a.id && ['replied', 'idle'].includes(kindOf(x)))) void p.onCloseSession(a.id)
  }
  const closeOne = async (a: Agent) => {
    if (await confirmDialog({ title: 'Close this Claude session?', message: `Close ${a.name}'s session and free its memory. Click the agent to start it again.`, confirmLabel: 'Close session', cancelLabel: 'Keep open' })) void p.onCloseSession(a.id)
  }
  const line = ({ a, kind }: { a: ViewAgent; kind: Kind }) => {
    const own = agentOf(a.agentId)
    return <ActivityRow key={a.agentId} a={a} kind={kind} agent={own} loop={p.activeHandoffAgentIds.has(a.agentId)} onOpen={() => open(a.agentId)}
      onProject={own && (() => p.onSwitchProject(own.projectId))}
      onClose={own && p.activeTerminals.has(own.id) && (kind === 'replied' || kind === 'idle') ? () => void closeOne(own) : undefined} />
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="ov h-full overflow-y-auto bg-bg-primary">
        <div className="max-w-[1400px] mx-auto px-7 py-6 space-y-5">
          <div className="flex items-center gap-5">
            <h1 className="text-2xl font-heading font-bold text-text-primary">Overview</h1>
            <div className="flex items-center gap-4 text-[13px] text-text-muted" aria-label="Agents by state">
              {(['decide', 'working', 'replied', 'idle', 'off'] as Kind[]).map(k => (
                <span key={k} className="flex items-center gap-1.5 whitespace-nowrap">
                  <i className={`w-2 h-2 rounded-full ${DOT[k]}`} />
                  <b className={`font-mono tabular-nums ${k === 'decide' && of(k).length ? 'text-status-waiting' : 'text-text-primary'}`}>{of(k).length}</b>{LABEL[k]}
                </span>
              ))}
            </div>
            <button type="button" onClick={onClose} aria-label="Close Overview" title="Close Overview (Esc)" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
              className="ml-auto w-8 h-8 rounded-lg grid place-items-center text-text-muted hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>

          <div className="ov-body">
            <div className="min-w-0 space-y-5">
            <section aria-label="Decide">
              <Head title="Decide" count={total} hot />
              <div data-hot={total ? '' : undefined} className={`${PANEL} ${total ? 'border-[var(--ask-line,color-mix(in_srgb,var(--status-waiting)_45%,transparent))]' : 'border-border'}`}>
                {total === 0 && <p className="px-4 py-3 text-[13px] leading-5 text-text-muted">{rows ? 'Nothing to decide' : 'Loading…'}</p>}
                <AnimatePresence initial={false} mode="popLayout">
                  {decide.map(({ a }) => (
                    <motion.div key={`${a.agentId}:${a.question?.requestId ?? a.permissions[0]?.requestId ?? 'ask'}`} {...rowMotion}>
                      <DecideRow a={a} agent={agentOf(a.agentId)} onOpen={() => open(a.agentId)} onDone={refresh} />
                    </motion.div>
                  ))}
                  {cards.length > 0 && <motion.div key="approve" {...rowMotion}><ApproveRow cards={cards} onOpen={() => p.onOpenButler('approve')} /></motion.div>}
                </AnimatePresence>
              </div>
            </section>

            <section aria-label="Activity" className="min-w-0 space-y-5">
              {of('working').length > 0 && <Group title="Working" count={of('working').length}>{of('working').map(line)}</Group>}
              {of('replied').length > 0 && (
                <Group title="Replied" count={of('replied').length}
                  action={ready.length > 1 && <button onClick={() => void closeReady()} className="text-[12px] text-text-muted hover:text-text-primary cursor-pointer">Close {ready.length} ready</button>}>
                  {of('replied').map(line)}
                </Group>
              )}
              {recent.length > 0 && (
                <Group title="Earlier" count={recent.length}
                  action={ready.length > 1 && !of('replied').length && <button onClick={() => void closeReady()} className="text-[12px] text-text-muted hover:text-text-primary cursor-pointer">Close {ready.length} ready</button>}>
                  {recent.map(line)}
                </Group>
              )}
              {rows && !of('working').length && !of('replied').length && !recent.length && <Group title="Activity" count={0}><div className="px-4 py-3 text-[13px] text-text-muted">No activity today</div></Group>}
            </section>
            </div>
            <Hive all={all} onOpen={open} />
          </div>
        </div>
      </div>
    </MotionConfig>
  )
}

const PANEL = 'ov-panel rounded-2xl bg-bg-secondary border divide-y divide-border-subtle overflow-hidden'
const Head = ({ title, count, hot, action }: { title: string; count: number; hot?: boolean; action?: ReactNode }) => (
  <div className="flex items-center gap-2 mb-2 h-5">
    <h2 className="text-[13px] font-heading font-semibold text-text-primary">{title}</h2>
    <span className={`font-mono text-[12px] tabular-nums ${hot && count ? 'text-status-waiting font-semibold' : 'text-text-muted'}`}>{count}</span>
    <span className="ml-auto">{action}</span>
  </div>
)
const Group = ({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) => (
  <div>
    <Head title={title} count={count} action={action} />
    <div className={`${PANEL} border-border`}>{children}</div>
  </div>
)

const Face = ({ agent, loop, size }: { agent?: Agent; loop?: boolean; size: number }) => agent
  ? <span className="block flex-shrink-0" style={{ width: size, height: size }}><AvatarPreview config={agent.avatar} size={size} loopBusy={loop} /></span>
  : <span className="grid place-items-center rounded-lg bg-accent-subtle flex-shrink-0" style={{ width: size, height: size, fontSize: size * 0.55 }} aria-hidden>🤵</span>

/** Every row of the page has these columns: face, who, what, state, time. */
const Who = ({ name, project, onProject }: { name: string; project?: string; onProject?: () => void }) => (
  <div className="min-w-0">
    <b className="block text-[14px] leading-5 font-heading font-semibold text-text-primary truncate" title={name}>{name}</b>
    {project && (onProject
      ? <button onClick={onProject} title={`Open ${project}`} className="relative block max-w-full text-[12px] leading-5 text-text-muted hover:text-text-primary truncate cursor-pointer">{project}</button>
      : <span className="block text-[12px] leading-5 text-text-muted truncate">{project}</span>)}
  </div>
)
const Told = ({ task }: { task: string }) => <p className="text-[13px] leading-5 text-text-muted truncate" title={task}>You: <span className="text-text-secondary">{task}</span></p>
const When = ({ ms }: { ms: number }) => <time className="font-mono text-[12px] leading-5 text-text-muted text-right whitespace-nowrap">{ago(ms)}</time>
const LINK = 'justify-self-end text-[12px] leading-5 whitespace-nowrap font-medium text-accent hover:text-accent-hover cursor-pointer'

// ── Decide ──────────────────────────────────────────────────────────

const MAIN = 'px-3.5 py-1.5 rounded-lg bg-accent text-text-on-purple text-[13px] font-semibold hover:bg-accent-hover disabled:opacity-50 disabled:cursor-default cursor-pointer transition-colors'
const SIDE = 'px-3.5 py-1.5 rounded-lg bg-bg-hover text-text-secondary text-[13px] font-medium hover:text-text-primary disabled:opacity-50 cursor-pointer transition-colors'

function DecideRow({ a, agent, onOpen, onDone }: { a: ViewAgent; agent?: Agent; onOpen: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const act = async (call: () => Promise<{ ok: boolean; error?: string }>) => {
    if (busy) return
    setBusy(true); setError('')
    const r = await call().catch(() => ({ ok: false, error: '' }))
    if (!r.ok) setError(WHY[r.error ?? ''] ?? 'Not sent. Try again')
    await onDone()
    setBusy(false)
  }
  const perm = a.permissions[0], more = a.permissions.length - 1
  return (
    <article className="ov-row" aria-label={`${a.agent} needs you`}>
      <Face agent={agent} size={28} />
      <Who name={a.agent} project={a.project} />
      <div className="min-w-0">
        {a.task && <Told task={a.task} />}
        {a.question ? <Ask q={a.question} busy={busy} onAnswer={v => void act(() => window.api.overview.answer(a.agentId, a.question!.requestId, v))} />
          : perm ? (
            <>
              <p className="text-[15px] leading-6 font-semibold text-text-primary">Allow {perm.tool}?</p>
              {perm.hint && <pre className="mt-2 px-3 py-2 rounded-lg bg-bg-primary font-mono text-[12px] text-text-secondary whitespace-pre-wrap break-all line-clamp-4" title={perm.hint}>{perm.hint}</pre>}
              <div className="flex items-center gap-2 mt-2">
                <button className={MAIN} disabled={busy} onClick={() => void act(() => window.api.overview.permit(a.agentId, perm.requestId, true))}>Allow</button>
                <button className={SIDE} disabled={busy} onClick={() => void act(() => window.api.overview.permit(a.agentId, perm.requestId, false))}>Deny</button>
                {more > 0 && <span className="text-[12px] text-text-muted">+{more} more</span>}
              </div>
            </>
          ) : <p className="text-[15px] leading-6 font-semibold text-text-primary line-clamp-3">{a.ask}</p>}
        {error && <p role="alert" className="mt-2 text-[12px] text-status-danger">{error}</p>}
      </div>
      <button onClick={onOpen} className={LINK}>Open chat</button>
      <When ms={a.updatedAt} />
    </article>
  )
}

/** One question with single choice: a click answers. More than one, or many choices: pick, then Answer. */
function Ask({ q, busy, onAnswer }: { q: NonNullable<ViewAgent['question']>; busy: boolean; onAnswer: (v: (string | string[])[]) => void }) {
  const [picks, setPicks] = useState<string[][]>(() => q.questions.map(() => []))
  const [own, setOwn] = useState<string[]>(() => q.questions.map(() => ''))
  const quick = q.questions.length === 1 && !q.questions[0].multiSelect
  const put = <T,>(list: T[], i: number, v: T) => list.map((x, k) => (k === i ? v : x))
  const answers = q.questions.map((x, i) => {
    const v = [...picks[i], ...(own[i].trim() ? [own[i].trim()] : [])]
    return x.multiSelect ? v : v[0] ?? ''
  })
  const ready = answers.every(v => v.length > 0)
  const pick = (i: number, label: string) => {
    if (quick) return onAnswer([label])
    const had = picks[i].includes(label)
    if (!q.questions[i].multiSelect) setOwn(o => put(o, i, ''))
    setPicks(put(picks, i, q.questions[i].multiSelect ? (had ? picks[i].filter(l => l !== label) : [...picks[i], label]) : had ? [] : [label]))
  }
  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (ready && !busy) onAnswer(answers) }}>
      {q.questions.map((x, i) => (
        <fieldset key={i} className="min-w-0">
          <legend className="text-[15px] leading-6 font-semibold text-text-primary mb-2 break-words">{x.question}</legend>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))' }}>
            {x.options.map(o => (
              <button key={o.label} type="button" disabled={busy} aria-pressed={quick ? undefined : picks[i].includes(o.label)} onClick={() => pick(i, o.label)} title={o.description}
                className={`text-left px-3 py-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${picks[i].includes(o.label) ? 'border-accent bg-accent-subtle' : 'border-border bg-bg-primary hover:border-accent'}`}>
                <span className="block text-[13px] font-medium text-text-primary">{o.label}</span>
                {o.description && <span className="block text-[12px] text-text-muted truncate">{o.description}</span>}
              </button>
            ))}
          </div>
          <input value={own[i]} maxLength={2000} disabled={busy} placeholder="Or type your own answer" aria-label={`Your own answer: ${x.question}`}
            onChange={e => { const v = e.target.value; setOwn(put(own, i, v)); if (!x.multiSelect && v.trim()) setPicks(put(picks, i, [])) }}
            className="mt-2 w-full px-3 py-1.5 rounded-lg border border-border bg-bg-primary text-[13px] text-text-primary placeholder:text-text-muted outline-none focus:border-accent" />
        </fieldset>
      ))}
      {(!quick || ready) && <button type="submit" className={MAIN} disabled={!ready || busy}>{busy ? 'Sending…' : 'Answer'}</button>}
    </form>
  )
}

function ApproveRow({ cards, onOpen }: { cards: ApprovalCard[]; onOpen: () => void }) {
  const sorted = [...cards].sort((x, y) => Number(needsYou(y)) - Number(needsYou(x)))
  return (
    <article className="ov-row" aria-label="Butler to approve">
      <Face size={28} />
      <Who name="Butler" />
      <div className="min-w-0">
        <p className="text-[15px] leading-6 font-semibold text-text-primary">{cards.length} to approve</p>
        <ul className="mt-1 text-[13px] leading-5">
          {sorted.slice(0, 4).map(c => (
            <li key={c.id} className="flex gap-2 min-w-0"><b className="font-medium text-text-primary whitespace-nowrap">{nameOf(c)}</b><span className="text-text-muted truncate">{restOf(c) || c.subtitle}</span></li>
          ))}
          {cards.length > 4 && <li className="text-text-muted">+{cards.length - 4} more</li>}
        </ul>
      </div>
      <button className={LINK} onClick={onOpen}>Review</button>
    </article>
  )
}

// ── Activity ────────────────────────────────────────────────────────

function ActivityRow({ a, kind, agent, loop, onOpen, onProject, onClose }: { a: ViewAgent; kind: Kind; agent?: Agent; loop: boolean; onOpen: () => void; onProject?: () => void; onClose?: () => void }) {
  return (
    <div className="ov-row group relative hover:bg-bg-hover transition-colors">
      <button onClick={onOpen} aria-label={`Open ${a.agent}`} className="absolute inset-0 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent rounded-[inherit]" />
      <Face agent={agent} loop={loop} size={28} />
      <Who name={a.agent} project={a.project} onProject={onProject} />
      <div className="min-w-0">
        {a.task ? <Told task={a.task} /> : !a.reply && <p className="text-[13px] leading-5 text-text-muted">No task yet</p>}
        {a.reply && <p className={`text-[13px] leading-5 text-text-primary break-words ${kind === 'replied' ? 'line-clamp-2' : 'truncate'}`} title={a.reply}>{a.reply}</p>}
        {a.handoff?.status === 'running' && <p className="text-[12px] leading-5 font-mono text-text-muted">Handoff · {a.handoff.turns} turns</p>}
      </div>
      <div className="grid justify-items-end text-[12px] leading-5 whitespace-nowrap">
        <span className={TONE[kind]}>{a.compacting ? 'Compacting' : LABEL[kind]}</span>
        {onClose && <button onClick={onClose} aria-label={`Close ${a.agent}`} className="relative text-text-muted hover:text-status-danger opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer">Close</button>}
      </div>
      <When ms={a.updatedAt} />
    </div>
  )
}

// ── The hive ────────────────────────────────────────────────────────

function Hive({ all, onOpen }: { all: { a: ViewAgent; kind: Kind }[]; onOpen: (id: string) => void }) {
  const [showOff, setShowOff] = useState(false)
  const others = all.filter(x => x.a.agentId !== 'butler')
  const on = (['decide', 'working', 'replied', 'idle'] as Kind[]).flatMap(k => others.filter(x => x.kind === k))
  const off = others.filter(x => x.kind === 'off')
  const fold = on.length > 0 && on.length + off.length > 13
  const list = [...on, ...(fold && !showOff ? [] : off)]
  const butler = all.find(x => x.a.agentId === 'butler')
  // Rows of 3, every other one shifted by half a cell; Butler sits in the middle of the first.
  if (butler) list.splice(Math.min(1, list.length), 0, butler)
  const rows: (typeof list)[] = []
  for (let i = 0; i < list.length; i += 3) rows.push(list.slice(i, i + 3))
  const empty = rows.length * 3 - list.length
  return (
    <section aria-label="Hive" className="ov-hive">
      <Head title="Hive" count={others.length} />
      <div className="ov-panel rounded-2xl bg-bg-secondary border border-border p-4">
      <div className="ov-comb" style={{ '--hex': `url("${hexUrl}")` } as CSSProperties}>
        {rows.map((r, i) => (
          <div key={i}>
            {r.map(({ a, kind }) => (
              <button key={a.agentId} className="ov-cell" data-kind={kind} onClick={() => onOpen(a.agentId)} style={{ '--c': `${a.ctx ?? 0}%` } as CSSProperties}
                aria-label={[a.agent, a.project, LABEL[kind], a.ctx == null ? '' : `context ${a.ctx}% used`].filter(Boolean).join(', ')} title={[a.agent, a.project].filter(Boolean).join(' · ')}>
                <span><b>{a.agent}</b><small>{kind === 'idle' || kind === 'off' ? a.project || LABEL[kind] : LABEL[kind]}</small></span>
              </button>
            ))}
            {i === rows.length - 1 && Array.from({ length: empty }, (_, k) => <i key={k} className="ov-cell" data-kind="empty" aria-hidden />)}
          </div>
        ))}
      </div>
      {fold && off.length > 0 && <button onClick={() => setShowOff(s => !s)} aria-expanded={showOff} className="mx-auto block text-[12px] text-text-muted hover:text-text-primary cursor-pointer">{showOff ? 'Hide off agents' : `${off.length} off`}</button>}
      </div>
    </section>
  )
}
