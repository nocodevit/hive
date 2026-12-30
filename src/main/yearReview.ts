// 🏆 Counts the owner's year from what is already on this Mac. Runs in a
// worker (yearReviewWorker.ts) and reads files piece by piece, so memory stays
// flat however big the chats are.
//   commits   git log of the R&D folders and worktrees set up in Hive, the owner's own email
//   messages  Claude Code's transcripts of those folders + its prompt history (older chats)
//   growth    the time inside project and agent ids
import { execFile } from 'child_process'
import { createReadStream, existsSync, realpathSync, statSync } from 'fs'
import { open, readdir } from 'fs/promises'
import { join, resolve } from 'path'
import { createInterface } from 'readline'
import { claudeProjectSlug } from '../shared/claude-project-slug'
import type { YearAgent, YearMonth, YearProgress, YearProject, YearReview, YearWord } from '../shared/year-review'

interface HiveZone { id: string; path: string; type: string }
export interface HiveData {
  projects: { id: string; name: string; officePath?: string; zones: HiveZone[] }[]
  agents: { id: string; name: string; role: string; projectId: string; zoneId: string; worktreePath?: string; note?: string; noteColor?: string; noteSolid?: boolean }[]
}
export interface YearInput { year: number; now: number; claudeDir: string; data: HiveData }

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const trim = (p: string) => p.replace(/\/+$/, '')
const git = (cwd: string, args: string[]) => new Promise<string>(ok =>
  execFile('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (e, out) => ok(e ? '' : out.trim())))

// ── who a folder belongs to: exact paths only ───────────────────────────
interface Place { projectId: string; agentId: string | null }
export function placesOf(data: HiveData): Map<string, Place> {
  const zone = new Map(data.projects.flatMap(p => p.zones.map(z => [z.id, trim(z.path)] as const)))
  const out = new Map<string, Place>()
  for (const p of data.projects) for (const f of [...p.zones.map(z => z.path), p.officePath]) if (f && !out.has(trim(f))) out.set(trim(f), { projectId: p.id, agentId: null })
  const users = new Map<string, HiveData['agents']>()
  for (const a of data.agents) {
    const f = trim(a.worktreePath || zone.get(a.zoneId) || '')
    if (f) users.set(f, [...(users.get(f) ?? []), a])
  }
  // Agents that share a folder: the messages count for the project, not for one of them.
  for (const [f, as] of users) out.set(f, as.length === 1 ? { projectId: as[0].projectId, agentId: as[0].id } : { projectId: out.get(f)?.projectId ?? as[0].projectId, agentId: null })
  return out
}

// ── commits ─────────────────────────────────────────────────────────────
async function countCommits(data: HiveData, year: number, tick: (done: number, total: number) => void, on: (projectId: string, at: Date) => void): Promise<boolean> {
  const folders = data.projects.flatMap(p => [
    ...p.zones.filter(z => z.type === 'rnd').map(z => z.path),
    ...data.agents.filter(a => a.projectId === p.id && a.worktreePath).map(a => a.worktreePath!)
  ].map(f => [p.id, trim(f)] as const)).filter(([, f]) => existsSync(f))
  const repos = new Map<string, [string, string]>()   // one entry per repository, however many worktrees
  for (const [id, f] of folders) {
    const common = await git(f, ['rev-parse', '--git-common-dir'])
    if (!common) continue
    let key = resolve(f, common)
    try { key = realpathSync(key) } catch { /* as given */ }
    if (!repos.has(key)) repos.set(key, [id, f])
  }
  const seen = new Set<string>()
  let done = 0
  for (const [id, f] of repos.values()) {
    tick(done++, repos.size)
    const email = await git(f, ['config', 'user.email'])
    if (!email) continue
    // No --since: git stops at the first older date, and rebased branches are not in order.
    const log = await git(f, ['log', '--branches', '--no-merges', '--fixed-strings', `--author=<${email}>`, '--format=%H %at'])
    for (const line of log ? log.split('\n') : []) {
      const [hash, at] = line.split(' ')
      const d = new Date(Number(at) * 1000)
      if (seen.has(hash) || d.getFullYear() !== year) continue
      seen.add(hash)
      on(id, d)
    }
  }
  return seen.size > 0
}

// ── messages ────────────────────────────────────────────────────────────
/** Lines nobody typed: tags, slash commands, and what Hive and agents send each other. */
const AUTO = /^(<|\/[a-z]|\[HIVE:|\[Remote · |\[Request interrupted|This session is being continued)/
/** The text the owner typed in a transcript line, or null: tool results, notifications, Hive's own lines and commands are not the owner. */
export function typedText(o: any): string | null {
  if (o?.type !== 'user' || o.isMeta || o.isSidechain || o.isCompactSummary) return null
  const kind = typeof o.origin === 'object' ? o.origin?.kind : o.origin
  if (kind && kind !== 'human') return null
  const c = o.message?.content
  const t = (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b?.type === 'text').map(b => b.text).join('\n') : '').trim()
  return !t || AUTO.test(t) ? null : t
}

const USER = Buffer.from('"type":"user"'), RESULT = Buffer.from('"tool_result"'), HEAD = 4096
/** Every line of a transcript that may hold a typed message, parsed. Lines are judged by their start, so tool output is never decoded. */
async function eachUserLine(file: string, read: (bytes: number) => void, on: (o: any) => void) {
  const f = await open(file, 'r')
  try {
    const chunk = Buffer.allocUnsafe(1 << 20)
    let rest: Buffer[] = []
    const line = (b: Buffer) => {
      const head = b.subarray(0, HEAD)
      if (!head.includes(USER) || head.includes(RESULT)) return
      try { on(JSON.parse(b.toString('utf8'))) } catch { /* a cut line */ }
    }
    for (;;) {
      const { bytesRead } = await f.read(chunk, 0, chunk.length, null)
      if (!bytesRead) break
      read(bytesRead)
      let from = 0
      for (let nl = chunk.indexOf(10, 0); nl !== -1 && nl < bytesRead; nl = chunk.indexOf(10, from)) {
        const piece = chunk.subarray(from, nl)
        if (rest.length) { rest.push(Buffer.from(piece)); line(Buffer.concat(rest)); rest = [] } else line(piece)
        from = nl + 1
      }
      if (from < bytesRead) rest.push(Buffer.from(chunk.subarray(from, bytesRead)))
    }
    if (rest.length) line(Buffer.concat(rest))
  } finally { await f.close() }
}

async function jsonlUnder(dir: string): Promise<{ path: string; bytes: number; mtime: number; main: boolean }[]> {
  const names = await readdir(dir, { recursive: true }).catch(() => [] as string[])
  return names.filter(n => n.endsWith('.jsonl')).flatMap(n => {
    try { const s = statSync(join(dir, n)); return [{ path: join(dir, n), bytes: s.size, mtime: s.mtimeMs, main: !n.includes('/') }] } catch { return [] }
  })
}

// ── words ───────────────────────────────────────────────────────────────
const STOP = new Set((
  '这个 那个 什么 现在 还有 不是 没有 一个 怎么 如果 然后 就是 已经 需要 但是 因为 所以 你的 我的 他的 我们 你们 他们 时候 这样 那样 知道 还是 一下 可以 可能 不要 不能 应该 觉得 看到 看看 一样 这些 那些 哪些 哪个 这里 那里 里面 上面 下面 一些 有点 真的 或者 以及 而且 是不是 有没有 能不能 自己 今天 之前 之后 以后 以前 的话 的是 是的 也是 都是 如何 是否 意思 其他 所有 全部 直接 继续 好的 不用 只是 只有 这么 那么 东西 问题 几个 多少 出来 进去 起来 一次 两个 三个 不会 不对 ' +
  'new the and for you that this with are not but have was can will what why how your from all has its let now get use one out just like then them they when where which there here also into more some than too very been does did done dont doesnt isnt should would could about after before please yes okay ok no is it in on of to be do or if as at an by we me my he so up go see i’m im ll ve re'
).split(' '))
/** Counted as one entry and kept on this Mac: never in the shared image, never sent to an agent. */
const SWEAR: [RegExp, string][] = [
  [/他[妈吗马嘛]的/g, '他妈的'], [/(?<!他)妈的/g, '妈的'], [/卧槽|我操|我靠/g, '卧槽'], [/尼玛|你妈/g, '尼玛'], [/傻[逼比]/g, '傻逼'], [/屎|狗屁|放屁/g, '屎'],
  [/\bwtf\b/gi, 'wtf'], [/\bfuck\w*/gi, 'fuck'], [/\bshit\w*/gi, 'shit'], [/\bdamn\b/gi, 'damn'], [/\bbullshit\b/gi, 'bullshit']
]
const TYPED_MAX = 400   // longer messages are mostly pasted text

export function createWordCounter(skip: Iterable<string> = []) {
  const no = new Set([...skip].map(s => s.toLowerCase()))
  const count = new Map<string, number>(), look = new Map<string, Map<string, number>>(), bad = new Map<string, number>()
  const seg = new Intl.Segmenter('zh', { granularity: 'word' })
  let cjk = 0, all = 0
  return {
    add(raw: string) {
      if (raw.length > TYPED_MAX) return
      let t = raw
        .replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`]*`/g, ' ').replace(/^\s*>.*$/gm, ' ')
        .replace(/\[[^\]]*\]/g, ' ').replace(/\S*:\/\/\S+/g, ' ').replace(/\S+@\S+/g, ' ')
        .replace(/[^\s，。？！、；：“”（）]*[\\/][^\s，。？！、；：“”（）]*/g, ' ')        // paths
        .replace(/[A-Za-z0-9_\-+=.]*(?:\d[A-Za-z_]|[A-Za-z_]\d)[A-Za-z0-9_\-+=.]*/g, ' ')   // ids, keys, versions
      if (!t.trim()) return
      all++
      if (/[\u4e00-\u9fff]/.test(t)) cjk++
      for (const [re, w] of SWEAR) if (t.search(re) >= 0) { bad.set(w, (bad.get(w) ?? 0) + 1); t = t.replace(re, ' ') }
      // Once per message: saying it five times in a row is one time.
      const here = new Map<string, string>()
      for (const { segment: s, isWordLike } of seg.segment(t)) {
        const zh = /^[\u4e00-\u9fff]{2,6}$/.test(s)
        if (!isWordLike || (!zh && !/^[A-Za-z]{2,20}$/.test(s))) continue
        const k = s.toLowerCase()
        if (!STOP.has(k) && !no.has(k)) here.set(k, s)
      }
      for (const [k, s] of here) {
        count.set(k, (count.get(k) ?? 0) + 1)
        const l = look.get(k) ?? new Map<string, number>()
        l.set(s, (l.get(s) ?? 0) + 1); look.set(k, l)
      }
    },
    top(n = 16): YearWord[] {
      const best = (k: string) => [...look.get(k)!].sort((a, b) => b[1] - a[1])[0][0]
      const words: YearWord[] = [...count].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k, c]) => ({ w: best(k), n: c }))
      const swears: YearWord[] = [...bad].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([w, c]) => ({ w, n: c, locked: true }))
      return [...words, ...swears].sort((a, b) => b.n - a.n)
    },
    lang: (): 'zh' | 'en' => (all && cjk / all >= 0.3 ? 'zh' : 'en')
  }
}

// ── all together ────────────────────────────────────────────────────────
export async function countYear({ year, now, claudeDir, data }: YearInput, progress: (p: YearProgress) => void = () => {}): Promise<YearReview> {
  const place = placesOf(data)
  const days = new Map<string, [number, number]>()
  const hoursM: number[] = Array(24).fill(0), hoursC: number[] = Array(24).fill(0)
  const months: YearMonth[] = Array.from({ length: 12 }, () => ({ projects: 0, agents: 0, activeDays: 0, messages: null, commits: 0 }))
  const proj = new Map(data.projects.map(p => [p.id, { messages: 0, commits: 0, bytes: 0, days: new Set<string>(), last: 0 }]))
  const agentMsgs = new Map<string, number>(), chats = new Map<string, { agentId: string | null; days: Set<string> }>()
  const words = createWordCounter([...data.agents.map(a => a.name), 'hive'])
  let messages = 0, late = -1, latest: YearReview['latest'] = null

  const hit = (projectId: string, at: Date, commit: boolean) => {
    const day = isoDay(at), v = days.get(day) ?? [0, 0]
    v[commit ? 0 : 1]++
    days.set(day, v)
    const p = proj.get(projectId)
    if (p) { p[commit ? 'commits' : 'messages']++; p.days.add(day); p.last = Math.max(p.last, at.getTime()) }
  }
  const said = (p: Place, at: Date, text: string, session: string) => {
    if (at.getFullYear() !== year) return
    messages++
    hit(p.projectId, at, false)
    hoursM[at.getHours()]++
    months[at.getMonth()].messages = (months[at.getMonth()].messages ?? 0) + 1
    if (p.agentId) agentMsgs.set(p.agentId, (agentMsgs.get(p.agentId) ?? 0) + 1)
    if (session) {
      const c = chats.get(session) ?? { agentId: p.agentId, days: new Set<string>() }
      c.days.add(isoDay(at)); chats.set(session, c)
    }
    const min = at.getHours() * 60 + at.getMinutes()
    if (at.getHours() < 5 && min > late) { late = min; latest = { date: isoDay(new Date(at.getTime() - 5 * 3_600_000)), time: `${at.getHours()}:${pad(at.getMinutes())}` } }
    words.add(text)
  }

  const hasGit = await countCommits(data, year, (done, total) => progress({ step: 'commits', done, total }), (id, at) => {
    hit(id, at, true); hoursC[at.getHours()]++; months[at.getMonth()].commits++
  })

  const files = (await Promise.all([...place].map(async ([folder, p]) =>
    (await jsonlUnder(join(claudeDir, 'projects', claudeProjectSlug(folder)))).map(f => ({ ...f, p }))))).flat()
  for (const f of files) { const p = proj.get(f.p.projectId); if (p) p.bytes += f.bytes }
  const main = files.filter(f => f.main && f.mtime >= new Date(year, 0, 1).getTime())
  const total = main.reduce((s, f) => s + f.bytes, 0)
  let done = 0, shown = 0
  const uuids = new Set<string>(), typed = new Map<string, number[]>()
  progress({ step: 'chats', done, total })
  for (const f of main) {
    const session = f.path.slice(f.path.lastIndexOf('/') + 1, -6)
    await eachUserLine(f.path, n => {
      done += n
      if (done - shown > 32 << 20) { shown = done; progress({ step: 'chats', done, total }) }
    }, o => {
      const text = typedText(o), at = new Date(o.timestamp)
      // A forked chat repeats the lines of the one it came from.
      if (!text || isNaN(+at) || uuids.has(o.uuid)) return
      uuids.add(o.uuid)
      const k = `${f.p.projectId}\0${text}`
      typed.set(k, [...(typed.get(k) ?? []), +at])
      said(f.p, at, text, session)
    })
  }
  // Chats that Claude Code has removed since: what the owner typed is still in its history.
  const history = join(claudeDir, 'history.jsonl')
  if (existsSync(history)) for await (const l of createInterface({ input: createReadStream(history), crlfDelay: Infinity })) {
    try {
      const o = JSON.parse(l), p = place.get(trim(o.project ?? '')), text = String(o.display ?? '').trim()
      if (!p || !text || AUTO.test(text)) continue
      if (typed.get(`${p.projectId}\0${text}`)?.some(t => Math.abs(t - o.timestamp) < 15_000)) continue
      said(p, new Date(o.timestamp), text, '')
    } catch { /* a cut line */ }
  }
  progress({ step: 'chats', done: total, total })

  // Growth: `proj-<ms>` and `agent-<ms>`.
  const born = (id: string) => { const m = /^[a-z]+-(\d{13})/.exec(id); return m ? new Date(Number(m[1])) : null }
  for (const p of data.projects) { const d = born(p.id); if (d?.getFullYear() === year) months[d.getMonth()].projects++ }
  for (const a of data.agents) { const d = born(a.id); if (d?.getFullYear() === year) months[d.getMonth()].agents++ }

  const list = [...days].sort((a, b) => a[0].localeCompare(b[0]))
  let run = 0, streak = 0, prev = ''
  for (const [d] of list) {
    months[Number(d.slice(5, 7)) - 1].activeDays++
    const y = new Date(`${d}T12:00:00`); y.setDate(y.getDate() - 1)
    run = isoDay(y) === prev ? run + 1 : 1
    streak = Math.max(streak, run); prev = d
  }
  const top = list.reduce<YearReview['top']>((b, [date, v]) => { const n = v[hasGit ? 0 : 1]; return n > (b?.n ?? 0) ? { date, n } : b }, null)
  const nameOf = new Map(data.projects.map(p => [p.id, p.name])), agent = new Map(data.agents.map(a => [a.id, a]))
  const topProjects: YearProject[] = data.projects.map(p => { const s = proj.get(p.id)!; return { id: p.id, name: p.name, messages: s.messages, bytes: s.bytes, commits: hasGit ? s.commits : null, activeDays: s.days.size } })
    .filter(p => p.messages || p.commits).sort((a, b) => b.messages - a.messages || (b.commits ?? 0) - (a.commits ?? 0)).slice(0, 5)
  const topAgents: YearAgent[] = [...agentMsgs].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n]) => {
    const a = agent.get(id)!
    return { id, name: a.name, role: a.role, project: nameOf.get(a.projectId) ?? '', messages: n, note: a.note || undefined, noteColor: a.noteColor, noteSolid: a.noteSolid }
  })
  const long = [...chats.values()].filter(c => c.agentId && c.days.size > 1).sort((a, b) => b.days.size - a.days.size)[0]
  const end = Math.min(now, new Date(year + 1, 0, 1).getTime())
  return {
    year, countedAt: now, lang: words.lang(),
    commits: hasGit ? list.reduce((s, [, v]) => s + v[0], 0) : null,
    messages, activeDays: list.length, streak,
    agents: data.agents.length, projects: data.projects.length,
    bytes: files.reduce((s, f) => s + f.bytes, 0),
    days: list.map(([d, v]) => [d, v[0], v[1]]),
    hours: messages ? hoursM : hoursC, months, topProjects, topAgents, words: words.top(),
    top, latest, longestChat: long ? { agent: agent.get(long.agentId!)!.name, days: long.days.size } : null,
    quiet: data.projects.filter(p => { const s = proj.get(p.id)!; return s.last > 0 && s.last < end - 60 * DAY }).map(p => p.name)
  }
}
