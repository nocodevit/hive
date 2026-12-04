// Questions (AskUserQuestion) an agent is blocked on, from its live stream, so
// the remote page can show the choices and answer. One open question per chat.

export interface OpenQuestion {
  requestId: string
  questions: { question: string; header: string; options: { label: string; description?: string }[]; multiSelect: boolean }[]
  /** Exactly what claude sent: it goes back with the answers. */
  raw: unknown[]
}

export function createQuestionWatch() {
  const open = new Map<string, OpenQuestion>()
  return {
    onEvent(sessionId: string, ev: any) {
      const req = ev?.request
      if (ev?.type === 'control_request' && req?.subtype === 'can_use_tool' && req.tool_name === 'AskUserQuestion' && typeof ev.request_id === 'string' && Array.isArray(req.input?.questions)) {
        const questions = req.input.questions.map((q: any) => ({
          question: String(q?.question ?? ''), header: String(q?.header ?? ''), multiSelect: q?.multiSelect === true,
          options: (Array.isArray(q?.options) ? q.options : []).map((o: any) => ({ label: String(o?.label ?? ''), description: typeof o?.description === 'string' ? o.description : undefined }))
        }))
        open.set(sessionId, { requestId: ev.request_id, questions, raw: req.input.questions })
      } else if (ev?.type === 'control_cancel_request') this.closed(sessionId, ev.request_id)
      else if (ev?.type === 'result' || (ev?.type === 'system' && ev.subtype === 'init')) open.delete(sessionId)
    },
    /** Answered (here or on the Mac) or withdrawn. */
    closed(sessionId: string, requestId?: string) {
      if (!requestId || open.get(sessionId)?.requestId === requestId) open.delete(sessionId)
    },
    get: (sessionId: string) => open.get(sessionId)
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
