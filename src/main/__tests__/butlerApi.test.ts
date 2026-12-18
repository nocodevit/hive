import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  isButlerRoute, checkButlerAuth, listAgents, resolveAgent, parseChatTail, latestChatLogPath, createChatReader, parseStartMode, buildPending, lastTurn
} from '../butlerApi'

const DATA = {
  projects: [{ id: 'p1', name: 'Acme App' }, { id: 'p2', name: 'Acme Support' }],
  agents: [
    { id: 'agent-1', name: 'Missy', projectId: 'p1', role: 'Engineering', note: '250+heatmap' },
    { id: 'agent-2', name: 'Wendy', projectId: 'p1', role: 'Engineering' },
    { id: 'agent-3', name: 'Missy', projectId: 'p2', department: 'QA' }
  ]
}
const rows = () => listAgents(DATA, ['agent-1', 'agent-2'], id => (id === 'agent-1' ? 'working' : undefined))

describe('isButlerRoute', () => {
  it('matches the four routes, with or without a query', () => {
    expect(isButlerRoute('/agents')).toBe(true)
    expect(isButlerRoute('/chat/tail?agentId=a&n=5')).toBe(true)
    expect(isButlerRoute('/chat/send')).toBe(true)
    expect(isButlerRoute('/chat/start')).toBe(true)
    expect(isButlerRoute('/pending')).toBe(true)
    expect(isButlerRoute('/routines/run')).toBe(true)
    expect(isButlerRoute('/jira/read')).toBe(true)
    expect(isButlerRoute('/todos/add')).toBe(true)
  })
  it('leaves the existing task routes alone', () => {
    expect(isButlerRoute('/task-status?projectId=p1')).toBe(false)
    expect(isButlerRoute('/status')).toBe(false)
    expect(isButlerRoute('/chat/sendx')).toBe(false)
  })
})

describe('checkButlerAuth', () => {
  it('accepts the exact token', () => {
    expect(checkButlerAuth({ 'x-hive-token': 'abc' }, 'abc')).toEqual({ ok: true })
  })
  it('rejects a missing, wrong, empty or array token', () => {
    expect(checkButlerAuth({}, 'abc')).toMatchObject({ ok: false, status: 401 })
    expect(checkButlerAuth({ 'x-hive-token': 'abd' }, 'abc')).toMatchObject({ ok: false, status: 401 })
    expect(checkButlerAuth({ 'x-hive-token': '' }, '')).toMatchObject({ ok: false, status: 401 })
    expect(checkButlerAuth({ 'x-hive-token': ['abc'] }, 'abc')).toMatchObject({ ok: false, status: 401 })
  })
  it('rejects anything a browser sent (Origin present), even with the token', () => {
    expect(checkButlerAuth({ origin: 'https://evil.example', 'x-hive-token': 'abc' }, 'abc'))
      .toMatchObject({ ok: false, status: 403 })
  })
})

describe('listAgents', () => {
  it('joins project names and derives activity from liveness', () => {
    expect(rows()).toEqual([
      { agentId: 'agent-1', agent: 'Missy', projectId: 'p1', project: 'Acme App', role: 'Engineering', note: '250+heatmap', chatLive: true, activity: 'working', updatedAt: 0 },
      { agentId: 'agent-2', agent: 'Wendy', projectId: 'p1', project: 'Acme App', role: 'Engineering', note: '', chatLive: true, activity: 'waiting', updatedAt: 0 },
      { agentId: 'agent-3', agent: 'Missy', projectId: 'p2', project: 'Acme Support', role: 'QA', note: '', chatLive: false, activity: 'off', updatedAt: 0 }
    ])
  })
  it('carries the last chat-log write per agent', () => {
    const r = listAgents(DATA, [], () => undefined, id => (id === 'agent-2' ? 1234 : 0))
    expect(r.map(x => x.updatedAt)).toEqual([0, 1234, 0])
  })
  it('never reports a non-live chat as working, whatever the stale status says', () => {
    const r = listAgents(DATA, [], () => 'working')
    expect(r.every(x => x.activity === 'off')).toBe(true)
  })
  it('tolerates empty / malformed data', () => {
    expect(listAgents({}, [], () => undefined)).toEqual([])
    expect(listAgents({ projects: null, agents: 'x' }, [], () => undefined)).toEqual([])
  })
})

describe('resolveAgent — exact match only', () => {
  it('resolves by agentId', () => {
    expect(resolveAgent(rows(), { agentId: 'agent-3' })).toMatchObject({ ok: true, row: { project: 'Acme Support' } })
  })
  it('resolves by project + agent name', () => {
    expect(resolveAgent(rows(), { project: 'Acme App', agent: 'Missy' })).toMatchObject({ ok: true, row: { agentId: 'agent-1' } })
  })
  it('resolves a name that is unique across projects without a project', () => {
    expect(resolveAgent(rows(), { agent: 'Wendy' })).toMatchObject({ ok: true, row: { agentId: 'agent-2' } })
  })
  it('is ambiguous when the same name exists in two projects', () => {
    const r = resolveAgent(rows(), { agent: 'Missy' })
    expect(r).toMatchObject({ ok: false, error: 'ambiguous' })
    expect('candidates' in r && r.candidates.map(c => c.agentId)).toEqual(['agent-1', 'agent-3'])
  })
  it('does not fuzzy-match case, prefixes or near-misses', () => {
    expect(resolveAgent(rows(), { agent: 'missy' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(resolveAgent(rows(), { agent: 'Miss' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(resolveAgent(rows(), { project: 'Acme', agent: 'Wendy' })).toMatchObject({ ok: false, error: 'not_found' })
  })
  it('offers same-name agents when only the project was wrong', () => {
    const r = resolveAgent(rows(), { project: 'Acme', agent: 'Missy' })
    expect('candidates' in r && r.candidates.map(c => c.agentId)).toEqual(['agent-1', 'agent-3'])
  })
  it('reports unknown ids and missing targets', () => {
    expect(resolveAgent(rows(), { agentId: 'nope' })).toMatchObject({ ok: false, error: 'not_found' })
    expect(resolveAgent(rows(), {})).toMatchObject({ ok: false, error: 'missing_target' })
  })
})

describe('parseChatTail', () => {
  const j = (o: unknown) => JSON.stringify(o)
  const LOG = [
    j({ _direction: 'stdin', type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'run the build' }] } }),
    j({ type: 'system', subtype: 'init', session_id: 's1' }),
    j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text: 'par' } } }),
    j({ type: 'assistant', message: { content: [{ type: 'text', text: 'Running it now.' }, { type: 'tool_use', name: 'Bash', input: { command: 'npm run\n  build' } }] } }),
    j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    j({ type: 'assistant', parent_tool_use_id: 't9', message: { content: [{ type: 'text', text: 'subagent chatter' }] } }),
    'not json',
    '',
    j({ type: 'assistant', message: { content: [{ type: 'text', text: 'Build passed.' }] } }),
    j({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.4567, duration_ms: 12400 })
  ]
  it('keeps typed user text, assistant text, tool calls and the turn result', () => {
    expect(parseChatTail(LOG, 50)).toEqual([
      { role: 'user', text: 'run the build' },
      { role: 'assistant', text: 'Running it now.' },
      { role: 'tool', text: 'Bash · npm run build' },
      { role: 'assistant', text: 'Build passed.' },
      { role: 'result', text: 'turn complete · $0.46 · 12s' }
    ])
  })
  it('returns only the last n items', () => {
    expect(parseChatTail(LOG, 2).map(i => i.role)).toEqual(['assistant', 'result'])
    expect(parseChatTail(LOG, 0)).toHaveLength(1)
  })
  it('labels an abnormal stop and clips long text', () => {
    const out = parseChatTail([
      j({ type: 'assistant', message: { content: [{ type: 'text', text: 'x'.repeat(50) }] } }),
      j({ type: 'result', subtype: 'error_max_turns', is_error: true })
    ], 5, 10)
    expect(out).toEqual([{ role: 'assistant', text: 'xxxxxxxxxx…' }, { role: 'result', text: 'stopped: error_max_turns' }])
  })
  it('is empty for an empty log', () => {
    expect(parseChatTail([], 5)).toEqual([])
  })
})

describe('latestChatLogPath', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hive-butler-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('picks the newest log of exactly this agent', () => {
    for (const n of ['chat-agent-1-100.jsonl', 'chat-agent-1-300.jsonl', 'chat-agent-1-200.jsonl', 'chat-agent-12-999.jsonl', 'chat-agent-1-abc.jsonl', 'chat-agent-1-400.txt']) {
      writeFileSync(join(dir, n), '')
    }
    expect(latestChatLogPath(dir, 'agent-1')).toBe(join(dir, 'chat-agent-1-300.jsonl'))
    expect(latestChatLogPath(dir, 'agent-12')).toBe(join(dir, 'chat-agent-12-999.jsonl'))
  })
  it('is null when the agent has no log or the dir is missing', () => {
    expect(latestChatLogPath(dir, 'agent-7')).toBeNull()
    expect(latestChatLogPath(join(dir, 'missing'), 'agent-1')).toBeNull()
  })
})

describe('parseStartMode', () => {
  it('defaults to resume and accepts new', () => {
    expect(parseStartMode(undefined)).toBe('resume')
    expect(parseStartMode('resume')).toBe('resume')
    expect(parseStartMode('new')).toBe('new')
  })
  it('rejects anything else', () => {
    expect(parseStartMode('fork')).toBeNull()
    expect(parseStartMode(1)).toBeNull()
  })
})

describe('buildPending', () => {
  const row = (agentId: string, agent: string, project: string) => ({ agentId, agent, projectId: 'p', project, role: '', note: '', chatLive: true, activity: 'waiting' as const })
  const dayStart = new Date('2026-10-21T00:00:00').getTime()

  it('reports waiting agents, approvals and today\'s failed routines', () => {
    const r = buildPending({
      waits: [
        { agentId: 'a1', state: 'permission', since: 10, text: 'Bash · git push' },
        { agentId: 'gone', state: 'waiting', since: 11, text: '' }
      ],
      rows: [row('a1', 'Missy', 'Acme App'), row('a2', 'Bob', 'Acme App')],
      approvals: [{ title: 'Lin · UAT down?' }, { title: 'Ben · checkout' }],
      lastRuns: {
        'morning-plan': { at: dayStart + 3600_000, ok: false, error: 'Feishu not connected' },
        'evening-report': { at: dayStart - 3600_000, ok: false, error: 'yesterday' },
        'sort-inbox': { at: dayStart + 7200_000, ok: true }
      },
      routineName: id => (id === 'morning-plan' ? 'Morning plan' : id),
      dayStart
    })
    expect(r).toEqual({
      ok: true,
      agents: [{ agentId: 'a1', agent: 'Missy', project: 'Acme App', state: 'permission', since: 10, text: 'Bash · git push' }],
      approvals: { count: 2, titles: ['Lin · UAT down?', 'Ben · checkout'] },
      routinesFailed: [{ id: 'morning-plan', name: 'Morning plan', at: dayStart + 3600_000, error: 'Feishu not connected' }]
    })
  })

  it('nothing waiting', () => {
    expect(buildPending({ waits: [], rows: [], approvals: [], lastRuns: {}, routineName: x => x, dayStart }))
      .toEqual({ ok: true, agents: [], approvals: { count: 0, titles: [] }, routinesFailed: [] })
  })
})

describe('lastTurn', () => {
  const user = (t: string) => JSON.stringify({ _direction: 'stdin', type: 'user', message: { content: [{ type: 'text', text: t }] } })
  const said = (t: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } })
  const tool = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })

  it('is the owner\'s last message and the agent\'s last words after it', () => {
    expect(lastTurn([user('old'), said('old reply'), user('compare the plans'), said('looking'), tool, said('Done: 3 differences')]))
      .toEqual({ task: 'compare the plans', reply: 'Done: 3 differences' })
  })
  it('has no reply while the agent has not said anything since', () => {
    expect(lastTurn([user('a'), said('b'), user('next'), tool])).toEqual({ task: 'next', reply: '' })
  })
  it('keeps a reply when the log has no owner message in it', () => {
    expect(lastTurn([said('hello')])).toEqual({ task: '', reply: 'hello' })
  })
  it('is empty for an empty log', () => {
    expect(lastTurn([])).toEqual({ task: '', reply: '' })
  })
})

describe('createChatReader', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hive-chat-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const said = (text: string, sid: string) => ({ type: 'assistant', session_id: sid, message: { content: [{ type: 'text', text }] } })
  const log = (ts: number, resume: string | null, events: object[], agent = 'a1') => {
    const p = join(dir, `chat-${agent}-${ts}.jsonl`)
    writeFileSync(p, [{ _meta: 'spawn', args: resume ? ['--print', '--resume', resume] : ['--print'] }, ...events].map(e => JSON.stringify(e)).join('\n') + '\n')
    return p
  }
  const title = (sid: string) => ({ type: 'system', subtype: 'session_title_changed', session_id: sid })
  const read = (p: string, want?: number, bytes = 1e6) => parseChatTail(createChatReader(f => readFileSync(f, 'utf8').split('\n'), bytes, want)(p).lines, 120).map(i => i.text)

  it('a resumed chat with nothing said yet shows the session it resumed, across empty restarts', () => {
    log(100, null, [said('old work', 's1')])
    log(200, 's1', [title('s1')])
    log(250, 's1', [])
    expect(read(log(300, 's1', [title('s1')]))).toEqual(['old work'])
  })
  it('earlier messages come first, then the new ones', () => {
    log(100, null, [said('one', 's1')])
    log(200, 's1', [said('two', 's1')])
    expect(read(log(300, 's1', [said('three', 's1')]))).toEqual(['one', 'two', 'three'])
  })
  it('a chat started new stays empty', () => {
    log(100, null, [said('old work', 's1')])
    expect(read(log(300, null, [title('s2')]))).toEqual([])
  })
  it('only the resumed session and only this agent', () => {
    log(100, null, [said('mine', 's1')])
    log(150, null, [said('another session', 's2')])
    log(160, null, [said('another agent', 's1')], 'a1-2')
    expect(read(log(300, 's1', []))).toEqual(['mine'])
  })
  it('stops once there is enough, and never joins across a cut log', () => {
    log(100, null, [said('one', 's1')])
    log(200, 's1', [said('two', 's1')])
    const now = log(300, 's1', [said('three', 's1')])
    expect(read(now, 2)).toEqual(['two', 'three'])
    expect(read(now, 120, 10)).toEqual(['three'])
  })
})
