'use strict'
;(() => {
  const root = document.getElementById('app')
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  const GROUPS = [['needs', 'Needs you'], ['working', 'Working'], ['idle', 'Idle'], ['off', 'Off']]
  const STATE = { needs: 'Needs you', working: 'Working', idle: 'Idle', off: 'Off' }
  const WORK = { sent: ['sent', 'agent'], working: ['working', 'agent'], quiet: ['no report', 'warn'], needs_you: ['needs you', 'you'], blocked: ['blocked', 'you'], check: ['check it', 'you'], stalled: ['gone quiet', 'warn'] }
  let agents = [], approvals = [], todos = [], replies = false, machine = '', drafts = {}, sending = false, version = '', timer = 0, seq = 0, ui = null
  let view = { kind: 'home', id: '' }, todoTab = 'open'
  const keys = { side: '', page: '' }
  // Unsent text survives a refresh or a closed tab (this device only).
  try { drafts = JSON.parse(localStorage.getItem('hive-drafts') || '{}') || {} } catch { drafts = {} }
  const keepDrafts = () => { try { localStorage.setItem('hive-drafts', JSON.stringify(drafts)) } catch { /* private mode */ } }
  const busy = {}, errs = {}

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
  const dueText = d => {
    if (!d) return ''
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const [y, mo, da] = d.split('-').map(Number)
    const days = Math.round((new Date(y, mo - 1, da) - today) / 86400000)
    if (days === 0) return 'Today'
    if (days === 1) return 'Tomorrow'
    if (days === -1) return 'Yesterday'
    if (days < 0) return Math.abs(days) + ' days late'
    if (days < 7) return new Date(y, mo - 1, da).toLocaleDateString([], { weekday: 'short' })
    return new Date(y, mo - 1, da).toLocaleDateString([], { month: 'short', day: 'numeric' })
  }
  const WHY = { replies_off: 'Control is off in Hive settings.', no_session: 'Could not start this chat. Is Hive open on the Mac?', already_answered: 'This was already answered.', bad_answer: 'Answer every question.', no_such_agent: 'This agent is gone.', not_pending: 'This was already handled.', in_progress: 'Already running.', no_executor: 'Hive cannot do this one yet.', bad_request: 'Check what you typed.' }
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, '0')).join('')
  // POST to Hive; resolves to '' when done, null when unpaired, else the text to show.
  async function post(path, payload, ms) {
    try {
      const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(ms || 10000) })
      if (r.status === 401) { showPair(); return null }
      const j = await r.json().catch(() => ({}))
      return r.ok ? '' : WHY[j.error] || j.error || 'Not sent. Try again.'
    } catch { return 'Not sent. Try again.' }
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

  // ── Pairing ────────────────────────────────────────────────────────────
  function showPair(err) {
    clearTimeout(timer); ui = null
    const box = el('form', 'pair')
    const input = el('input'); input.inputMode = 'numeric'; input.autocomplete = 'one-time-code'; input.maxLength = 9; input.setAttribute('aria-label', 'Pairing code')
    const msg = el('p', 'err', err || ''); msg.setAttribute('role', 'alert')
    const btn = el('button', '', 'Pair this device'); btn.type = 'submit'
    box.append(el('div', 'logo big', 'H'), el('h1', '', 'Pair with Hive'), el('p', '', 'On your Mac: Hive › Settings › Remote View › Pair a device. Enter the code here.'), input, btn, msg)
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

  // ── Shell: top bar, left menu, page ────────────────────────────────────
  function build() {
    const top = el('header', 'topbar')
    const menuBtn = el('button', 'iconbtn menubtn', '☰'); menuBtn.setAttribute('aria-label', 'Menu'); menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.setAttribute('aria-controls', 'side')
    const backBtn = el('button', 'iconbtn backbtn', '‹'); backBtn.setAttribute('aria-label', 'Back to agents'); backBtn.onclick = () => go('#/')
    const brand = el('a', 'brand'); brand.href = '#/'; brand.setAttribute('aria-label', 'Hive overview'); brand.append(el('span', 'logo', 'H'), el('span', 'brandname', 'Hive'))
    const dest = el('div', 'dest'); const destLabel = el('span', 'destlabel', 'Controlling'), destName = el('strong', 'destname', '…'), destUrl = el('span', 'desturl', location.host)
    dest.append(destLabel, destName, destUrl)
    const status = el('span', 'status', 'Connecting'); status.setAttribute('role', 'status')
    top.append(menuBtn, backBtn, brand, dest, status)

    const shell = el('div', 'shell')
    const side = el('nav', 'side'); side.setAttribute('aria-label', 'Menu'); side.id = 'side'
    const scrim = el('div', 'scrim'); scrim.hidden = true
    const main = el('main', 'page')
    shell.append(side, scrim, main)

    // Chat page parts, made once so drafts and picks survive refreshes.
    const chat = el('section', 'chat'); chat.setAttribute('aria-label', 'Chat')
    const head = el('div', 'chathead'), title = el('div', 'name'), sub = el('div', 'sub')
    head.append(title, sub)
    const msgs = el('div', 'msgs')
    const perms = el('div', 'perms'); perms.hidden = true
    const ask = el('form', 'askbox'); ask.hidden = true; ask.setAttribute('aria-label', 'Question')
    const note = el('div', 'note'); note.setAttribute('role', 'status'); note.hidden = true
    const form = el('form', 'composer'), box = el('textarea'), btn = el('button', '', 'Send')
    box.rows = 1; box.maxLength = 8000; box.placeholder = 'Message'; box.setAttribute('aria-label', 'Message'); btn.type = 'submit'
    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 160) + 'px' }
    box.oninput = () => { drafts[view.id] = { text: box.value, id: drafts[view.id]?.id || '' }; keepDrafts(); grow() }
    box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit() } }
    form.onsubmit = e => { e.preventDefault(); void send() }
    form.append(box, btn); form.hidden = true
    chat.append(head, msgs, perms, ask, note, form)

    const list = el('div', 'list')
    const stale = el('div', 'stale', 'Cannot reach Hive. Is the Mac awake and Hive open?'); stale.hidden = true; stale.setAttribute('role', 'alert')
    root.replaceChildren(top, stale, shell)
    ui = { top, menuBtn, destLabel, destName, status, stale, side, scrim, main, list, chat, title, sub, msgs, perms, ask, note, form, box, btn, grow, problem: '' }

    const setMenu = on => {
      side.classList.toggle('show', on); scrim.hidden = !on; menuBtn.setAttribute('aria-expanded', String(on)); menuBtn.textContent = on ? '✕' : '☰'
      if (on) side.querySelector('[aria-current]')?.focus({ preventScroll: true })
    }
    ui.setMenu = setMenu
    menuBtn.onclick = () => setMenu(!side.classList.contains('show'))
    scrim.onclick = () => setMenu(false)
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui && side.classList.contains('show')) { setMenu(false); menuBtn.focus() } })
    keys.side = keys.page = ''
  }

  const go = hash => { if (location.hash !== hash) location.hash = hash; else route() }
  function route() {
    const m = /^#\/(approve|todos|a\/(.+))?$/.exec(location.hash || '#/')
    const next = !m || !m[1] ? { kind: 'home', id: '' } : m[1] === 'approve' || m[1] === 'todos' ? { kind: m[1], id: '' } : { kind: 'chat', id: decodeURIComponent(m[2]) }
    const changed = next.kind !== view.kind || next.id !== view.id
    view = next
    if (!ui) return
    ui.setMenu(false)
    if (changed) {
      version = ''; ui.problem = ''; keys.page = ''
      ui.box.value = drafts[view.id]?.text || ''; ui.grow()
      ui.msgs.replaceChildren(el('div', 'empty', 'Loading…'))
      ui.main.scrollTop = 0; ui.list.scrollTop = 0
    }
    draw()
    void tick()
  }

  function draw() { drawTop(); drawSide(); drawPage() }

  function drawTop() {
    const name = machine || 'Mac'
    const a = view.kind === 'chat' ? agents.find(x => x.agentId === view.id) : null
    document.body.classList.toggle('in-chat', view.kind === 'chat')
    // In a chat the machine moves into the label and the agent takes the name line.
    ui.destLabel.textContent = a ? 'Controlling · ' + name : 'Controlling'
    ui.destName.textContent = a ? [a.agent, a.project].filter(Boolean).join(' · ') : name
    document.title = (a ? a.agent + ' · ' : '') + 'Hive · ' + name
  }

  const needCount = () => agents.filter(a => a.state === 'needs').length
  const openTodos = () => todos.filter(t => t.status === 'open')
  function drawSide() {
    const key = JSON.stringify([agents.map(a => [a.agentId, a.agent, a.project, a.state]), approvals.length, openTodos().length, view])
    if (key === keys.side) return
    keys.side = key
    const link = (hash, label, opts = {}) => {
      const a = el('a', 'navitem')
      a.href = hash
      if (opts.dot) a.append(el('span', 'dot ' + opts.dot))
      if (opts.icon) { const i = el('span', 'navicon', opts.icon); i.setAttribute('aria-hidden', 'true'); a.append(i) }
      const t = el('span', 'navlabel'); t.append(el('span', 'navname', label)); if (opts.sub) t.append(el('span', 'navsub', opts.sub))
      a.append(t)
      if (opts.badge) a.append(el('span', 'badge' + (opts.quiet ? ' quiet' : ''), String(opts.badge)))
      if (opts.current) a.setAttribute('aria-current', 'page')
      return a
    }
    const out = []
    out.push(link('#/', 'Overview', { icon: '◫', badge: needCount() || '', current: view.kind === 'home' }))
    out.push(link('#/approve', 'Approve', { icon: '✓', badge: approvals.length || '', current: view.kind === 'approve' }))
    out.push(link('#/todos', 'Todos', { icon: '☐', badge: openTodos().length || '', quiet: true, current: view.kind === 'todos' }))
    const butler = agents.find(a => a.agentId === 'butler')
    if (butler) {
      out.push(el('h3', '', 'Assistant'))
      out.push(link('#/a/butler', 'Butler', { dot: butler.state, sub: STATE[butler.state], current: view.kind === 'chat' && view.id === 'butler' }))
    }
    for (const [state, label] of GROUPS) {
      const rows = agents.filter(a => a.state === state && a.agentId !== 'butler').sort((a, b) => b.updatedAt - a.updatedAt)
      if (!rows.length) continue
      out.push(el('h3', '', label + ' · ' + rows.length))
      for (const a of rows) out.push(link('#/a/' + encodeURIComponent(a.agentId), a.agent, { dot: a.state, sub: a.project, current: view.kind === 'chat' && view.id === a.agentId }))
    }
    const keep = ui.side.scrollTop
    ui.side.replaceChildren(...out)
    ui.side.scrollTop = keep
  }

  function drawPage() {
    if (view.kind === 'chat') {
      if (ui.main.firstChild !== ui.chat) ui.main.replaceChildren(ui.chat)
      const a = agents.find(x => x.agentId === view.id)
      if (a) ui.title.textContent = a.agent
      ui.sub.textContent = a ? [a.project, STATE[a.state]].filter(Boolean).join(' · ') : ''
      return drawComposer()
    }
    const key = JSON.stringify([view.kind, todoTab, agents, approvals, view.kind === 'todos' ? todos : 0, replies, busy, errs, Math.floor(Date.now() / 60000)])
    if (key === keys.page && ui.main.firstChild === ui.list) return
    // Never rebuild under the owner's typing.
    if (ui.main.firstChild === ui.list && ui.list.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return
    keys.page = key
    const keep = ui.list.scrollTop
    const out = view.kind === 'approve' ? approvePage() : view.kind === 'todos' ? todosPage() : homePage()
    ui.list.replaceChildren(...out)
    if (ui.main.firstChild !== ui.list) ui.main.replaceChildren(ui.list)
    ui.list.scrollTop = keep
  }
  function pageHead(title, sub) {
    const h = el('div', 'pagehead'); h.append(el('h1', '', title), el('div', 'sub', sub)); return h
  }
  function homePage() {
    const out = []
    const n = needCount()
    out.push(pageHead('Overview', agents.length + ' agents' + (n ? ' · ' + n + ' need you' : '')))
    const stats = el('div', 'stats')
    for (const [state, label] of GROUPS) {
      const s = el('div', 'stat ' + state); s.append(el('span', 'statnum', String(agents.filter(a => a.state === state).length)), el('span', 'statlabel', label))
      stats.append(s)
    }
    out.push(stats)
    const needs = agents.filter(a => a.state === 'needs').sort((a, b) => b.updatedAt - a.updatedAt)
    if (needs.length || approvals.length) {
      out.push(el('h2', '', 'Needs you'))
      const grid = el('div', 'grid')
      for (const a of needs) grid.append(agentCard(a))
      for (const ap of approvals) grid.append(approvalCard(ap))
      out.push(grid)
    }
    const butler = agents.find(a => a.agentId === 'butler')
    if (butler && butler.state !== 'needs') { out.push(el('h2', '', 'Assistant')); const g = el('div', 'grid'); g.append(agentCard(butler)); out.push(g) }
    for (const [state, label] of GROUPS.slice(1)) {
      const rows = agents.filter(a => a.state === state && a.agentId !== 'butler').sort((a, b) => b.updatedAt - a.updatedAt)
      if (!rows.length) continue
      out.push(el('h2', '', label + ' · ' + rows.length))
      const grid = el('div', 'grid')
      for (const a of rows) grid.append(agentCard(a))
      out.push(grid)
    }
    if (!agents.length) out.push(el('div', 'empty', 'No agents yet.'))
    return out
  }
  function approvePage() {
    const out = [pageHead('Approve', approvals.length ? approvals.length + ' waiting · Butler drafted these' : 'Nothing to approve')]
    if (!approvals.length) out.push(el('div', 'empty', 'All clear.'))
    const grid = el('div', 'grid wide')
    for (const ap of approvals) grid.append(approvalCard(ap, true))
    out.push(grid)
    return out
  }
  function agentCard(a) {
    const b = el('button', 'card ' + a.state)
    const top = el('div', 'cardtop')
    top.append(el('span', 'dot ' + a.state), el('span', 'name', a.agent), el('span', 'proj', a.project), el('span', 'ago', ago(a.updatedAt)))
    b.append(top)
    const line = (tag, text, cls) => { const d = el('div', 'line ' + (cls || '')); d.append(el('b', '', tag), text); b.append(d) }
    if (a.question) line('Asks', a.question.questions[0]?.question || '', 'ask')
    else if (a.permissions && a.permissions.length) line('Asks', 'Allow ' + a.permissions[0].tool + (a.permissions[0].hint ? ' · ' + a.permissions[0].hint : '') + '?', 'ask')
    else if (a.ask) line('Asks', a.ask, 'ask')
    if (a.task) line('Task', a.task)
    if (a.reply && a.reply !== a.ask) line('Last', a.reply)
    b.onclick = () => go('#/a/' + encodeURIComponent(a.agentId))
    return b
  }
  function approvalCard(ap, open) {
    const c = el('div', 'card approve')
    c.setAttribute('role', 'group'); c.setAttribute('aria-label', 'Approve: ' + ap.title)
    c.append(el('div', 'name', ap.title))
    if (ap.subtitle) c.append(el('div', 'line', ap.subtitle))
    if (ap.draft) { const d = el('details'); d.open = !!open; d.append(el('summary', '', 'Draft'), el('pre', '', ap.draft)); c.append(d) }
    if (replies) {
      const row = el('div', 'btns'), yes = el('button', 'primary', ap.action || 'Approve'), no = el('button', '', 'Reject'), msg = el('div', 'err', errs[ap.id] || '')
      msg.setAttribute('role', 'status')
      yes.disabled = no.disabled = !!busy[ap.id]
      const act = async ok => {
        busy[ap.id] = true; delete errs[ap.id]; drawPage()
        const err = await post('/api/approve', { id: ap.id, ok }, 60000)
        delete busy[ap.id]
        if (err === null || !ui) return
        if (err) errs[ap.id] = err
        else approvals = approvals.filter(x => x.id !== ap.id)
        draw(); void tick()
      }
      yes.onclick = () => act(true); no.onclick = () => act(false)
      row.append(yes, no); c.append(row, msg)
    } else c.append(el('div', 'line muted', 'Turn on control in Hive settings to approve from here.'))
    return c
  }
  function todosPage() {
    const open = openTodos(), done = todos.filter(t => t.status === 'done')
    const needYou = open.filter(t => t.work && WORK[t.work.state] && WORK[t.work.state][1] === 'you').length
    const out = [pageHead('Todos', open.length + ' open' + (needYou ? ' · ' + needYou + ' need you' : ''))]
    if (replies) {
      const f = el('form', 'addrow'), input = el('input'), b = el('button', 'primary', 'Add'), msg = el('div', 'err', errs.add || '')
      input.placeholder = 'Add a todo'; input.maxLength = 200; input.setAttribute('aria-label', 'New todo'); input.value = drafts['todo'] || ''
      input.oninput = () => { drafts['todo'] = input.value; keepDrafts() }
      b.type = 'submit'; b.disabled = !!busy.add
      f.onsubmit = async e => {
        e.preventDefault()
        const title = input.value.trim()
        if (!title || busy.add) return
        busy.add = true; delete errs.add; b.disabled = true
        const err = await post('/api/todo', { op: 'add', title })
        delete busy.add
        if (err === null || !ui) return
        if (err) errs.add = err; else { drafts['todo'] = ''; keepDrafts(); input.value = '' }
        input.blur(); keys.page = ''; void tick()
      }
      f.append(input, b); out.push(f, msg)
    }
    const tabs = el('div', 'tabs'); tabs.setAttribute('role', 'tablist')
    for (const [k, label] of [['open', 'Open · ' + open.length], ['done', 'Done']]) {
      const t = el('button', 'tab', label); t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(todoTab === k))
      t.onclick = () => { todoTab = k; keys.page = ''; drawPage() }
      tabs.append(t)
    }
    out.push(tabs)
    const rows = todoTab === 'open'
      ? open.slice().sort((a, b) => (a.priority - b.priority) || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0) || b.createdAt - a.createdAt)
      : done
    if (!rows.length) out.push(el('div', 'empty', todoTab === 'open' ? 'Nothing open.' : 'Nothing done yet.'))
    for (const t of rows) out.push(todoRow(t))
    return out
  }
  function todoRow(t) {
    const row = el('div', 'todo' + (t.status === 'done' ? ' done' : ''))
    const check = el('button', 'check'); check.setAttribute('role', 'checkbox'); check.setAttribute('aria-checked', String(t.status === 'done'))
    check.setAttribute('aria-label', (t.status === 'done' ? 'Reopen: ' : 'Done: ') + t.title)
    check.disabled = !replies || !!busy[t.id]
    check.onclick = async () => {
      busy[t.id] = true; drawPage()
      const err = await post('/api/todo', { op: 'status', id: t.id, done: t.status !== 'done' })
      delete busy[t.id]
      if (err === null || !ui) return
      if (err) errs[t.id] = err; else { delete errs[t.id]; t.status = t.status === 'done' ? 'open' : 'done' }
      keys.page = ''; drawPage(); drawSide(); void tick()
    }
    const main = el(t.assignee ? 'button' : 'div', 'tt')
    main.append(el('div', 'name', t.title))
    const meta = el('div', 'meta')
    if (t.priority === 1) meta.append(el('span', 'chip p1', 'P1'))
    if (t.due) meta.append(el('span', 'due' + (t.status === 'open' && t.due < new Date().toISOString().slice(0, 10) ? ' late' : ''), dueText(t.due)))
    if (t.work && WORK[t.work.state] && t.status === 'open') meta.append(el('span', 'chip ' + WORK[t.work.state][1], WORK[t.work.state][0]))
    if (t.assignee) meta.append(el('span', '', t.assignee.agent + (t.assignee.project ? ' · ' + t.assignee.project : '')))
    if (meta.childElementCount) main.append(meta)
    if (errs[t.id]) main.append(el('div', 'err', errs[t.id]))
    if (t.assignee) { main.setAttribute('aria-label', 'Open ' + t.assignee.agent + "'s chat: " + t.title); main.onclick = () => go('#/a/' + encodeURIComponent(t.assignee.agentId)) }
    row.append(check, main)
    return row
  }

  // ── Chat page ──────────────────────────────────────────────────────────
  async function send() {
    const id = view.id, text = ui.box.value.trim()
    if (!text || sending) return
    const d = drafts[id] = { text: ui.box.value, id: drafts[id]?.id || newId() }
    keepDrafts()
    const off = agents.find(x => x.agentId === id)?.state === 'off'
    sending = off ? 'Starting…' : 'Sending…'; ui.problem = ''; drawComposer()
    // Starting a chat that is off can take up to a minute.
    const err = await post('/api/send', { agentId: id, text, id: d.id }, off ? 90000 : 15000)
    sending = false
    if (err === null) return
    if (!err && drafts[id] === d) { delete drafts[id]; keepDrafts() }
    if (!ui) return
    if (view.id === id) { if (!err && !drafts[id]) { ui.box.value = ''; ui.grow() } ui.problem = err }
    drawComposer()
    if (!err) void tick()
  }
  // Tool permission asks: Allow / Deny each.
  let permKey = ''
  function drawPerms(a) {
    const list = replies && a && a.permissions ? a.permissions : []
    const key = JSON.stringify([a && a.agentId, list])
    ui.perms.hidden = !list.length
    if (key === permKey) return
    permKey = key
    ui.perms.replaceChildren(...list.map(p => {
      const c = el('div', 'perm')
      c.setAttribute('role', 'group'); c.setAttribute('aria-label', 'Permission: ' + p.tool)
      c.append(el('div', 'name', 'Allow ' + p.tool + '?'))
      if (p.hint) c.append(el('pre', '', p.hint))
      const row = el('div', 'btns'), yes = el('button', 'primary', 'Allow'), no = el('button', '', 'Deny')
      const act = async allow => {
        yes.disabled = no.disabled = true
        const err = await post('/api/permit', { agentId: a.agentId, requestId: p.requestId, allow })
        if (err === null || !ui) return
        ui.problem = err
        if (!err) { const now = agents.find(v => v.agentId === a.agentId); if (now) now.permissions = (now.permissions || []).filter(x => x.requestId !== p.requestId) }
        else { yes.disabled = no.disabled = false }
        drawComposer(); void tick()
      }
      yes.onclick = () => act(true); no.onclick = () => act(false)
      row.append(yes, no); c.append(row)
      return c
    }))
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
      const own = el('input')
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
      own.placeholder = 'Or type your own answer'; own.maxLength = 2000; own.setAttribute('aria-label', 'Your own answer: ' + x.question)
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
      const err = await post('/api/answer', { agentId: id, requestId: q.requestId, answers })
      if (err === null) return
      btn.disabled = false; btn.textContent = 'Answer'
      if (!ui) return
      if (view.id === id) ui.problem = err
      const now = agents.find(v => v.agentId === id)
      if (!err && now && now.question && now.question.requestId === q.requestId) delete now.question
      drawComposer()
      void tick()
    }
  }
  function drawComposer() {
    const a = view.kind === 'chat' ? agents.find(x => x.agentId === view.id) : null
    drawPerms(a); drawAsk(a)
    ui.form.hidden = !(replies && a)
    ui.box.placeholder = a && a.state === 'off' ? 'Message (starts the chat)' : 'Message'
    ui.btn.disabled = !!sending
    ui.btn.textContent = sending || (a && a.state === 'off' ? 'Start' : 'Send')
    const waiting = a && (a.question || (a.permissions && a.permissions.length))
    const note = ui.problem || (a && !replies ? (waiting ? WHY.replies_off : 'Read only. Turn on control in Hive settings to message.') : '')
    ui.note.textContent = note
    ui.note.hidden = !note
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

  // ── Polling ────────────────────────────────────────────────────────────
  async function tick() {
    clearTimeout(timer)
    const my = ++seq
    const id = view.kind === 'chat' ? view.id : ''
    try {
      const [a, c, t] = await Promise.all([
        get('/api/agents'),
        id ? get('/api/chat?agentId=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(version)).catch(e => { if (e.code === 404) return null; throw e }) : undefined,
        get('/api/todos')
      ])
      if (my !== seq || !ui) return
      agents = a.agents; approvals = a.approvals; replies = a.replies; machine = a.machine || machine; todos = t.todos
      ui.stale.hidden = true
      ui.status.textContent = 'Live'; ui.status.className = 'status live'
      draw()
      if (c === null) return go('#/')
      if (c && !c.same) drawChat(c)
    } catch (e) {
      if (my !== seq || !ui) return
      if (e.code === 401) return showPair()
      ui.stale.hidden = false
      ui.status.textContent = 'Offline'; ui.status.className = 'status down'
    }
    if (my === seq && ui && !document.hidden) timer = setTimeout(tick, 2500)
  }

  function start() { build(); route() }
  window.addEventListener('hashchange', () => { if (!/^#pair=/.test(location.hash)) route() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ui) void tick(); else clearTimeout(timer) })

  const code = /^#pair=(\d{8})$/.exec(location.hash)
  if (code) { history.replaceState(null, '', '/#/'); void pair(code[1]) } else start()
})()
