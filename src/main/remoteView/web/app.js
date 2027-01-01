'use strict'
;(() => {
  const root = document.getElementById('app')
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  const icon = (name, cls) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : '')); s.setAttribute('aria-hidden', 'true')
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.append(u)
    return s
  }
  const logo = cls => { const s = el('span', cls); s.append(icon('mark')); return s }
  const dot = state => el('i', 'dot ' + (state || 'off'))
  const initial = name => (name || '?').slice(0, 1).toUpperCase()
  const GROUPS = [['needs', 'Needs you'], ['working', 'Working'], ['idle', 'Idle'], ['off', 'Off']]
  const STATE = { needs: 'Needs you', working: 'Working', idle: 'Idle', off: 'Off' }
  const WORK = { sent: ['sent', 'working'], working: ['working', 'working'], quiet: ['no report', 'off'], needs_you: ['needs you', 'needs'], blocked: ['blocked', 'needs'], check: ['check it', 'needs'], stalled: ['gone quiet', 'off'] }
  const TITLES = { home: 'Hive', agents: 'Agents', approve: 'Approve', todos: 'Todos' }
  let lastChat = null, agents = [], approvals = [], closed = [], todos = [], replies = false, machine = '', drafts = {}, sending = {}, updating = false, hive = null, version = '', timer = 0, seq = 0, ui = null
  let view = { kind: 'home', id: '' }, showDone = false, moved = false, source = ''
  const keys = { side: '', page: '', tabs: '', queue: '' }
  const busy = {}, errs = {}
  let undo = null, undoTimer = 0
  // Chats opened or written to this visit. Each keeps receiving while another page is open (syncChats).
  const chats = {}
  // Lite mode: only the owner's messages and each turn's final answer come over the wire.
  let lite = false
  try { lite = localStorage.getItem('hive-lite') === '1' } catch { /* private mode */ }
  const chatKey = id => id + (lite ? '|lite' : '')
  // Unsent text survives a refresh or a closed tab (this device only).
  try { drafts = JSON.parse(localStorage.getItem('hive-drafts') || '{}') || {} } catch { drafts = {} }
  // What this device sent, per agent: sending → sent (Hive has it) → received (in the agent's chat).
  let outbox = {}
  try { outbox = JSON.parse(localStorage.getItem('hive-outbox') || '{}') || {} } catch { outbox = {} }
  const keepOutbox = () => {
    const cut = Date.now() - 86_400_000
    for (const k of Object.keys(outbox)) { outbox[k] = outbox[k].filter(o => o.at > cut).slice(-5); if (!outbox[k].length) delete outbox[k] }
    try { localStorage.setItem('hive-outbox', JSON.stringify(outbox)) } catch { /* private mode */ }
  }
  const keepDrafts = () => { try { localStorage.setItem('hive-drafts', JSON.stringify(drafts)) } catch { /* private mode */ } }

  // Hive's device list shows whether this is the Home Screen / Dock app or a browser.
  const inApp = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches ? { 'X-Hive-App': '1' } : {}
  const get = async path => {
    const r = await fetch(path, { credentials: 'same-origin', headers: inApp, signal: AbortSignal.timeout(10000) })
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
    const today = new Date(); today.setHours(0, 0, 0, 0)
    const [y, mo, da] = d.split('-').map(Number)
    const at = new Date(y, mo - 1, da), days = Math.round((at - today) / 86400000)
    if (days === 0) return 'Today'
    if (days === 1) return 'Tomorrow'
    if (days === -1) return 'Yesterday'
    if (days < 0) return Math.abs(days) + ' days late'
    if (days < 7) return at.toLocaleDateString([], { weekday: 'short' })
    return at.toLocaleDateString([], { month: 'short', day: 'numeric' })
  }
  const WHY = { handoff_active: 'A handoff is already running.', handoff_over: 'This handoff already ended.', no_goal: 'Pick a goal or write one.', replies_off: 'Control is off in Hive settings.', no_session: 'Could not start this chat. Is Hive open on the Mac?', already_answered: 'This was already answered.', bad_answer: 'Answer every question.', no_such_agent: 'This agent is gone.', not_pending: 'This was already handled.', in_progress: 'Still working on it…', no_executor: 'Hive cannot do this one yet.', bad_request: 'Check what you typed.', still_needs_you: 'Butler still needs you. See the question.', account_removed: 'This mail account is gone.', not_saved: 'Not saved. Is Hive open on the Mac?', busy: 'It is working. Compact when it stops.', not_found: 'This agent is gone.' }
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, '0')).join('')
  // POST to Hive; resolves to '' when done, null when unpaired, else the text to show.
  async function post(path, payload, ms) {
    try {
      const r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...inApp }, body: JSON.stringify(payload), signal: AbortSignal.timeout(ms || 10000) })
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
    document.body.className = ''
    const box = el('form', 'pair card')
    const input = el('input'); input.inputMode = 'numeric'; input.autocomplete = 'one-time-code'; input.maxLength = 9; input.setAttribute('aria-label', 'Pairing code')
    const msg = el('p', 'err', err || ''); msg.setAttribute('role', 'alert')
    const btn = el('button', 'btn pri', 'Pair this device'); btn.type = 'submit'
    box.append(logo('logo big'), el('h1', '', 'Pair with Hive'), el('p', '', 'On your Mac: Hive › Settings › Remote View › Pair a device. ' + (inApp['X-Hive-App'] ? 'Type the 8 digits here. Scanning the QR code pairs Safari, not this app.' : 'Enter the code here.')), input, btn, msg)
    box.onsubmit = e => { e.preventDefault(); void pair(input.value) }
    root.replaceChildren(box)
    input.focus()
  }
  const paired = () => fetch('/api/todos', { credentials: 'same-origin', headers: inApp }).then(r => r.ok, () => false)
  /** `link`: the code came with the address, which may be an old one opened again on a paired device. */
  async function pair(code, link) {
    let r
    try { r = await fetch('/api/pair', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...inApp }, body: JSON.stringify({ code }) }) } catch { return showPair('Cannot reach Hive. Try again.') }
    // A fresh load, so the page's manifest (what a Home Screen icon is made from) knows it is paired.
    if (r.ok) return location.reload()
    if (link && await paired()) return start()
    const j = await r.json().catch(() => ({}))
    showPair(j.error === 'no_code' ? 'This code has expired. Make a new one in Hive.' : 'Wrong code.')
  }

  const switches = []
  function liteSwitch() {
    const b = el('button', 'lite'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', 'Lite mode: final answers only')
    b.title = 'Lite mode: only final answers, no tool steps'
    b.append(el('span', 'knob'), el('span', '', 'Lite'))
    b.onclick = () => {
      lite = !lite
      try { localStorage.setItem('hive-lite', lite ? '1' : '0') } catch { /* private mode */ }
      paintLite()
      if (view.kind === 'chat') { version = ''; const c = chats[chatKey(view.id)]; if (c) drawChat(c.c, c.scroll); else ui.msgs.replaceChildren(el('div', 'empty', 'Loading…')) }
      void tick()
    }
    switches.push(b)
    return b
  }
  // An agent's cell: filled from below by the context it has used.
  function avatar(a, cls) {
    const v = el('span', 'av' + (cls ? ' ' + cls : '') + (a.agentId === 'butler' ? ' bt' : '') + (a.state === 'needs' ? ' needs' : ''))
    if (typeof a.ctx === 'number') v.style.setProperty('--c', a.ctx + '%')
    v.append(a.agentId === 'butler' ? icon('butler') : el('span', '', initial(a.agent)), dot(a.state))
    return v
  }
  // Context used; the tier comes from Hive (its Compact button rule).
  const ctxTier = a => (a.ctxTier && a.ctxTier !== 'normal' ? ' ' + a.ctxTier : '')
  function ctxChip(a) {
    const c = el('span', 'ctx' + ctxTier(a), a.ctx + '%')
    c.title = 'Context used'
    c.setAttribute('aria-label', 'Context ' + a.ctx + '% used')
    return c
  }
  // In-page box (never the browser's own): resolves true on the main button, or the text when it asks for one; false on cancel.
  // `form` ({ node, read }) puts more in the box: read() gives the answer, or null to stay open.
  function sure({ title, body, ok, input, form }) {
    return new Promise(resolve => {
      const d = el('dialog', 'sure'), h = el('h2', '', title), p = el('p', '', body), row = el('div', 'btns')
      const no = el('button', 'btn', 'Cancel'), yes = el('button', 'btn pri', ok)
      no.type = yes.type = 'button'
      d.setAttribute('aria-labelledby', 'sure-t'); h.id = 'sure-t'
      row.append(no, yes); d.append(h)
      if (body) d.append(p)
      const f = input && el('input')
      if (f) {
        f.value = input.value; f.maxLength = input.max; f.setAttribute('aria-label', title); f.placeholder = input.hint || ''
        f.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); yes.click() } }
        d.append(f)
      }
      if (form) { d.classList.add('wide'); d.append(form.node) }
      d.append(row); document.body.append(d)
      let done = false
      const end = v => { if (done) return; done = true; d.classList.add('out'); setTimeout(() => { d.close(); d.remove() }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 120); resolve(v) }
      no.onclick = () => end(false)
      yes.onclick = () => { const v = form ? form.read() : f ? f.value.trim() : true; if (v !== null) end(v) }
      d.addEventListener('cancel', e => { e.preventDefault(); end(false) })
      d.addEventListener('click', e => { if (e.target === d) end(false) })
      d.showModal(); if (f) { f.focus(); f.select() } else yes.focus()
    })
  }
  async function editNote() {
    const a = agents.find(x => x.agentId === view.id)
    if (!a || !replies) return
    const note = await sure({ title: 'Note on ' + a.agent, ok: 'Save', input: { value: a.note || '', max: 1000, hint: 'What this agent is for' } })
    if (note === false || note === (a.note || '')) return
    const err = await post('/api/note', { agentId: a.agentId, note })
    if (err === null || !ui) return
    if (err) say(err)
    void tick()
  }
  async function compact() {
    const a = agents.find(x => x.agentId === view.id)
    if (!a || a.compacting) return
    if (!await sure({ title: 'Compact ' + a.agent + '?', body: 'It summarizes the chat to free context. This takes a few minutes.', ok: 'Compact' })) return
    ui.compact.disabled = true
    const err = await post('/api/compact', { agentId: a.agentId })
    if (err === null || !ui) return
    if (!err) a.compacting = true
    ui.problem = err
    drawPage(); void tick()
  }
  // ── Handoff: the agent works on its own until the goal holds or a limit is hit ──
  const KIT = window.hiveHandoff
  const checkRow = (label, on, change) => {
    const b = el('button', 'tickrow'); b.type = 'button'; b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(on))
    b.append(el('i', 'box'), el('span', '', label))
    b.onclick = () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); change(v) }
    return b
  }
  const oneOf = (label, items, now, change) => {
    const g = el('div', 'seg'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label)
    for (const x of items) {
      const b = el('button', 'segb'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', x.label + (x.hint ? ', ' + x.hint : ''))
      b.append(el('b', '', x.label)); if (x.hint) b.append(el('small', '', x.hint))
      b.setAttribute('aria-checked', String(x.key === now))
      b.onclick = () => { for (const o of g.children) o.setAttribute('aria-checked', String(o === b)); change(x.key) }
      g.append(b)
    }
    return g
  }
  function handoffForm() {
    const on = new Set(['plan']), rules = new Set(KIT.reminders.map(r => r.key)), node = el('div', 'hform'), feature = el('input'), own = el('input'), how = el('input'), free = el('textarea'), err = el('p', 'herr')
    let test = KIT.test, rope = 'normal'
    const field = (f, name, max, hint) => { f.maxLength = max; f.placeholder = hint; f.setAttribute('aria-label', name); f.oninput = () => { err.hidden = true }; return f }
    field(feature, 'Feature', 2000, 'Which feature?'); field(own, 'Your own rule', 500, '+ Your own rule for this run'); field(how, 'How to test', 300, 'How to test'); field(free, 'Your own goal', 4000, 'Or write your own goal')
    free.rows = 2; feature.hidden = true; how.hidden = true; err.hidden = true; err.setAttribute('role', 'alert')
    const more = el('details', 'hrules'), count = el('span'), sum = el('summary')
    const recount = () => { count.textContent = rules.size + (rules.size === 1 ? ' rule' : ' rules') + ' · Test: ' + KIT.tests.find(t => t.key === test).label }
    sum.append(count, icon('chev')); recount()
    more.append(sum, ...KIT.reminders.map(r => checkRow(r.label, true, v => { if (v) rules.add(r.key); else rules.delete(r.key); recount() })),
      oneOf('How to test', KIT.tests, test, k => { test = k; how.hidden = k !== 'other'; recount() }), how, own)
    for (const p of KIT.presets) {
      node.append(checkRow(p.label, on.has(p.key), v => {
        if (v) on.add(p.key); else on.delete(p.key)
        err.hidden = true
        if (p.key === 'plan') more.hidden = !v
        if (p.needsSpecify) { feature.hidden = !v; if (v) feature.focus() }
      }))
      if (p.key === 'plan') node.append(more)
      if (p.needsSpecify) node.append(feature)
    }
    node.append(free, el('div', 'hlabel', 'Stop at the latest after'), oneOf('Limit', KIT.ropes, rope, k => { rope = k }),
      el('p', '', 'It allows its own tool use while it runs, and pauses when it has a question for you.'), err)
    return { node, read() {
      const fail = (t, f) => { err.textContent = t; err.hidden = false; f.focus(); return null }
      if (on.has('feature') && !feature.value.trim()) return fail('Say which feature.', feature)
      if (!on.size && !free.value.trim()) return fail('Pick a goal or write one.', free)
      return { rope, picks: { presets: [...on], reminders: [...rules], specify: { feature: feature.value }, customRule: own.value, test, testCustom: how.value, free: free.value } }
    } }
  }
  const running = h => !!h && (h.status === 'running' || h.status === 'paused' || h.status === 'compacting')
  async function handoff() {
    const a = agents.find(x => x.agentId === view.id)
    if (!a || !replies) return
    const want = await sure({ title: 'Hand off to ' + a.agent, ok: 'Start', form: handoffForm() })
    if (!want) return
    const id = a.agentId
    starting.add(id); drawPage()
    const err = await post('/api/handoff', { op: 'start', agentId: id, ...want }, 70000)
    starting.delete(id)
    if (err === null || !ui) return
    if (err) say(err)
    drawPage(); void tick()
  }
  async function stopHandoff(id, name) {
    if (!await sure({ title: 'Stop this handoff?', body: name + ' stops where it is. Work that is not committed stays.', ok: 'Stop' })) return
    const err = await post('/api/handoff', { op: 'stop', agentId: id })
    if (err === null || !ui) return
    if (err) say(err)
    void tick()
  }
  const starting = new Set()
  let seenRuns = {}
  try { seenRuns = JSON.parse(localStorage.getItem('hive-handoffs') || '{}') || {} } catch { seenRuns = {} }
  const spent = h => { const m = Math.floor(h.elapsedMs / 60000); return (m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + m % 60 + 'm') + ' · turn ' + h.turns + ' · $' + h.cost.toFixed(2) }
  // Built once per state of a run, so an open strip and the focus survive the refreshes.
  let runKey = ''
  function drawRun(a) {
    const h = a && a.handoff, live = running(h)
    ui.run.hidden = !h || (!live && seenRuns[a.agentId] === h.runId)
    if (ui.run.hidden) { runKey = ''; return }
    const key = JSON.stringify([a.agentId, h.runId, h.status, h.asks, replies])
    if (key !== runKey) {
      const wasOpen = runKey.includes(h.runId) && !!ui.run.querySelector('details')?.open
      runKey = key
      const word = h.status === 'done' ? 'Handoff done' : h.status === 'compacting' ? 'Handoff · compacting' : h.status === 'paused' ? (h.asks ? 'Handoff paused · needs your answer' : 'Handoff paused · usage limit') : live ? 'Handoff running' : 'Handoff stopped'
      const d = el('details'), s = el('summary'), t = el('span', 'runt'), act = el('button', live ? 'runstop' : 'runx')
      d.open = wasOpen
      t.append(el('b', '', word), el('small', 'runm'))
      s.append(dot(h.status === 'done' ? 'working' : h.status === 'running' ? 'working' : 'needs'), t, icon('chev'))
      d.append(s)
      if (!live && h.reason) d.append(el('p', '', h.reason))
      for (const g of h.goals) d.append(el('p', 'rung', g))
      act.type = 'button'
      if (live) { act.textContent = 'Stop'; act.setAttribute('aria-label', 'Stop handoff'); act.hidden = !replies; act.onclick = () => void stopHandoff(a.agentId, a.agent) }
      else { act.append(icon('x')); act.setAttribute('aria-label', 'Close handoff result'); act.onclick = () => { seenRuns[a.agentId] = h.runId; try { localStorage.setItem('hive-handoffs', JSON.stringify(seenRuns)) } catch { /* private mode */ } drawPage() } }
      ui.run.className = 'run' + (live ? ' going' : h.status === 'done' ? ' done' : '')
      ui.run.replaceChildren(d, act)
    }
    ui.run.querySelector('.runm').textContent = spent(h)
  }
  const paintLite = () => { for (const b of switches) b.setAttribute('aria-checked', String(lite)) }

  // ── Shell: header, left menu (wide), tab bar (phone) ───────────────────
  function build() {
    switches.length = 0
    const top = el('header', 'top')
    const brand = el('a', 'brand'); brand.href = '#/'; brand.setAttribute('aria-label', 'Hive home'); brand.append(logo('logo'), el('span', '', 'Hive'))
    const mac = el('div', 'mac'), pill = el('span', 'macpill'), live = el('i', 'live'), macName = el('b', '', '…'), mode = el('span', 'mode', 'Controlling'), status = el('span', 'status', 'Connecting')
    const host = el('code', 'host', location.host); host.title = 'This page’s address'
    status.setAttribute('role', 'status')
    pill.append(live, macName, host, mode, status)
    const hiveChip = el('span', 'hivever'), ver = el('span', 'ver'), upd = el('button', 'upd'), updLabel = el('span', '', 'Update')
    upd.type = 'button'; upd.hidden = true
    upd.append(icon('up'), updLabel)
    upd.onclick = () => void update()
    // Added to the Dock or a home screen, the page has no browser bar to refresh it with.
    const reload = el('button', 'upd reload'); reload.type = 'button'; reload.title = 'Refresh this page'; reload.setAttribute('aria-label', 'Refresh this page')
    reload.append(icon('reload'))
    reload.onclick = () => { reload.classList.add('busy'); location.reload() }
    hiveChip.append(ver, upd, reload)
    const hostLine = el('code', 'hostline', location.host)
    mac.append(pill, hiveChip, liteSwitch(), hostLine)
    const big = el('h1', 'big', 'Hive')
    top.append(brand, mac, big)

    const shell = el('div', 'shell')
    const side = el('nav', 'side'); side.setAttribute('aria-label', 'Menu')
    const sideSearch = searchBox('side'), sideList = el('div', 'sidelist')
    const sideNav = el('div', 'sidenav')
    side.append(sideNav, sideSearch, sideList)
    const agentSearch = searchBox('page')
    const main = el('main', 'page')
    const queue = el('aside', 'queue'); queue.setAttribute('aria-label', 'Approve queue'); queue.hidden = true
    shell.append(side, main, queue)
    const tabs = el('nav', 'tabs'); tabs.setAttribute('aria-label', 'Tabs')

    // Chat parts, made once so drafts and picks survive refreshes.
    const chat = el('section', 'chat'); chat.setAttribute('aria-label', 'Chat')
    const head = el('div', 'chathead')
    const back = el('button', 'back'); back.append(icon('back')); back.setAttribute('aria-label', 'Back to agents')
    back.onclick = () => { if (moved) history.back(); else go('#/') }
    const av = el('span', 'av')
    const tbox = el('div', 'chattitle'), title = el('div', 'name'), sub = el('div', 'sub'), agentNote = el('button', 'agentnote'), meta = el('div', 'meta2')
    agentNote.type = 'button'; agentNote.hidden = true; agentNote.onclick = () => void editNote()
    meta.append(sub, agentNote); tbox.append(title, meta)
    const compactBtn = el('button', 'compact'); compactBtn.type = 'button'; compactBtn.hidden = true
    compactBtn.onclick = () => void compact()
    const handBtn = el('button', 'compact hand'); handBtn.type = 'button'; handBtn.hidden = true; handBtn.title = 'Hand off: it works on its own until the goal is met'
    handBtn.setAttribute('aria-label', 'Handoff'); handBtn.append(icon('goal'), el('span', 'cw', 'Handoff'))
    handBtn.onclick = () => void handoff()
    head.append(back, av, tbox, handBtn, compactBtn, liteSwitch())
    const card = el('div', 'chatcard')
    const msgs = el('div', 'msgs')
    const sheet = el('div', 'sheet'); sheet.hidden = true
    const perms = el('div', 'perms'); perms.hidden = true
    const ask = el('form', 'askbox'); ask.hidden = true; ask.setAttribute('aria-label', 'Question')
    sheet.append(perms, ask)
    const note = el('div', 'note'); note.setAttribute('role', 'status'); note.hidden = true
    const form = el('form', 'composer'), box = el('textarea'), row = el('div', 'ctl'), btn = el('button', 'send'), btnLabel = el('span', 'sendlabel', 'Send')
    box.rows = 1; box.maxLength = 8000; box.placeholder = 'Message'; box.setAttribute('aria-label', 'Message'); btn.type = 'submit'
    btn.append(icon('up'), btnLabel)
    row.append(btn)
    const grow = () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 160) + 'px' }
    box.oninput = () => { drafts[view.id] = { text: box.value, id: drafts[view.id]?.id || '' }; keepDrafts(); grow() }
    box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit() } }
    form.onsubmit = e => { e.preventDefault(); void send() }
    form.append(box, row); form.hidden = true
    const scroll = el('div', 'scroll')
    scroll.append(msgs, sheet)
    // A taller message box (or the keyboard) makes the chat shorter: the newest message stays in view.
    scroll.onscroll = () => { if (scroll.clientHeight === seenHeight) stick = atBottom() }
    let seenHeight = 0
    new ResizeObserver(() => { seenHeight = scroll.clientHeight; if (stick) scroll.scrollTop = scroll.scrollHeight }).observe(scroll)
    const run = el('section', 'run'); run.hidden = true; run.setAttribute('aria-label', 'Handoff')
    card.append(run, scroll, note, form)
    chat.append(head, card)

    const list = el('div', 'list')
    const stale = el('div', 'stale', 'Cannot reach Hive. Is the Mac awake and Hive open?'); stale.hidden = true; stale.setAttribute('role', 'alert')
    const toast = el('div', 'toast'); toast.hidden = true; toast.setAttribute('role', 'status')
    root.replaceChildren(top, stale, shell, tabs, toast)
    ui = { toast, big, live, macName, hiveChip, ver, upd, updLabel, status, stale, side, sideNav, sideSearch, sideList, queue, agentSearch, main, tabs, list, chat, av, title, sub, agentNote, handBtn, run, compact: compactBtn, msgs, scroll, sheet, perms, ask, note, form, box, btn, btnLabel, grow, problem: '' }
    keys.side = keys.page = keys.tabs = keys.queue = ''
    paintLite()
  }

  const go = hash => { if (location.hash !== hash) location.hash = hash; else route() }
  function route() {
    const m = /^#\/(agents|approve|todos|a\/(.+))?$/.exec(location.hash || '#/')
    const next = !m || !m[1] ? { kind: 'home', id: '' } : m[2] ? { kind: 'chat', id: decodeURIComponent(m[2]) } : { kind: m[1], id: '' }
    const changed = next.kind !== view.kind || next.id !== view.id
    if (changed && ui && view.kind === 'chat' && chats[chatKey(view.id)]) chats[chatKey(view.id)].scroll = atBottom() ? undefined : ui.scroll.scrollTop
    view = next
    // A chat with a new reply opens at that reply, else where it was left.
    const fresh = view.kind === 'chat' && unread.delete(view.id)
    if (!ui) return
    if (changed) {
      version = ''; ui.problem = ''; keys.page = ''
      ui.box.value = drafts[view.id]?.text || ''; ui.grow()
      const seen = view.kind === 'chat' && chats[chatKey(view.id)]
      if (seen) { ui.main.replaceChildren(ui.chat); drawChat(seen.c, fresh ? undefined : seen.scroll) }
      else ui.msgs.replaceChildren(el('div', 'empty', 'Loading…'))
      ui.list.scrollTop = 0
    }
    draw()
    void tick()
  }

  function draw() { drawTop(); drawSide(); drawTabs(); drawPage() }

  const agentHash = id => '#/a/' + encodeURIComponent(id)
  const needCount = () => agents.filter(a => a.state === 'needs').length
  const openTodos = () => todos.filter(t => t.status === 'open')
  const butlerRow = () => agents.find(a => a.agentId === 'butler')
  // Search (left menu and the phone Agents page): Hive's own rule, served as /search.js.
  let query = ''
  const shown = () => {
    if (!query) return null
    const names = [...new Set(agents.map(a => a.project || ''))]
    return window.hiveSearchTree(query, names.map(n => ({ id: n, name: n })), agents.map(a => ({ id: a.agentId, name: a.agent, projectId: a.project || '' })))
  }
  const visibleAgents = () => { const s = shown(); return s ? agents.filter(a => s.agents.has(a.agentId)) : agents }
  const others = (state, list = agents) => list.filter(a => a.state === state && a.agentId !== 'butler').sort((a, b) => b.updatedAt - a.updatedAt)
  function searchBox(where) {
    const i = el('input', 'search'); i.type = 'search'; i.placeholder = 'Search projects or agents'; i.setAttribute('aria-label', 'Search projects or agents')
    i.autocomplete = 'off'; i.spellcheck = false
    i.oninput = () => { if (i.isComposing) return; setQuery(i.value) }
    i.addEventListener('compositionend', () => setQuery(i.value))
    i.onkeydown = e => { if (e.key === 'Escape' && i.value) { e.preventDefault(); i.value = ''; setQuery('') } }
    i.dataset.where = where
    return i
  }
  function setQuery(q) {
    query = q
    for (const i of [ui.sideSearch, ui.agentSearch]) if (i.value !== q) i.value = q
    keys.side = ''; keys.page = ''
    drawSide(); drawPage(true)
  }

  function drawTop() {
    const name = machine || 'Mac'
    document.body.classList.toggle('in-chat', view.kind === 'chat')
    ui.macName.textContent = name
    ui.big.textContent = TITLES[view.kind] || 'Hive'
    const a = view.kind === 'chat' ? agents.find(x => x.agentId === view.id) : null
    document.title = (a ? a.agent + ' · ' : view.kind !== 'home' && TITLES[view.kind] ? TITLES[view.kind] + ' · ' : '') + 'Hive · ' + name
  }

  function navLink(hash, text, name, count, current) {
    const a = el('a', 'ni'); a.href = hash
    a.append(icon(name), el('span', '', text))
    if (count) a.append(el('span', 'count hot', String(count)))
    if (current) a.setAttribute('aria-current', 'page')
    return a
  }
  function agentLink(a) {
    const l = el('a', 'al' + (a.state === 'needs' ? ' needs' : '') + (a.state === 'off' ? ' off' : '') + (unread.has(a.agentId) ? ' unread' : ''))
    l.href = agentHash(a.agentId)
    const t = el('span', 'rt'), n = el('span', 'rn'), end = el('span', 'alr')
    n.append(el('b', '', a.agent), el('span', '', a.project || ''))
    t.append(n, el('span', 'rs', gist(a).line || STATE[a.state]))
    end.append(el('time', '', ago(a.updatedAt)))
    if (typeof a.ctx === 'number') { const m = el('i', 'mt' + ctxTier(a)); m.style.setProperty('--c', a.ctx + '%'); m.title = 'Context ' + a.ctx + '% used'; end.append(m) }
    l.append(avatar(a), t, end)
    if (view.kind === 'chat' && view.id === a.agentId) l.setAttribute('aria-current', 'page')
    if (unread.has(a.agentId)) l.setAttribute('aria-label', a.agent + ', new reply')
    return l
  }
  // The counts filter the list under them.
  let only = ''
  function drawSide() {
    const key = JSON.stringify([agents, [...unread], approvals.length, openTodos().length, view, query, only, Math.floor(Date.now() / 60000)])
    if (key === keys.side) return
    keys.side = key
    const cur = k => view.kind === k
    ui.sideNav.replaceChildren(
      navLink('#/', 'Home', 'home', 0, cur('home') || cur('agents')),
      navLink('#/approve', 'Approve', 'approve', approvals.length, cur('approve')),
      navLink('#/todos', 'Todos', 'todo', openTodos().length, cur('todos'))
    )
    const s = shown(), vis = visibleAgents(), b = butlerRow(), focus = document.activeElement && document.activeElement.dataset.only
    const tiles = el('div', 'tiles'); tiles.setAttribute('role', 'group'); tiles.setAttribute('aria-label', 'Filter agents')
    for (const [state, text] of GROUPS) {
      const n = others(state).length, t = el('button', 'tile' + (state === 'needs' && n ? ' hot' : '')); t.dataset.only = state
      t.append(el('b', '', String(n)), el('span', '', text)); t.setAttribute('aria-pressed', String(only === state))
      t.onclick = () => { only = only === state ? '' : state; drawSide() }
      tiles.append(t)
    }
    const rows = [...(b && !only && (!s || s.agents.has('butler')) ? [b] : []), ...GROUPS.filter(([state]) => !only || only === state).flatMap(([state]) => others(state, vis))]
    const list = el('div', 'als'); list.append(...rows.map(agentLink))
    if (!rows.length) list.append(el('div', 'nomatch', s && !s.agents.size ? 'No project or agent matches.' : 'None right now.'))
    const keep = ui.sideList.scrollTop
    ui.sideList.replaceChildren(tiles, list)
    ui.sideList.scrollTop = keep
    if (focus) ui.sideList.querySelector('[data-only="' + focus + '"]')?.focus()
  }
  // Wide: the cards to approve sit beside Butler's chat only; other chats keep two columns.
  const roomy = matchMedia('(min-width:1240px)')
  roomy.addEventListener('change', () => { if (ui) drawPage() })
  const queueShown = () => roomy.matches && view.kind === 'chat' && view.id === 'butler' && approvals.length > 0
  const typing = box => box.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)
  function drawQueue() {
    const q = ui.queue, on = queueShown()
    q.hidden = !on
    if (!on) { if (q.firstChild) q.replaceChildren(); keys.queue = ''; return }
    const key = JSON.stringify([approvals, replies, busy, errs, Math.floor(Date.now() / 60000)])
    if (key === keys.queue || typing(q)) return
    keys.queue = key
    const keep = q.scrollTop, g = el('div', 'grid')
    for (const ap of approvals) g.append(approvalCard(ap))
    q.replaceChildren(label('To approve · ' + approvals.length, ['History', '#/approve']), g)
    q.scrollTop = keep
  }
  function drawTabs() {
    const key = JSON.stringify([view, needCount(), approvals.length])
    if (key === keys.tabs) return
    keys.tabs = key
    const tab = (hash, text, name, on, count) => {
      const a = el('a', 'tab'); a.href = hash
      a.append(icon(name), el('span', '', text))
      if (count) a.append(el('span', 'count hot', String(count)))
      if (on) a.setAttribute('aria-current', 'page')
      return a
    }
    ui.tabs.replaceChildren(
      tab('#/', 'Home', 'home', view.kind === 'home' || view.kind === 'agents', needCount()),
      tab(agentHash('butler'), 'Butler', 'butler', view.kind === 'chat' && view.id === 'butler'),
      tab('#/approve', 'Approve', 'approve', view.kind === 'approve', approvals.length),
      tab('#/todos', 'Todos', 'todo', view.kind === 'todos')
    )
  }

  function drawPage(searching) {
    drawQueue()
    if (view.kind === 'chat') {
      if (ui.main.firstChild !== ui.chat) ui.main.replaceChildren(ui.chat)
      const a = agents.find(x => x.agentId === view.id)
      if (a) {
        ui.title.textContent = a.agent
        const v = avatar(a); ui.av.replaceWith(v); ui.av = v
        ui.sub.textContent = [a.project, STATE[a.state]].filter(Boolean).join(' · ')
        ui.agentNote.textContent = a.note || '+ Note'
        ui.agentNote.classList.toggle('none', !a.note)
        ui.agentNote.hidden = a.agentId === 'butler' || (!a.note && !replies)
        ui.agentNote.disabled = !replies
        ui.agentNote.setAttribute('aria-label', a.note ? (replies ? 'Edit note: ' : 'Note: ') + a.note : 'Add a note')
        ui.agentNote.title = a.note || ''
        drawRun(a)
        ui.handBtn.hidden = !replies || a.agentId === 'butler' || running(a.handoff)
        ui.handBtn.disabled = starting.has(a.agentId) || !!a.compacting
        ui.handBtn.classList.toggle('busy', starting.has(a.agentId))
        const c = ui.compact, known = typeof a.ctx === 'number'
        c.hidden = !known && !a.compacting
        c.className = 'compact' + (known ? ctxTier(a) : '')
        c.disabled = !replies || a.state === 'off' || !!a.compacting
        c.replaceChildren(a.compacting ? el('span', '', 'Compacting…') : known ? el('b', '', a.ctx + '%') : '', a.compacting ? '' : el('span', 'cw', 'Compact'))
        c.setAttribute('aria-label', a.compacting ? 'Compacting' : 'Context ' + a.ctx + '% used. Compact')
      }
      return drawComposer()
    }
    const key = JSON.stringify([view.kind, showDone, showOff, query, [...unread], roomy.matches, agents, approvals, view.kind === 'approve' ? closed : 0, view.kind === 'todos' ? todos : 0, replies, busy, errs, Math.floor(Date.now() / 60000)])
    if (key === keys.page && ui.main.firstChild === ui.list) return
    // Never rebuild under the owner's typing.
    const typingSearch = document.activeElement === ui.agentSearch
    if (!searching && !typingSearch && ui.main.firstChild === ui.list && typing(ui.list)) return
    keys.page = key
    const keep = ui.list.scrollTop
    const out = view.kind === 'approve' ? approvePage() : view.kind === 'todos' ? todosPage() : view.kind === 'agents' ? agentsPage() : homePage()
    const caret = typingSearch ? ui.agentSearch.selectionStart : null
    ui.list.replaceChildren(...out)
    if (ui.main.firstChild !== ui.list) ui.main.replaceChildren(ui.list)
    ui.list.scrollTop = keep
    if (typingSearch && document.activeElement !== ui.agentSearch) { ui.agentSearch.focus(); ui.agentSearch.setSelectionRange(caret, caret) }
  }
  const pageHead = (title, sub) => { const h = el('div', 'pagehead'); h.append(el('h2', '', title), el('span', '', sub)); return h }
  const label = (text, link) => { const l = el('div', 'label', text); if (link) { const a = el('a', '', link[0]); a.href = link[1]; l.append(a) } return l }

  let showOff = false
  // One comb cell per agent: honey = context used, filled violet-blue = waits for you, violet edge = new reply.
  function cell(a) {
    const b = el('a', 'cell ' + a.state + (a.agentId === 'butler' ? ' bt' : '') + (unread.has(a.agentId) ? ' new' : '')), t = el('span')
    b.href = agentHash(a.agentId)
    b.style.setProperty('--c', (a.ctx || 0) + '%')
    t.append(a.agentId === 'butler' ? icon('butler') : dot(a.state), el('b', '', a.agent), el('small', '', a.compacting ? 'Compacting…' : a.state === 'needs' ? 'Needs you' : a.project || STATE[a.state]))
    b.append(t)
    b.setAttribute('aria-label', [a.agent, a.project, STATE[a.state], typeof a.ctx === 'number' ? 'context ' + a.ctx + '% used' : '', unread.has(a.agentId) ? 'new reply' : ''].filter(Boolean).join(', '))
    return b
  }
  function comb() {
    const on = [...others('needs'), ...others('working'), ...others('idle')], off = others('off')
    // A small team fits whole; in a big one the agents that are off fold away.
    const fold = on.length && on.length + off.length > 11, list = [...on, ...(fold && !showOff ? [] : off)]
    const b = butlerRow(), box = el('div', 'comb')
    // Rows of 2 and 3; Butler sits in the middle of the first row of 3.
    if (b) list.splice(Math.min(3, list.length), 0, b)
    for (let i = 0, n = 2; i < list.length; i += n, n = 5 - n) {
      const row = el('div', 'cr'); row.append(...list.slice(i, i + n).map(cell)); box.append(row)
    }
    const out = [box]
    if (fold && off.length) { const m = el('button', 'btn offs', showOff ? 'Hide off agents' : off.length + ' off'); m.setAttribute('aria-expanded', String(showOff)); m.onclick = () => { showOff = !showOff; redraw() }; out.push(m) }
    return out
  }
  function peek(av, title, line, hash) {
    const p = el('a', 'peek'), t = el('span', 'rt'); p.href = hash
    t.append(el('b', '', title), el('span', 'rs', line)); p.append(av, t, icon('chev', 'chev'))
    return p
  }
  function homePage() {
    const n = needCount(), out = [pageHead('Home', agents.length + ' agents' + (n ? ' · ' + n + ' need you' : ''))]
    const g = el('div', 'peeks')
    for (const a of agents.filter(a => a.state === 'needs').sort((a, b) => b.updatedAt - a.updatedAt)) g.append(replies && a.permissions && a.permissions.length ? permCard(a, a.permissions[0], true) : peek(avatar(a), a.agent, gist(a).line || 'Needs you', agentHash(a.agentId)))
    if (approvals.length) { const v = el('span', 'av bt'); v.append(icon('approve')); g.append(peek(v, approvals.length + ' to approve', approvals.map(ap => ap.name).join(', '), '#/approve')) }
    if (g.firstChild) out.push(g)
    if (!agents.length) return [...out, el('div', 'card empty', 'No agents yet.')]
    return [...out, label('Agents', ['Search', '#/agents']), ...comb()]
  }
  function agentsPage() {
    const out = [pageHead('Agents', agents.length + ' agents'), ui.agentSearch]
    const b = butlerRow(), s = shown()
    if (b && (!s || s.agents.has('butler'))) { out.push(label('Assistant')); const c = el('div', 'card rows'); c.append(agentRow(b)); out.push(c) }
    const vis = visibleAgents()
    for (const [state, text] of GROUPS) {
      const rows = others(state, vis)
      if (!rows.length) continue
      out.push(label(text + ' · ' + rows.length))
      const c = el('div', 'card rows')
      for (const a of rows) c.append(agentRow(a))
      out.push(c)
    }
    if (!agents.length) out.push(el('div', 'card empty', 'No agents yet.'))
    else if (s && !s.agents.size) out.push(el('div', 'card empty', 'No project or agent matches.'))
    return out
  }
  const dismissText = kind => kind === 'dispatch.assign' ? 'Cancel' : 'Dismiss'
  const OUTCOME = { approved: 'Done', rejected: 'Dismissed', failed: 'Failed' }
  async function reopen(id) {
    busy[id] = true; delete errs[id]; drawPage()
    const err = await post('/api/reopen', { id })
    delete busy[id]
    if (err === null || !ui) return
    if (err) errs[id] = err; else closed = closed.filter(x => x.id !== id)
    keys.page = ''; draw(); void tick()
    return err
  }
  function offerUndo(ap) {
    clearTimeout(undoTimer)
    undo = { id: ap.id }
    const btn = el('button', 'linkbtn', 'Undo')
    btn.onclick = async () => { const id = undo && undo.id; hideUndo(); if (id) { const err = await reopen(id); if (err) { errs[id] = err; draw() } } }
    ui.toast.replaceChildren(el('span', '', 'Dismissed · ' + ap.title), btn)
    ui.toast.hidden = false
    undoTimer = setTimeout(hideUndo, 8000)
  }
  function say(text) {
    clearTimeout(undoTimer); undo = null
    ui.toast.replaceChildren(el('span', '', text))
    ui.toast.hidden = false
    undoTimer = setTimeout(hideUndo, 8000)
  }
  // Update Hive on the Mac. Answers once the update is downloaded and checked; Hive then restarts and resumes the open chats.
  // Version chip: the running Hive, and an Update button (accent when a newer one is known).
  function paintHive() {
    if (!ui || !hive) return
    const next = hive.update
    ui.hiveChip.classList.toggle('new', !!next && !updating)
    ui.ver.textContent = 'v' + hive.version
    ui.ver.title = 'Hive v' + hive.version + ' on ' + (machine || 'this Mac')
    ui.upd.hidden = !replies
    ui.upd.disabled = updating
    ui.upd.classList.toggle('busy', updating)
    ui.updLabel.textContent = updating ? 'Updating…' : next ? 'v' + next : 'Update'
    ui.upd.setAttribute('aria-label', updating ? 'Updating Hive' : next ? 'Update Hive to v' + next : 'Update Hive')
    ui.upd.title = next ? 'Install Hive v' + next + ' on this Mac and restart it' : 'Check for a newer Hive and install it'
  }
  async function update() {
    const to = hive && hive.update ? ' to v' + hive.update : ''
    if (!await sure({ title: 'Update Hive' + to + '?', body: 'Hive on ' + (machine || 'the Mac') + ' installs the newest version, restarts by itself and reopens the chats that were open.', ok: 'Update' })) return
    updating = true; paintHive()
    try {
      const r = await fetch('/api/update', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...inApp }, body: '{}', signal: AbortSignal.timeout(900000) })
      if (r.status === 401) return showPair()
      const j = await r.json().catch(() => ({}))
      if (!r.ok) say('Not updated: ' + (WHY[j.error] || j.error || 'try again'))
      else if (j.state === 'latest') say('Hive is up to date (v' + j.version + ').')
      else say('Installing v' + j.version + '. Hive restarts; this page reconnects by itself.')
    } catch { say('Not updated. Try again.') }
    finally { updating = false; paintHive() }
  }
  // Replies that land while this device is on another page: a toast with Open, and a mark on the agent.
  const unread = new Set(), heard = {}
  function noticeReplies() {
    for (const a of agents) {
      // The task is part of it: the same words ("Done.") to a new message are a new reply.
      const now = a.reply ? a.task + '\n' + a.reply : '', before = heard[a.agentId]
      if (before === undefined) { heard[a.agentId] = now; continue }
      if (a.state === 'working' || !now || now === before) continue
      heard[a.agentId] = now
      const wrote = (outbox[a.agentId] || []).length > 0
      if (!wrote && !chats[chatKey(a.agentId)]) continue
      if (view.kind === 'chat' && view.id === a.agentId && !document.hidden) continue
      unread.add(a.agentId)
      if (!wrote) continue
      clearTimeout(undoTimer); undo = null
      const open = el('button', 'linkbtn', 'Open')
      open.onclick = () => { hideUndo(); go(agentHash(a.agentId)) }
      ui.toast.replaceChildren(el('span', '', a.agent + ' replied · ' + a.reply), open)
      ui.toast.hidden = false
      undoTimer = setTimeout(hideUndo, 8000)
    }
  }
  function hideUndo() { clearTimeout(undoTimer); undo = null; if (ui) ui.toast.hidden = true }
  function closedRow(x) {
    const w = el('div', 'closedw'), r = el('div', 'row closed'), open = opened.has(x.id)
    const t = el('button', 'rt'), n = el('span', 'rn')
    t.setAttribute('aria-expanded', String(open))
    t.onclick = () => { if (open) opened.delete(x.id); else opened.add(x.id); redraw() }
    n.append(el('b', '', x.title), el('time', '', ago(x.at)))
    t.append(n, el('span', 'rs', [OUTCOME[x.status] + (x.status === 'rejected' && x.by === 'butler' ? ' by Butler' : ''), x.status === 'failed' ? x.error : x.subtitle].filter(Boolean).join(' · ')))
    r.append(t); w.append(r)
    if (x.status === 'rejected' && replies) {
      const b = el('button', 'linkbtn', 'Reopen'); b.setAttribute('aria-label', 'Reopen ' + x.title); b.disabled = !!busy[x.id]
      b.onclick = () => void reopen(x.id)
      r.append(b)
    }
    if (open) {
      const d = el('div', 'closedin')
      if (x.draft) d.append(el('div', 'draft', x.draft))
      if (x.why) d.append(el('div', 'apabout', 'Why: ' + x.why))
      if (replies) { const m = el('div', 'apmore'); m.append(small('Discuss with Butler', 'butler', () => void discussCard(x), 'Discuss with Butler: ' + x.title), small('Dispatch', 'up', () => void dispatchCard(x), 'Dispatch ' + x.title)); d.append(m) }
      w.append(d)
    }
    if (errs[x.id]) { const m = el('div', 'err', errs[x.id]); m.setAttribute('role', 'status'); w.append(m) }
    return w
  }
  function approvePage() {
    const out = [pageHead('Approve', approvals.length ? approvals.length + ' waiting · Butler drafted these' : 'Nothing to approve')]
    if (!approvals.length) out.push(el('div', 'card empty', 'All clear.'))
    const count = {}
    for (const ap of approvals) count[ap.source] = (count[ap.source] || 0) + 1
    if (!count[source]) source = ''
    if (Object.keys(count).length > 1) {
      const f = el('div', 'chips'); f.setAttribute('role', 'group'); f.setAttribute('aria-label', 'Filter cards')
      for (const [k, n] of [['', approvals.length], ...Object.entries(count)]) {
        const b = el('button', 'chip', k || 'All'); b.append(el('span', '', String(n))); b.setAttribute('aria-pressed', String(source === k))
        b.onclick = () => { source = k; redraw() }
        f.append(b)
      }
      out.push(f)
    }
    const shown = approvals.filter(ap => !source || ap.source === source)
    for (const [text, list] of [['Needs your call', shown.filter(ap => ap.needs)], ['Ready to send', shown.filter(ap => !ap.needs)]]) {
      if (!list.length) continue
      const g = el('div', 'grid wide')
      for (const ap of list) g.append(approvalCard(ap))
      out.push(label(text + ' · ' + list.length), g)
    }
    if (closed.length) {
      out.push(label('This week · ' + closed.length))
      const c = el('div', 'card rows')
      for (const x of closed) c.append(closedRow(x))
      out.push(c)
    }
    return out
  }

  function gist(a) {
    if (a.question) return { line: a.question.questions[0]?.question || '', ask: true }
    if (a.permissions && a.permissions.length) return { line: 'Allow ' + a.permissions[0].tool + (a.permissions[0].hint ? ' · ' + a.permissions[0].hint : '') + '?', ask: true }
    if (a.ask) return { line: a.ask, ask: true }
    return { line: [a.task, a.reply].filter(Boolean).join(' · ') || (a.state === 'off' ? 'Send a message to start it' : ''), ask: false }
  }
  function agentRow(a, own) {
    const b = el('button', 'row' + (own ? ' card' : '') + (unread.has(a.agentId) ? ' unread' : ''))
    const v = avatar(a)
    const t = el('span', 'rt'), n = el('span', 'rn')
    n.append(el('b', '', a.agent), el('span', '', a.project))
    if (a.compacting) n.append(el('span', 'ctx', 'Compacting…'))
    else if (typeof a.ctx === 'number') n.append(ctxChip(a))
    n.append(el('time', '', ago(a.updatedAt)))
    t.append(n)
    if (a.note) t.append(el('span', 'agentnote', a.note))
    const { line, ask } = gist(a)
    if (line) t.append(el('span', 'rs' + (ask ? ' ask' : ''), line))
    b.append(v, t, icon('chev', 'chev'))
    if (unread.has(a.agentId)) b.setAttribute('aria-label', a.agent + ', new reply')
    b.onclick = () => go(agentHash(a.agentId))
    return b
  }
  const who = (state, name, rest) => { const w = el('div', 'who'); w.append(dot(state)); if (name) w.append(el('b', '', name)); if (rest) w.append(el('span', '', rest)); return w }

  async function permit(a, p, allow, buttons) {
    buttons.forEach(b => { b.disabled = true })
    const err = await post('/api/permit', { agentId: a.agentId, requestId: p.requestId, allow })
    if (err === null || !ui) return
    if (err) { errs['p:' + p.requestId] = err; buttons.forEach(b => { b.disabled = false }) }
    else { delete errs['p:' + p.requestId]; const now = agents.find(v => v.agentId === a.agentId); if (now) now.permissions = (now.permissions || []).filter(x => x.requestId !== p.requestId) }
    if (view.kind === 'chat') ui.problem = err
    keys.page = ''; permKey = ''; draw(); void tick()
  }
  function permCard(a, p, standalone) {
    const c = el('div', standalone ? 'card act' : 'perm')
    c.setAttribute('role', 'group'); c.setAttribute('aria-label', 'Permission: ' + p.tool)
    c.append(who('needs', standalone ? a.agent : '', (standalone && a.project ? a.project + ' · ' : '') + 'asks permission'))
    c.append(el('h3', '', 'Allow ' + p.tool + '?'))
    if (p.hint) c.append(el('pre', 'cmd', p.hint))
    const row = el('div', 'btns'), yes = el('button', 'btn pri', 'Allow'), no = el('button', 'btn', 'Deny')
    yes.onclick = () => permit(a, p, true, [yes, no]); no.onclick = () => permit(a, p, false, [yes, no])
    row.append(yes, no); c.append(row)
    if (standalone && errs['p:' + p.requestId]) c.append(el('div', 'err', errs['p:' + p.requestId]))
    return c
  }
  // Edits live with the drafts, so they survive a refresh: 'ap:' the text, 'rq:' the line typed beside the button.
  const editKey = id => 'ap:' + id, lineKey = id => 'rq:' + id
  const dropDraft = (...ks) => { ks.forEach(k => { delete drafts[k] }); keepDrafts() }
  const redraw = () => { const f = document.activeElement; if (f && (ui.list.contains(f) || ui.queue.contains(f))) f.blur(); keys.page = keys.queue = ''; drawPage() }
  const opened = new Set()
  // One action on a card: buttons off while it runs, the reason under the card when it fails.
  async function cardCall(id, kind, path, payload, ms) {
    if (busy[id]) return null
    busy[id] = kind; delete errs[id]; redraw()
    const err = await post(path, payload, ms)
    delete busy[id]
    if (err === null || !ui) return null
    if (err) errs[id] = err
    redraw(); void tick()
    return err
  }
  const openText = (id, text) => { drafts[editKey(id)] = text; keepDrafts(); redraw(); const t = document.getElementById('ed-' + id); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length) } }
  async function sendCard(ap) {
    const typed = drafts[editKey(ap.id)], extra = (drafts[lineKey(ap.id)] || '').trim()
    let text = (typed ?? ap.draft).trim()
    if (!text && !ap.bare) { if (typed === undefined) openText(ap.id, ''); return }
    if (text && extra) text += '\n\nRequirements from the owner: ' + extra
    // What goes out is what this page shows, even if Butler changed the card meanwhile.
    const err = await cardCall(ap.id, 'send', '/api/approve', { id: ap.id, ok: true, ...(text || typed !== undefined ? { draft: text } : {}) }, 60000)
    if (err !== '') return
    dropDraft(editKey(ap.id), lineKey(ap.id))
    approvals = approvals.filter(x => x.id !== ap.id)
    say((ap.kind === 'dispatch.assign' ? 'Assigned · ' : 'Done · ') + ap.name); draw()
  }
  async function dismissCard(ap) {
    if (await cardCall(ap.id, 'dismiss', '/api/approve', { id: ap.id, ok: false }) !== '') return
    approvals = approvals.filter(x => x.id !== ap.id); offerUndo(ap); draw()
  }
  async function answerCard(ap) {
    const text = (drafts[lineKey(ap.id)] || '').trim()
    if (!text) return
    // Butler writes the reply now; it comes back as a card ready to send.
    if (await cardCall(ap.id, 'answer', '/api/card', { op: 'answer', id: ap.id, text }, 240000) === '') { dropDraft(lineKey(ap.id)); say('Reply written. Check it, then send.') }
  }
  // Discuss opens Butler's chat at once; the card arrives there as the owner's message.
  async function discussCard(x) {
    if (busy[x.id]) return
    const off = agents.find(a => a.agentId === 'butler')?.state === 'off'
    go(agentHash('butler')); say(off ? 'Starting Butler…' : 'Taking the card to Butler…')
    const err = await cardCall(x.id, 'discuss', '/api/card', { op: 'discuss', id: x.id }, 90000)
    if (err === null || !ui) return
    if (err) say('Butler did not get the card. ' + err); else hideUndo()
  }
  async function dispatchCard(x) {
    const to = await pickAgent('Dispatch to', x.name || x.title)
    if (!to) return
    const off = to.state === 'off'
    if (off) say('Starting ' + to.agent + '…')
    if (await cardCall(x.id, 'dispatch', '/api/card', { op: 'discuss', id: x.id, agentId: to.agentId }, 90000) === '') say('Dispatched to ' + to.agent)
    else if (off) hideUndo()
  }
  // Agents by project, in the same box as the confirms.
  function pickAgent(title, about) {
    return new Promise(resolve => {
      const d = el('dialog', 'sure pick'), h = el('h2', '', title), list = el('div', 'picks')
      h.id = 'pick-t'; d.setAttribute('aria-labelledby', 'pick-t')
      const end = v => { d.close(); d.remove(); resolve(v) }
      const own = agents.filter(a => a.agentId !== 'butler')
      for (const p of [...new Set(own.map(a => a.project))]) {
        list.append(el('div', 'label', p || 'No project'))
        for (const a of own.filter(x => x.project === p)) {
          const b = el('button', 'pickrow'); b.type = 'button'
          b.append(dot(a.state), el('b', '', a.agent), el('span', '', a.state === 'off' ? 'starts it' : STATE[a.state]))
          b.onclick = () => end(a); list.append(b)
        }
      }
      if (!own.length) list.append(el('p', '', 'No agents yet.'))
      const row = el('div', 'btns'), no = el('button', 'btn', 'Cancel'); no.type = 'button'; no.onclick = () => end(null); row.append(no)
      d.append(h, el('p', '', about), list, row); document.body.append(d)
      d.addEventListener('cancel', e => { e.preventDefault(); end(null) })
      d.addEventListener('click', e => { if (e.target === d) end(null) })
      d.showModal()
    })
  }
  const small = (text, ic, run, name) => { const b = el('button', 'sbtn'); if (ic) b.append(icon(ic)); b.append(el('span', '', text)); b.setAttribute('aria-label', name); b.onclick = run; return b }
  function approvalCard(ap) {
    const c = el('div', 'card act ap' + (ap.needs ? ' needs' : '')), now = busy[ap.id]
    const assign = ap.kind === 'dispatch.assign', typed = drafts[editKey(ap.id)], editing = typed !== undefined && !ap.decide
    c.setAttribute('role', 'group'); c.setAttribute('aria-label', 'Approve: ' + ap.title)
    const by = el('div', 'apby'), av = el('span', 'av'), t = el('div', 'aptitle'), sub = el('div', 'apsub')
    av.append(el('span', '', initial(ap.name)))
    sub.append(el('span', '', [ap.rest, ago(ap.createdAt)].filter(Boolean).join(' · ')))
    if (ap.link) { const a = el('a', 'linkbtn', ap.link.key + ' ↗'); a.href = ap.link.url; a.target = '_blank'; a.rel = 'noreferrer'; a.setAttribute('aria-label', 'Open ' + ap.link.key + ' in Jira'); sub.append(a) }
    t.append(el('h3', '', ap.name), sub); by.append(av, t, el('span', 'tag', ap.source)); c.append(by)
    if (ap.others) c.append(el('div', 'apabout', [ap.subtitle.replace(/^Assign · /, ''), ap.others.length ? 'also could: ' + ap.others.join(', ') : ''].filter(Boolean).join(' · ')))
    if (ap.about) c.append(el('div', 'apabout', ap.about))
    if (ap.them) {
      const m = el('div', 'bub them'), long = ap.them.length > 220 || ap.them.split('\n').length > 4, all = opened.has(ap.id)
      m.setAttribute('aria-label', 'Their message'); m.append(el('div', 'txt' + (long && !all ? ' clamp' : ''), ap.them))
      if (long) { const b = el('button', 'linkbtn', all ? 'Less' : 'More'); b.onclick = () => { if (all) opened.delete(ap.id); else opened.add(ap.id); redraw() }; m.append(b) }
      c.append(m)
    }
    if (ap.sent) { const m = el('div', 'bub sent'); m.append(el('small', '', ap.sentBy + ' ✓'), el('div', 'txt', ap.sent)); c.append(m) }
    if (ap.call) { const m = el('div', 'call'); m.append(el('small', '', ap.decide ? 'Needs you' : 'Your call'), el('div', 'txt', ap.call)); c.append(m) }
    const what = assign ? 'Brief to ' + (ap.agent || 'the agent') : ap.kind.startsWith('jira') ? 'Comment' : "Butler's reply"
    if (editing) {
      const f = el('label', 'aped'), x = el('textarea'); x.id = 'ed-' + ap.id; x.value = typed; x.rows = 5; x.disabled = !!now
      x.oninput = () => { drafts[editKey(ap.id)] = x.value; keepDrafts() }
      x.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void sendCard(ap) } }
      f.append(el('small', '', what + ' · sent exactly as written'), x); c.append(f)
    } else if (ap.draft.trim() && !ap.decide) {
      const m = el(replies ? 'button' : 'div', 'bub mine')
      m.append(el('small', '', what + (ap.edited ? ' · updated ' + ago(ap.edited) : '') + (replies ? ' · tap to edit' : '')), el('div', 'txt', ap.draft))
      if (replies) { m.setAttribute('aria-label', 'Edit ' + ap.title); m.disabled = !!now; m.onclick = () => openText(ap.id, ap.draft) }
      c.append(m)
    }
    if (!replies) { c.append(el('div', 'muted', 'Turn on control in Hive settings to approve from here.')); return c }
    if (ap.decide || assign) {
      const i = el('input', 'apline'); i.value = drafts[lineKey(ap.id)] || ''; i.maxLength = 2000; i.disabled = !!now; i.enterKeyHint = 'send'
      i.placeholder = ap.decide ? 'Answer Butler, it writes the reply' : 'Requirements (optional)'
      i.setAttribute('aria-label', ap.decide ? 'Your answer to Butler' : 'Requirements for ' + ap.title)
      i.oninput = () => { drafts[lineKey(ap.id)] = i.value; keepDrafts() }
      i.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void (ap.decide ? answerCard(ap) : sendCard(ap)) } }
      c.append(i)
    }
    const row = el('div', 'btns'), yes = el('button', 'btn pri', now === 'send' ? 'Sending…' : now === 'answer' ? 'Writing…' : ap.decide ? 'Write reply' : ap.action || 'Approve')
    yes.onclick = () => void (ap.decide ? answerCard(ap) : sendCard(ap))
    const talk = el('button', 'btn talk'); talk.append(icon('butler'), el('span', '', 'Discuss with Butler')); talk.setAttribute('aria-label', 'Discuss with Butler: ' + ap.title)
    talk.onclick = () => void discussCard(ap)
    row.append(yes, talk); c.append(row)
    const more = el('div', 'apmore')
    if (!assign) more.append(small(now === 'dispatch' ? 'Dispatching…' : 'Dispatch', 'up', () => void dispatchCard(ap), 'Dispatch ' + ap.title))
    if (!assign && !ap.decide) {
      const td = small(ap.inTodo ? 'In Todo' : 'Todo', ap.inTodo ? 'todo' : 'plus', async () => { if (await cardCall(ap.id, 'todo', '/api/card', { op: 'todo', id: ap.id }) === '') { ap.inTodo = true; redraw() } }, (ap.inTodo ? 'In Todo: ' : 'Add to Todo: ') + ap.title)
      td.classList.toggle('on', !!ap.inTodo); td.dataset.off = ap.inTodo ? '1' : ''; more.append(td)
    }
    if (editing && ap.draft.trim()) more.append(small('Undo edit', '', () => { dropDraft(editKey(ap.id)); redraw() }, 'Undo edit of ' + ap.title))
    const no = small(dismissText(ap.kind), '', () => void dismissCard(ap), 'Dismiss ' + ap.title); no.classList.add('end'); more.append(no)
    c.append(more)
    for (const b of c.querySelectorAll('.btns button, .apmore button')) b.disabled = !!now || b.dataset.off === '1'
    if (errs[ap.id]) { const m = el('div', 'err', errs[ap.id]); m.setAttribute('role', 'status'); c.append(m) }
    return c
  }

  function todosPage() {
    const open = openTodos(), done = todos.filter(t => t.status === 'done')
    const needYou = open.filter(t => t.work && WORK[t.work.state] && WORK[t.work.state][1] === 'needs').length
    const out = [pageHead('Todos', open.length + ' open' + (needYou ? ' · ' + needYou + ' need you' : ''))]
    if (replies) {
      const f = el('form', 'card add'), input = el('input'), b = el('button', 'addbtn')
      b.append(icon('plus')); b.setAttribute('aria-label', 'Add'); b.type = 'submit'; b.disabled = !!busy.add
      input.placeholder = 'Add a todo'; input.maxLength = 200; input.setAttribute('aria-label', 'New todo'); input.value = drafts['todo'] || ''; input.enterKeyHint = 'done'
      input.oninput = () => { drafts['todo'] = input.value; keepDrafts() }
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
      f.append(b, input); out.push(f)
      if (errs.add) out.push(el('div', 'err', errs.add))
    }
    const rows = open.slice().sort((a, b) => (a.priority - b.priority) || ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0) || b.createdAt - a.createdAt)
    out.push(label('Open · ' + open.length))
    if (rows.length) { const c = el('div', 'card rows'); for (const t of rows) c.append(todoRow(t)); out.push(c) }
    else out.push(el('div', 'card empty', 'Nothing open.'))
    if (done.length) {
      const l = label('Done · ' + done.length)
      const tg = el('button', 'linkbtn', showDone ? 'Hide' : 'Show'); tg.setAttribute('aria-expanded', String(showDone))
      tg.onclick = () => { showDone = !showDone; keys.page = ''; drawPage() }
      l.append(tg); out.push(l)
      if (showDone) { const c = el('div', 'card rows'); for (const t of done) c.append(todoRow(t)); out.push(c) }
    }
    return out
  }
  function todoRow(t) {
    const row = el('div', 'td' + (t.status === 'done' ? ' done' : ''))
    const check = el('button', 'check'); check.setAttribute('role', 'checkbox'); check.setAttribute('aria-checked', String(t.status === 'done'))
    check.setAttribute('aria-label', (t.status === 'done' ? 'Reopen: ' : 'Done: ') + t.title)
    check.disabled = !replies || !!busy[t.id]
    check.onclick = async () => {
      busy[t.id] = true; drawPage()
      const err = await post('/api/todo', { op: 'status', id: t.id, done: t.status !== 'done' })
      delete busy[t.id]
      if (err === null || !ui) return
      if (err) errs[t.id] = err; else { delete errs[t.id]; t.status = t.status === 'done' ? 'open' : 'done' }
      keys.page = ''; draw(); void tick()
    }
    const main = el(t.assignee ? 'button' : 'div', 'tt')
    main.append(el('span', 't', t.title))
    const meta = el('span', 'meta')
    if (t.priority === 1) meta.append(el('span', 'tag p1', 'P1'))
    if (t.due) meta.append(el('time', t.status === 'open' && t.due < new Date().toISOString().slice(0, 10) ? 'late' : '', dueText(t.due)))
    if (t.work && WORK[t.work.state] && t.status === 'open') { const s = el('span', 'st'); s.append(dot(WORK[t.work.state][1]), WORK[t.work.state][0]); meta.append(s) }
    if (t.assignee) meta.append(el('span', '', t.assignee.agent))
    if (meta.childElementCount) main.append(meta)
    if (errs[t.id]) main.append(el('span', 'err', errs[t.id]))
    if (t.assignee) { main.setAttribute('aria-label', 'Open ' + t.assignee.agent + "'s chat: " + t.title); main.onclick = () => go(agentHash(t.assignee.agentId)) }
    row.append(check, main)
    return row
  }

  // ── Chat ───────────────────────────────────────────────────────────────
  const sameText = (item, text) => item.role === 'user' && item.text.trim().includes(text)
  const matches = (agentId, text) => (lastChat && lastChat.agentId === agentId ? lastChat.items.filter(i => sameText(i, text)).length : 0)
  async function send() {
    const id = view.id, text = ui.box.value.trim()
    if (!text || sending[id]) return
    const msg = { id: drafts[id]?.id || newId(), text, at: Date.now(), status: 'sending', base: matches(id, text) }
    ;(outbox[id] = outbox[id] || []).push(msg)
    delete drafts[id]; keepDrafts(); keepOutbox()
    ui.box.value = ''; ui.grow()
    await deliver(id, msg)
  }
  async function deliver(id, msg) {
    const off = agents.find(x => x.agentId === id)?.state === 'off'
    msg.status = off ? 'starting' : 'sending'; delete msg.err
    sending[id] = off ? 'Starting…' : 'Sending…'; ui.problem = ''; drawComposer(); drawOutbox()
    // Starting a chat that is off can take up to a minute.
    const err = await post('/api/send', { agentId: id, text: msg.text, id: msg.id }, off ? 90000 : 15000)
    delete sending[id]
    if (err === null) return
    if (err) { msg.status = 'failed'; msg.err = err } else if (msg.status !== 'received') msg.status = 'sent'
    keepOutbox()
    if (!ui) return
    if (err && !(view.kind === 'chat' && view.id === id)) say('Not sent to ' + (agents.find(x => x.agentId === id)?.agent || 'the agent') + '. Open the chat to retry.')
    drawComposer(); drawOutbox()
    if (!err) void tick()
  }
  const MARK = { sending: 'Sending…', starting: 'Starting the chat…', sent: 'Sent ✓', received: 'Received ✓✓', failed: 'Not sent' }
  function mark(o) {
    const m = el('div', 'mark ' + o.status)
    m.setAttribute('role', 'status')
    m.append(el('span', '', o.status === 'failed' ? o.err || MARK.failed : MARK[o.status]))
    if (o.status === 'failed') {
      const b = el('button', 'linkbtn', 'Retry'); const agentId = view.id
      b.disabled = !!sending[agentId]
      b.onclick = () => void deliver(agentId, o)
      m.append(b)
    }
    return m
  }
  // Marks the phone's own messages: received ones under their bubble in the chat, the rest as bubbles at the end.
  function drawOutbox() {
    if (!ui || view.kind !== 'chat') return
    const id = view.id, list = outbox[id] || []
    let changed = false
    for (const o of list) if ((o.status === 'sent' || o.status === 'sending' || o.status === 'starting') && matches(id, o.text) > o.base) { o.status = 'received'; changed = true }
    if (changed) keepOutbox()
    for (const n of ui.msgs.querySelectorAll('.mark, .m.pending')) n.remove()
    const last = list[list.length - 1]
    if (!last) return
    if (last.status === 'received') {
      const bubbles = [...ui.msgs.querySelectorAll('.m.user')].filter(b => b.textContent.trim().includes(last.text))
      const b = bubbles[bubbles.length - 1] || [...ui.msgs.querySelectorAll('.m.user')].pop()
      if (b) b.after(mark(last))
      return
    }
    ui.msgs.querySelector('.empty')?.remove()
    for (const o of list.filter(o => o.status !== 'received')) {
      const d = el('div', 'm user pending'); body(d, o.text)
      ui.msgs.append(d, mark(o))
    }
    ui.scroll.scrollTop = ui.scroll.scrollHeight; stick = true
  }
  let permKey = ''
  function drawPerms(a) {
    const list = replies && a && a.permissions ? a.permissions : []
    const key = JSON.stringify([a && a.agentId, list])
    ui.perms.hidden = !list.length
    if (key === permKey) return
    permKey = key
    ui.perms.replaceChildren(...list.map(p => permCard(a, p, false)))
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
    const btn = el('button', 'btn pri wide', 'Answer'); btn.type = 'submit'
    ui.ask.append(who('needs', a.agent, 'asks'))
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
    ui.sheet.hidden = ui.perms.hidden && ui.ask.hidden
    const asks = ui.sheet.hidden ? '' : JSON.stringify([view.id, a.question?.requestId, (a.permissions || []).map(p => p.requestId)])
    if (asks !== askSeen) { askSeen = asks; askNew = !!asks; if (askNew) showAsk() }
    ui.form.hidden = !(replies && a)
    ui.box.placeholder = a ? 'Message ' + a.agent : 'Message'
    ui.btn.disabled = !!sending[view.id]
    ui.btnLabel.textContent = sending[view.id] || (a && a.state === 'off' ? 'Start' : 'Send')
    ui.btn.setAttribute('aria-label', ui.btnLabel.textContent)
    const waiting = a && (a.question || (a.permissions && a.permissions.length))
    const note = ui.problem || (a && !replies ? (waiting ? WHY.replies_off : 'Read only. Turn on control in Hive settings to message.') : '')
    ui.note.textContent = note
    ui.note.hidden = !note
  }
  // A new question comes into view without pushing what the agent said just before it off the screen.
  let askSeen = '', askNew = false
  function showAsk() {
    const sc = ui.scroll, said = [...ui.msgs.querySelectorAll('.m.assistant')].pop()
    sc.scrollTop = said ? said.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 12 : sc.scrollHeight
    stick = atBottom()
  }
  let stick = true
  const atBottom = () => ui.scroll.scrollHeight - ui.scroll.scrollTop - ui.scroll.clientHeight < 80
  function drawChat(c, restore) {
    const first = !version
    const m = ui.msgs, sc = ui.scroll
    const atEnd = restore == null && (first || atBottom())
    const top = restore ?? sc.scrollTop
    version = c.version
    chats[chatKey(view.id)] = { c, scroll: atEnd ? undefined : top }
    ui.title.textContent = c.agent
    lastChat = { agentId: view.id, items: c.items }
    m.replaceChildren(...(c.items.length ? c.items.map(i => { const d = el('div', 'm ' + i.role + (i.role === 'user' && i.text.startsWith('/goal ') ? ' goal' : '')); body(d, i.text); return d }) : [el('div', 'empty', 'No messages yet.')]))
    sc.scrollTop = atEnd ? sc.scrollHeight : top
    stick = atEnd
    drawOutbox()
  }

  // ── Polling ────────────────────────────────────────────────────────────
  // The other chats of this visit receive too: whichever log changed is fetched now, not when its chat is opened.
  let syncing = false
  async function syncChats() {
    if (syncing) return
    syncing = true
    const open = id => view.kind === 'chat' && view.id === id
    try {
      for (const { agentId: id, rev } of agents) {
        const key = chatKey(id), had = chats[key]
        if (!rev || open(id) || (!had && !(outbox[id] || []).length) || had?.c.version === rev) continue
        const c = await get('/api/chat?agentId=' + encodeURIComponent(id) + (lite ? '&lite=1' : ''))
        if (!open(id)) chats[key] = { c, scroll: chats[key]?.scroll }
      }
    } catch { /* the next poll tries again */ }
    finally { syncing = false }
  }
  async function tick() {
    clearTimeout(timer)
    const my = ++seq
    const id = view.kind === 'chat' ? view.id : ''
    try {
      const [a, c, t] = await Promise.all([
        get('/api/agents'),
        id ? get('/api/chat?agentId=' + encodeURIComponent(id) + '&v=' + encodeURIComponent(version) + (lite ? '&lite=1' : '')).catch(e => { if (e.code === 404) return null; throw e }) : undefined,
        get('/api/todos')
      ])
      if (my !== seq || !ui) return
      agents = a.agents; noticeReplies(); approvals = a.approvals; closed = a.closed || []; replies = a.replies; machine = a.machine || machine; todos = t.todos
      ui.stale.hidden = true
      ui.status.textContent = 'Live'; ui.live.className = 'live on'
      // Hive was updated: this page is the old one. Drafts and sent messages are kept on the device.
      if (hive && a.hive && a.hive.version !== hive.version && !Object.keys(sending).length && !document.querySelector('dialog')) return location.reload()
      hive = hive || a.hive
      if (hive && a.hive && a.hive.version === hive.version) hive = a.hive
      paintHive()
      draw()
      if (c === null) return go('#/')
      if (c && !c.same) drawChat(c)
      // Its last words may have come with this poll, after the question was drawn.
      if (askNew) { askNew = false; if (view.kind === 'chat') showAsk() }
      void syncChats()
    } catch (e) {
      if (my !== seq || !ui) return
      if (e.code === 401) return showPair()
      ui.stale.hidden = false
      ui.status.textContent = 'Offline'; ui.live.className = 'live down'
    }
    if (my === seq && ui && !document.hidden) timer = setTimeout(tick, 2500)
  }

  function start() { build(); route() }
  // Opened from a Home Screen icon: iOS keeps its cookies apart from Safari's, so its address carries the phone's pairing.
  async function join(pass) {
    if (!await paired()) await fetch('/api/pair', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...inApp }, body: JSON.stringify({ join: pass }) }).catch(() => {})
    start()
  }
  window.addEventListener('hashchange', () => { if (/^#(pair|join)=/.test(location.hash)) return; moved = true; route() })
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ui) void tick(); else clearTimeout(timer) })

  const link = /^#(pair=\d{8}|join=[0-9a-f]{64})$/.exec(location.hash)
  if (link) {
    history.replaceState(null, '', '/#/')
    const [kind, value] = link[1].split('=')
    void (kind === 'pair' ? pair(value, true) : join(value))
  } else start()
})()
