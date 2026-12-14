import { describe, it, expect } from 'vitest'
import { viewApproval } from '../remoteView/approvalView'
import type { Approval } from '../approvals'

const card = (o: Partial<Approval>): Approval => ({ id: 'x', kind: 'feishu.reply', title: 'Lin · Demo date', subtitle: 'feishu reply', draft: 'Friday works.', payload: {}, action: 'Send', status: 'pending', createdAt: 1, ...o })

describe('viewApproval', () => {
  it('a reply ready to send: who, their words, the whole draft', () => {
    const v = viewApproval(card({ draft: 'x'.repeat(9000), payload: { question: 'Can we move it?' } }), true)
    expect(v).toMatchObject({ name: 'Lin', rest: 'Demo date', source: 'Feishu', them: 'Can we move it?', inTodo: true, action: 'Send' })
    expect(v.draft).toHaveLength(9000)
    expect(v.needs).toBeUndefined()
  })
  it('an email that needs the owner: the email and the question, no draft needed', () => {
    const v = viewApproval(card({ kind: 'email.decide', draft: '', payload: { original: 'Dear…', question: 'Accept the price?', about: 'A quote' } }), false)
    expect(v).toMatchObject({ decide: true, needs: true, them: 'Dear…', call: 'Accept the price?', about: 'A quote', source: 'Email' })
  })
  it('facts already sent, a call left; and one Butler answered alone', () => {
    expect(viewApproval(card({ draft: '', payload: { sent: 'It is live.', topic: 'Discount?' } }), false)).toMatchObject({ needs: true, sent: 'It is live.', sentBy: 'Sent to them', call: 'Discount?' })
    const a = viewApproval(card({ kind: 'feishu.answered', draft: '', payload: { sent: 'Yes.', topic: 'x' } }), false)
    expect(a).toMatchObject({ bare: true, sentBy: 'Butler answered for you' })
    expect(a.needs).toBeUndefined(); expect(a.call).toBeUndefined()
  })
  it('links only to http(s), and names the assigned agent', () => {
    expect(viewApproval(card({ kind: 'jira.comment', title: 'REQ-1 · comment', payload: { key: 'REQ-1', url: 'https://jira.example/browse/REQ-1' } }), false)).toMatchObject({ name: 'REQ-1', link: { key: 'REQ-1' } })
    expect(viewApproval(card({ payload: { key: 'a', url: 'javascript:alert(1)' } }), false).link).toBeUndefined()
    expect(viewApproval(card({ kind: 'dispatch.assign', payload: { agent: 'Bob', alternatives: ['Ann', 3] } }), false)).toMatchObject({ agent: 'Bob', others: ['Ann'] })
  })
})
