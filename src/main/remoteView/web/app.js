'use strict'
;(() => {
  const root = document.getElementById('app')
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  const GROUPS = [['needs', 'Needs you'], ['working', 'Working'], ['idle', 'Idle'], ['off', 'Off']]
  let agents = [], approvals = [], replies = false, drafts = {}, sending = false, selected = '', version = '', timer = 0, listKey = '', seq = 0, ui = null

  const get = async path => {
    const r = await fetch(path, { credentials: 'same-origin', signal: AbortSignal.timeout(10000) })
    if (r.status === 401) { const e = new Error('not_paired'); e.code = 401; throw e }
    if (r.status === 404) { const e = new Error('gone'); e.code = 404; throw e }
    if (!r.ok) throw new Error('http ' + r.status)
    return r.json()
  }
  const ago = t => {
    if (!t) return ''
    const m = Math.floor((Date.now() - t) / 60000)
    return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd'
  }

  // Text only, never HTML: ``` blocks, `code` and **bold** become elements.
  const inline = (parent, s) => {
    for (const p of s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/)) {
      if (p.length > 2 && p[0] === '`' && p.endsWith('`')) parent.append(el('code', '', p.slice(1, -1)))
      else if (p.length > 4 && p.startsWith('**') && p.endsWith('**')) parent.append(el('strong', '', p.slice(2, -2)))
      else if (p) parent.append(p)
    }
  }
  const body = (parent, text) => {
    text.split(/^```[^\n]*\n?/m).forEach((part, i) => { if (i % 2) parent.append(el('pre', '', part.replace(/\n$/, ''))); else inline(parent, part.replace(/^\n+|\n+$/g, '')) })
  }

  function showPair(err) {
    clearTimeout(timer); ui = null
    const box = el('form', 'pair')
    const input = el('input'); input.inputMode = 'numeric'; input.autocomplete = 'one-time-code'; input.maxLength = 9; input.setAttribute('aria-label', 'Pairing code')
    const msg = el('p', 'err', err || ''); msg.setAttribute('role', 'alert')
    const btn = el('button', '', 'Pair this device'); btn.type = 'submit'
    box.append(el('h1', '', 'Pair with Hive'), el('p', '', 'On your Mac: Hive › Settings › Remote View › Pair a device. Enter the code here.'), input, btn, msg)
    box.onsubmit = e => { e.preventDefault(); void pair(input.value) }
    root.replaceChildren(box)
    input.focus()
  }
  async function pair(code) {
    let r
    try { r = await fetch('/api/pair', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }) } catch { return showPair('Cannot reach Hive. Try again.') }
    if (r.ok) return start()
    const j = await r.json().catch(() => ({}))
    showPair(j.error === 'no_code' ? 'This code has expired. Make a new one in Hive.' : 'Wrong code.')
  }

  function build() {
    const stale = el('div', 'stale', 'Cannot reach Hive. Is the Mac awake and Hive open?'); stale.hidden = true; stale.setAttribute('role', 'status')
    const cols = el('div', 'cols'), list = el('nav', 'list'), chat = el('main', 'chat')
    list.setAttribute('aria-label', 'Agents')
    const head = el('div', 'head'), back = el('button', 'back', '‹'), title = el('div', 'name'), msgs = el('div', 'msgs')
    back.setAttribute('aria-label', 'Back to agents'); back.onclick = () => { if (history.state?.agent) history.back(); else open('') }
    head.append(back, title); head.hidden = true
    const form = el('form', 'composer'), box = el('textarea'), btn = el('button', '', 'Send'), note = el('div', 'note')
    box.rows = 1; box.maxLength = 8000; box.placeholder = 'Message'; box.setAttribute('aria-label', 'Message'); btn.type = 'submit'; note.setAttribute('role', 'status')
    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 160) + 'px' }
    box.oninput = () => { drafts[selected] = { text: box.value, id: '' }; grow() }
    box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit() } }
    form.onsubmit = e => { e.preventDefault(); void send() }
    form.append(box, btn); form.hidden = true; note.hidden = true
    const ask = el('form', 'askbox'); ask.hidden = true; ask.setAttribute('aria-label', 'Question')
    chat.append(head, msgs, ask, note, form); cols.append(list, chat)
    root.replaceChildren(stale, cols)
    ui = { stale, cols, list, head, title, msgs, ask, form, box, btn, note, grow, problem: '' }
    listKey = ''
  }

  const WHY = { replies_off: 'Replies are off in Hive settings.', no_session: 'This chat is not running. Start it on your Mac.', blocked: 'Allow or deny this on your Mac.', question_open: 'Answer the question above.', already_answered: 'This was already answered.', bad_answer: 'Answer every question.', no_such_agent: 'This agent is gone.' }
  async function send() {
    const id = selected, text = ui.box.value.trim()
    if (!text || sending) return
    const d = drafts[id] = { text: ui.box.value, id: drafts[id]?.id || Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, '0')).join('') }
    sending = true; ui.problem = ''; drawComposer()
    let err = 'Not sent. Try again.'
    try {
      const r = await fetch('/api/send', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: id, text, id: d.id }), signal: AbortSignal.timeout(10000) })
      const j = await r.json()
      if (r.status === 401) { sending = false; return showPair() }
      err = r.ok ? '' : WHY[j.error] || err
    } catch { /* shown below */ }
    sending = false
    if (!err && drafts[id] === d) delete drafts[id]
    if (!ui) return
    if (selected === id) { if (!err && !drafts[id]) { ui.box.value = ''; ui.grow() } ui.problem = err }
    drawComposer()
    if (!err) void tick()
  }
  // Built once per question, so typing and picks survive the refreshes.
  let askKey = ''
  function drawAsk(a) {
    const q = replies && a && a.question
    const key = q ? a.agentId + ':' + q.requestId : ''
    ui.ask.hidden = !q
    if (key === askKey && (!q || ui.ask.childElementCount)) return
    askKey = key
    ui.ask.replaceChildren()
    if (!q) return
    const id = a.agentId
    const picks = q.questions.map(() => new Set())
    const inputs = []
    const btn = el('button', 'primary', 'Answer'); btn.type = 'submit'
    q.questions.forEach((x, i) => {
      const f = el('fieldset')
      f.append(el('legend', '', x.question))
      const refresh = []
      for (const o of x.options) {
        const b = el('button', 'opt'); b.type = 'button'
        b.append(el('span', 'optname', o.label))
        if (o.description) b.append(el('span', 'optwhy', o.description))
        const paint = () => b.setAttribute('aria-pressed', String(picks[i].has(o.label)))
        refresh.push(paint); paint()
        b.onclick = () => {
          const had = picks[i].has(o.label)
          if (!x.multiSelect) { picks[i].clear(); own.value = '' }
          if (had) picks[i].delete(o.label); else picks[i].add(o.label)
          refresh.forEach(r => r())
        }
        f.append(b)
      }
      const own = el('input'); own.placeholder = 'Or type your own answer'; own.maxLength = 2000; own.setAttribute('aria-label', 'Your own answer: ' + x.question)
      own.oninput = () => { if (!x.multiSelect && own.value.trim()) { picks[i].clear(); refresh.forEach(r => r()) } }
      inputs.push(own); f.append(own); ui.ask.append(f)
    })
    ui.ask.append(btn)
    ui.ask.onsubmit = async e => {
      e.preventDefault()
      if (btn.disabled) return
      const answers = q.questions.map((x, i) => { const v = [...picks[i]]; const t = inputs[i].value.trim(); if (t) v.push(t); return x.multiSelect ? v : v[0] || '' })
      if (answers.some(v => !v.length)) { ui.problem = WHY.bad_answer; return drawComposer() }
      btn.disabled = true; btn.textContent = 'Sending…'; ui.problem = ''; drawComposer()
      let err = 'Not sent. Try again.'
      try {
        const r = await fetch('/api/answer', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: id, requestId: q.requestId, answers }), signal: AbortSignal.timeout(10000) })
        const j = await r.json()
        if (r.status === 401) return showPair()
        err = r.ok ? '' : WHY[j.error] || err
      } catch { /* shown below */ }
      btn.disabled = false; btn.textContent = 'Answer'
      if (!ui) return
      if (selected === id) ui.problem = err
      const now = agents.find(v => v.agentId === id)
      if (!err && now && now.question && now.question.requestId === q.requestId) delete now.question
      drawComposer()
      void tick()
    }
  }
  function drawComposer() {
    const a = agents.find(x => x.agentId === selected)
    const can = replies && a && a.state !== 'off' && !a.blocked && !a.question
    drawAsk(a)
    ui.form.hidden = !can
    ui.btn.disabled = sending
    ui.btn.textContent = sending ? 'Sending…' : 'Send'
    const note = ui.problem || (!a ? '' : a.blocked ? WHY.blocked : a.question && !replies ? WHY.replies_off : replies && a.state === 'off' ? WHY.no_session : '')
    ui.note.textContent = note
    ui.note.hidden = !note
  }

  function drawList() {
    const key = JSON.stringify([agents, approvals, selected, Math.floor(Date.now() / 60000)])
    if (key === listKey) return
    listKey = key
    const keep = ui.list.scrollTop
    const focused = document.activeElement?.dataset?.id
    const out = [el('h1', '', 'Hive')]
    if (approvals.length) {
      const c = el('div', 'row approve')
      c.append(el('div', 'name', 'Approve on your Mac · ' + approvals.length))
      for (const t of approvals.slice(0, 3)) c.append(el('div', 'line', t))
      out.push(c)
    }
    for (const [state, label] of GROUPS) {
      const rows = agents.filter(a => a.state === state).sort((a, b) => b.updatedAt - a.updatedAt)
      if (!rows.length) continue
      out.push(el('h2', '', label + ' · ' + rows.length))
      for (const a of rows) {
        const b = el('button', 'row ' + a.state + (a.agentId === selected ? ' sel' : ''))
        b.dataset.id = a.agentId
        const top = el('div', 'top')
        top.append(el('span', 'dot'), el('span', 'name', a.agent), el('span', 'proj', a.project), el('span', 'ago', ago(a.updatedAt)))
        b.append(top)
        const line = (tag, text, cls) => { const d = el('div', 'line ' + (cls || '')); d.append(el('b', '', tag), text); b.append(d) }
        if (a.ask) line('Asks', a.ask, 'ask')
        if (a.task) line('Task', a.task)
        if (a.reply && a.reply !== a.ask) line('Last', a.reply)
        b.onclick = () => { if (selected !== a.agentId) { history.pushState({ agent: a.agentId }, ''); open(a.agentId) } }
        out.push(b)
      }
    }
    if (!agents.length) out.push(el('div', 'empty', 'No agents yet.'))
    ui.list.replaceChildren(...out)
    ui.list.scrollTop = keep
    if (focused) [...ui.list.querySelectorAll('button')].find(b => b.dataset.id === focused)?.focus({ preventScroll: true })
  }

  function open(id) {
    selected = id; version = ''; ui.problem = ''
    ui.box.value = drafts[id]?.text || ''
    ui.cols.classList.toggle('open', !!id)
    ui.head.hidden = !id
    ui.title.textContent = agents.find(a => a.agentId === id)?.agent || ''
    ui.msgs.replaceChildren(el('div', 'empty', id ? 'Loading…' : 'Pick an agent.'))
    drawList(); drawComposer(); ui.grow()
    void tick()
  }

  function drawChat(c) {
    const first = !version
    const m = ui.msgs
    const atEnd = first || m.scrollHeight - m.scrollTop - m.clientHeight < 80
    const top = m.scrollTop
    version = c.version
    ui.title.textContent = c.agent
    m.replaceChildren(...(c.items.length ? c.items.map(i => { const d = el('div', 'm ' + i.role); body(d, i.text); return d }) : [el('div', 'empty', 'No messages yet.')]))
    m.scrollTop = atEnd ? m.scrollHeight : top
  }

  async function tick() {
    clearTimeout(timer)
    const my = ++seq
    const id = selected
    try {
      const [a, c] = await Promise.all([
        get('/api/agents'),
        id ? get('/api/chat?agentId=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(version)).catch(e => { if (e.code === 404) return null; throw e }) : undefined
      ])
      if (my !== seq || !ui) return
      agents = a.agents; approvals = a.approvals; replies = a.replies
      ui.stale.hidden = true
      drawList(); drawComposer()
      if (c === null) return open('')
      if (c && !c.same) drawChat(c)
    } catch (e) {
      if (my !== seq || !ui) return
      if (e.code === 401) return showPair()
      ui.stale.hidden = false
    }
    if (my === seq && ui && !document.hidden) timer = setTimeout(tick, 2500)
  }

  function start() { build(); open(history.state?.agent || '') }
  window.addEventListener('popstate', e => { if (ui) open(e.state?.agent || '') })
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ui) void tick(); else clearTimeout(timer) })

  const code = /^#pair=(\d{8})$/.exec(location.hash)
  if (code) { history.replaceState(null, '', '/'); void pair(code[1]) } else start()
})()
