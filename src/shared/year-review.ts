/** 🏆 The year in Hive: what the counting script returns, and everything derived from it (badges, trends, the prompt). */

export interface YearProject { id: string; name: string; messages: number; bytes: number; commits: number | null; activeDays: number }
export interface YearAgent { id: string; name: string; role: string; project: string; messages: number; note?: string; noteColor?: string; noteSolid?: boolean }
export interface YearWord { w: string; n: number; locked?: boolean }
/** messages is null for a month that has no chat record at all. */
export interface YearMonth { projects: number; agents: number; activeDays: number; messages: number | null; commits: number }
export interface YearReview {
  year: number
  countedAt: number
  lang: 'zh' | 'en'
  /** null: no project in Hive has a git folder with the owner's commits. */
  commits: number | null
  messages: number
  activeDays: number
  streak: number
  agents: number
  projects: number
  bytes: number
  /** [YYYY-MM-DD, commits, messages], days with neither left out. Local time. */
  days: [string, number, number][]
  hours: number[]
  months: YearMonth[]
  topProjects: YearProject[]
  topAgents: YearAgent[]
  words: YearWord[]
  /** The busiest day, in commits (or messages when there are none). */
  top: { date: string; n: number } | null
  /** The latest message before 5 am; it belongs to the evening before. */
  latest: { date: string; time: string } | null
  longestChat: { agent: string; days: number } | null
  /** Projects without a message or commit in the last 60 days. */
  quiet: string[]
}
/** stray: numbers in the text that the count does not know, after a second try. */
export interface YearStory { story: string; next: string[]; at: number; stray: string[] }
export interface YearImage { html: string; width: number; height: number; scale: number; name: string }
export interface YearState { review: YearReview | null; story: YearStory | null; seen: boolean }
export interface YearProgress { step: 'commits' | 'chats'; done: number; total: number }

/** Open from Dec 20 to Jan 2, local time; then it is gone until the next December. */
export function reviewYear(now = new Date()): number | null {
  const m = now.getMonth(), d = now.getDate()
  if (m === 11 && d >= 20) return now.getFullYear()
  return m === 0 && d <= 2 ? now.getFullYear() - 1 : null
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const MONTHS = MON
export const dayLabel = (iso: string) => `${MON[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`
export const num = (n: number) => n.toLocaleString('en-US')
export const unitOf = (r: YearReview) => (r.commits ? 'commits' : 'messages')
export const dayValue = (r: YearReview, d: [string, number, number]) => (r.commits ? d[1] : d[2])

export type BadgeIcon = 'star' | 'moon' | 'flame' | 'bolt' | 'hive' | 'box' | 'chat' | 'heat' | 'home'
export interface Badge { icon: BadgeIcon; title: string; note: string; locked?: boolean }
const step = (n: number, steps: number[]) => [...steps].reverse().find(s => n >= s)

export function badgesOf(r: YearReview): Badge[] {
  const out: Badge[] = []
  const add = (ok: unknown, b: Badge) => { if (ok) out.push(b) }
  const c = step(r.commits ?? 0, [100, 500, 1000, 5000]), m = step(r.messages, [100, 1000, 5000, 10_000, 50_000]), t = step(r.top?.n ?? 0, [25, 50, 100, 200])
  add(c, { icon: 'star', title: `${num(c ?? 0)} Commits`, note: `${num(r.commits ?? 0)} in total` })
  add(m, { icon: 'chat', title: `${num(m ?? 0)} Messages`, note: `${num(r.messages)} in total` })
  add(t, { icon: 'bolt', title: `${t} in a Day`, note: r.top ? `${num(r.top.n)} on ${dayLabel(r.top.date)}` : '' })
  add(r.streak >= 5, { icon: 'flame', title: `${r.streak}-Day Streak`, note: 'No day off' })
  add(r.latest, { icon: 'moon', title: 'Night Shift', note: `Last message ${r.latest?.time}` })
  add(r.agents >= 5, { icon: 'hive', title: 'Queen Bee', note: `${r.agents} agents` })
  add(r.projects >= 5, { icon: 'box', title: 'Builder', note: `${r.projects} projects` })
  add(!out.length || r.agents < 5, { icon: 'home', title: 'Moved In', note: `${r.agents} ${r.agents === 1 ? 'agent' : 'agents'} so far` })
  const swears = r.words.filter(w => w.locked).reduce((s, w) => s + w.n, 0)
  add(swears >= 10, { icon: 'heat', title: 'Hot Temper', note: 'Only you see this', locked: true })
  return out.length > 8 ? [...out.filter(b => !b.locked).slice(0, 7), ...out.filter(b => b.locked)].slice(0, 8) : out
}

/** Two seasons side by side; a percent only while it still means something. */
const change = (julToSep: number, octToDec: number) => {
  const p = julToSep ? Math.round(((octToDec - julToSep) / julToSep) * 100) : null
  return { julToSep, octToDec, percent: p !== null && Math.abs(p) <= 200 ? p : null }
}
const share = (part: number, all: number) => (all ? Math.round((part / all) * 100) : 0)

/** Where the year was heading: what the advice for the next one is built on. */
export function trendsOf(r: YearReview) {
  const sum = (from: number, to: number, f: (m: YearMonth) => number) => r.months.slice(from, to).reduce((s, m) => s + f(m), 0)
  const all = r.hours.reduce((s, n) => s + n, 0)
  const weekend = r.days.filter(d => [0, 6].includes(new Date(`${d[0]}T12:00:00`).getDay())).length
  return {
    messages: change(sum(6, 9, m => m.messages ?? 0), sum(9, 12, m => m.messages ?? 0)),
    commits: r.commits ? change(sum(6, 9, m => m.commits), sum(9, 12, m => m.commits)) : null,
    activeDaysOctToDec: sum(9, 12, m => m.activeDays),
    workBetweenMidnightAnd5amPercent: share(r.hours.slice(0, 5).reduce((s, n) => s + n, 0), all),
    weekendPercentOfActiveDays: share(weekend, r.activeDays),
    topProjectPercentOfMessages: share(r.topProjects[0]?.messages ?? 0, r.messages),
    projectsQuietFor60Days: r.quiet.length,
    quietProjects: r.quiet.slice(0, 5)
  }
}

/** Everything Butler gets: counted numbers and names, never a line of a chat. */
export function factsOf(r: YearReview) {
  const open = r.words.filter(w => !w.locked)
  const first = r.months.findIndex(m => m.agents || m.projects)
  return {
    year: r.year, nextYear: r.year + 1,
    commits: r.commits, messages: r.messages, activeDays: r.activeDays, longestStreakDays: r.streak,
    agents: r.agents, projects: r.projects,
    movedIn: first >= 0 ? `${r.year}-${String(first + 1).padStart(2, '0')}` : null,
    busiestDay: r.top && { date: r.top.date, [unitOf(r)]: r.top.n },
    latestNight: r.latest, busiestHour: r.hours.some(Boolean) ? r.hours.indexOf(Math.max(...r.hours)) : null,
    mostActiveProjects: r.topProjects.slice(0, 3).map(p => ({ name: p.name, messages: p.messages, ...(p.commits ? { commits: p.commits } : {}) })),
    agentsTalkedToMost: r.topAgents.slice(0, 3).map(a => ({ name: a.name, role: a.role, project: a.project, messages: a.messages })),
    longestChat: r.longestChat,
    wordsSaidMost: open.slice(0, 6).map(w => w.w),
    achievements: badgesOf(r).filter(b => !b.locked).map(b => b.title),
    trends: trendsOf(r)
  }
}

const NEXT = '===NEXT==='
export function yearPrompt(r: YearReview): string {
  return `You are Butler, the owner's butler in Hive. It is the end of ${r.year}. Write the owner a short letter about their year, then advice for ${r.year + 1}.

Tone: warm, encouraging, inspiring, with a light sense of humor.
- Warm: speak to the owner as someone who was there all year and is glad of it.
- Encouraging: say what they did well, and tie it to a fact below.
- Inspiring: the last paragraph looks back at what stands now that did not a year ago, then ahead, and leaves them eager to begin ${r.year + 1}. It is the strongest one; do not end on housekeeping.
- Humor: gentle butler humor about yourself or the hive. Never a joke at the owner's expense.
- No scolding about late nights or long hours, no corporate phrases, no headings, no emoji, no mention of swearing.

Facts, counted on this Mac:
${JSON.stringify(factsOf(r), null, 1)}

Rules:
- Use only numbers that stand in the facts, as digits. Do not add up, estimate or round. Leave out what is null.
- Do not tell what a project is about; you only know its name.
- Do not use any tool. Answer with the text only.

Write in ${r.lang === 'zh' ? 'Simplified Chinese (address the owner as 您; write dates like 12 月 27 日)' : 'English'}.
First the letter: 3 or 4 short paragraphs, ${r.lang === 'zh' ? '250 to 350 characters' : '150 to 220 words'}.
Then a line with only ${NEXT}
Then exactly 3 lines, each starting with "- ": one piece of advice for ${r.year + 1} each. Build each on one of the trends (what grew, what went quiet, when the work happens), name that trend, and suggest one concrete step that is easy to start. Kind, never a warning.`
}

export function parseStory(text: string): Pick<YearStory, 'story' | 'next'> | null {
  const [a, b = ''] = text.split(NEXT)
  const next = b.split('\n').map(l => l.trim()).filter(l => /^[-•*]\s*\S/.test(l)).map(l => l.replace(/^[-•*]\s*/, '')).slice(0, 3)
  const story = a.trim()
  return story && next.length ? { story, next } : null
}

/** Numbers in the text that are not among the counted ones (dates and years are part of the facts). */
export function strayNumbers(r: YearReview, s: Pick<YearStory, 'story' | 'next'>): string[] {
  const known = new Set<number>()
  const walk = (v: unknown) => {
    if (typeof v === 'number') known.add(Math.abs(v))
    else if (typeof v === 'string') for (const m of v.match(/\d[\d,]*/g) ?? []) known.add(Number(m.replace(/,/g, '')))
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(factsOf(r))
  const text = [s.story, ...s.next].join('\n')
  const names = [...r.topProjects, ...r.topAgents].map(x => x.name).filter(n => /\d/.test(n))
  // The trends' own names: midnight, 5 am, 60 days, July to September, October to December.
  for (const n of [0, 5, 60, 7, 9, 10, 12]) known.add(n)
  const clean = names.reduce((t, n) => t.split(n).join(' '), text)
  return [...new Set(clean.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])].filter(x => !known.has(Number(x.replace(/,/g, ''))))
}
