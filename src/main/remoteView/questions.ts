// What a live chat is blocked on, from its stream: an AskUserQuestion (one at a time)
// and tool permission asks (several when tools run in parallel). The remote page
// shows them and answers them.

export interface OpenQuestion {
  requestId: string
  questions: { question: string; header: string; options: { label: string; description?: string }[]; multiSelect: boolean }[]
  /** Exactly what claude sent: it goes back with the answers. */
  raw: unknown[]
}
export interface OpenPermission {
  requestId: string
  tool: string
  /** One line: the command, file or URL it wants to touch. */
  hint: string
  /** The tool input as claude sent it: allow echoes it back. */
  input: Record<string, unknown>
}

const clip = (s: string, n: number) => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n - 1) + '…' : one }

export function permissionHint(tool: string, input: Record<string, any>): string {
  const h = input?.command ?? input?.file_path ?? input?.path ?? input?.url ?? input?.pattern ?? input?.description ?? ''
  return clip(String(h || ''), 600)
}

// Events are claude's stream-json, untyped: every field is checked before use.
export function createQuestionWatch() {
  const questions = new Map<string, OpenQuestion>()
  const perms = new Map<string, OpenPermission[]>()
  const drop = (sessionId: string) => { questions.delete(sessionId); perms.delete(sessionId) }
  return {
    onEvent(sessionId: string, ev: any) {
      const req = ev?.request
      if (ev?.type === 'control_request' && req?.subtype === 'can_use_tool' && typeof ev.request_id === 'string' && typeof req.tool_name === 'string') {
        if (req.tool_name === 'AskUserQuestion') {
          if (!Array.isArray(req.input?.questions)) return
          const qs = req.input.questions.map((q: any) => ({
            question: String(q?.question ?? ''), header: String(q?.header ?? ''), multiSelect: q?.multiSelect === true,
            options: (Array.isArray(q?.options) ? q.options : []).map((o: any) => ({ label: String(o?.label ?? ''), description: typeof o?.description === 'string' ? o.description : undefined }))
          }))
          questions.set(sessionId, { requestId: ev.request_id, questions: qs, raw: req.input.questions })
        } else {
          const input = req.input && typeof req.input === 'object' && !Array.isArray(req.input) ? req.input : {}
          const list = (perms.get(sessionId) ?? []).filter(p => p.requestId !== ev.request_id)
          list.push({ requestId: ev.request_id, tool: req.tool_name, hint: permissionHint(req.tool_name, input), input })
          perms.set(sessionId, list)
        }
      } else if (ev?.type === 'control_cancel_request') this.closed(sessionId, ev.request_id)
      else if (ev?.type === 'result' || (ev?.type === 'system' && ev.subtype === 'init')) drop(sessionId)
    },
    /** Answered (here or on the Mac) or withdrawn; no id = everything in that chat. */
    closed(sessionId: string, requestId?: string) {
      if (!requestId) return drop(sessionId)
      if (questions.get(sessionId)?.requestId === requestId) questions.delete(sessionId)
      const list = perms.get(sessionId)?.filter(p => p.requestId !== requestId)
      if (list?.length) perms.set(sessionId, list); else perms.delete(sessionId)
    },
    question: (sessionId: string) => questions.get(sessionId),
    permissions: (sessionId: string): OpenPermission[] => perms.get(sessionId) ?? [],
    permission: (sessionId: string, requestId: string) => perms.get(sessionId)?.find(p => p.requestId === requestId)
  }
}

/** Answers by question index → claude's shape (keyed by question text); null unless every question has one. */
export function buildAnswers(q: OpenQuestion, input: unknown): Record<string, string | string[]> | null {
  if (!Array.isArray(input) || input.length !== q.questions.length) return null
  const out: Record<string, string | string[]> = {}
  for (let i = 0; i < q.questions.length; i++) {
    const v = input[i]
    const vals = (Array.isArray(v) ? v : [v]).map(x => (typeof x === 'string' ? x.trim() : ''))
    if (!vals.length || vals.length > 50 || vals.some(x => !x || x.length > 2000)) return null
    if (Array.isArray(v) !== q.questions[i].multiSelect) return null
    out[q.questions[i].question] = q.questions[i].multiSelect ? vals : vals[0]
  }
  return out
}
