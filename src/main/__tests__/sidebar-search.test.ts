import { describe, it, expect } from 'vitest'
import { searchTree, searchScript } from '../../shared/sidebar-search'

const projects = [{ id: 'p1', name: 'Hive App' }, { id: 'p2', name: '物联网平台' }, { id: 'p3', name: 'Docs' }]
const agents = [
  { id: 'a1', name: 'Alice', projectId: 'p1' }, { id: 'a2', name: 'Bob', projectId: 'p1' },
  { id: 'a3', name: '小明', projectId: 'p2' }, { id: 'a4', name: 'Alina', projectId: 'p3' }
]
const ids = (r: ReturnType<typeof searchTree>) => r && { projects: [...r.projects].sort(), agents: [...r.agents].sort() }

describe('searchTree (sidebar search, Hive + Remote View)', () => {
  it('no query shows everything', () => {
    expect(searchTree('', projects, agents)).toBeNull()
    expect(searchTree('   ', projects, agents)).toBeNull()
  })
  it('a project name match shows the project with all its agents', () => {
    expect(ids(searchTree('hive', projects, agents))).toEqual({ projects: ['p1'], agents: ['a1', 'a2'] })
  })
  it('an agent name match shows that agent and its project only', () => {
    expect(ids(searchTree('ALI', projects, agents))).toEqual({ projects: ['p1', 'p3'], agents: ['a1', 'a4'] })
  })
  it('Chinese and full-width input match', () => {
    expect(ids(searchTree('物联', projects, agents))).toEqual({ projects: ['p2'], agents: ['a3'] })
    expect(ids(searchTree('小明', projects, agents))).toEqual({ projects: ['p2'], agents: ['a3'] })
    expect(ids(searchTree('ＢＯＢ', projects, agents))).toEqual({ projects: ['p1'], agents: ['a2'] })
  })
  it('no match: empty, not null', () => {
    expect(ids(searchTree('zzz', projects, agents))).toEqual({ projects: [], agents: [] })
  })
  it('the served page script is the same function and runs standalone', () => {
    const win: any = {}
    new Function('window', searchScript())(win)
    expect(ids(win.hiveSearchTree('ali', projects, agents))).toEqual(ids(searchTree('ali', projects, agents)))
  })
})
