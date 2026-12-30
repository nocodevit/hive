import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { claudeProjectSlug } from '../../shared/claude-project-slug'
import { badgesOf, factsOf, parseStory, reviewYear, strayNumbers, trendsOf, yearPrompt, type YearReview } from '../../shared/year-review'
import { countYear, createWordCounter, typedText, type HiveData } from '../yearReview'

const Y = 2025
const at = (m: number, d: number, h = 12, min = 0) => new Date(Y, m - 1, d, h, min)
const id = (kind: string, m: number, d: number) => `${kind}-${at(m, d).getTime()}`
const P1 = id('proj', 3, 1), P2 = id('proj', 4, 1), P3 = id('proj', 4, 2), A1 = id('agent', 3, 2), A2 = id('agent', 3, 3), A3 = id('agent', 5, 1)
let root: string, data: HiveData, claudeDir: string, n = 0
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { stdio: 'pipe' })
const commit = (cwd: string, when: Date, email = 'me@example.com') => execFileSync('git', ['-C', cwd, '-c', `user.email=${email}`, '-c', 'user.name=x', 'commit', '-q', '--allow-empty', '-m', `c${n++}`], { env: { ...process.env, GIT_AUTHOR_DATE: when.toISOString(), GIT_COMMITTER_DATE: when.toISOString() } })
const say = (folder: string, session: string, when: Date, text: string, more: object = {}) => {
  const dir = join(claudeDir, 'projects', claudeProjectSlug(folder))
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, `${session}.jsonl`), JSON.stringify({ type: 'user', uuid: `u${n++}`, timestamp: when.toISOString(), message: { role: 'user', content: [{ type: 'text', text }] }, ...more }) + '\n')
}
const count = (d = data) => countYear({ year: Y, now: at(12, 30).getTime(), claudeDir, data: d })

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'hive-year-')); claudeDir = join(root, 'claude')
  const repo = join(root, 'shop'), docs = join(root, 'docs'), tree = join(root, 'shop-robin'), other = join(root, 'elsewhere')
  for (const f of [repo, docs, other, claudeDir]) mkdirSync(f)
  for (const f of [repo, other]) { git(f, 'init', '-q', '-b', 'main'); git(f, 'config', 'user.email', 'me@example.com') }
  commit(repo, at(6, 1)); commit(repo, at(6, 2)); commit(repo, at(6, 2)); commit(repo, new Date(Y - 1, 11, 31, 12))
  commit(repo, at(6, 3), 'someone@example.com'); commit(repo, at(6, 3), 'not-me@example.com')
  git(repo, 'worktree', 'add', '-q', '-b', 'robin', tree); commit(tree, at(6, 4, 9))
  for (let i = 0; i < 9; i++) commit(other, at(7, 1))   // not in Hive: never counted
  const z = (zid: string, path: string, type: string) => ({ id: zid, path, type })
  data = {
    projects: [{ id: P1, name: 'Shop', zones: [z('z1', repo, 'rnd')] }, { id: P2, name: 'Docs', zones: [z('z2', docs, 'non-rnd')] }, { id: P3, name: 'Empty', zones: [] }],
    agents: [
      { id: A1, name: 'Robin', role: 'Eng', projectId: P1, zoneId: 'z1', worktreePath: tree, note: 'cart' },
      { id: A2, name: 'Bob', role: 'QA', projectId: P1, zoneId: 'z1' }, { id: A3, name: 'Bob', role: 'Writer', projectId: P2, zoneId: 'z2' }
    ]
  }
  say(tree, 's1', at(8, 1), 'fix the cart'); say(tree, 's1', at(8, 2), 'fix the cart again'); say(tree, 's1', at(8, 3, 3, 40), 'still the cart')
  say(repo, 's2', at(8, 2), 'test it'); say(docs, 's3', at(8, 9), 'write it down')
  say(docs, 's3', new Date(Y - 1, 11, 31, 23), 'last year')
  // Nobody typed these.
  say(tree, 's1', at(8, 4), 'done', { origin: { kind: 'task-notification' } }); say(tree, 's1', at(8, 4), 'x', { isSidechain: true }); say(tree, 's1', at(8, 4), '<system-reminder>x')
  say(tree, 's1', at(8, 4), '[HIVE:MSG] {"type":"MSG"}'); say(tree, 's1', at(8, 4), 'x', { message: { role: 'user', content: [{ type: 'tool_result', content: 'x' }] } })
  // A fork repeats the first line of its parent.
  const dir = join(claudeDir, 'projects', claudeProjectSlug(tree))
  appendFileSync(join(dir, 'fork.jsonl'), JSON.stringify({ type: 'user', uuid: 'same', timestamp: at(8, 5).toISOString(), message: { content: 'one more' } }) + '\n')
  appendFileSync(join(dir, 'fork2.jsonl'), JSON.stringify({ type: 'user', uuid: 'same', timestamp: at(8, 5).toISOString(), message: { content: 'one more' } }) + '\n{"cut')
  writeFileSync(join(claudeDir, 'history.jsonl'), [
    { display: 'fix the cart', project: tree, timestamp: at(8, 1).getTime() + 900 },   // also in the transcript
    { display: 'an old one', project: tree, timestamp: at(4, 5).getTime() }, { display: '/usage', project: tree, timestamp: at(4, 5).getTime() }, { display: 'not Hive', project: other, timestamp: at(4, 5).getTime() }
  ].map(o => JSON.stringify(o)).join('\n'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('the count', () => {
  it('commits: only repositories in Hive, each once, only mine, only this year', async () => {
    const r = await count()
    expect(r.commits).toBe(4)
    expect(r.top).toEqual({ date: `${Y}-06-02`, n: 2 })
    expect(r.topProjects.find(p => p.name === 'Shop')!.commits).toBe(4)
    expect(r.months[5].commits).toBe(4)
  })
  it('messages: typed by the owner, once, with old chats from the history', async () => {
    const r = await count()
    expect(r.messages).toBe(7)
    expect(r.months.map(m => m.messages)).toEqual([null, null, null, 1, null, null, null, 6, null, null, null, null])
    expect(r.topProjects.map(p => [p.name, p.messages])).toEqual([['Shop', 6], ['Docs', 1]])
  })
  it('agents by id, never by name', async () => {
    const r = await count()
    expect(r.topAgents.map(a => [a.id, a.name, a.project, a.messages])).toEqual([[A1, 'Robin', 'Shop', 5], [A2, 'Bob', 'Shop', 1], [A3, 'Bob', 'Docs', 1]])
    expect(r.topAgents[0].note).toBe('cart')
    expect(r.longestChat).toEqual({ agent: 'Robin', days: 3 })
  })
  it('days: local time, streak, the latest night belongs to the evening before, growth from ids', async () => {
    const r = await count()
    expect(r.streak).toBe(3)
    expect(r.latest).toEqual({ date: `${Y}-08-02`, time: '3:40' })
    expect(r.months.map(m => [m.projects, m.agents]).slice(2, 5)).toEqual([[1, 2], [2, 0], [0, 1]])
    expect(r.quiet).toEqual(['Shop', 'Docs'])
    expect(r.days.reduce((s, d) => s + d[1], 0)).toBe(r.commits)
    expect(r.days.reduce((s, d) => s + d[2], 0)).toBe(r.messages)
    expect(r.activeDays).toBe(r.days.length)
  })
  it('without an R&D folder: null, not 0, and messages take over', async () => {
    const r = await count({ projects: data.projects.slice(1), agents: data.agents.slice(2) })
    expect(r.commits).toBeNull()
    expect(r.topProjects.every(p => p.commits === null)).toBe(true)
    expect(r.top).toEqual({ date: `${Y}-08-09`, n: 1 })
    expect(JSON.stringify(badgesOf(r))).not.toMatch(/commit/i)
  })
  it('an empty Hive still has a page', async () => {
    const r = await count({ projects: [], agents: [] })
    expect([r.commits, r.messages, r.streak, r.top]).toEqual([null, 0, 0, null])
    expect(badgesOf(r).length).toBeGreaterThan(0)
    expect(trendsOf(r).topProjectPercentOfMessages).toBe(0)
  })
})

describe('typed text and words', () => {
  it('leaves out what nobody typed', () => {
    expect(typedText({ type: 'user', message: { content: ' hi ' } })).toBe('hi')
    for (const o of [{ type: 'assistant', message: { content: 'x' } }, { type: 'user', isMeta: true, message: { content: 'x' } }, { type: 'user', message: { content: '/compact' } }, { type: 'user', message: { content: '[Request interrupted by user]' } }]) expect(typedText(o)).toBeNull()
  })
  it('counts words once per message; no code, paths, links, mail or keys; swearing is locked', () => {
    const w = createWordCounter(['Robin'])
    for (let i = 0; i < 3; i++) w.add('发布 发布 Robin deploy `secretcode` /tmp/private/file https://a.example/link me@mail.example sk-abc123DEF 他吗的')
    const top = w.top()
    expect(top).toContainEqual({ w: '发布', n: 3 }); expect(top).toContainEqual({ w: 'deploy', n: 3 }); expect(top).toContainEqual({ w: '他妈的', n: 3, locked: true })
    expect(top.map(x => x.w.toLowerCase()).join(' ')).not.toMatch(/robin|secret|private|file|link|mail|sk|abc/)
    expect(w.lang()).toBe('zh')
  })
})

describe('the offer and the letter', () => {
  it('is open from Dec 20 to the end of Jan 2', () => {
    expect(reviewYear(new Date(2026, 11, 19, 23, 59))).toBeNull()
    expect(reviewYear(new Date(2026, 11, 20))).toBe(2026)
    expect(reviewYear(new Date(2027, 0, 2, 23, 59, 59))).toBe(2026)
    expect(reviewYear(new Date(2027, 0, 3))).toBeNull()
  })
  it('sends counted facts only, never a swear word, and asks for tone and advice', async () => {
    const r: YearReview = { ...(await count()), words: [{ w: 'ship', n: 9 }, { w: 'damn', n: 8, locked: true }] }
    const p = yearPrompt(r)
    for (const s of ['warm, encouraging, inspiring', 'humor', `advice for ${Y + 1}`, '"commits": 4', 'ship']) expect(p).toContain(s)
    expect(p).not.toContain('damn'); expect(p).not.toContain('fix the cart')
  })
  it('reads the answer and finds numbers that were not counted', async () => {
    const r = await count()
    const s = parseStory(`You made 4 commits.\n\nOn 6 月 2 日 you made 2.\n===NEXT===\n- Rest.\n- Start small.\n- In ${Y + 1}, write.`)!
    expect(s.next).toHaveLength(3)
    expect(strayNumbers(r, s)).toEqual([])
    expect(strayNumbers(r, { ...s, story: 'You made 1,234 commits.' })).toEqual(['1,234'])
    expect(parseStory('no advice')).toBeNull()
    expect(factsOf(r).movedIn).toBe(`${Y}-03`)
  })
})
