// An Approve card for the Remote View page: what Hive's own list shows, worked out by the same rules.

import type { Approval } from '../approvals'
import { ANSWERED, DECIDE, REMOTE, SOURCE_NAME, actionOf, nameOf, needsYou, restOf, srcKey, str } from '../../shared/approval-card'
import type { ViewApproval } from './server'

export function viewApproval(a: Approval, inTodo: boolean): ViewApproval {
  const p = a.payload
  const decide = a.kind === DECIDE, answered = a.kind === ANSWERED, assign = a.kind === 'dispatch.assign'
  const sent = str(p, 'sent'), url = str(p, 'url')
  return {
    id: a.id, kind: a.kind, title: a.title, subtitle: a.subtitle, draft: a.draft, action: actionOf(a), createdAt: a.createdAt,
    name: nameOf(a), rest: restOf(a) || a.subtitle, source: SOURCE_NAME[srcKey(a.kind)] ?? 'Butler',
    needs: needsYou(a) || undefined, decide: decide || undefined, bare: answered || a.kind === REMOTE || undefined,
    about: str(p, 'about') || undefined,
    them: (decide ? str(p, 'original') : str(p, 'question')).slice(0, 6000) || undefined,
    sent: sent || undefined, sentBy: sent ? (answered ? 'Butler answered for you' : 'Sent to them') : undefined,
    call: (decide ? str(p, 'question') : sent && !answered ? str(p, 'topic') : '') || undefined,
    agent: assign ? str(p, 'agent') || undefined : undefined,
    others: assign && Array.isArray(p.alternatives) ? p.alternatives.filter((x): x is string => typeof x === 'string') : undefined,
    link: /^https?:\/\//.test(url) ? { key: str(p, 'key'), url } : undefined,
    edited: a.edited?.at, inTodo: inTodo || undefined
  }
}
