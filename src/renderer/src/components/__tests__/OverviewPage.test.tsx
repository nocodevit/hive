// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { OverviewPage, kindOf } from '../OverviewPage'
import type { ViewAgent } from '../../../../main/remoteView/server'

vi.mock('../AvatarEditor', () => ({ AvatarPreview: () => <i data-testid="avatar" /> }))
afterEach(() => { cleanup(); document.querySelectorAll('[data-confirm-dialog-host]').forEach(e => e.remove()) })

const view = (over: Partial<ViewAgent>): ViewAgent => ({ agentId: 'a1', agent: 'Ann', project: 'Shop', role: 'Eng', state: 'idle', permissions: [], task: '', reply: '', ask: '', updatedAt: Date.now() - 60_000, ...over })
const agent = (id: string, name: string) => ({ id, name, projectId: 'p1', avatar: {} }) as any
const question = { requestId: 'q1', questions: [{ question: 'Ship today?', header: 'Ship', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No', description: 'Wait for QA' }] }] }
const card = (id: string, title: string) => ({ id, kind: 'email.reply', title, subtitle: '', draft: 'Hi', action: 'Send' })

function show(rows: ViewAgent[], { cards = [] as any[], open = rows.map(r => r.agentId) } = {}) {
  const api = {
    overview: { agents: vi.fn(async () => rows), answer: vi.fn(async () => ({ ok: true })), permit: vi.fn(async () => ({ ok: true })) },
    approvals: { list: vi.fn(async () => cards), onChange: vi.fn(() => () => {}) }
  }
  ;(window as any).api = api
  const on = { onOpenAgent: vi.fn(), onOpenButler: vi.fn(), onCloseSession: vi.fn(), onSwitchProject: vi.fn(), onClose: vi.fn() }
  render(<OverviewPage projects={[]} agents={rows.filter(r => r.agentId !== 'butler').map(r => agent(r.agentId, r.agent))} activeTerminals={new Set(open)} activeHandoffAgentIds={new Set()} {...on} />)
  return { api, ...on }
}

describe('OverviewPage, the decision desk', () => {
  it('tells an agent that is blocked from one that only finished its turn', () => {
    expect(kindOf(view({ state: 'needs', question }))).toBe('decide')
    expect(kindOf(view({ state: 'needs', permissions: [{ requestId: 'p', tool: 'Bash', hint: 'ls' }] }))).toBe('decide')
    expect(kindOf(view({ state: 'needs', ask: 'Which one?' }))).toBe('decide')
    expect(kindOf(view({ state: 'needs' }))).toBe('replied')
    expect(kindOf(view({ state: 'working' }))).toBe('working')
  })

  it('a single question is answered with one click on the option', async () => {
    const { api } = show([view({ state: 'needs', question, task: 'Prepare the release' })])
    const c = await screen.findByRole('article', { name: 'Ann needs you' })
    expect(within(c).getByText('Ship today?')).toBeInTheDocument()
    expect(within(c).getByText('Prepare the release')).toBeInTheDocument()
    fireEvent.click(within(c).getByRole('button', { name: /^Yes/ }))
    await waitFor(() => expect(api.overview.answer).toHaveBeenCalledWith('a1', 'q1', ['Yes']))
  })

  it('an own answer can be typed instead', async () => {
    const { api } = show([view({ state: 'needs', question })])
    fireEvent.change(await screen.findByLabelText('Your own answer: Ship today?'), { target: { value: 'On Monday' } })
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
    await waitFor(() => expect(api.overview.answer).toHaveBeenCalledWith('a1', 'q1', ['On Monday']))
  })

  it('several questions go out together, once each has an answer', async () => {
    const two = { requestId: 'q2', questions: [question.questions[0], { question: 'Which sizes?', header: 'S', multiSelect: true, options: [{ label: 'S' }, { label: 'L' }] }] }
    const { api } = show([view({ state: 'needs', question: two })])
    fireEvent.click(await screen.findByRole('button', { name: /^Yes/ }))
    expect(api.overview.answer).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Answer' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'S' }))
    fireEvent.click(screen.getByRole('button', { name: 'L' }))
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
    await waitFor(() => expect(api.overview.answer).toHaveBeenCalledWith('a1', 'q2', ['Yes', ['S', 'L']]))
  })

  it('allows or denies a tool, and says when that failed', async () => {
    const { api } = show([view({ state: 'needs', permissions: [{ requestId: 'p1', tool: 'Bash', hint: 'rm -rf build' }] })])
    expect(await screen.findByText('rm -rf build')).toBeInTheDocument()
    api.overview.permit.mockResolvedValueOnce({ ok: false, error: 'already_answered' } as any)
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Already answered')
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(api.overview.permit).toHaveBeenLastCalledWith('a1', 'p1', true))
  })

  it("Butler's cards are one card that opens Approve", async () => {
    const { onOpenButler } = show([], { cards: [card('1', 'Kim · Invoice'), card('2', 'Lee · Contract')] })
    const c = await screen.findByRole('article', { name: 'Butler to approve' })
    expect(within(c).getByText('Invoice')).toBeInTheDocument()
    fireEvent.click(within(c).getByRole('button', { name: 'Review' }))
    expect(onOpenButler).toHaveBeenCalledWith('approve')
  })

  it('shows what each agent was told and said, newest first; off for days is only in the hive', async () => {
    const { onOpenAgent } = show([
      view({ agentId: 'old', agent: 'Olga', state: 'off', task: 'Ancient task', updatedAt: Date.now() - 9 * 86_400_000 }),
      view({ agentId: 'i1', agent: 'Ivy', task: 'Fix login', reply: 'Login works again', updatedAt: Date.now() - 3_600_000 }),
      view({ agentId: 'i2', agent: 'Max', task: 'Write docs', reply: 'Docs are in', updatedAt: Date.now() - 60_000 })
    ])
    const list = await screen.findByRole('region', { name: 'Activity' })
    await within(list).findByText('Login works again')
    expect(within(list).getAllByRole('button', { name: /^Open (Ivy|Max)$/ }).map(b => b.getAttribute('aria-label'))).toEqual(['Open Max', 'Open Ivy'])
    expect(within(list).queryByText('Ancient task')).toBeNull()
    fireEvent.click(within(screen.getByRole('region', { name: 'Hive' })).getByRole('button', { name: /^Olga/ }))
    expect(onOpenAgent).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }))
  })

  it('Close is offered only for sessions that rest; closing all skips one that started work meanwhile', async () => {
    const rows = [view({ agentId: 'w', agent: 'Wes', state: 'working' }), view({ agentId: 'r', agent: 'Ria', state: 'needs' }), view({ agentId: 'i', agent: 'Ian' }), view({ agentId: 'd', agent: 'Dee', state: 'needs', question })]
    const { api, onCloseSession } = show(rows)
    await screen.findByRole('button', { name: 'Close Ria' })
    expect(screen.queryByRole('button', { name: 'Close Wes' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close 2 ready' }))
    api.overview.agents.mockResolvedValue(rows.map(r => (r.agentId === 'i' ? { ...r, state: 'working' as const } : r)))
    fireEvent.click(await screen.findByTestId('confirm-ok'))
    await waitFor(() => expect(onCloseSession.mock.calls).toEqual([['r']]))
  })

  it('Esc and the X close it', async () => {
    const { onClose } = show([])
    fireEvent.click(screen.getByRole('button', { name: /Close Overview/ }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('Nothing to decide')).toBeInTheDocument()
  })
})
