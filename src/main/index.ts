import { app, shell, BrowserWindow, ipcMain, dialog, Menu, safeStorage, Notification, powerMonitor } from 'electron'
import { journalDir, localDate, readJournalDay } from './butlerJournal'
import { join } from 'path'
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync, symlinkSync, unlinkSync, statSync, lstatSync, fstatSync } from 'fs'
import { createRemoteView } from './remoteView'
import { NOTE_MAX, chatRev, liteItems, viewHandoff, type ViewAgent } from './remoteView/server'
import { selectCompactBtnTier } from '../shared/context-size'
import { buildAnswers, createQuestionWatch } from './remoteView/questions'
import { createServer } from 'http'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import * as pty from 'node-pty'
import { releasePty, spawnPty, livePtyHandles } from './ptyRegistry'
import { startHandoff, stopHandoff, resumeHandoff, listRunningHandoffs, handoffOf, getActiveHandoffAgentIds, getActiveHandoffChatIds } from './handoff'
import { buildHandoffGoals, ROPE_PRESETS } from '../shared/handoff-goals'
import { checkForUpdates, autoCheckIfDue, knownUpdate } from './updater'
import type { HandoffBreakers } from './handoff-supervisor'
import { countOpenPtmxFds, buildHealthReport, formatHealthReport, PtmxDeps } from './ptyHealth'
import { execSync, execFileSync, execFile, spawn } from 'child_process'
import { hostname as osHostname } from 'os'
import { isHeadlessMode } from './headless'
import { claudeJsonPath, discoverTools } from './butlerTools'
import { createMcpClient } from './mcpHttp'
import { freeBusyText, workingDays } from './feishuAnswer'
import { slotIsFree } from './calendar'
import { registerJiraActions, registerJiraWriteActions } from './butlerJira'
import { setupButlerMailRoutines } from './butlerMailRoutines' // [butler:mail-routines]
import { agendaText } from './calendar'

// GUI apps launched from Finder/Dock inherit launchd's minimal PATH
// (/usr/bin:/bin:/usr/sbin:/sbin), so spawn('claude') ENOENTs even though
// the binary exists in nvm/Homebrew. Terminal panels work because they go
// through a login-shell PTY, but Chat panels call spawn directly
// and would silently fail (chat:error has no renderer listener). Hydrate
// process.env.PATH from the user's rc files once at boot.
//
// Implementation notes:
//   - `-i` (interactive) requires a controlling TTY; in launchd context
//     it exits non-zero, throws, and we'd silently fall back to launchd
//     PATH. So we use `-c` and source rc files explicitly.
//   - rc-file output (oh-my-zsh banners, nvm completion that prints help
//     when sourced wrong, etc.) is redirected to /dev/null so PATH stdout
//     stays clean.
//   - We accept the result only if it looks like a PATH (starts with `/`
//     and contains `:`) to defend against any remaining stdout pollution.
;(function hydratePathFromShell() {
  // v2.20.4: preseed from KNOWN DIRS first (no shell), then fall back to shell.
  // The old shell-first path hung the entire main thread indefinitely — the
  // `zsh -lic 'printenv PATH'` child kept its stdio pipes open past the
  // execFileSync 7s timeout, so kevent never returned and the window never
  // painted. Preseeding the common install dirs (~/.local/bin, homebrew, every
  // nvm node bin) is deterministic, requires no shell, and covers ~99% of
  // installs. The shell scrape stays as a fallback for exotic prefixes with a
  // much tighter timeout so a hang can't freeze boot again.
  const home = process.env.HOME || '/'
  let nvmDirs: readonly string[] = []
  try { nvmDirs = readdirSync(join(home, '.nvm', 'versions', 'node')) } catch { /* no nvm */ }
  process.env.PATH = mergePath(process.env.PATH, knownPathDirs(home, nvmDirs))

  // If claude is reachable in a preseeded dir, we're done — resolveClaudeBinPath
  // below will pin the absolute path from disk. Skip the shell scrape entirely.
  const claudeReachable = knownClaudeBinPaths(home)
    .concat(nvmClaudeCandidates(home, nvmDirs))
    .some((p) => { try { return statSync(p).isFile() } catch { return false } })
  if (claudeReachable) return

  // Fallback: shell scrape for exotic install locations. 2s per strategy so a
  // wedged shell rc can't hang boot for more than ~6s worst case.
  const shell = process.env.SHELL || '/bin/zsh'
  for (const { file, args } of pathHydrationStrategies(shell)) {
    try {
      const out = execFileSync(file, args, { encoding: 'utf-8', timeout: 2000 })
      const path = pickPathLine(out)
      if (path) {
        process.env.PATH = path
        return
      }
    } catch {
      // Try the next strategy. If all fail, leave PATH alone; user can
      // launchctl setenv or symlink as a fallback. Not worth a boot dialog.
    }
  }
})()

// Scrub host-session env vars that make every spawned `claude` child report
// "Not logged in" no matter how many times the user signs in. See
// HOST_MANAGED_AUTH_ENV_VARS in claude-env.ts for the full incident write-up.
//
// Done ONCE here, by mutating process.env itself, rather than at each spawn
// site: chat.ts (x4), the PTY, the gate probe and auth:login all pass
// `process.env` through, and a per-site fix would silently regress the first
// time a new spawn site is added. Cleaning the source is the only version that
// stays correct. The names removed are the host's, never Hive's own — nothing
// in Hive reads them.
const strippedHostEnv = hostEnvVarsToStrip(process.env)
for (const k of strippedHostEnv) delete process.env[k]

// Resolve claude's ABSOLUTE path once at boot and stash it in the environment
// so every spawn (chat.ts, PTY, gate) uses the same concrete binary instead of
// the bare name `claude` against a possibly-unhydrated PATH.
//
// The bug this closes: hydratePathFromShell above is best-effort — a GUI launch
// that fails to recover PATH silently keeps launchd's minimal set (no nvm bin).
// The install gate still passed because it had an interactive-login-shell
// fallback, but chat.ts spawned the bare name with NO fallback, so EVERY
// session ENOENTed while the app looked healthy ("gate says installed, but
// typing after Resume throws you back to the chooser"). Resolving an absolute
// path here — via the same login shell the gate already trusts — makes the
// thing that RUNS claude exactly as robust as the thing that GATES on it.
//
// Outcome is logged (claude-env-log.jsonl) so a future failure is never
// invisible again — the original incident was undiagnosable precisely because
// nothing recorded that hydration had failed.
;(function resolveClaudeBinPath() {
  const shell = process.env.SHELL || '/bin/zsh'
  const home = app.getPath('home')
  let resolved: string | null = null
  let via = 'none'

  // First: probe well-known install locations on disk DIRECTLY. A GUI launch
  // can't see nvm/homebrew/~/.local/bin on its PATH, but those are FIXED paths,
  // so an existsSync/statSync beats scraping an interactive login shell — which
  // under a TTY-less packaged .app routinely times out or skips nvm, leaving the
  // old resolver at `null` even though claude was installed all along. Fast,
  // deterministic, no shell required.
  let nvmDirs: string[] = []
  try {
    nvmDirs = readdirSync(join(home, '.nvm', 'versions', 'node'))
  } catch {
    // No nvm on this machine — fine, the fixed locations still cover it.
  }
  // An explicit HIVE_CLAUDE_BIN (e2e fakes, or a deliberate override from a
  // terminal launch) wins when it points at an executable.
  const preset = process.env[CLAUDE_BIN_ENV]
  if (preset) {
    try {
      const st = statSync(preset)
      if (st.isFile() && (st.mode & 0o111) !== 0) { resolved = preset; via = 'env' }
    } catch { /* not a file: resolve as usual */ }
  }
  if (!resolved) for (const p of claudeBinCandidates(home, nvmDirs)) {
    try {
      const st = statSync(p)
      if (st.isFile() && (st.mode & 0o111) !== 0) {
        resolved = p
        via = 'known-path'
        process.env[CLAUDE_BIN_ENV] = p
        break
      }
    } catch {
      // Nothing at this candidate path; try the next.
    }
  }

  // Fallback: ask the shell for claude's path. Covers exotic installs not in the
  // known list. Only runs when the disk probe found nothing.
  if (!resolved)
    for (const { file, args } of claudeBinStrategies(shell)) {
      try {
        const out = execFileSync(file, args, { encoding: 'utf-8', timeout: 7000 })
        const p = pickClaudeBinPath(out)
        if (p) {
          resolved = p
          via = args.join(' ')
          process.env[CLAUDE_BIN_ENV] = p
          break
        }
      } catch {
        // Try the next strategy. If all fail, claudeBin() falls back to the bare
        // name and the gate reports not-installed — the honest outcome.
      }
    }
  try {
    const dir = process.env.HIVE_DATA_DIR || join(app.getPath('home'), '.hive')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    appendFileSync(
      join(dir, 'claude-env-log.jsonl'),
      JSON.stringify({
        t: Date.now(),
        resolvedClaudeBin: resolved,
        via,
        // Which host-session vars we had to scrub. Non-empty here means Hive
        // was launched from another Claude surface — the exact condition that
        // used to cause the endless sign-in loop.
        strippedHostEnv,
        pathHydrated: process.env.PATH !== '/usr/bin:/bin:/usr/sbin:/sbin'
      }) + '\n'
    )
  } catch {
    // Logging is diagnostic-only; never let it block boot.
  }
})()

import { createTask, readTask, updateTask, listTasks } from './tasks'
import { runGate } from './gate'
import { getManagerSoulAddendum, getWorkerSoulAddendum, getQaSoulAddendum, getCriticSoulAddendum } from './souls'
import { findTaskGroupForAgentInData, findAgentCwd, formatHiveMessage } from './helpers'
import { isSubagentActiveForCwd } from './subagent-activity'
import { patternForAllowRule } from './permission-rule-format'
import { generateReportScript } from './utils'
import { registerChatIpc, killAllChatChildren, listLiveChatAgentIds, getChatSessionInfo, sendExternalUserMessage, chatEventBus, stopChat, interruptSession, respondPermission, compactSession, getChatContextPct } from './chat'
import type { getPrevSessionInfo } from './chat-recent-sessions'
import { prevSessionInfo } from './sessionInfo'
import { createSpeechLineHandler, startSpeechHelper, resolveUtterance, buildVocabPrompt, pickModel } from './voiceTranscribe'
import { readOpenChats, writeOpenChats, buildUnclosedRows, lastUserText, takeResumeAfterUpdate } from './openChats'
import { updateNow } from './unattendedUpdate'
import { createFeishuAuth, relayUrl, RELAY_TIMEOUT_MS } from './feishuAuth'
import { probeFeishu } from './feishuProbe'
import { readProfile, writeProfile } from './butlerProfile'
import { createApprovals } from './approvals'
import { createRemote, DETECT_ERROR_TEXT, SEND_ERROR_TEXT, TAILSCALE_DOWNLOAD, type AllowedPeer } from './remote'
import { BUTLER_CHAT_ID as REMOTE_BUTLER_CHAT } from './wakeWord'
import { DELIVERABLE_RULE } from '../shared/deliverable'
import { registerButlerWakeIpc } from './butlerWakeIpc'
import { createButler, BUTLER_SESSION_NAME, bridgeSessionId, butlerDir, claudeTrustsFolder, installButlerFiles, phoneDir, recordClaudeTrust } from './butler'
import { claudeBin } from './claude-env'
import { isButlerRoute, checkButlerAuth, listAgents, resolveAgent, parseChatTail, latestChatLogPath, createChatReader, lastTurn, type LastTurn, parseStartMode, buildPending } from './butlerApi'
import { setupNotifications } from './notifyIpc'
import { createAgentWatch, agentWaitEvent } from './notifier'
import { agentIdFromChatId } from './chatActivity'
import { ROUTINE_NAME, isRoutineId } from '../shared/butler-routines'
import type { NotifyTarget } from '../shared/notify'
import { randomBytes } from 'crypto'
import type { IncomingMessage, ServerResponse } from 'http'
import { parsePsForReap, orphanedHiveClaudePids } from './orphanReaper'
import { buildMemSample, MEM_LOG_FILENAME, MEM_LOG_INTERVAL_MS } from './memLog'
import { registerStorageIpc } from './storage'
import { registerYearReviewIpc } from './yearReviewIpc'
import type { HiveData } from './yearReview'
import { createClaudeRunner } from './butlerClaude'
import { parsePsRows, hasClaudeDescendant } from './ptyProcessTree'
import { killProcessSubtree } from './killProcessSubtree'
import { authUrlToOpen } from './authUrl'
import {
  CLAUDE_INSTALL_COMMAND,
  CLAUDE_BIN_ENV,
  claudeStatus,
  claudeBin,
  pickPathLine,
  pickClaudeBinPath,
  pathHydrationStrategies,
  claudeBinStrategies,
  claudeProbeStrategies,
  claudeBinCandidates,
  knownClaudeBinPaths,
  nvmClaudeCandidates,
  knownPathDirs,
  mergePath,
  hostEnvVarsToStrip,
  type ClaudeStatus
} from './claude-env'

// Data persistence — HIVE_DATA_DIR env allows E2E tests to use isolated directory
const DATA_DIR = process.env.HIVE_DATA_DIR || join(app.getPath('home'), '.hive')
// An isolated data dir isolates Electron's own storage too (localStorage:
// palette, style, pins…). Without this every e2e run shared the real
// app's ~/Library/Application Support/Hive and could change its theme.
if (process.env.HIVE_DATA_DIR) app.setPath('userData', join(process.env.HIVE_DATA_DIR, 'electron-user-data'))
const DATA_FILE = join(DATA_DIR, 'data.json')

// Crash log — append-only JSONL at ~/.hive/crash-log.jsonl. Captures:
//   - main process uncaught exceptions / unhandled promise rejections
//   - renderer process gone (crash, hang, oom-killed)
//   - child process gone (utility/gpu/network helper crashes)
//   - explicit IPC report from renderer ErrorBoundary
// Without this, Hive crashes have no observable trace — stderr is /dev/null
// in a packaged .app, and macOS only writes DiagnosticReports for native
// crashes (not JS throws). Every entry has ts + kind + a stack/details
// blob; tail the file after a crash to see what blew up.
function writeCrashLog(kind: string, info: Record<string, unknown>) {
  try {
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true })
    appendFileSync(join(DATA_DIR, 'crash-log.jsonl'),
      JSON.stringify({ ts: new Date().toISOString(), kind, ...info }) + '\n')
  } catch {
    // Last-ditch fallback — crash logging itself failed. Nothing left to do.
  }
}

process.on('uncaughtException', (err) => {
  writeCrashLog('main-uncaught-exception', {
    message: err?.message,
    stack: err?.stack,
    name: err?.name
  })
})
process.on('unhandledRejection', (reason) => {
  // `reason` is `unknown` per Node's signature. Cast to `any` to read
  // .message/.stack for the common Error-like case; String(reason) is
  // the fallback when reason is a plain value (e.g. throw 'oops').
  writeCrashLog('main-unhandled-rejection', {
    message: (reason as any)?.message || String(reason),
    stack: (reason as any)?.stack
  })
})

function ensureDataDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true })
}

function loadData(): Record<string, unknown> {
  ensureDataDir()
  if (!existsSync(DATA_FILE)) return { projects: [], agents: [] }
  return JSON.parse(readFileSync(DATA_FILE, 'utf-8'))
}

function saveData(data: Record<string, unknown>) {
  ensureDataDir()
  // Backup before overwrite
  const bakFile = DATA_FILE + '.bak'
  try { if (existsSync(DATA_FILE)) writeFileSync(bakFile, readFileSync(DATA_FILE)) } catch {}
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2))
}

const terminals: Map<string, pty.IPty> = new Map()
const HIVE_PORT = parseInt(process.env.HIVE_PORT || '17710', 10)

// 5-hour limit whip: track agents that hit usage limit (persisted)
const LIMIT_STATE_FILE = join(DATA_DIR, 'limit-state.json')
function loadLimitState(): Record<string, { resetTime: string; taskId?: string; whipScheduled?: boolean }> {
  try { if (existsSync(LIMIT_STATE_FILE)) return JSON.parse(readFileSync(LIMIT_STATE_FILE, 'utf-8')) } catch {}
  return {}
}
function saveLimitState(state: Record<string, any>) {
  try { writeFileSync(LIMIT_STATE_FILE, JSON.stringify(state)) } catch {}
}
const limitResets: Map<string, { resetTime: Date; taskId?: string; whipScheduled?: boolean }> = new Map()
// Hydrate from disk
try {
  const saved = loadLimitState()
  for (const [k, v] of Object.entries(saved)) {
    limitResets.set(k, { ...v, resetTime: new Date(v.resetTime) })
  }
} catch {}

// Work logs persistence
const LOGS_DIR = join(DATA_DIR, 'logs')

function appendLog(agentId: string, entry: { time: string; type: string; message: string }) {
  mkdirSync(LOGS_DIR, { recursive: true })
  const logFile = join(LOGS_DIR, `${agentId}.json`)
  let logs: any[] = []
  try {
    if (existsSync(logFile)) logs = JSON.parse(readFileSync(logFile, 'utf-8'))
  } catch {}
  logs.push(entry)
  // Keep last N entries (read from data.json appPrefs, default 100)
  let maxLogs = 100
  try {
    const d = loadData()
    if ((d.appPrefs as any)?.maxLogs) maxLogs = (d.appPrefs as any).maxLogs
  } catch {}
  if (logs.length > maxLogs) logs = logs.slice(-maxLogs)
  writeFileSync(logFile, JSON.stringify(logs, null, 2))
}

function loadLogs(agentId: string): any[] {
  const logFile = join(LOGS_DIR, `${agentId}.json`)
  try {
    if (existsSync(logFile)) return JSON.parse(readFileSync(logFile, 'utf-8'))
  } catch {}
  return []
}

// Track last status per agent to avoid duplicate logs
const lastAgentStatus: Map<string, string> = new Map()

// PTY injection: send [HIVE:TYPE] messages to agents
// Split content and Enter to bypass bracketed-paste mode in Claude Code CLI
// File-based message queue: write to agent's inbox (persistent, reliable)
function writeToInbox(agentId: string, type: string, payload: object): boolean {
  try {
    // Find project for this agent to determine inbox path
    const d = loadData()
    const ctx = findTaskGroupForAgentInData(agentId, (d.taskGroups || []) as any[])
    const projectId = ctx?.projectId || '_global'
    const inboxDir = join(DATA_DIR, 'comms', projectId, 'inbox')
    mkdirSync(inboxDir, { recursive: true })
    const inboxFile = join(inboxDir, `${agentId}.jsonl`)
    const entry = JSON.stringify({ time: new Date().toISOString(), type, ...payload, _read: false }) + '\n'
    appendFileSync(inboxFile, entry)
    return true
  } catch { return false }
}

// Send message to agent: write to inbox (persistent) + PTY nudge (best-effort notification)
function sendToAgent(agentId: string, type: string, payload: object): boolean {
  const written = writeToInbox(agentId, type, payload)
  // PTY nudge: short prompt telling agent to check inbox (not the actual message)
  const term = terminals.get(agentId)
  if (term) {
    term.write('[HIVE:INBOX] Check your inbox: .claude/hive-report.sh check-inbox')
    setTimeout(() => { const t = terminals.get(agentId); if (t) t.write('\r') }, 150)
  }
  return written
}

// Auto-assign next pending task to a worker after task completion
function autoAssignNext(workerId: string, projectId: string) {
  const allTasks = listTasks(DATA_DIR, projectId)
  // Find a pending task assigned to this worker (queued earlier)
  let next = allTasks.find(t => t.owner === workerId && t.status === 'pending')
  // Or find any unassigned pending task
  if (!next) next = allTasks.find(t => !t.owner && t.status === 'pending')
  if (next) {
    const updated = updateTask(DATA_DIR, projectId, next.id, { status: 'assigned', owner: workerId, assignedAt: new Date().toISOString() })
    if (updated) {
      const sent = sendToAgent(workerId, 'TASK', updated)
      dispatchLog('auto-assign', `${updated.id} → ${workerId} (PTY: ${sent})`, workerId)
      broadcastTasks(projectId)
    }
  }
}

// Check if all worker tasks in a batch are done → auto-trigger QA → then Critic
// Batch lifecycle state machine — persisted to disk
const BATCH_STATE_FILE = join(DATA_DIR, 'batch-state.json')

function loadBatchState(): Record<string, { phase: string; notifiedAt: string; retries: number }> {
  try { if (existsSync(BATCH_STATE_FILE)) return JSON.parse(readFileSync(BATCH_STATE_FILE, 'utf-8')) } catch {}
  return {}
}

function saveBatchState(state: Record<string, any>) {
  try { writeFileSync(BATCH_STATE_FILE, JSON.stringify(state, null, 2)) } catch {}
}

// Check if all worker tasks in batch are done → notify Manager (Manager decides next step)
function checkBatchComplete(projectId: string) {
  const d = loadData()
  const tgs = (d.taskGroups || []) as any[]
  const tg = tgs.find(t => t.projectId === projectId)
  if (!tg) return

  const allTasks = listTasks(DATA_DIR, projectId)
  if (allTasks.length === 0) return

  // Find the current active batch (most recent activity)
  const byBatch = new Map<number, typeof allTasks>()
  allTasks.forEach(t => { const b = t.batch || 1; if (!byBatch.has(b)) byBatch.set(b, []); byBatch.get(b)!.push(t) })
  let currentBatch = 1
  let latestTime = 0
  for (const [bNum, bTasks] of byBatch) {
    const t = Math.max(...bTasks.map(t => t.assignedAt ? new Date(t.assignedAt).getTime() : 0))
    if (t > latestTime) { latestTime = t; currentBatch = bNum }
  }

  const batchTasks = byBatch.get(currentBatch) || []
  const pending = batchTasks.filter(t => t.status === 'pending' || t.status === 'assigned' || t.status === 'in_progress')
  if (pending.length > 0) return // still working

  const done = batchTasks.filter(t => t.status === 'done').length
  const blocked = batchTasks.filter(t => t.status === 'blocked').length
  const abandoned = batchTasks.filter(t => t.status === 'abandoned').length
  if (done === 0) return // nothing done

  // Collect worker branches for Manager's reference
  const workerBranches = [...new Set(batchTasks.filter(t => t.owner).map(t => {
    const ag = ((d.agents || []) as any[]).find(a => a.id === t.owner)
    return ag?.worktreeBranch || ''
  }).filter(Boolean))]

  // State machine: track batch lifecycle
  const stateKey = `${projectId}:batch:${currentBatch}`
  const batchStates = loadBatchState()
  const existing = batchStates[stateKey]
  if (existing && existing.phase === 'notified_manager') {
    // Already notified. Check if Manager hasn't acted in 5 min → re-notify
    const elapsed = (Date.now() - new Date(existing.notifiedAt).getTime()) / 60000
    if (elapsed > 5 && existing.retries < 3) {
      sendToAgent(tg.managerId, 'MSG', {
        batch: currentBatch, status: 'batch_complete_reminder',
        message: `Reminder: Batch ${currentBatch} complete (${done}/${batchTasks.length}). Create QA task.`
      })
      batchStates[stateKey] = { phase: 'notified_manager', notifiedAt: new Date().toISOString(), retries: existing.retries + 1 }
      saveBatchState(batchStates)
      dispatchLog('batch-complete', `📋 Batch ${currentBatch}: reminder ${existing.retries + 1}/3 → Manager`, tg.managerId)
    } else if (elapsed > 5 && existing.retries >= 3) {
      // Manager not responding after 3 reminders → notify human
      notifyHuman('Manager Unresponsive', `Batch ${currentBatch} done ${Math.round(elapsed)}m ago. Manager hasn't created QA task. Please intervene.`)
      batchStates[stateKey] = { ...existing, phase: 'escalated' }
      saveBatchState(batchStates)
    }
    return
  }
  if (existing && (existing.phase === 'escalated' || existing.phase === 'qa_created')) return

  // First notification
  const sent = sendToAgent(tg.managerId, 'MSG', {
    batch: currentBatch,
    status: 'batch_complete',
    done, blocked, abandoned,
    total: batchTasks.length,
    workerBranches,
    integrationBranch: tg.targetBranch || 'staging',
    message: `Batch ${currentBatch} complete: ${done} done, ${blocked} blocked, ${abandoned} abandoned. Worker branches: ${workerBranches.join(', ')}. Create QA task when ready.`
  })
  batchStates[stateKey] = { phase: 'notified_manager', notifiedAt: new Date().toISOString(), retries: 0 }
  saveBatchState(batchStates)
  dispatchLog('batch-complete', `📋 Batch ${currentBatch}: ${done}/${batchTasks.length} done → notified Manager`, tg.managerId)
  if (!sent) {
    notifyHuman('Batch Complete', `Batch ${currentBatch} done (${done}/${batchTasks.length}). Manager offline — create QA task manually.`)
  }
}

// Broadcast task list to UI after any task mutation
function broadcastTasks(projectId: string) {
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed()) {
    const tasks = listTasks(DATA_DIR, projectId)
    win.webContents.send('task:update', { projectId, tasks })
  }
}

// Dispatcher log: broadcast to UI + persist to disk
const DISPATCH_LOG_FILE = join(DATA_DIR, 'dispatcher-log.json')

function loadDispatchLog(): any[] {
  try {
    if (existsSync(DISPATCH_LOG_FILE)) return JSON.parse(readFileSync(DISPATCH_LOG_FILE, 'utf-8'))
  } catch {}
  return []
}

function saveDispatchLog(entries: any[]) {
  try { writeFileSync(DISPATCH_LOG_FILE, JSON.stringify(entries.slice(-500))) } catch {}
}

function dispatchLog(action: string, detail: string, agentId?: string) {
  const entry = { time: new Date().toISOString(), action, detail, agentId: agentId || null }
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed()) {
    win.webContents.send('dispatcher:log', entry)
  }
  // Persist
  const logs = loadDispatchLog()
  logs.push(entry)
  saveDispatchLog(logs)
}

// Notify human: macOS + Telegram + UI
function notifyHuman(title: string, message: string) {
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed()) win.webContents.send('manager:report', { title, message })
  try {
    const escaped = message.replace(/"/g, '\\"').replace(/'/g, "'")
    execSync(`osascript -e 'display notification "${escaped}" with title "Hive: ${title}" sound name "Glass"'`)
  } catch {}
  // v2.15.10: telegram notify path was hard-coded to a personal user's
  // home dir — broke for every other user + leaked username to the
  // public repo. Now opt-in via HIVE_NOTIFY_SCRIPT env var pointing at
  // any executable that reads a JSON payload from stdin. Unset →
  // silently skip (macOS notification above still fires).
  const notifyScript = process.env.HIVE_NOTIFY_SCRIPT
  if (notifyScript) {
    try {
      const payload = JSON.stringify({ last_assistant_message: message, cwd: process.cwd() })
      execSync(`echo '${payload.replace(/'/g, "'\\''")}' | ${notifyScript}`, { timeout: 5000 })
    } catch {}
  }
}

// Lookup helpers — delegate to extracted pure functions for testability
function findTaskGroupForAgent(agentId: string): { taskGroup: any; projectId: string } | null {
  const d = loadData()
  return findTaskGroupForAgentInData(agentId, (d.taskGroups || []) as any[])
}

function findAgentWorktree(agentId: string): string | null {
  const d = loadData()
  return findAgentCwd(agentId, (d.agents || []) as any[], (d.projects || []) as any[])
}

// Status + report webhook server — receives hook calls from Claude Code
// ── Chats left open at the last quit ─────────────────────────────────
// See openChats.ts. The renderer asks once at startup and shows the list.
ipcMain.handle('chat:listUnclosed', async () => {
  const data = loadData()
  const open = readOpenChats(DATA_DIR)
  if (!open.length) return []
  const details = new Map<string, Awaited<ReturnType<typeof unclosedDetail>>>()
  await Promise.all(open.map(async rec => { details.set(rec.agentId, await unclosedDetail(rec)) }))
  return buildUnclosedRows(data, open, listLiveChatAgentIds(), rec => details.get(rec.agentId)!)
})
ipcMain.handle('chat:takeResumeAfterUpdate', () => takeResumeAfterUpdate(DATA_DIR))
// The user has answered the prompt (resumed some, skipped the rest): keep
// only what is running now, so the same list is not offered again.
ipcMain.handle('chat:resolveUnclosed', () => {
  const live = new Set(listLiveChatAgentIds())
  writeOpenChats(DATA_DIR, readOpenChats(DATA_DIR).filter(r => live.has(r.agentId)))
  return { ok: true }
})

// ── Built-in Butler (phone remote control) ───────────────────────────
// See butler.ts. Main owns the switch (~/.hive/butler.json), so a session
// comes back at launch before any window has loaded.
function butlerResourcesDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'butler') : join(__dirname, '..', '..', 'resources', 'butler')
}
const butler = createButler({
  dataDir: DATA_DIR,
  // Dev: resources/butler in the repo. Packaged: extraResources/butler.
  resourcesDir: butlerResourcesDir(),
  claudeTrusts: () => claudeTrustsFolder(
    process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(app.getPath('home'), '.claude.json'),
    phoneDir(DATA_DIR)
  ),
  claudeHome: process.env.CLAUDE_CONFIG_DIR || join(app.getPath('home'), '.claude'),
  recordTrust: () => { recordClaudeTrust(
    process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(app.getPath('home'), '.claude.json'),
    [butlerDir(DATA_DIR), phoneDir(DATA_DIR)]
  ) },
  recordedSessionId: () => bridgeSessionId(process.env.CLAUDE_CONFIG_DIR || join(app.getPath('home'), '.claude'), phoneDir(DATA_DIR)),
  spawn: (args, cwd) => spawnPty('butler', claudeBin(), args, {
    name: 'xterm-color',
    cols: 120, rows: 30,
    cwd,
    env: { ...process.env, LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8' } as Record<string, string>
  }),
  kill: term => killProcessSubtree(term.pid, () => releasePty(term as pty.IPty)),
  killStale: pid => {
    // Only a butler of ours: the pid may have been reused since.
    let cmd = ''
    try { cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf-8', timeout: 3000 }) } catch { return }
    if (cmd.includes('remote-control') && cmd.includes(BUTLER_SESSION_NAME)) {
      killProcessSubtree(pid, () => process.kill(pid, 'SIGTERM'))
    }
  },
  onState: s => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('butler:state', s)
  }
})
// ── Feishu sign-in (feishuAuth.ts) ────────────────────────────────────
// Tokens are encrypted with Electron safeStorage (key in the macOS
// Keychain). Isolated test data dirs may opt into a plain file so e2e runs
// never touch the Keychain.
const feishuTokenFile = join(DATA_DIR, 'feishu-token.bin')
const feishuPlainStore = !!process.env.HIVE_DATA_DIR && process.env.HIVE_FEISHU_PLAIN_STORE === '1'
const feishu = createFeishuAuth({
  relay: relayUrl(process.env.HIVE_FEISHU_RELAY),
  store: {
    load: () => {
      try {
        const raw = readFileSync(feishuTokenFile)
        return JSON.parse(feishuPlainStore ? raw.toString('utf8') : safeStorage.decryptString(raw))
      } catch { return null }
    },
    save: t => {
      const json = JSON.stringify(t)
      writeFileSync(feishuTokenFile, feishuPlainStore ? json : safeStorage.encryptString(json), { mode: 0o600 })
    },
    clear: () => { try { unlinkSync(feishuTokenFile) } catch { /* none */ } }
  },
  // Main-process fetch: the relay refuses requests that carry an Origin.
  post: async (u, body) => {
    const r = await fetch(u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hive-Client': '1' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS)
    })
    return { status: r.status, retryAfter: r.headers.get('retry-after'), body: await r.json().catch(() => ({})) }
  },
  openBrowser: u => { shell.openExternal(u).catch(() => {}) },
  onStatus: s => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('feishu:status', s) }
})
ipcMain.handle('feishu:status', () => feishu.getStatus())
ipcMain.handle('feishu:login', () => feishu.login())
ipcMain.handle('feishu:logout', () => { feishu.logout(); return feishu.getStatus() })

// ── Notifications (notifier.ts / notifyIpc.ts) ────────────────────────
// Plain code, no LLM: events → filter → Mac / away push. A click focuses
// Hive and the renderer opens the right place ('notify:open').
function openFromNotification(target: NotifyTarget) {
  let win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
  if (!win) { createWindow(); win = BrowserWindow.getAllWindows()[0]; if (!win) return }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  const w = win
  const send = () => { if (!w.isDestroyed()) w.webContents.send('notify:open', target) }
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send()
}
const notifications = setupNotifications({
  ipcMain, safeStorage, dataDir: DATA_DIR,
  headless: isHeadlessMode(process.env),
  plainStore: !!process.env.HIVE_DATA_DIR && process.env.HIVE_NOTIFY_PLAIN_STORE === '1',
  makeNotification: o => new Notification({ title: o.title, body: o.body }),
  macSupported: () => Notification.isSupported(),
  idleState: n => (app.isReady() ? powerMonitor.getSystemIdleState(n) : null),
  windowFocused: () => BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && w.isFocused()),
  open: openFromNotification,
  openExternal: u => { shell.openExternal(u).catch(() => {}) }
})
const agentName = (id: string) => ((loadData().agents || []) as any[]).find(a => a.id === id)?.name || 'Agent'
// What each chat waits on (also ./hive pending). Only chats with an agentId.
const agentWatch = createAgentWatch()
let taskTracker: TaskTracker | null = null
chatEventBus.on('event', ({ sessionId, event }: { sessionId: string; event: unknown }) => {
  if (!sessionId.startsWith('chat-')) return
  const w = agentWatch.onEvent(agentIdFromChatId(sessionId), event)
  if (w) void notifications.emit(agentWaitEvent(w, agentName(w.agentId)))
  void Promise.resolve(taskTracker?.onEvent(agentIdFromChatId(sessionId), event)).catch(() => {})
})

// ── Butler approval queue (approvals.ts) ──────────────────────────────
// Everything that leaves Hive on the owner's behalf waits here. Features
// register an executor for their kind (approvals.register) and add items.
const knownApprovals = new Set<string>()
// Butler › Todo (butlerTodos.ts): every write tells the tab.
const todosChanged = () => { taskTracker?.invalidate(); for (const win of BrowserWindow.getAllWindows()) win.webContents.send('todos:changed') }
const todos: TodoStore = (() => {
  const s = createTodoStore(butlerDir(DATA_DIR))
  return {
    ...s,
    add: (i: Parameters<TodoStore['add']>[0]) => { const r = s.add(i); if (r) todosChanged(); return r },
    event: (id: string, e: Parameters<TodoStore['event']>[1]) => { const r = s.event(id, e); if (r) todosChanged(); return r },
    setStatus: (id: string, st: Parameters<TodoStore['setStatus']>[1], who?: Parameters<TodoStore['setStatus']>[2]) => { const r = s.setStatus(id, st, who); if (r) todosChanged(); return r },
    assign: (...a: Parameters<TodoStore['assign']>) => { const r = s.assign(...a); if (r) todosChanged(); return r },
    setWork: (...a: Parameters<TodoStore['setWork']>) => { const r = s.setWork(...a); if (r) todosChanged(); return r }
  }
})()
let pendingIds = new Set<string>()
const approvals = createApprovals({
  dir: butlerDir(DATA_DIR),
  onChange: pending => {
    // A card that left the queue: its todos say what happened.
    const now = new Set(pending.map(a => a.id))
    try { for (const id of pendingIds) if (!now.has(id)) { const a = approvals.get(id); if (a) noteApprovalOutcome(todos, a) } } catch { /* not ready yet */ }
    pendingIds = now
    const linked = withJiraLinks(pending, jiraBrowseBase(butlerDir(DATA_DIR)))
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('approvals:changed', linked)
    for (const a of pending) {
      if (knownApprovals.has(a.id)) continue
      knownApprovals.add(a.id)
      void notifications.emit({ kind: 'butlerApproval', key: `approval:${a.id}`, title: 'Butler needs you', body: a.title, target: { kind: 'approvals' } })
    }
  }
})
for (const a of approvals.pending()) knownApprovals.add(a.id)
// Remote Butler (remote.ts): Tailscale is only looked at while Remote is on.
const remote = createRemote({
  dataDir: DATA_DIR,
  approvals,
  toButler: text => getChatSessionInfo(REMOTE_BUTLER_CHAT)?.live ? sendExternalUserMessage(REMOTE_BUTLER_CHAT, text) : { ok: false, error: 'no_session' },
  notify: (title, body) => void notifications.emit({ kind: 'butlerApproval', key: `remote:${Date.now()}`, title, body, target: { kind: 'approvals' } }),
  onChange: () => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('remote:changed', remote.view()) },
  chatEvent: e => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('remote:chat', e) }
})
if (remote.settings().enabled) void remote.sync()
setInterval(() => { if (remote.settings().enabled) void remote.sync() }, 30_000).unref()
ipcMain.handle('remote:view', () => remote.view())
ipcMain.handle('remote:refresh', async () => { if (remote.settings().enabled) await remote.sync(); return remote.view() })
ipcMain.handle('remote:setEnabled', async (_e, on: unknown) => {
  const r = await remote.setEnabled(on === true)
  return { ...r, message: r.error ? DETECT_ERROR_TEXT[r.error] : '' }
})
ipcMain.handle('remote:setPeer', (_e, id: unknown, peer: unknown) =>
  typeof id === 'string' ? remote.setPeer(id, peer === null ? null : (peer && typeof peer === 'object' ? peer as Partial<AllowedPeer> : {})) : remote.view())
ipcMain.handle('remote:setPort', (_e, port: unknown) => remote.setPort(Number(port)))
ipcMain.handle('remote:openTailscale', async (_e, what: unknown) => {
  if (what === 'download') return shell.openExternal(TAILSCALE_DOWNLOAD)
  await new Promise<void>(r => execFile('open', ['-a', 'Tailscale'], () => r()))
})
pendingIds = new Set(approvals.pending().map(a => a.id))
registerYearReviewIpc({
  ipcMain, dataDir: DATA_DIR, claudeDir: process.env.CLAUDE_CONFIG_DIR || join(app.getPath('home'), '.claude'),
  data: () => { const d = loadData() as Partial<HiveData>; return { projects: d.projects ?? [], agents: d.agents ?? [] } },
  // No allow-list: the letter needs no tool, so every tool is refused.
  runClaude: createClaudeRunner({ bin: claudeBin, cwd: () => butlerDir(DATA_DIR) }),
  broadcast: (ch, v) => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send(ch, v) }
})
registerTodosIpc({ ipcMain, store: () => todos, approvals, changed: todosChanged })
// Jira cards carry an "open in Jira" link. The address comes from the connection or from Jira itself;
// learned once (its own self URL) when neither is known yet.
let jiraBaseAsked = false
async function jiraLinks<T extends { kind: string; payload: Record<string, unknown> }>(items: T[]): Promise<T[]> {
  const folder = butlerDir(DATA_DIR)
  if (!jiraBrowseBase(folder) && !jiraBaseAsked && items.some(i => i.kind.startsWith('jira.'))) {
    jiraBaseAsked = true
    const call = butlerRoutines.jiraCall()
    if (call) await call('jira_get_user_profile', {}).then(r => rememberJiraBase(folder, JSON.parse(r)?.self)).catch(() => {})
  }
  return withJiraLinks(items, jiraBrowseBase(folder))
}
ipcMain.handle('approvals:list', () => jiraLinks(approvals.pending()))
ipcMain.handle('approvals:history', () => jiraLinks(approvals.history()))
ipcMain.handle('approvals:approve', (_e, id: unknown, draft: unknown) =>
  typeof id === 'string' ? approvals.approve(id, typeof draft === 'string' ? draft : undefined) : { ok: false, error: 'bad_id' })
ipcMain.handle('approvals:reject', (_e, id: unknown) => typeof id === 'string' && approvals.reject(id))
// Undo a Dismiss (the toast's Undo): the card goes back to pending.
ipcMain.handle('approvals:reopen', (_e, id: unknown) => typeof id === 'string' && approvals.reopen(id))

// ── Butler features: each phase registers itself at its own marker ────
// [butler:skills]
import { registerButlerSkillsIpc } from './butlerSkillsIpc'
import { cardRoute } from './butlerCards'
import { createDispatcher, runDispatch } from './butlerDispatch'
import { createTaskTracker, type TaskTracker } from './butlerTasks'
import { tailLines } from './fileSlices'
registerButlerSkillsIpc({ ipcMain, previewFeishu: text => previewFeishuAnswer({ text }), butlerDir: () => butlerDir(DATA_DIR), defaultsDir: join(app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', 'resources'), 'butler', 'skills'), reveal: p => shell.showItemInFolder(p) })
// [butler:mail-routines]
const butlerRoutines = setupButlerMailRoutines({
  todos,
  dispatch: runClaude => runDispatch({ folder: butlerDir(DATA_DIR), todos: () => todos, agents: agentsWithLastTask, dispatcher, runClaude }),
  onRoutineRun: rec => {
    if (!rec.ok) void notifications.emit({ kind: 'routineFailed', key: `routine:${rec.id}`, title: `${ROUTINE_NAME[rec.id]} failed`, body: rec.error || '', target: { kind: 'routines' } })
  },
  app, ipcMain, safeStorage, dataDir: DATA_DIR, approvals, claudeBin, feishu,
  openExternal: u => { shell.openExternal(u).catch(() => {}) },
  folder: () => butler.ensureFolder(),
  agents: () => butlerRows(),
  agentCwd: id => findAgentWorktree(id),
  // butlerCalendar is created below; this only runs when a routine does.
  calendar: async date => agendaText(await butlerCalendar.getDayAgenda(new Date(`${date}T12:00:00`))),
  reopen: () => {
    const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
    if (!win) { createWindow(); return }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
})
const butlerRoutineMode = butlerRoutines.mode
// [butler:feishu-agent-calendar]
import { registerButlerFeishuAgentIpc, feishuOwner, registerButlerCalendarIpc, searchChatHistory, previewFeishuAnswer } from './butlerFeishuAgentIpc'
import { jiraBrowseBase, rememberJiraBase, withJiraLinks } from './jiraRest'
import { newSkillUpdates } from './butlerSkills'
import { createTodoStore, type TodoStore } from './butlerTodos'
import { cardTodo, noteApprovalOutcome, registerTodosIpc } from './butlerTodosIpc'
import { discussCard, historyDiscussText } from '../shared/approval-card'
import { viewApproval } from './remoteView/approvalView'
const JIRA_READ_TOOLS = new Set(['jira_search', 'jira_get_issue', 'jira_get_transitions', 'jira_get_user_profile'])
// Approved Jira changes (status fixes from answers, later handle-jira) run through the
// owner's own Jira MCP server; the model never holds these write tools.
registerJiraActions(approvals, () => butlerRoutines.jiraCall())
registerJiraWriteActions(approvals, () => butlerRoutines.jiraCall())
registerButlerFeishuAgentIpc({
  ipcMain, butlerDir: butlerDir(DATA_DIR), feishu, approvals, claudeBin, readProfile, todos,
  // butlerCalendar is created below; this only runs when a message is answered.
  freeBusy: async () => {
    const s = butlerCalendar.getSettings()
    const days = await Promise.all(workingDays(new Date(), 5).map(d => butlerCalendar.getDayAgenda(d)))
    return freeBusyText(days, s.feishu || s.mac)
  },
  slotFree: async (start, end) => {
    const s = butlerCalendar.getSettings()
    if (!s.feishu && !s.mac) return false
    const day = await butlerCalendar.getDayAgenda(new Date(start))
    return !day.errors.feishu && !day.errors.mac && slotIsFree([day], start, end)
  },
  agents: () => butlerRows(),
  tail: agentId => {
    const log = getChatSessionInfo(`chat-${agentId}`)?.logPath || latestChatLogPath(join(DATA_DIR, 'chat-logs'), agentId)
    return log && existsSync(log) ? parseChatTail(readChat(log).lines, 10) : []
  },
  broadcast: (ch, v) => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send(ch, v) }
})
/** Phase 4 (morning plan): butlerCalendar.getDayAgenda(date). */
const butlerCalendar = registerButlerCalendarIpc({
  ipcMain, butlerDir: butlerDir(DATA_DIR), feishu,
  helperCandidates: [join(__dirname, '..', '..', 'scripts', 'hive-calendar'), join(process.resourcesPath, 'scripts', 'hive-calendar')]
})
// [butler:wake]
registerButlerWakeIpc({
  butlerDir: butlerDir(DATA_DIR),
  loadData,
  rows: () => butlerRows(),
  isLive: chatId => !!getChatSessionInfo(chatId)?.live,
  sendMessage: (chatId, text) => sendExternalUserMessage(chatId, text),
  isDictating: () => speechProcess !== null
})

ipcMain.handle('butler:state', () => butler.getState())
ipcMain.handle('butler:setEnabled', (_e, enabled: unknown) => {
  butler.setEnabled(enabled === true)
  return butler.getState()
})
ipcMain.handle('butler:confirmTrust', () => ({ ok: butler.confirmTrust() }))
// Not offered with an isolated HIVE_DATA_DIR (the e2e suites) unless a
// test asks for it; real installs never set that variable.
ipcMain.handle('butler:shouldOffer', () =>
  butler.shouldOffer && (!process.env.HIVE_DATA_DIR || process.env.HIVE_BUTLER_OFFER === '1'))
ipcMain.handle('butler:offerAnswered', () => { butler.offerAnswered(); return { ok: true } })
ipcMain.handle('butler:folder', () => butler.ensureFolder())
ipcMain.handle('butler:setup', () => butler.getSetup())
ipcMain.handle('butler:markSetup', (_e, step: unknown, mark: unknown) => {
  if (typeof step === 'string') butler.markSetup(step, mark === 'done' || mark === 'skipped' ? mark : null)
  return butler.getSetup()
})
ipcMain.handle('butler:hideSetupCard', (_e, hidden: unknown) => { butler.hideSetupCard(hidden === true); return butler.getSetup() })
ipcMain.handle('butler:profile', () => readProfile(butlerDir(DATA_DIR)))
ipcMain.handle('butler:saveProfile', (_e, p: unknown) => writeProfile(butler.ensureFolder(), p))
// Signed-in state of the claude CLI (Remote Control needs a claude.ai account).
ipcMain.handle('claude:auth', async () => {
  try {
    const out = await new Promise<string>((resolve, reject) => {
      execFile(claudeBin(), ['auth', 'status'], { timeout: 15_000, env: process.env }, (err, stdout) => err && !stdout ? reject(err) : resolve(stdout))
    })
    const j = JSON.parse(out)
    return { ok: true, loggedIn: j?.loggedIn === true, authMethod: typeof j?.authMethod === 'string' ? j.authMethod : '' }
  } catch (e) {
    return { ok: false, loggedIn: false, authMethod: '', error: e instanceof Error ? e.message.slice(0, 200) : String(e) }
  }
})
ipcMain.handle('butler:pinned', () => butler.pinned)
ipcMain.handle('butler:setPinned', (_e, v: unknown) => { butler.setPinned(v === true); return butler.pinned })
/** `asks`: mid-turn, but blocked on a question or permission only the owner can answer. */
ipcMain.handle('butler:agents', () => butlerRows().map(r => ({ ...r, asks: r.chatLive && (!!questionWatch.question(`chat-${r.agentId}`) || questionWatch.permissions(`chat-${r.agentId}`).length > 0) })))
// Butler → Sessions: each agent's last task and last reply, re-read only when its log changes.
const lastTurnCache = new Map<string, { key: string; turn: LastTurn; at: number }>()
function lastTurns() {
  const out: Record<string, LastTurn & { at: number; rev: string }> = {}
  for (const r of butlerRows()) {
    const log = getChatSessionInfo(`chat-${r.agentId}`)?.logPath || latestChatLogPath(join(DATA_DIR, 'chat-logs'), r.agentId)
    if (!log) continue
    try {
      const st = statSync(log)
      const key = `${log}:${st.mtimeMs}:${st.size}`
      let hit = lastTurnCache.get(r.agentId)
      if (hit?.key !== key) { const c = readChat(log); hit = { key, turn: lastTurn(c.lines), at: c.at }; lastTurnCache.set(r.agentId, hit) }
      if (hit.turn.task || hit.turn.reply) out[r.agentId] = { ...hit.turn, at: hit.at, rev: chatRev(log, st) }
    } catch { /* log gone or unreadable */ }
  }
  return out
}
ipcMain.handle('butler:lastTurns', () => lastTurns())
const questionWatch = createQuestionWatch()
/** This Mac's name as macOS shows it ("Kim's Mac Studio"), for the remote page's top bar. */
function machineName(): string {
  try { const n = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf-8', timeout: 2000 }).trim(); if (n) return n } catch { /* not macOS */ }
  return osHostname().replace(/\.local$/, '')
}
/** Butler's own chat (chat-butler), first in the remote list. */
function remoteButlerRow() {
  const live = !!getChatSessionInfo(REMOTE_BUTLER_CHAT)?.live
  const q = live ? questionWatch.question(REMOTE_BUTLER_CHAT) : undefined
  const perms = live ? questionWatch.permissions(REMOTE_BUTLER_CHAT).map(({ requestId, tool, hint }) => ({ requestId, tool, hint })) : []
  let task = '', reply = '', updatedAt = 0, rev: string | undefined
  try {
    const log = getChatSessionInfo(REMOTE_BUTLER_CHAT)?.logPath || latestChatLogPath(join(DATA_DIR, 'chat-logs'), 'butler')
    if (log && existsSync(log)) {
      const st = statSync(log)
      updatedAt = st.mtimeMs
      const key = `${log}:${st.size}:${st.mtimeMs}`
      let hit = lastTurnCache.get('butler')
      if (hit?.key !== key) { const c = readChat(log); hit = { key, turn: lastTurn(c.lines), at: c.at }; lastTurnCache.set('butler', hit) }
      rev = chatRev(log, st)
      task = (hit.turn.task ?? '').slice(0, 300); reply = (hit.turn.reply ?? '').slice(0, 300)
    }
  } catch { /* unreadable */ }
  const working = live && getChatSessionInfo(REMOTE_BUTLER_CHAT)?.activity === 'working'
  return {
    agentId: 'butler', agent: 'Butler', project: '', role: 'Butler', updatedAt,
    state: !live ? 'off' as const : q || perms.length ? 'needs' as const : working ? 'working' as const : 'idle' as const,
    permissions: perms, question: q && { requestId: q.requestId, questions: q.questions }, task, reply, ask: '', rev
  }
}
/** A message to Butler as the owner; mounts its chat in the window first when it is off. */
async function deliverToButler(text: string): Promise<{ ok: boolean; error?: string }> {
  const deadline = Date.now() + 60_000
  let asked = 0
  while (!getChatSessionInfo(REMOTE_BUTLER_CHAT)?.live && Date.now() < deadline) {
    const to = BrowserWindow.getAllWindows()[0]?.webContents
    if (to && Date.now() - asked > 5000) { to.send('butler:mountChat'); asked = Date.now() }
    await new Promise(r => setTimeout(r, 500))
  }
  for (let i = 0; i < 20; i++) {
    const r = sendExternalUserMessage(REMOTE_BUTLER_CHAT, text)
    if (r.ok) return { ok: true }
    await new Promise(res => setTimeout(res, 500))
  }
  return { ok: false, error: 'no_session' }
}
/** Answered from the remote page: the card in the Hive window goes too. */
const settleCard = (chatId: string, requestId: string) => {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(`chat:event:${chatId}`, { type: 'control_cancel_request', request_id: requestId })
}
chatEventBus.on('event', ({ sessionId, event }: { sessionId: string; event: unknown }) => questionWatch.onEvent(sessionId, event))
chatEventBus.on('answered', ({ sessionId, requestId }: { sessionId: string; requestId: string }) => questionWatch.closed(sessionId, requestId))
// Remote view (remoteView/): a page for the owner's phone or other Mac, over Tailscale.
const remoteCompacting = new Set<string>()
const ctxOf = (pct: number | undefined) => (pct == null ? {} : { ctx: pct, ctxTier: selectCompactBtnTier(pct) })

/** Every agent with its state, last task and reply, and what it asks: Remote View and the desktop Overview both show this. */
function viewAgents(): ViewAgent[] {
  const turns = lastTurns()
  const waits = new Map(agentWatch.pending(listLiveChatAgentIds()).map(w => [w.agentId, w]))
  return [remoteButlerRow(), ...butlerRows().map(r => {
    const w = waits.get(r.agentId)
    const q = r.chatLive ? questionWatch.question(`chat-${r.agentId}`) : undefined
    const perms = r.chatLive ? questionWatch.permissions(`chat-${r.agentId}`).map(({ requestId, tool, hint }) => ({ requestId, tool, hint })) : []
    return {
      agentId: r.agentId, agent: r.agent, project: r.project, role: r.role, note: r.note.slice(0, NOTE_MAX), updatedAt: r.updatedAt, rev: turns[r.agentId]?.rev,
      state: !r.chatLive ? 'off' as const : w || q || perms.length ? 'needs' as const : r.activity === 'working' ? 'working' as const : 'idle' as const,
      permissions: perms, ...ctxOf(r.chatLive ? getChatContextPct(`chat-${r.agentId}`) : undefined), compacting: remoteCompacting.has(r.agentId) || undefined, handoff: viewHandoff(handoffOf(r.agentId)), question: q && { requestId: q.requestId, questions: q.questions }, task: (turns[r.agentId]?.task ?? '').slice(0, 300), reply: (turns[r.agentId]?.reply ?? '').slice(0, 300), ask: w && w.state !== 'waiting' && !q && !perms.length ? w.text.slice(0, 300) : ''
    }
  })]
}
function answerAgent(agentId: string, requestId: string, input: unknown): { ok: boolean; error?: string } {
  const chatId = `chat-${agentId}`
  const q = getChatSessionInfo(chatId)?.live ? questionWatch.question(chatId) : undefined
  if (!q || q.requestId !== requestId) return { ok: false, error: 'already_answered' }
  const answers = buildAnswers(q, input)
  if (!answers) return { ok: false, error: 'bad_answer' }
  const r = respondPermission(chatId, requestId, 'allow', { questions: q.raw, answers })
  if (!r.ok) return { ok: false, error: 'no_session' }
  settleCard(chatId, requestId)
  return { ok: true }
}
function permitAgent(agentId: string, requestId: string, allow: boolean, from: string): { ok: boolean; error?: string } {
  const chatId = `chat-${agentId}`
  const p = getChatSessionInfo(chatId)?.live ? questionWatch.permission(chatId, requestId) : undefined
  if (!p) return { ok: false, error: 'already_answered' }
  const r = allow ? respondPermission(chatId, requestId, 'allow', p.input) : respondPermission(chatId, requestId, 'deny', undefined, `Denied by user from ${from}`)
  if (!r.ok) return { ok: false, error: 'no_session' }
  settleCard(chatId, requestId)
  return { ok: true }
}
ipcMain.handle('overview:agents', () => viewAgents())
ipcMain.handle('overview:answer', (_e, agentId: unknown, requestId: unknown, answers: unknown) => answerAgent(String(agentId), String(requestId), answers))
ipcMain.handle('overview:permit', (_e, agentId: unknown, requestId: unknown, allow: unknown) => permitAgent(String(agentId), String(requestId), allow === true, 'Overview'))

const remoteView = createRemoteView({
  dataDir: DATA_DIR,
  tailscale: !process.env.HIVE_DATA_DIR,
  machine: machineName(),
  onChange: () => { for (const win of BrowserWindow.getAllWindows()) win.webContents.send('remoteView:changed', remoteView.state()) },
  source: {
    agents: viewAgents,
    approvals: () => withJiraLinks(approvals.pending(), jiraBrowseBase(butlerDir(DATA_DIR))).map(a => viewApproval(a, todos.openByRef('approvalId', a.id).length > 0)),
    approve: async (id, ok, draft) => {
      if (!approvals.pending().some(a => a.id === id)) return { ok: false, error: 'already_answered' }
      return ok ? approvals.approve(id, draft) : approvals.reject(id) ? { ok: true } : { ok: false, error: 'already_answered' }
    },
    discuss: async (id, agentId) => {
      const found = approvals.get(id)
      if (!found) return { ok: false, error: 'not_pending' }
      const [card] = withJiraLinks([found], jiraBrowseBase(butlerDir(DATA_DIR)))
      const text = card.status === 'pending' ? discussCard(card) : historyDiscussText(card)
      const to = agentId ? butlerRows().find(r => r.agentId === agentId) : undefined
      if (agentId && !to) return { ok: false, error: 'no_such_agent' }
      const r = to ? await deliverToAgent(to.agentId, text) : await deliverToButler(text)
      // As in Hive: a waiting card taken to a chat is followed up in Todo.
      if (r.ok && card.status === 'pending') cardTodo(todos, found, to ? `Dispatched to ${to.agent} (${to.project})` : 'Discussed in Chat')
      return r
    },
    answerCard: async (id, text) => {
      const r = await butlerRoutines.answerMail(id, text)
      return r.ok ? { ok: true } : { ok: false, error: r.error }
    },
    cardTodo: id => {
      const a = approvals.get(id)
      return a && cardTodo(todos, a) ? { ok: true } : { ok: false, error: 'not_pending' }
    },
    closed: () => {
      const since = Date.now() - 7 * 86_400_000
      return approvals.history().filter(a => (a.resolvedAt ?? a.createdAt) >= since).slice(0, 50).map(a => ({
        id: a.id, kind: a.kind, title: a.title, subtitle: a.subtitle, status: a.status as 'approved' | 'rejected' | 'failed',
        at: a.resolvedAt ?? a.createdAt, by: a.closed?.by, error: a.error?.slice(0, 200), why: a.closed?.why, draft: a.draft.slice(0, 600)
      }))
    },
    reopen: id => approvals.reopen(id) ? { ok: true } : { ok: false, error: 'already_answered' },
    answer: answerAgent,
    permit: (agentId, requestId, allow) => permitAgent(agentId, requestId, allow, 'Remote View'),
    todos: () => {
      const all = todos.all()
      const pick = (t: (typeof all)[number]) => ({
        id: t.id, title: t.title, status: t.status, priority: t.priority, due: t.due, createdAt: t.createdAt, closedAt: t.closedAt,
        assignee: t.assignee && { agentId: t.assignee.agentId, agent: t.assignee.agent, project: t.assignee.project },
        work: t.work && { state: t.work.state, text: t.work.text.slice(0, 300) }
      })
      const done = all.filter(t => t.status === 'done').sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0)).slice(0, 30)
      return [...all.filter(t => t.status === 'open'), ...done].map(pick)
    },
    addTodo: (title, due) => (todos.add({ title, due, source: 'manual', who: 'owner' }) ? { ok: true } : { ok: false, error: 'bad_request' }),
    setTodo: (id, done) => {
      const t = todos.get(id)
      if (!t) return { ok: false, error: 'not_pending' }
      if (t.status === (done ? 'done' : 'open')) return { ok: true }
      return todos.setStatus(id, done ? 'done' : 'open', 'owner') ? { ok: true } : { ok: false, error: 'not_pending' }
    },
    // Starts the chat when it is off, as a click on it in Hive would.
    update: () => updateNow(),
    // The window owns the agents' data, so it makes the change; ok once it is saved.
    setNote: async (agentId, note) => {
      const now = () => butlerRows().find(r => r.agentId === agentId)
      if (!now()) return { ok: false, error: 'no_such_agent' }
      const to = BrowserWindow.getAllWindows()[0]?.webContents
      if (!to) return { ok: false, error: 'not_saved' }
      to.send('remoteView:setNote', { agentId, note })
      for (let i = 0; i < 25; i++) {
        if (now()?.note === note) return { ok: true }
        await new Promise(r => setTimeout(r, 200))
      }
      return { ok: false, error: 'not_saved' }
    },
    hive: () => ({ version: app.getVersion(), update: knownUpdate(app.getVersion()) }),
    compact: agentId => {
      const row = butlerRows().find(r => r.agentId === agentId)
      if (!row) return { ok: false, error: 'not_found' }
      if (!row.chatLive) return { ok: false, error: 'no_session' }
      if (remoteCompacting.has(agentId)) return { ok: true }
      if (row.activity === 'working') return { ok: false, error: 'busy' }
      remoteCompacting.add(agentId)
      void compactSession(`chat-${agentId}`).catch(() => {}).finally(() => remoteCompacting.delete(agentId))
      return { ok: true }
    },
    handoff: async (agentId, picks, rope) => {
      if (!butlerRows().some(r => r.agentId === agentId)) return { ok: false, error: 'no_such_agent' }
      const goals = buildHandoffGoals(picks), limit = ROPE_PRESETS.find(p => p.key === rope)
      if (!goals.length || !limit) return { ok: false, error: 'no_goal' }
      const chatId = `chat-${agentId}`
      if (getActiveHandoffChatIds().includes(chatId)) return { ok: false, error: 'handoff_active' }
      const win = BrowserWindow.getAllWindows()[0]
      if (!win || !await wakeAgent(agentId)) return { ok: false, error: 'no_session' }
      const breakers = { maxTurns: limit.turns, maxCostUsd: limit.cost, maxWallTimeMs: limit.wallH * 3_600_000, stopOnAskUserQuestion: true }
      return startHandoff({ chatId, goals, breakers }, win).ok ? { ok: true } : { ok: false, error: 'no_session' }
    },
    stopHandoff: agentId => {
      const run = listRunningHandoffs().find(h => h.agentId === agentId)
      return run && stopHandoff(run.runId) ? { ok: true } : { ok: false, error: 'handoff_over' }
    },
    send: (agentId, text) => (agentId === 'butler' ? deliverToButler(text) : deliverToAgent(agentId, text)),
    chat: (agentId, lite) => {
      const row = agentId === 'butler' ? { agent: 'Butler' } : butlerRows().find(r => r.agentId === agentId)
      if (!row) return null
      const log = getChatSessionInfo(`chat-${agentId}`)?.logPath || latestChatLogPath(join(DATA_DIR, 'chat-logs'), agentId)
      if (!log || !existsSync(log)) return { agent: row.agent, version: 'none', items: [] }
      const st = statSync(log)
      const items = parseChatTail(readChat(log).lines, 120, 20000)
      return { agent: row.agent, version: chatRev(log, st), items: lite ? liteItems(items) : items }
    }
  }
})
app.whenReady().then(() => { remoteView.start(); setInterval(() => remoteView.retry(), 60_000).unref() })
ipcMain.handle('remoteView:state', () => remoteView.state())
ipcMain.handle('remoteView:setEnabled', (_e, on: unknown) => remoteView.setEnabled(on === true))
ipcMain.handle('remoteView:setReplies', (_e, on: unknown) => remoteView.setReplies(on === true))
ipcMain.handle('remoteView:newCode', () => remoteView.newCode())
ipcMain.handle('remoteView:revoke', (_e, id: unknown) => remoteView.revoke(String(id)))
ipcMain.handle('remoteView:rename', (_e, id: unknown, name: unknown) => remoteView.rename(String(id), String(name ?? '')))
// Discuss with an agent instead of Butler: start its chat when it is off (as a click on it would),
// then the context goes in as the owner's own message.
/** Agents with what each one last worked on (dispatch picks by it). */
function agentsWithLastTask() {
  return butlerRows().map(r => {
    const log = getChatSessionInfo(`chat-${r.agentId}`)?.logPath || latestChatLogPath(join(DATA_DIR, 'chat-logs'), r.agentId)
    let lastTask = ''
    try { if (log && existsSync(log)) lastTask = lastUserText(readChat(log).lines, 200) } catch { /* unreadable */ }
    return { ...r, lastTask }
  })
}
/** Resumes an agent's chat when it is off (as a click on it would); true once it is live. */
async function wakeAgent(agentId: string, sender?: Electron.WebContents): Promise<boolean> {
  const chatId = `chat-${agentId}`
  const deadline = Date.now() + 60_000
  let asked = 0
  while (!getChatSessionInfo(chatId)?.live && Date.now() < deadline) {
    const to = sender ?? BrowserWindow.getAllWindows()[0]?.webContents
    if (to && Date.now() - asked > 5000) { to.send('butler:startAgent', { agentId, mode: 'resume' }); asked = Date.now() }
    await new Promise(r => setTimeout(r, 500))
  }
  return !!getChatSessionInfo(chatId)?.live
}
/** Put text into an agent's chat as the owner's message, resuming the chat first when it is off. */
async function deliverToAgent(agentId: string, text: string, sender?: Electron.WebContents): Promise<{ ok: boolean; error?: string }> {
  if (!text.trim()) return { ok: false, error: 'bad_input' }
  const row = butlerRows().find(r => r.agentId === agentId)
  if (!row) return { ok: false, error: 'no_such_agent' }
  const chatId = `chat-${agentId}`
  await wakeAgent(agentId, sender)
  for (let i = 0; i < 20; i++) {
    const r = sendExternalUserMessage(chatId, text)
    if (r.ok) return { ok: true }
    await new Promise(res => setTimeout(res, 500))
  }
  return { ok: false, error: 'no_session' }
}
ipcMain.handle('chat:discussWith', async (e, agentId: unknown, text: unknown) =>
  typeof agentId === 'string' && typeof text === 'string' ? deliverToAgent(agentId, text, e.sender) : { ok: false, error: 'bad_input' })
// Butler dispatch: work goes to the agent that fits (see butlerDispatch.ts for the rule).
const dispatcher = createDispatcher({
  rows: () => butlerRows(), deliver: (id, text) => deliverToAgent(id, text), approvals, todos: () => todos,
  notify: (title, body) => { try { new Notification({ title, body }).show() } catch { /* none */ } }
})
// Work given to an agent reports back by itself (butlerTasks.ts).
taskTracker = createTaskTracker({
  todos: () => todos, deliver: (id, text) => deliverToAgent(id, text), approvals,
  notify: (kind, title, body, agentId) => void notifications.emit({ kind: kind === 'check' ? 'butlerApproval' : 'taskStuck', key: `task-${kind}:${agentId}:${title}`, title, body, target: { kind: 'agent', agentId } }),
  busy: id => butlerRows().find(r => r.agentId === id)?.activity === 'working'
})
setInterval(() => { try { taskTracker?.sweep() } catch { /* best-effort */ } }, 10 * 60_000).unref()
ipcMain.handle('todos:sendBack', async (_e, id: unknown, note: unknown) =>
  typeof id === 'string' && typeof note === 'string' ? taskTracker!.sendBack(id, note) : { ok: false, error: 'bad_input' })
ipcMain.handle('butler:retry', () => { butler.retry(); return butler.getState() })

async function unclosedDetail(rec: { agentId: string; cwd: string; since: number }) {
  let lastTask = ''
  try {
    const log = latestChatLogPath(join(DATA_DIR, 'chat-logs'), rec.agentId)
    if (log) lastTask = lastUserText(readChat(log).lines)
  } catch { /* log unreadable: show the row without a task */ }
  let prev: Awaited<ReturnType<typeof getPrevSessionInfo>> | null = null
  try { prev = rec.cwd ? await prevSessionInfo(rec.cwd, `chat-${rec.agentId}`) : null } catch { /* no session on disk */ }
  return {
    lastTask,
    lastActiveMs: prev?.lastActiveMs || rec.since,
    contextSize: prev?.contextSize || '',
    peakInputTokens: prev?.peakInputTokens || 0,
    hasSession: !!prev?.sid
  }
}

// ── Butler API ───────────────────────────────────────────────────────
// Lets a controller on THIS machine (hive-butler) list agents, read a
// chat's tail, type into a chat and start one. See butlerApi.ts for the
// pure parts and the auth rationale.
const BUTLER_TOKEN_FILE = join(DATA_DIR, 'api-token')
const BUTLER_TAIL_BYTES = 2 * 1024 * 1024
const BUTLER_START_TIMEOUT_MS = 180_000

function butlerToken(): string {
  ensureDataDir()
  if (existsSync(BUTLER_TOKEN_FILE)) {
    const t = readFileSync(BUTLER_TOKEN_FILE, 'utf-8').trim()
    if (t) return t
  }
  const t = randomBytes(24).toString('hex')
  writeFileSync(BUTLER_TOKEN_FILE, t + '\n', { mode: 0o600 })
  return t
}

/** Newest chat-log write per agent: ~/.hive/chat-logs/chat-<agentId>-<ts>.jsonl. */
function chatLogUpdated(): Map<string, number> {
  const out = new Map<string, number>()
  const dir = join(DATA_DIR, 'chat-logs')
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return out }
  for (const n of names) {
    const m = /^chat-(.+)-\d+\.jsonl$/.exec(n)
    if (!m) continue
    try { const t = statSync(join(dir, n)).mtimeMs; if (t > (out.get(m[1]) ?? 0)) out.set(m[1], t) } catch { /* gone */ }
  }
  return out
}

function butlerRows() {
  const updated = chatLogUpdated()
  return listAgents(loadData(), listLiveChatAgentIds(), id => getChatSessionInfo(`chat-${id}`)?.activity, id => updated.get(id) ?? 0)
}

/** Last ~2MB of a log, dropping the (probably cut) first line. */
// Reads only the last 2MB from disk (not the whole 100MB+ log), dropping the cut first line.
function readLogTailLines(path: string): string[] {
  return tailLines(path, BUTLER_TAIL_BYTES)
}
/** An agent's chat, with what came before when it was resumed. */
let chatReader: ReturnType<typeof createChatReader> | undefined
function readChat(log: string): { lines: string[]; at: number } {
  return (chatReader ??= createChatReader(readLogTailLines, BUTLER_TAIL_BYTES))(log)
}

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', chunk => { body += chunk; if (body.length > 1_000_000) reject(new Error('body_too_large')) })
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}) } catch { reject(new Error('bad_json')) } })
    req.on('error', reject)
  })
}

async function handleButlerRequest(req: IncomingMessage, res: ServerResponse) {
  const reply = (status: number, payload: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(payload))
  }
  try {
    const auth = checkButlerAuth(req.headers, butlerToken())
    if (!auth.ok) return reply(auth.status, { ok: false, error: auth.error })

    const url = new URL(req.url || '/', `http://127.0.0.1:${HIVE_PORT}`)
    const rows = butlerRows()

    if (req.method === 'GET' && url.pathname === '/agents') {
      if (url.searchParams.get('detail') !== '1') return reply(200, { ok: true, agents: rows })
      return reply(200, { ok: true, agents: agentsWithLastTask() })
    }

    // ./hive pending: what waits for the owner (a phone gets no pushes).
    if (req.method === 'GET' && url.pathname === '/pending') {
      const d = new Date()
      return reply(200, buildPending({
        waits: agentWatch.pending(listLiveChatAgentIds()),
        rows,
        approvals: approvals.pending(),
        lastRuns: butlerRoutines.runner.lastRuns(),
        routineName: id => (isRoutineId(id) ? ROUTINE_NAME[id] : id),
        dayStart: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      }))
    }

    // ./hive todo …: Butler › Todo from the chat or the phone. A todo is named by its id or a unique id prefix.
    if (url.pathname.startsWith('/todos')) {
      const pick = (ref: unknown) => {
        const r = typeof ref === 'string' ? ref.trim() : ''
        const hits = r.length >= 4 ? todos.all().filter(t => t.id === r || t.id.startsWith(r)) : []
        return hits.length === 1 ? hits[0] : null
      }
      if (req.method === 'GET' && url.pathname === '/todos') {
        const all = url.searchParams.get('all') === '1'
        return reply(200, { ok: true, todos: todos.all().filter(t => all || t.status === 'open').map(t => ({ id: t.id, title: t.title, status: t.status, due: t.due ?? '', priority: t.priority, source: t.source, createdAt: t.createdAt, steps: t.events.length })) })
      }
      const body = req.method === 'POST' ? await readJsonBody(req).catch(() => null) : null
      if (url.pathname === '/todos/add') {
        const t = todos.add({ title: String(body?.title ?? ''), due: body?.due, priority: Number(body?.priority) as any, source: 'chat', who: 'owner', refs: typeof body?.ref === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(body.ref) ? { jiraKey: body.ref } : {}, note: body?.note })
        return t ? reply(200, { ok: true, todo: { id: t.id, title: t.title, due: t.due ?? '', priority: t.priority } }) : reply(400, { ok: false, error: 'empty_title' })
      }
      const t = pick(body?.id)
      if (!t) return reply(404, { ok: false, error: 'no_such_todo' })
      if (url.pathname === '/todos/status' && ['open', 'done', 'dropped'].includes(body?.status)) { todos.setStatus(t.id, body.status, 'owner'); return reply(200, { ok: true, id: t.id }) }
      if (url.pathname === '/todos/priority') return todos.setPriority(t.id, Number(body?.priority) as any, 'owner') || t.priority === Number(body?.priority) ? reply(200, { ok: true, id: t.id }) : reply(400, { ok: false, error: 'bad_priority' })
      if (url.pathname === '/todos/note' && typeof body?.text === 'string' && body.text.trim()) { todos.event(t.id, { who: 'owner', kind: 'note', text: body.text }); return reply(200, { ok: true, id: t.id }) }
      return reply(400, { ok: false, error: 'bad_request' })
    }

    // ./hive calendar [date] [--days N]: the owner's day as Hive reads it (Feishu and/or Mac Calendar, as set up). Read only.
    if (req.method === 'GET' && url.pathname === '/calendar') {
      const raw = url.searchParams.get('date') || ''
      const base = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00`) : new Date()
      const n = Math.max(1, Math.min(14, Number(url.searchParams.get('days')) || 1))
      const dates = Array.from({ length: n }, (_, i) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + i, 12))
      const days = await Promise.all(dates.map(d => butlerCalendar.getDayAgenda(d)))
      return reply(200, { ok: true, settings: butlerCalendar.getSettings(), days })
    }

    // ./hive tasks / task accept|back: what each agent was given and where it is (butlerTasks.ts).
    // ./hive remote peers / send: Butler ↔ another person's Butler over Tailscale.
    if (url.pathname === '/remote/peers' || url.pathname === '/remote/send') {
      if (req.headers['x-hive-run']) return reply(403, { ok: false, error: 'not_in_a_run' })
      if (!remote.settings().enabled) return reply(409, { ok: false, error: 'remote_off', message: SEND_ERROR_TEXT.remote_off })
      if (req.method === 'GET' && url.pathname === '/remote/peers') return reply(200, { ok: true, peers: await remote.peers() })
      if (req.method === 'POST' && url.pathname === '/remote/send') {
        const body = await readJsonBody(req)
        const r = await remote.send(String(body?.peer ?? ''), String(body?.text ?? ''))
        return reply(r.ok ? 200 : 409, r.ok ? r : { ...r, message: SEND_ERROR_TEXT[(r as { error: keyof typeof SEND_ERROR_TEXT }).error] })
      }
      return reply(400, { ok: false, error: 'bad_request' })
    }
    if (req.method === 'GET' && url.pathname === '/tasks') return reply(200, { ok: true, tasks: taskTracker!.list() })
    if (req.method === 'POST' && (url.pathname === '/tasks/accept' || url.pathname === '/tasks/back')) {
      const b = await readJsonBody(req).catch(() => null)
      const ref = typeof b?.id === 'string' ? b.id.replace(/^#/, '').trim() : ''
      const hits = ref.length >= 4 ? taskTracker!.list().filter(t => t.id.startsWith(ref)) : []
      if (hits.length !== 1) return reply(404, { ok: false, error: 'no_such_task' })
      if (url.pathname === '/tasks/accept') return hits[0].status !== 'open' ? reply(400, { ok: false, error: 'already_closed' }) : reply(200, { ok: todos.setStatus(hits[0].id, 'done', 'owner') })
      const r = await taskTracker!.sendBack(hits[0].id, String(b?.note ?? ''))
      return reply(r.ok ? 200 : 400, r)
    }

    // ./hive assign: give work to an agent — always an Assign card; the owner presses Assign.
    if (req.method === 'POST' && url.pathname === '/dispatch/assign') {
      const b = await readJsonBody(req).catch(() => null)
      const r = await dispatcher.assign({ task: String(b?.task ?? ''), agent: String(b?.agent ?? ''), project: typeof b?.project === 'string' ? b.project : undefined,
        why: String(b?.why ?? ''), confident: b?.confident === true, todoId: typeof b?.todoId === 'string' ? (todos.all().find(t => t.id === b.todoId || t.id.startsWith(b.todoId))?.id ?? b.todoId) : undefined,
        alternatives: Array.isArray(b?.alternatives) ? b.alternatives.map(String) : [] })
      if (r.ok) todosChanged()
      return reply(r.ok ? 200 : r.error === 'send_failed' ? 502 : 400, r)
    }
    if (req.method === 'POST' && url.pathname === '/dispatch/nofit') {
      const b = await readJsonBody(req).catch(() => null)
      const t = todos.all().find(x => typeof b?.todoId === 'string' && (x.id === b.todoId || x.id.startsWith(b.todoId)))
      if (!t) return reply(404, { ok: false, error: 'no_such_todo' })
      dispatcher.noFit(t.id, String(b?.why ?? ''))
      todosChanged()
      return reply(200, { ok: true })
    }

    // ./hive cards / card …: read and tidy Approve cards; never approve or send.
    if (url.pathname === '/cards' || url.pathname.startsWith('/cards/')) {
      const body = req.method === 'POST' ? await readJsonBody(req).catch(() => null) : null
      const base = jiraBrowseBase(butlerDir(DATA_DIR))
      const linked = { ...approvals, pending: () => withJiraLinks(approvals.pending(), base), history: () => withJiraLinks(approvals.history(), base) }
      const r = cardRoute(linked, req.method || 'GET', url.pathname, url.searchParams, body)
      return reply(r.status, r.body)
    }

    // ./hive jira …: read Jira the way Butler is connected (MCP or REST). Reads only.
    if (req.method === 'POST' && url.pathname === '/jira/read') {
      const body = await readJsonBody(req).catch(() => null)
      const tool = String(body?.tool ?? '')
      if (!JIRA_READ_TOOLS.has(tool)) return reply(400, { ok: false, error: 'not_a_read_tool' })
      const call = butlerRoutines.jiraCall()
      if (!call) return reply(409, { ok: false, error: 'Jira not connected (Settings › Jira › Connection)' })
      try { return reply(200, { ok: true, result: await call(tool, body?.args && typeof body.args === 'object' ? body.args : {}) }) }
      catch (e) { return reply(502, { ok: false, error: e instanceof Error ? e.message : String(e) }) }
    }

    // ./hive run jira: one routine now, as if its time had come; the Jira run's result comes back.
    if (req.method === 'POST' && url.pathname === '/routines/run') {
      const body = await readJsonBody(req).catch(() => null)
      const id = body?.id === 'jira' ? 'jira-check' : body?.id
      if (!isRoutineId(id)) return reply(400, { ok: false, error: 'bad_routine' })
      const run = await butlerRoutines.runner.run(id)
      const day = readJournalDay(journalDir(butlerDir(DATA_DIR)), localDate(Date.now()))
      const text = id === 'jira-check' ? day.jira : id === 'morning-plan' ? day.plan.filter(i => !i.ignored).map(i => `- [${i.done ? 'x' : ' '}] ${i.text}`).join('\n') : id === 'evening-report' ? day.summary : ''
      return reply(200, { ok: run.ok, run, name: ROUTINE_NAME[id], text })
    }

    // What the signed-in user's Feishu token can do (feishuProbe.ts):
    // counts and kinds only, never message text.
    if (req.method === 'GET' && url.pathname === '/feishu/probe') {
      const tok = await feishu.accessToken()
      if (!tok.ok) return reply(409, { ok: false, error: tok.error })
      const st = feishu.getStatus()
      const report = await probeFeishu(tok.token, st.state === 'signed_in' ? st.scope : '', async (u, token) => {
        const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) })
        return { status: r.status, body: await r.json().catch(() => ({})) }
      })
      return reply(200, { ok: true, report })
    }

    // ./hive chat-search: a Butler run answering someone carries its run token
    // and sees only chats that person is in; the owner's own session sees all.
    if (req.method === 'GET' && url.pathname === '/feishu/chat-search') {
      const q = (url.searchParams.get('q') || '').slice(0, 200)
      const run = typeof req.headers['x-hive-run'] === 'string' ? req.headers['x-hive-run'] : null
      return reply(200, { ok: true, ...(await searchChatHistory(q, run)) })
    }

    // ./hive feishu-try: answer-for-me's whole decision for a made-up message. Nothing is
    // sent or recorded; only the owner's own session may call it (no run token).
    if (req.method === 'POST' && url.pathname === '/feishu/try') {
      if (req.headers['x-hive-run']) return reply(403, { ok: false, error: 'not_in_a_run' })
      const body = await readJsonBody(req)
      if (typeof body.text !== 'string' || !body.text.trim()) return reply(400, { ok: false, error: 'empty_text' })
      return reply(200, await previewFeishuAnswer({ text: body.text, senderId: body.senderId, chatId: body.chatId, chatName: body.chatName, p2p: body.p2p }))
    }

    // ./hive feishu chats / messages / send: Feishu through Prime, the default Feishu channel.
    // The owner's own session only — never a run answering someone.
    if (['/feishu/chats', '/feishu/messages', '/feishu/send', '/feishu/edit', '/feishu/recall', '/feishu/people', '/feishu/doc'].includes(url.pathname)) {
      if (req.headers['x-hive-run']) return reply(403, { ok: false, error: 'not_in_a_run' })
      const o = feishuOwner()
      if (!o) return reply(503, { ok: false, error: 'not_ready' })
      if (req.method === 'GET' && url.pathname === '/feishu/chats') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 100)
        if (!q) return reply(400, { ok: false, error: 'empty_query' })
        const r = await o.ownerChats(q)
        return reply(r.ok ? 200 : 409, r)
      }
      if (req.method === 'GET' && url.pathname === '/feishu/messages') {
        const chat = url.searchParams.get('chat') || ''
        if (!/^oc_[\w-]+$/.test(chat)) return reply(400, { ok: false, error: 'bad_chat' })
        const r = await o.ownerMessages(chat, parseInt(url.searchParams.get('n') || '20', 10) || 20)
        return reply(r.ok ? 200 : 409, r)
      }
      if (req.method === 'POST' && url.pathname === '/feishu/send') {
        const body = await readJsonBody(req)
        const chat = typeof body.chat === 'string' && /^oc_[\w-]+$/.test(body.chat) ? body.chat : undefined
        const to = typeof body.to === 'string' && /^ou_[\w-]+$/.test(body.to) ? body.to : undefined
        if (!chat && !to) return reply(400, { ok: false, error: 'bad_chat' })
        if (typeof body.text !== 'string' || !body.text.trim()) return reply(400, { ok: false, error: 'empty_text' })
        if (body.replyTo !== undefined && (typeof body.replyTo !== 'string' || !/^om_[\w-]+$/.test(body.replyTo))) return reply(400, { ok: false, error: 'bad_reply_to' })
        const r = await o.ownerSend({ chatId: chat, openId: chat ? undefined : to, name: typeof body.name === 'string' ? body.name.slice(0, 100) : undefined, text: body.text.slice(0, 4000), replyTo: body.replyTo })
        return reply(r.ok ? 200 : 409, r)
      }
      if (req.method === 'POST' && (url.pathname === '/feishu/edit' || url.pathname === '/feishu/recall')) {
        const body = await readJsonBody(req)
        if (typeof body.id !== 'string' || !/^om_[\w-]+$/.test(body.id)) return reply(400, { ok: false, error: 'bad_message' })
        if (url.pathname === '/feishu/recall') { const r = await o.recall(body.id); return reply(r.ok ? 200 : 409, r) }
        if (typeof body.text !== 'string' || !body.text.trim()) return reply(400, { ok: false, error: 'empty_text' })
        const r = await o.ownerEdit(body.id, body.text.slice(0, 4000))
        return reply(r.ok ? 200 : 409, r)
      }
      if (req.method === 'GET' && url.pathname === '/feishu/people') {
        const q = (url.searchParams.get('q') || '').trim().slice(0, 100)
        if (!q) return reply(400, { ok: false, error: 'empty_query' })
        const r = await o.ownerPeople(q)
        return reply(r.ok ? 200 : 409, r)
      }
      if (req.method === 'GET' && url.pathname === '/feishu/doc') {
        const r = await o.ownerDoc((url.searchParams.get('url') || '').slice(0, 500))
        return reply(r.ok ? 200 : 409, r)
      }
    }

    if (req.method === 'GET' && url.pathname === '/chat/tail') {
      const found = resolveAgent(rows, {
        agentId: url.searchParams.get('agentId') || undefined,
        project: url.searchParams.get('project') || undefined,
        agent: url.searchParams.get('agent') || undefined
      })
      if (!found.ok) return reply(404, found)
      const n = Math.min(50, Math.max(1, parseInt(url.searchParams.get('n') || '10', 10) || 10))
      const logPath = getChatSessionInfo(`chat-${found.row.agentId}`)?.logPath
        || latestChatLogPath(join(DATA_DIR, 'chat-logs'), found.row.agentId)
      const items = logPath && existsSync(logPath) ? parseChatTail(readChat(logPath).lines, n) : []
      return reply(200, { ok: true, agent: found.row, items })
    }

    // ./hive dismiss: an agent stuck on a question / permission card for the owner
    // stops waiting (same as Esc), so the next ./hive send reaches it. Hive does not
    // check that it is waiting (a pending question still counts as mid-turn); the
    // caller looks first with ./hive tail.
    if (req.method === 'POST' && url.pathname === '/chat/dismiss') {
      const body = await readJsonBody(req)
      const found = resolveAgent(rows, { agentId: body.agentId, project: body.project, agent: body.agent })
      if (!found.ok) return reply(404, found)
      if (!found.row.chatLive) return reply(409, { ok: false, error: 'no_session', agent: found.row })
      const r = interruptSession(`chat-${found.row.agentId}`)
      return reply(r.ok ? 200 : 409, { ...r, agent: found.row })
    }

    // ./hive update: install the newest release with no one at the Mac. Answers once it is
    // staged; Hive then quits, swaps itself and reopens with the open chats resumed.
    if (req.method === 'POST' && url.pathname === '/update') {
      const r = await updateNow()
      return reply(r.ok ? 200 : 409, r)
    }

    // ./hive stop: close an agent's chat, as Close Session in the window does. One that is
    // mid-turn is left alone unless --force (closing would cut its work off).
    if (req.method === 'POST' && url.pathname === '/chat/stop') {
      const body = await readJsonBody(req)
      const found = resolveAgent(rows, { agentId: body.agentId, project: body.project, agent: body.agent })
      if (!found.ok) return reply(404, found)
      if (!found.row.chatLive) return reply(200, { ok: true, alreadyStopped: true, agent: found.row })
      if (found.row.activity === 'working' && body.force !== true) return reply(409, { ok: false, error: 'busy', agent: found.row })
      stopChat(`chat-${found.row.agentId}`)
      return reply(200, { ok: true, agent: found.row })
    }

    if (req.method === 'POST' && (url.pathname === '/chat/send' || url.pathname === '/chat/start')) {
      const body = await readJsonBody(req)
      const found = resolveAgent(rows, { agentId: body.agentId, project: body.project, agent: body.agent })
      if (!found.ok) return reply(404, found)
      const chatId = `chat-${found.row.agentId}`

      if (url.pathname === '/chat/send') {
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (!text) return reply(400, { ok: false, error: 'empty_text' })
        // Never auto-start: a chat that is not running is the caller's
        // decision (POST /chat/start), not a side effect of sending.
        if (!found.row.chatLive) return reply(409, { ok: false, error: 'no_session', agent: found.row })
        const sent = sendExternalUserMessage(chatId, text)
        return reply(sent.ok ? 200 : 409, { ...sent, agent: found.row, queuedBehindRunningTurn: sent.ok && found.row.activity === 'working' })
      }

      const mode = parseStartMode(body.mode)
      if (!mode) return reply(400, { ok: false, error: 'bad_mode' })
      if (found.row.chatLive) return reply(200, { ok: true, alreadyRunning: true, agent: found.row })
      // The renderer owns chat startup (cwd, agent definition, resume vs
      // compact choice), so ask it to do exactly what a click would do. On
      // macOS the window may have been closed with Hive still running (the
      // usual "left the desk" case): reopen it first.
      let win = BrowserWindow.getAllWindows()[0]
      if (!win || win.isDestroyed()) {
        createWindow()
        win = BrowserWindow.getAllWindows()[0]
        if (!win) return reply(503, { ok: false, error: 'no_window' })
        await new Promise<void>(r => { if (!win!.webContents.isLoading()) r(); else win!.webContents.once('did-finish-load', () => r()) })
      }
      const deadline = Date.now() + BUTLER_START_TIMEOUT_MS
      let lastAsk = 0
      while (Date.now() < deadline) {
        if (getChatSessionInfo(chatId)?.live) return reply(200, { ok: true, started: true, agent: { ...found.row, chatLive: true, activity: 'waiting' } })
        // A just-opened window may not have its agents loaded yet: ask again
        // until the chat is up (a duplicate ask for a starting chat is a no-op).
        if (Date.now() - lastAsk > 5000 && !win.isDestroyed()) { win.webContents.send('butler:startAgent', { agentId: found.row.agentId, mode }); lastAsk = Date.now() }
        await new Promise(r => setTimeout(r, 500))
      }
      return reply(504, { ok: false, error: 'start_timeout', agent: found.row })
    }

    return reply(405, { ok: false, error: 'method_not_allowed' })
  } catch (e) {
    reply(400, { ok: false, error: e instanceof Error ? e.message : String(e) })
  }
}

const statusServer = createServer((req, res) => {
  if (req.url && isButlerRoute(req.url)) {
    void handleButlerRequest(req, res)
    return
  }
  if (req.method === 'GET' && req.url?.startsWith('/task-status')) {
    // GET /task-status?projectId=xxx
    const url = new URL(req.url, `http://127.0.0.1:${HIVE_PORT}`)
    const projectId = url.searchParams.get('projectId') || ''
    const homeDir = DATA_DIR
    const tasks = listTasks(homeDir, projectId)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(tasks))
    return
  }
  if (req.method !== 'POST') {
    res.writeHead(404)
    res.end()
    return
  }

  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    try {
      const data = JSON.parse(body)
      const win = BrowserWindow.getAllWindows()[0]
      const now = new Date().toISOString()

      if (req.url === '/status') {
        const prev = lastAgentStatus.get(data.agentId)
        if (prev !== data.status) {
          lastAgentStatus.set(data.agentId, data.status)
          appendLog(data.agentId, { time: now, type: 'status', message: data.status })
        }
        if (win && !win.isDestroyed()) win.webContents.send('agent:status', data)
      } else if (req.url === '/report') {
        if (data.type === 'task_start') {
          appendLog(data.agentId, { time: now, type: 'task_start', message: data.title || 'Task started' })
        } else if (data.type === 'task_done') {
          appendLog(data.agentId, { time: now, type: 'task_done', message: data.summary || 'Task completed' })
        } else if (data.type === 'notification') {
          appendLog(data.agentId, { time: now, type: 'notification', message: data.message || '' })
          // TODO: Future notification integrations
          // - macOS notification (osascript)
          // - Slack webhook
          // - Telegram bot
          // - WhatsApp Business API
        } else {
          appendLog(data.agentId, { time: now, type: 'report', message: JSON.stringify(data.items || data) })
        }
        if (win && !win.isDestroyed()) win.webContents.send('agent:report', data)
      } else if (req.url === '/task-create') {
        const homeDir = DATA_DIR
        const ctx = data.agentId ? findTaskGroupForAgent(data.agentId) : null
        const projectId = ctx?.projectId || data.projectId || ''
        // Auto-inject PR instruction if task group has targetBranch
        let note = data.note || null
        if (ctx?.taskGroup) {
          const tgData = loadData()
          const tg = ((tgData.taskGroups || []) as any[]).find(t => t.id === ctx.taskGroup.id)
          const targetBranch = tg?.targetBranch
          if (targetBranch) {
            const prInstruction = `\n\n[AUTO] 完成后: git push && gh pr create --base ${targetBranch}`
            note = note ? note + prInstruction : prInstruction.trim()
          }
        }
        const task = createTask(homeDir, projectId, {
          title: data.title, status: 'pending', owner: null,
          batch: data.batch || 1, depends: data.depends || [],
          scope: data.scope || '.', acceptance: data.acceptance || '',
          verify: data.verify || [], attempt: 0, blocked_reason: null, abandoned_reason: null, note,
          estimatedMinutes: data.estimatedMinutes || null, assignedAt: null
        })
        dispatchLog('task-create', `${task.id}: "${data.title}" in ${projectId}`, data.agentId)
        broadcastTasks(projectId)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ id: task.id }))
        return
      } else if (req.url === '/task-assign') {
        const homeDir = DATA_DIR
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = data.projectId || ctx?.projectId || ''
        // One task at a time per worker — queue if busy
        const allTasks = listTasks(homeDir, projectId)
        const workerBusy = allTasks.find(t => t.owner === data.agentId && (t.status === 'assigned' || t.status === 'in_progress'))
        if (workerBusy) {
          dispatchLog('task-assign', `⛔ REJECTED ${data.taskId} — busy with ${workerBusy.id}`, data.agentId)
          res.writeHead(409, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: `Worker busy with ${workerBusy.id}`, code: 'WORKER_BUSY', busyTask: workerBusy.id }))
          return
        } else {
          const task = updateTask(homeDir, projectId, data.taskId, { status: 'assigned', owner: data.agentId, assignedAt: new Date().toISOString() })
          if (task) {
            const sent = sendToAgent(data.agentId, 'TASK', task)
            dispatchLog('task-assign', `${task.id} → ${data.agentId} (PTY: ${sent})`, data.agentId)
            appendLog(data.agentId, { time: new Date().toISOString(), type: 'task_start', message: `${task.title} (PTY: ${sent})` })
            broadcastTasks(projectId)
          } else {
            dispatchLog('task-assign', `❌ FAILED: taskId="${data.taskId}" not found in ${projectId}`)
          }
        }
      } else if (req.url === '/task-done') {
        const homeDir = DATA_DIR
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = data.projectId || ctx?.projectId || ''
        const task = readTask(homeDir, projectId, data.taskId)
        dispatchLog('task-done', `${data.taskId}: "${data.summary || ''}"`, data.agentId)
        if (typeof data.agentId === 'string' && data.agentId) {
          void notifications.emit({ kind: 'taskDone', key: `done:${data.taskId}`, title: `${agentName(data.agentId)} finished a task`, body: String(data.summary || data.taskId || ''), target: { kind: 'agent', agentId: data.agentId } })
        }

        const cwd = findAgentWorktree(data.agentId)
        if (task && cwd && task.scope && task.scope !== '.') {
          dispatchLog('gate', `Scope check on ${data.taskId}`, data.agentId)
          runGate(cwd, { scope: task.scope, verify: task.verify || [] }).then((gateResult) => {
            // Task is always marked done — gate warnings are informational only
            updateTask(homeDir, projectId, data.taskId, { status: 'done' })
            appendLog(data.agentId, { time: new Date().toISOString(), type: 'task_done', message: data.summary || 'Task completed' })
            if (win && !win.isDestroyed()) win.webContents.send('agent:report', { ...data, type: 'task_done' })
            if (gateResult.warnings.length > 0) {
              // Scope warning: inform Worker for awareness, don't block
              const detail = gateResult.warnings.map(w => w.detail).join('; ')
              dispatchLog('gate', `⚠️ ${data.taskId} scope warning (not blocking): ${detail.slice(0, 200)}`, data.agentId)
              sendToAgent(data.agentId, 'MSG', { gate: 'warning', task: data.taskId, warnings: gateResult.warnings })
            } else {
              dispatchLog('gate', `✅ ${data.taskId} scope clean`, data.agentId)
            }
            sendToAgent(data.agentId, 'MSG', { gate: 'pass', task: data.taskId })
            if (ctx?.taskGroup) sendToAgent(ctx.taskGroup.managerId, 'MSG', { task: data.taskId, status: 'done', summary: data.summary })
            broadcastTasks(projectId)
            autoAssignNext(data.agentId, projectId)
            checkBatchComplete(projectId)
          })
        } else {
          updateTask(homeDir, projectId, data.taskId, { status: 'done' })
          dispatchLog('task-done', `${data.taskId} → done (no gate)`, data.agentId)
          appendLog(data.agentId, { time: new Date().toISOString(), type: 'task_done', message: data.summary || 'Task completed' })
          if (win && !win.isDestroyed()) win.webContents.send('agent:report', { ...data, type: 'task_done' })
          if (ctx?.taskGroup) sendToAgent(ctx.taskGroup.managerId, 'MSG', { task: data.taskId, status: 'done', summary: data.summary })
          broadcastTasks(projectId)
          autoAssignNext(data.agentId, projectId)
          checkBatchComplete(projectId)
        }
      } else if (req.url === '/task-blocked') {
        const homeDir = DATA_DIR
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = data.projectId || ctx?.projectId || ''
        updateTask(homeDir, projectId, data.taskId, {
          status: 'blocked', blocked_reason: data.reason, attempt: data.attempt || 0
        })
        dispatchLog('task-blocked', `❌ ${data.taskId}: ${data.reason}`, data.agentId)
        appendLog(data.agentId, { time: new Date().toISOString(), type: 'notification', message: `BLOCKED: ${data.reason}` })
        if (ctx?.taskGroup) sendToAgent(ctx.taskGroup.managerId, 'MSG', { task: data.taskId, status: 'blocked', reason: data.reason })
        notifyHuman('Task Blocked', `${data.taskId}: ${data.reason}`)
        broadcastTasks(projectId)
      } else if (req.url === '/task-abandon') {
        const homeDir = DATA_DIR
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = data.projectId || ctx?.projectId || ''
        // Permission: only the task group manager may abandon
        if (!ctx || ctx.taskGroup.managerId !== data.agentId) {
          dispatchLog('task-abandon', `⛔ REJECTED ${data.taskId} — only manager can abandon`, data.agentId)
          res.writeHead(403)
          res.end('forbidden: only manager can abandon')
          return
        }
        // Reason is required
        if (!data.reason || !String(data.reason).trim()) {
          dispatchLog('task-abandon', `⛔ REJECTED ${data.taskId} — reason required`, data.agentId)
          res.writeHead(400)
          res.end('reason required')
          return
        }
        const existing = readTask(homeDir, projectId, data.taskId)
        if (!existing) {
          res.writeHead(404)
          res.end('task not found')
          return
        }
        if (existing.status === 'done') {
          dispatchLog('task-abandon', `⛔ REJECTED ${data.taskId} — already done`, data.agentId)
          res.writeHead(409)
          res.end('cannot abandon completed task')
          return
        }
        updateTask(homeDir, projectId, data.taskId, { status: 'abandoned', abandoned_reason: data.reason })
        dispatchLog('task-abandon', `🚫 ${data.taskId}: ${data.reason}`, data.agentId)
        appendLog(data.agentId, { time: new Date().toISOString(), type: 'notification', message: `ABANDONED: ${data.taskId} — ${data.reason}` })
        // Notify the worker if task was assigned
        if (existing.owner) {
          sendToAgent(existing.owner, 'MSG', { task: data.taskId, status: 'abandoned', reason: data.reason })
        }
        notifyHuman('Task Abandoned', `${data.taskId}: ${data.reason}`)
        broadcastTasks(projectId)
      } else if (req.url === '/task-status') {
        const homeDir = DATA_DIR
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = data.projectId || ctx?.projectId || ''
        const tasks = listTasks(homeDir, projectId)
        // Debug: write to file so test can read it
        try {
          const debugLog = join(DATA_DIR, 'task-status-debug.log')
          const line = `${new Date().toISOString()} agentId=${data.agentId} ctx=${ctx ? ctx.projectId : 'null'} projectId=${projectId} tasks=${tasks.length}\n`
          writeFileSync(debugLog, (existsSync(debugLog) ? readFileSync(debugLog, 'utf-8') : '') + line)
        } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(tasks))
        return
      } else if (req.url === '/ready') {
        dispatchLog('ready', `available for next task`, data.agentId)
        const ctx = findTaskGroupForAgent(data.agentId)
        if (ctx?.taskGroup) {
          setTimeout(() => {
            sendToAgent(ctx.taskGroup.managerId, 'MSG', { worker: data.agentId, status: 'ready' })
          }, 2000)
        }
      } else if (req.url === '/report-human') {
        notifyHuman('Manager', data.message || '')
        appendLog(data.agentId, { time: new Date().toISOString(), type: 'report', message: data.message })
      } else if (req.url === '/batch-propose') {
        dispatchLog('batch-propose', `Batch ${data.batch || '?'}: ${(data.tasks || []).length} tasks`, data.agentId)
        const d = loadData()
        const tgs = (d.taskGroups || []) as any[]
        const ctx = data.agentId ? findTaskGroupForAgentInData(data.agentId, tgs) : null
        if (ctx) {
          ctx.taskGroup.status = 'batch_proposed'
          saveData(d)
        }
        if (win && !win.isDestroyed()) win.webContents.send('batch:proposal', data)
      } else if (req.url === '/check-inbox') {
        const ctx = findTaskGroupForAgent(data.agentId)
        const projectId = ctx?.projectId || '_global'
        const inboxFile = join(DATA_DIR, 'comms', projectId, 'inbox', `${data.agentId}.jsonl`)
        if (!existsSync(inboxFile)) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, messages: [] }))
          return
        }
        const lines = readFileSync(inboxFile, 'utf-8').split('\n').filter(Boolean)
        const messages: any[] = []
        const updated: string[] = []
        for (const line of lines) {
          try {
            const msg = JSON.parse(line)
            if (!msg._read) { messages.push(msg); msg._read = true }
            updated.push(JSON.stringify(msg))
          } catch { updated.push(line) }
        }
        writeFileSync(inboxFile, updated.join('\n') + '\n')
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, messages }))
        return
      }

      res.writeHead(200)
      res.end('ok')
    } catch {
      res.writeHead(400)
      res.end('bad request')
    }
  })
})

// Write Claude Code native agent definition file
function writeAgentDefinition(cwd: string, config: {
  agentId: string; name: string; role: string; department: string;
  soul: string; skills: string[]; model: string; effort: string;
  taskGroupRole?: string; todoSource?: string; maxGateRetries?: number;
  taskGroupProjectId?: string;
  taskGroupWorkers?: { id: string; name: string }[];
  taskGroupQaId?: string; taskGroupQaName?: string;
  taskGroupCriticId?: string; taskGroupCriticName?: string;
  dailyReportEnabled?: boolean; targetBranch?: string;
}) {
  const agentsDir = join(cwd, '.claude', 'agents')
  mkdirSync(agentsDir, { recursive: true })

  const agentName = `hive-${config.agentId}`
  const curlCmd = (endpoint: string, jsonBody: string) =>
    `curl -s -X POST http://127.0.0.1:${HIVE_PORT}${endpoint} -H "Content-Type: application/json" -d '${jsonBody}' > /dev/null 2>&1`

  const yamlHookBlock = (event: string, cmd: string) =>
    `  ${event}:\n    - matcher: ""\n      hooks:\n        - type: command\n          command: >-\n            ${cmd}\n`

  // Build YAML frontmatter
  let yaml = `---\n`
  yaml += `name: ${agentName}\n`
  yaml += `description: "${config.name} - ${config.role} specialist"\n`
  yaml += `model: ${config.model || 'inherit'}\n`
  yaml += `effort: ${config.effort || 'high'}\n`
  if (config.skills.length > 0) {
    yaml += `skills:\n${config.skills.map(s => `  - ${s}`).join('\n')}\n`
  }
  yaml += `hooks:\n`
  yaml += yamlHookBlock('PreToolUse', curlCmd('/status', `{"agentId":"${config.agentId}","status":"working"}`))
  yaml += yamlHookBlock('Stop', curlCmd('/status', `{"agentId":"${config.agentId}","status":"waiting"}`))
  yaml += `---\n\n`

  // Markdown body = soul content
  yaml += config.soul

  if (!config.soul.includes('Task Reporting')) {
    yaml += `\n\n## Task Reporting\nWhen you start a new task, run: \`.claude/hive-report.sh start "task title"\`\nWhen you finish a task, run: \`.claude/hive-report.sh done "summary"\`\n`
  }

  if (!config.soul.includes('Persistent Memory')) {
    yaml += `\n\n## Persistent Memory\n`
    yaml += `You have a persistent memory folder at \`.claude/memory/\` (symlinked to \`~/.hive/memory/${config.agentId}/\`). Files there survive across every session — resume, restart, compact, or a fresh terminal on a different day.\n\n`
    yaml += `**At the start of every session**, run \`ls .claude/memory/\` and read any files present, so you continue from where you left off instead of relearning.\n\n`
    yaml += `**During work**, keep these files current as you make progress and discoveries:\n`
    yaml += `- \`PROGRESS.md\` — what you're working on now, decisions made, next steps\n`
    yaml += `- \`FACTS.md\` — invariants you've discovered about the codebase (paths, conventions, gotchas)\n`
    yaml += `- \`HANDOFF.md\` — the single most critical piece of state a future session needs to pick up cleanly\n\n`
    yaml += `**Before a substantial pause** (end of task, before you stop, before /compact), update whichever of these matter so future-you has continuity. Prefer editing existing files over creating new ones; keep each file concise.\n`
  }

  if (!config.soul.includes('Ready-to-send text')) {
    yaml += `\n\n${DELIVERABLE_RULE}`
  }

  // Inject role-specific soul addendum for task group agents.
  //
  // Wrapped in <!-- hive:taskgroup:begin v=1 --> ... :end --> markers
  // per docs/soul-conventions.md §3-4. The marker block delimits the
  // Hive-managed task-group orchestration so:
  //   - tooling can locate / refresh / replace it without touching
  //     user-authored soul above
  //   - the convention itself is self-evident in the .md (an agent
  //     reading its own definition can see what's machine-managed)
  //
  // Markers only emitted when there's an addendum to wrap; agents
  // without a taskGroupRole stay marker-free.
  const rsh = '.claude/hive-report.sh'
  let addendum = ''
  if (config.taskGroupRole === 'manager') {
    addendum = getManagerSoulAddendum({
      todoSource: config.todoSource || 'docs/todo.md',
      projectId: config.taskGroupProjectId,
      workers: config.taskGroupWorkers,
      qaId: config.taskGroupQaId, qaName: config.taskGroupQaName,
      criticId: config.taskGroupCriticId, criticName: config.taskGroupCriticName,
      reportScriptPath: rsh,
      dailyReportEnabled: config.dailyReportEnabled,
      targetBranch: config.targetBranch,
    })
  } else if (config.taskGroupRole === 'worker') {
    addendum = getWorkerSoulAddendum({ maxRetries: config.maxGateRetries || 3, reportScriptPath: rsh })
  } else if (config.taskGroupRole === 'qa') {
    addendum = getQaSoulAddendum({ reportScriptPath: rsh })
  } else if (config.taskGroupRole === 'critic') {
    addendum = getCriticSoulAddendum({ reportScriptPath: rsh })
  }
  if (addendum) {
    yaml += '\n\n<!-- hive:taskgroup:begin v=1 -->\n'
    yaml += addendum.replace(/^\n+|\n+$/g, '') + '\n'
    yaml += '<!-- hive:taskgroup:end -->\n'
  }

  writeFileSync(join(agentsDir, `${agentName}.md`), yaml)

  // Write soul file to ~/.hive/souls/ for --append-system-prompt-file fallback
  const soulsDir = join(app.getPath('home'), '.hive', 'souls')
  if (!existsSync(soulsDir)) mkdirSync(soulsDir, { recursive: true })
  writeFileSync(join(soulsDir, `${config.agentId}.md`), config.soul)

  // Setup agent-specific memory directory
  const memoryDir = join(app.getPath('home'), '.hive', 'memory', config.agentId)
  mkdirSync(memoryDir, { recursive: true })
  const cwdMemory = join(cwd, '.claude', 'memory')
  try {
    const s = lstatSync(cwdMemory)
    if (s.isSymbolicLink()) unlinkSync(cwdMemory)
  } catch {}
  if (!existsSync(cwdMemory)) {
    symlinkSync(memoryDir, cwdMemory)
  }

  // hive-report.sh helper script (generated from utils.ts with all orchestration commands)
  const reportScript = join(cwd, '.claude', 'hive-report.sh')
  writeFileSync(reportScript, generateReportScript(config.agentId, HIVE_PORT, DATA_DIR, config.targetBranch), { mode: 0o755 })

  return agentName
}

ipcMain.on('window:tall-bar', (e, tall) => {
  if (process.platform === 'darwin') BrowserWindow.fromWebContents(e.sender)?.setWindowButtonPosition({ x: 15, y: tall === true ? 18 : 10 })
})

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    title: 'Hive',
    width: 1400,
    height: 900,
    show: false,
    icon: join(__dirname, '../../resources/icon.png'),
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 15, y: 10 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    // HEADLESS=1: e2e runs leave the BrowserWindow hidden so they don't
    // steal focus from the user's running Hive.app. Playwright still
    // drives the renderer via app.firstWindow().
    if (!isHeadlessMode(process.env)) mainWindow.show()
    if (is.dev) mainWindow.webContents.openDevTools({ mode: 'bottom' })
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Intercept in-page navigation (plain <a href> clicks) and open in
  // the system browser instead of replacing the Electron window.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault()
      shell.openExternal(url)
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// PTY management
ipcMain.handle('pty:create', (_event, { id, cwd }) => {
  try {
    const userShell = process.env.SHELL || '/bin/zsh'
    const term = spawnPty('terminal', userShell, ['-l'], {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: cwd || process.env.HOME || '/tmp',
      env: {
        ...process.env,
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor'
      } as Record<string, string>
    })

    terminals.set(id, term)

    term.onData((data) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) {
        win.webContents.send(`pty:data:${id}`, data)
      }
      // Detect 5-hour usage limit hit
      if (data.includes("You've hit your limit")) {
        const resetMatch = data.match(/resets\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm))/i)
        if (resetMatch) {
          const now = new Date()
          const timeStr = resetMatch[1] // e.g. "1pm" or "1:00pm"
          const match12 = timeStr.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i)
          if (match12) {
            let hours = parseInt(match12[1])
            const mins = match12[2] ? parseInt(match12[2]) : 0
            const ampm = match12[3].toLowerCase()
            if (ampm === 'pm' && hours !== 12) hours += 12
            if (ampm === 'am' && hours === 12) hours = 0
            const resetTime = new Date(now)
            resetTime.setHours(hours, mins, 0, 0)
            // If reset time is in the past, it's tomorrow
            if (resetTime.getTime() <= now.getTime()) resetTime.setDate(resetTime.getDate() + 1)
            // Find current task for this agent
            const d = loadData()
            const ctx = findTaskGroupForAgentInData(id, (d.taskGroups || []) as any[])
            let currentTaskId: string | undefined
            if (ctx) {
              const tasks = listTasks(DATA_DIR, ctx.projectId)
              const activeTask = tasks.find(t => t.owner === id && (t.status === 'assigned' || t.status === 'in_progress'))
              currentTaskId = activeTask?.id
            }
            limitResets.set(id, { resetTime, taskId: currentTaskId, whipScheduled: false })
            saveLimitState(Object.fromEntries([...limitResets].map(([k, v]) => [k, { ...v, resetTime: v.resetTime.toISOString() }])))
            const resetStr = resetTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            dispatchLog('limit', `🔴 ${id} hit 5h limit — resets at ${resetStr}`, id)
            notifyHuman('Agent Limit', `Agent hit 5h limit. Resets at ${resetStr}. Will auto-whip.`)
          }
        }
      }
    })

    term.onExit(({ exitCode }) => {
      terminals.delete(id)
      const win = BrowserWindow.getAllWindows()[0]
      if (win && !win.isDestroyed()) {
        win.webContents.send(`pty:exit:${id}`, exitCode)
      }
    })

    return { pid: term.pid }
  } catch (err) {
    console.error('PTY create error:', err)
    return { pid: -1, error: String(err) }
  }
})

ipcMain.handle('pty:write', (_event, { id, data }) => {
  const term = terminals.get(id)
  if (term) term.write(data)
})

ipcMain.handle('pty:resize', (_event, { id, cols, rows }) => {
  const term = terminals.get(id)
  if (term) term.resize(cols, rows)
})

// Watch our own pty master fd count against kern.tty.ptmx_max.
//
// The v1.7.151 incident ran 7 days before the ceiling was hit, and the only
// symptom was "Could not create a new process and open a pseudo-tty" — an
// error that names neither the resource nor the leaking call site. A leak with
// a week-long feedback delay cannot be caught by unit tests or e2e, so the app
// measures the resource itself and says so in the log long before it breaks.
//
// UNTESTABLE: reads live /dev/fd and shells out to sysctl. All logic — major
// extraction, watermark thresholds, fd counting against injected deps, report
// formatting — is pure in ptyHealth.ts and unit-tested in
// __tests__/ptyHealth.test.ts.
function readPtmxMax(): number {
  try {
    return parseInt(execFileSync('sysctl', ['-n', 'kern.tty.ptmx_max'], { encoding: 'utf-8', timeout: 2000 }).trim(), 10) || 511
  } catch {
    return 511
  }
}

function startPtyHealthMonitor(): void {
  if (process.platform !== 'darwin') return
  const max = readPtmxMax()
  const deps: PtmxDeps = {
    ptmxRdev: () => statSync('/dev/ptmx').rdev,
    listFds: () => readdirSync('/dev/fd'),
    fstatRdev: (fd) => { try { return fstatSync(fd).rdev } catch { return null } }
  }
  const check = () => {
    const open = countOpenPtmxFds(deps)
    if (open === null) return
    const report = buildHealthReport(open, max, livePtyHandles(), Date.now())
    if (report.level === 'ok') return
    console.warn(formatHealthReport(report))
  }
  const timer = setInterval(check, 10 * 60_000)
  timer.unref()
  check()
}

// Tear down a PTY's ENTIRE process subtree, not just the login shell.
// node-pty's term.kill() only signals the shell (SIGHUP); a healthy `claude`
// child then exits on its own when the tty closes. But a *wedged* claude
// (busy-loop, ignoring SIGHUP) survives, gets orphaned to launchd (PPID 1), and
// spins at ~99% CPU forever — observed: 5 agents stuck 2+ days after Hive quit.
// The snapshot-descendants → SIGTERM-all → SIGKILL-survivors logic is shared
// with the chat `claude --print` teardown in chat.ts via killProcessSubtree()
// (one implementation, unit-tested in __tests__/killProcessSubtree.test.ts);
// here the root is the login shell, signalled through releasePty(term).
function killProcessTree(term: pty.IPty): void {
  killProcessSubtree(term.pid, () => releasePty(term))
}

ipcMain.handle('pty:kill', (_event, { id }) => {
  const term = terminals.get(id)
  if (term) {
    killProcessTree(term)
    terminals.delete(id)
  }
})

// Reap `claude --print` chat children orphaned (ppid 1) by a PRIOR Hive that
// died without cleanup — a crash / OOM / SIGKILL, none of which can run the
// on-quit cleanup. Left alone they spin for days and drain memory, feeding the
// pressure→death→orphan cycle. Run once at startup, before we spawn any new
// sessions. The selection is the unit-tested orphanReaper; only the signals are
// untestable. Manual reproducer: docs/manual-test-plan.md.
function reapOrphanedClaudeChildren(): void {
  let pids: number[] = []
  try {
    const stdout = execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], {
      encoding: 'utf-8',
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024
    })
    pids = orphanedHiveClaudePids(parsePsForReap(stdout), process.pid)
  } catch {
    return // ps failed (vanishingly rare) — nothing to reap this launch.
  }
  for (const pid of pids) {
    try { process.kill(pid, 'SIGTERM') } catch { /* already gone */ }
  }
  if (pids.length) {
    const t = setTimeout(() => {
      for (const pid of pids) {
        try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
      }
    }, 2000)
    t.unref()
    try { writeCrashLog('reaped-orphans', { count: pids.length, pids }) } catch { /* best-effort */ }
  }
}

// "Is there a live claude agent session inside this terminal's shell?"
// The Term pane uses this to decide whether to launch claude on open: if a
// session already exists (shell still has a claude child) it reuses it; if not
// (first open, or claude was exited) it starts one. Scoped to the shell's pid
// descendants so it never sees another terminal's claude or the Desktop app.
// UNTESTABLE: thin shell over live `ps` + a node-pty handle (like the other
// pty:* handlers, none of which are unit-tested). All real logic — ps parsing
// and the descendant tree walk — lives in ptyProcessTree.ts and is unit-tested
// (src/main/__tests__/ptyProcessTree.test.ts). Manual reproducer in
// docs/manual-test-plan.md ("Term claude reuse vs recreate").
ipcMain.handle('pty:hasAgentSession', (_event, { id }) => {
  const term = terminals.get(id)
  if (!term) return { alive: false }
  try {
    const stdout = execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], {
      encoding: 'utf-8',
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024
    })
    return { alive: hasClaudeDescendant(parsePsRows(stdout), term.pid) }
  } catch (err) {
    // ps failed (vanishingly rare). Report unknown via error so the renderer
    // can choose NOT to spawn — avoids a duplicate claude on a transient hiccup.
    return { alive: false, error: String(err) }
  }
})

// PTY injection IPC
ipcMain.handle('agent:send', (_event, { agentId, type, payload }) => {
  return sendToAgent(agentId, type, payload)
})

// Speech recognition (macOS native SFSpeechRecognizer)
let speechProcess: ReturnType<typeof startSpeechHelper> | null = null

let speechLines: ReturnType<typeof createSpeechLineHandler> | null = null

function sendSpeechLine(line: string) {
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed()) win.webContents.send('speech:transcript', line)
}

function newSpeechLineHandler() {
  let warned = false
  return createSpeechLineHandler({
    send: sendSpeechLine,
    resolve: async (audio, previousText) => {
      const data = loadData()
      const prefs = (data.appPrefs || {}) as { openaiApiKey?: unknown; voiceModel?: unknown }
      const { text } = await resolveUtterance(audio, {
        apiKey: typeof prefs.openaiApiKey === 'string' ? prefs.openaiApiKey.trim() : '',
        model: pickModel(prefs.voiceModel),
        prompt: buildVocabPrompt(data, 80, previousText),
        onError: msg => {
          console.error(`[Hive] voice transcription failed, using macOS result: ${msg}`)
          // Say so once per listening session — a wrong key or no network
          // otherwise looks like "mixed languages just don't work".
          if (!warned) { warned = true; sendSpeechLine(`notice:cloud transcription failed (${msg}) — using macOS recognition`) }
        }
      })
      return text
    }
  })
}

ipcMain.handle('speech:start', () => {
  if (speechProcess) return { ok: false, error: 'already running' }
  // Dev: scripts/hive-speech relative to project root. Packaged: extraResources/scripts/hive-speech
  const devPath = join(__dirname, '..', '..', 'scripts', 'hive-speech')
  const prodPath = join(process.resourcesPath, 'scripts', 'hive-speech')
  const resolvedPath = existsSync(devPath) ? devPath : prodPath
  if (!existsSync(resolvedPath)) return { ok: false, error: 'hive-speech binary not found' }
  const lines = newSpeechLineHandler()
  speechLines = lines
  const helper = startSpeechHelper(resolvedPath, [], {
    onLine: line => lines.handle(line),
    onExit: (expected, lastError) => {
      if (speechProcess === helper) speechProcess = null
      // The helper died on its own (no mic permission, device gone): tell
      // the renderer, or its mic button stays on "listening" forever.
      if (!expected) void lines.idle().then(() => sendSpeechLine(`exit:${lastError || 'voice input stopped unexpectedly'}`))
    }
  })
  speechProcess = helper
  return { ok: true }
})
ipcMain.handle('speech:stop', async () => {
  const helper = speechProcess
  if (helper) {
    speechProcess = null
    // The helper hands over the sentence in progress before it exits;
    // wait for that and for its transcription, so the renderer (which
    // stops listening once this returns) still receives the last words.
    await helper.stop()
    const cap = new Promise<void>(resolve => setTimeout(resolve, 25000))
    if (speechLines) await Promise.race([speechLines.idle(), cap])
  }
  return { ok: true }
})

// Dialog: pick files to attach to a chat message (their paths go into the input)
ipcMain.handle('dialog:selectFiles', async () => {
  const result = await dialog.showOpenDialog({ title: 'Attach files', properties: ['openFile', 'multiSelections'] })
  return result.canceled ? [] : result.filePaths
})

// Dialog: select folder
ipcMain.handle('dialog:selectFolder', async (_event, { title }) => {
  const result = await dialog.showOpenDialog({
    title: title || 'Select Folder',
    properties: ['openDirectory']
  })
  if (result.canceled) return null
  return result.filePaths[0]
})

// Data persistence

ipcMain.handle('inbox:list', (_event, { projectId }) => {
  const inboxDir = join(DATA_DIR, 'comms', projectId, 'inbox')
  if (!existsSync(inboxDir)) return []
  const result: { agentId: string; messages: any[] }[] = []
  for (const f of readdirSync(inboxDir).filter(f => f.endsWith('.jsonl'))) {
    const agentId = f.replace('.jsonl', '')
    const lines = readFileSync(join(inboxDir, f), 'utf-8').split('\n').filter(Boolean)
    const messages = lines.map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    result.push({ agentId, messages })
  }
  return result
})

ipcMain.handle('data:load', () => loadData())

// Privacy / streaming-mode: expose OS username (so renderer can redact
// it in display without hardcoding any real name) + a persistent boolean
// in data.settings.streamingMode.
ipcMain.handle('system:username', () => {
  try { return require('os').userInfo().username } catch { return '' }
})
ipcMain.handle('settings:get', (_event, { key }: { key: string }) => {
  const data = loadData() as any
  return data.settings?.[key]
})
ipcMain.handle('settings:set', (_event, { key, value }: { key: string; value: unknown }) => {
  const data = loadData() as any
  data.settings = { ...(data.settings || {}), [key]: value }
  saveData(data)
  return true
})

/** Append a rule to ~/.claude/settings.json permissions.allow so future
 *  identical permission prompts auto-approve. Rules come from Claude's
 *  own permission_suggestions, shape `{toolName, ruleContent}`. We
 *  write the claude-native `ToolName(content)` format. */
/**
 * Apply a permission_suggestions[i] entry to ~/.claude/settings.json so
 * the same prompt doesn't fire again. Supports all 3 shapes claude
 * emits as of 2026-04 (claude code 2.1.123+):
 *
 *   - { rules: [{toolName, ruleContent}], ... }   → permissions.allow
 *   - { type: 'addDirectories', directories[] }   → permissions.additionalDirectories
 *   - { type: 'setMode', mode: 'acceptEdits' }    → permissions.defaultMode
 *
 * Bug fix 2026-04-30: prior implementation only handled `rules`. The
 * new claude schema dropped that for system paths in favor of
 * setMode/addDirectories, so "Allow & remember" silently no-op'd —
 * user kept getting prompted forever for the same file.
 */
ipcMain.handle('settings:addClaudeAllowRule', (_event, payload: {
  rules?: { toolName: string; ruleContent: string }[]
  suggestion?: any
}) => {
  try {
    const home = require('os').userInfo().homedir || process.env.HOME || ''
    const path = require('path').join(home, '.claude', 'settings.json')
    const fs = require('fs')
    let settings: any = {}
    if (fs.existsSync(path)) {
      settings = JSON.parse(fs.readFileSync(path, 'utf8'))
    }
    if (!settings.permissions) settings.permissions = {}

    let added = 0
    const s = payload.suggestion || (payload.rules ? { rules: payload.rules } : null)
    if (!s) return { ok: false, error: 'no suggestion' }

    // Shape 1: explicit rules list (old schema, still emitted for some tools).
    // patternForAllowRule handles the MCP-vs-Bash format split — see that
    // file for the (undefined) bug history.
    if (Array.isArray(s.rules) && s.rules.length > 0) {
      if (!Array.isArray(settings.permissions.allow)) settings.permissions.allow = []
      for (const r of s.rules) {
        const pattern = patternForAllowRule(r.toolName, r.ruleContent)
        if (!settings.permissions.allow.includes(pattern)) {
          settings.permissions.allow.push(pattern)
          added++
        }
      }
    }

    // Shape 2: addDirectories — trust paths so future tool calls inside
    // them skip the permission gate.
    if (s.type === 'addDirectories' && Array.isArray(s.directories)) {
      if (!Array.isArray(settings.permissions.additionalDirectories)) settings.permissions.additionalDirectories = []
      for (const d of s.directories) {
        if (typeof d === 'string' && !settings.permissions.additionalDirectories.includes(d)) {
          settings.permissions.additionalDirectories.push(d)
          added++
        }
      }
    }

    // Shape 3: setMode — flip default permission mode. "session"
    // destination is per-session, but if user clicked "Allow &
    // switch to acceptEdits" they want it to persist.
    if (s.type === 'setMode' && typeof s.mode === 'string') {
      if (settings.permissions.defaultMode !== s.mode) {
        settings.permissions.defaultMode = s.mode
        added++
      }
    }

    fs.writeFileSync(path, JSON.stringify(settings, null, 2))
    return { ok: true, added }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
})
ipcMain.handle('dispatcher:loadLog', () => loadDispatchLog())
ipcMain.handle('dispatcher:clearLog', (_event, { keepAfter }: { keepAfter?: string }) => {
  if (keepAfter) {
    const cutoff = new Date(keepAfter).getTime()
    const logs = loadDispatchLog().filter(e => new Date(e.time).getTime() > cutoff)
    saveDispatchLog(logs)
    return logs
  }
  saveDispatchLog([])
  return []
})
ipcMain.handle('tasks:list', (_event, { projectId }) => listTasks(DATA_DIR, projectId))
ipcMain.handle('data:save', (_event, data) => {
  saveData(data)
  return true
})

// Check if folder has .git
ipcMain.handle('fs:hasGit', (_event, { path }) => {
  return existsSync(join(path, '.git'))
})

// Git worktree management
ipcMain.handle('git:commitHistory', (_event, { cwd, days }: { cwd: string; days: number }) => {
  try {
    const safeDays = Math.max(1, Math.min(3650, Math.floor(Number(days) || 1)))
    const output = execFileSync('git', ['log', `--since=${safeDays} days ago`, '--format=%ai', '--all'], { cwd, encoding: 'utf-8', timeout: 10000 })
    const byDay: Record<string, number> = {}
    for (const line of output.trim().split('\n').filter(Boolean)) {
      const date = line.slice(0, 10) // YYYY-MM-DD
      byDay[date] = (byDay[date] || 0) + 1
    }
    return byDay
  } catch { return {} }
})

ipcMain.handle('git:createTargetBranch', (_event, { repoPath, branch }: { repoPath: string; branch: string }) => {
  // Check local
  try {
    execFileSync('git', ['rev-parse', '--verify', branch], { cwd: repoPath, encoding: 'utf-8', stdio: 'pipe' })
    return { ok: true, existed: true }
  } catch {}
  // Check remote
  try {
    execFileSync('git', ['rev-parse', '--verify', `origin/${branch}`], { cwd: repoPath, encoding: 'utf-8', stdio: 'pipe' })
    return { ok: true, existed: true }
  } catch {}
  // Create from main
  try {
    execFileSync('git', ['branch', branch, 'main'], { cwd: repoPath, encoding: 'utf-8' })
    execFileSync('git', ['push', 'origin', branch], { cwd: repoPath, encoding: 'utf-8' })
    return { ok: true, existed: false }
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('git:currentBranch', (_event, { cwd }) => {
  try {
    return execFileSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf-8' }).trim()
  } catch { return '' }
})

ipcMain.handle('git:worktreeAdd', (_event, { repoPath, agentId, agentName }: { repoPath: string; agentId: string; agentName: string }) => {
  try {
    const safeName = agentName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const branchName = `hive/${safeName}-${agentId.slice(-6)}`
    const worktreePath = join(repoPath, '..', `${repoPath.split('/').pop()}-${safeName}`)

    // Create branch from current HEAD if it doesn't exist
    try {
      execFileSync('git', ['-C', repoPath, 'branch', branchName], { encoding: 'utf-8', stdio: 'pipe' })
    } catch {} // Branch may already exist

    // Add worktree
    execFileSync('git', ['-C', repoPath, 'worktree', 'add', worktreePath, branchName], { encoding: 'utf-8', stdio: 'pipe' })

    return { ok: true, path: worktreePath, branch: branchName }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('git:worktreeRemove', (_event, { repoPath, worktreePath }: { repoPath: string; worktreePath: string }) => {
  try {
    execFileSync('git', ['-C', repoPath, 'worktree', 'remove', worktreePath, '--force'], { encoding: 'utf-8', stdio: 'pipe' })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('git:worktreeList', (_event, { repoPath }: { repoPath: string }) => {
  try {
    const output = execFileSync('git', ['-C', repoPath, 'worktree', 'list', '--porcelain'], { encoding: 'utf-8' })
    const worktrees = output.split('\n\n').filter(Boolean).map((block) => {
      const lines = block.split('\n')
      const path = lines.find((l) => l.startsWith('worktree '))?.slice(9) || ''
      const branch = lines.find((l) => l.startsWith('branch '))?.slice(7) || ''
      return { path, branch }
    })
    return worktrees
  } catch {
    return []
  }
})

// Create integration branch by merging worker branches
ipcMain.handle('git:createIntegration', (_event, { repoPath, batchNum, workerBranches }: { repoPath: string; batchNum: number; workerBranches: string[] }) => {
  try {
    const safeBatchNum = Math.max(0, Math.floor(Number(batchNum) || 0))
    const branchName = `integration/batch-${safeBatchNum}`
    execFileSync('git', ['-C', repoPath, 'checkout', '-b', branchName, 'main'], { encoding: 'utf-8' })
    const mergeResults: { branch: string; ok: boolean; error?: string }[] = []
    for (const branch of workerBranches) {
      try {
        execFileSync('git', ['-C', repoPath, 'merge', '--no-ff', branch, '-m', `merge ${branch} into ${branchName}`], { encoding: 'utf-8' })
        mergeResults.push({ branch, ok: true })
      } catch (err: any) {
        mergeResults.push({ branch, ok: false, error: (err.message || '').slice(0, 200) })
        // Abort failed merge
        try { execFileSync('git', ['-C', repoPath, 'merge', '--abort'], { encoding: 'utf-8' }) } catch {}
        break
      }
    }
    const allOk = mergeResults.every(r => r.ok)
    if (allOk) {
      execFileSync('git', ['-C', repoPath, 'push', 'origin', branchName], { encoding: 'utf-8' })
    }
    return { ok: allOk, branch: branchName, results: mergeResults }
  } catch (err: any) {
    return { ok: false, error: (err.message || '').slice(0, 300) }
  }
})

// Git clone
ipcMain.handle('git:clone', async (_event, { url, destPath, token, provider }: { url: string; destPath: string; token?: string; provider?: string }) => {
  try {
    let cloneUrl = url
    // Inject token for authenticated clone
    if (token && url.startsWith('https://')) {
      const urlObj = new URL(url)
      if (provider === 'gitlab') {
        cloneUrl = `https://oauth2:${token}@${urlObj.host}${urlObj.pathname}`
      } else {
        cloneUrl = `https://${token}@${urlObj.host}${urlObj.pathname}`
      }
    }
    execFileSync('git', ['clone', cloneUrl, destPath], { encoding: 'utf-8', stdio: 'pipe', timeout: 120000 })
    const folderName = destPath.split('/').pop() || ''
    return { ok: true, path: destPath, name: folderName }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

// Scan project zones for todos and status
ipcMain.handle('project:scan', (_event, { zones }: { zones: { path: string; type: string }[] }) => {
  const todos: { zone: string; type: string; category: string; text: string; done: boolean }[] = []
  let projectStage = 'early-stage'

  for (const zone of zones) {
    if (!existsSync(zone.path)) continue

    // Check git activity for project stage
    if (zone.type === 'rnd') {
      try {
        const { execSync } = require('child_process')
        const log = execSync(`git -C "${zone.path}" log --oneline -20 --since="30 days ago" 2>/dev/null`, { encoding: 'utf-8' })
        const commitCount = log.trim().split('\n').filter(Boolean).length
        if (commitCount > 10) projectStage = 'active'
        else if (commitCount > 0) projectStage = 'incubating'

        // Check if has deployment/CI
        const hasCI = existsSync(join(zone.path, '.github/workflows')) ||
          existsSync(join(zone.path, '.gitlab-ci.yml')) ||
          existsSync(join(zone.path, 'vercel.json')) ||
          existsSync(join(zone.path, 'netlify.toml'))
        if (hasCI && commitCount > 10) projectStage = 'active-online'
      } catch {}
    }

    // Scan markdown files for todos
    try {
      const scanDir = (dir: string, depth: number) => {
        if (depth > 3) return
        const entries = readdirSync(dir, { withFileTypes: true })
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'vendor' || entry.name === 'dist' || entry.name === 'build' || entry.name === 'out') continue
          const fullPath = join(dir, entry.name)
          if (entry.isDirectory() && depth < 3) {
            scanDir(fullPath, depth + 1)
          } else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name)) {
            try {
              const content = readFileSync(fullPath, 'utf-8')
              const lines = content.split('\n')
              for (const line of lines) {
                const todoMatch = line.match(/^[\s]*[-*]\s*\[([ xX])\]\s+(.+)/)
                if (todoMatch) {
                  const done = todoMatch[1].toLowerCase() === 'x'
                  const text = todoMatch[2].trim()
                  // Categorize
                  let category = 'other'
                  const lower = text.toLowerCase()
                  if (lower.includes('market') || lower.includes('seo') || lower.includes('social') || lower.includes('content') || lower.includes('campaign')) {
                    category = 'marketing'
                  } else if (lower.includes('monetiz') || lower.includes('pricing') || lower.includes('revenue') || lower.includes('payment') || lower.includes('subscri')) {
                    category = 'monetizing'
                  } else if (lower.includes('bug') || lower.includes('fix') || lower.includes('test') || lower.includes('refactor') || lower.includes('feature') || lower.includes('implement')) {
                    category = 'rd'
                  } else if (lower.includes('doc') || lower.includes('readme') || lower.includes('deploy') || lower.includes('ci') || lower.includes('setup')) {
                    category = 'ops'
                  }
                  todos.push({
                    zone: zone.path.split('/').pop() || '',
                    type: zone.type,
                    category,
                    text,
                    done
                  })
                }
              }
            } catch {}
          }
        }
      }
      scanDir(zone.path, 0)
    } catch {}
  }

  return { projectStage, todos }
})

// Scan files in directory, flattened, sorted by mtime
ipcMain.handle('fs:scanFiles', (_event, { dirPath, limit = 100 }) => {
  const SKIP = new Set(['node_modules', '.next', '.cache', '.hive', '__pycache__', '.DS_Store', '.Trash', '.Spotlight-V100'])
  const files: { path: string; mtime: number; size: number }[] = []
  const MAX_DEPTH = 10
  const MAX_VISIT = 50_000
  const MAX_TIME_MS = 3_000
  const startMs = Date.now()

  function walk(dir: string, depth: number) {
    if (depth > MAX_DEPTH) return
    if (files.length > MAX_VISIT) return
    if (Date.now() - startMs > MAX_TIME_MS) return
    try {
      const entries = readdirSync(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (SKIP.has(entry.name)) continue
        const full = join(dir, entry.name)
        try {
          const st = lstatSync(full)
          if (st.isSymbolicLink()) continue
          if (st.isDirectory()) {
            walk(full, depth + 1)
          } else if (st.isFile()) {
            const rel = full.slice(dirPath.length + 1)
            files.push({ path: rel, mtime: st.mtimeMs, size: st.size })
          }
        } catch {}
      }
    } catch {}
  }

  if (existsSync(dirPath)) walk(dirPath, 0)
  files.sort((a, b) => b.mtime - a.mtime)
  return files.slice(0, limit)
})

// Open file in Finder
ipcMain.handle('fs:revealInFinder', (_event, { filePath }) => {
  shell.showItemInFolder(filePath)
})

// Write file
ipcMain.handle('fs:writeFile', (_event, { filePath, content }) => {
  try { writeFileSync(filePath, content); return true } catch { return false }
})

// Template management
const TEMPLATES_DIR = join(app.getPath('home'), '.hive', 'templates')

ipcMain.handle('templates:list', () => {
  mkdirSync(TEMPLATES_DIR, { recursive: true })
  try {
    return readdirSync(TEMPLATES_DIR).filter(f => f.endsWith('.json')).map(f => {
      try { return JSON.parse(readFileSync(join(TEMPLATES_DIR, f), 'utf-8')) } catch { return null }
    }).filter(Boolean)
  } catch { return [] }
})

ipcMain.handle('templates:save', (_event, { template }) => {
  mkdirSync(TEMPLATES_DIR, { recursive: true })
  writeFileSync(join(TEMPLATES_DIR, `${template.id}.json`), JSON.stringify(template, null, 2))
  return true
})

ipcMain.handle('templates:delete', (_event, { id }) => {
  const f = join(TEMPLATES_DIR, `${id}.json`)
  try { if (existsSync(f)) unlinkSync(f) } catch {}
  return true
})

// Read any file content
ipcMain.handle('fs:readFile', (_event, { filePath }) => {
  try { return readFileSync(filePath, 'utf-8') } catch { return null }
})

// Read project CLAUDE.md (check multiple locations)
ipcMain.handle('project:readClaudeMd', (_event, { projectPath }) => {
  const paths = [
    join(projectPath, 'CLAUDE.md'),
    join(projectPath, '.claude', 'CLAUDE.md'),
  ]
  for (const p of paths) {
    try { if (existsSync(p)) return readFileSync(p, 'utf-8') } catch {}
  }
  return null
})

// Read skill file content
ipcMain.handle('skills:readContent', (_event, { path: skillPath }) => {
  const skillMd = join(skillPath, 'SKILL.md')
  try {
    if (existsSync(skillMd)) return readFileSync(skillMd, 'utf-8')
  } catch {}
  return null
})

// Agent definition management (Claude Code native --agent)
ipcMain.handle('agent:writeDefinition', (_event, { cwd, config }) => {
  try {
    const agentName = writeAgentDefinition(cwd, config)
    return { ok: true, agentName }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('agent:deleteDefinition', (_event, { cwd, agentId }) => {
  const agentFile = join(cwd, '.claude', 'agents', `hive-${agentId}.md`)
  try { if (existsSync(agentFile)) unlinkSync(agentFile) } catch {}
  return true
})

// Load agent work logs
ipcMain.handle('agent:loadLogs', (_event, { agentId }) => {
  return loadLogs(agentId)
})

// Clear agent work logs
ipcMain.handle('agent:clearLogs', (_event, { agentId }) => {
  const logFile = join(LOGS_DIR, `${agentId}.json`)
  try { writeFileSync(logFile, '[]') } catch {}
  return true
})

// Subagent (Task tool) liveness — overrides the hook-driven badge so
// a parent agent that's currently delegating to a sub-agent shows
// 'working' (green) instead of 'waiting' (yellow). Hook semantics
// can't see this on their own because the parent claude process
// genuinely IS in Stop state while the sub-agent runs.
ipcMain.handle('agent:checkSubagentActivity', (_event, { agentId }) => {
  const cwd = findAgentWorktree(agentId)
  return { active: isSubagentActiveForCwd(cwd) }
})

// Handoff (v2.2.0 — chat-inject model). Sends /goal to the existing chat's
// claude subprocess; supervisor subscribes to chatEventBus. See handoff.ts.
ipcMain.handle('handoff:start', (event, payload: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return { ok: false, error: 'no window' }
  // Reject v1 payload shape loudly rather than silently auto-migrating —
  // saves debug time when a stale renderer tries the old surface.
  const p = payload as { chatId?: string; goals?: unknown; breakers?: unknown; rope?: unknown; goal?: unknown }
  if ('rope' in (p ?? {}) || 'goal' in (p ?? {})) {
    return { ok: false, error: 'v1 handoff payload rejected — v2 expects { chatId, goals: string[], breakers: {...} }' }
  }
  if (!p?.chatId || typeof p.chatId !== 'string') return { ok: false, error: 'chatId required (string)' }
  if (!Array.isArray(p.goals)) return { ok: false, error: 'goals required (string[])' }
  const goals = p.goals.filter((g): g is string => typeof g === 'string')
  const breakers: HandoffBreakers = (p.breakers && typeof p.breakers === 'object' ? p.breakers : {}) as HandoffBreakers
  return startHandoff({ chatId: p.chatId, goals, breakers }, win)
})
ipcMain.handle('handoff:stop', (_event, { runId }: { runId: string }) => {
  return { ok: stopHandoff(runId) }
})
ipcMain.handle('handoff:resume', (_event, { runId }: { runId: string }) => {
  return { ok: resumeHandoff(runId) }
})
ipcMain.handle('handoff:list', () => listRunningHandoffs())
ipcMain.handle('handoff:activeAgentIds', () => getActiveHandoffAgentIds())
ipcMain.handle('handoff:activeChatIds', () => getActiveHandoffChatIds())

// v2.4.0 updater — renderer can also trigger a manual check (e.g. from
// a Settings "Check now" button in the future). For now only the app
// menu wires it. Silent=false = surfaces "up to date" dialog too.
ipcMain.handle('updater:check', () => checkForUpdates(false))

/**
 * Build & install the application menu. Adds "Check for Updates…" to the
 * macOS app menu (under About) + standard Edit / View / Window items so
 * ⌘C/⌘V/⌘W etc. keep working. This function is a no-op if a menu
 * already exists — safe to call multiple times if needed.
 */
function installAppMenu(): void {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: 'Hive',
      submenu: [
        { role: 'about' },
        {
          label: 'Check for Updates…',
          click: () => { checkForUpdates(false).catch(() => {}) }
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  } else {
    // Windows / Linux fallback: put it under File → Check for Updates.
    template.push({
      label: 'File',
      submenu: [
        {
          label: 'Check for Updates…',
          click: () => { checkForUpdates(false).catch(() => {}) }
        },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  }

  template.push({ role: 'editMenu' })
  template.push({ role: 'viewMenu' })
  template.push({ role: 'windowMenu' })
  template.push({
    role: 'help',
    submenu: [
      {
        label: 'Hive on GitHub',
        click: () => { shell.openExternal('https://github.com/nocodevit/hive').catch(() => {}) }
      },
      {
        label: 'Release Notes',
        click: () => { shell.openExternal('https://github.com/nocodevit/hive/releases').catch(() => {}) }
      }
    ]
  })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// Skills scanning — recursively find all SKILL.md files
ipcMain.handle('skills:scan', () => {
  const skillsDir = join(app.getPath('home'), '.claude', 'skills')
  if (!existsSync(skillsDir)) return []
  const skills: { name: string; pack: string; path: string; description: string }[] = []

  function parseSkillMd(filePath: string): { name: string; description: string } | null {
    try {
      const content = readFileSync(filePath, 'utf-8')
      const nameMatch = content.match(/^name:\s*(.+)$/m)
      const descMatch = content.match(/description:\s*\|?\s*\n?\s*(.+)/m)
      if (!nameMatch) return null
      return {
        name: nameMatch[1].trim(),
        description: (descMatch?.[1] || '').trim().slice(0, 120)
      }
    } catch { return null }
  }

  try {
    const topEntries = readdirSync(skillsDir, { withFileTypes: true })
    for (const top of topEntries) {
      if (!top.isDirectory()) continue
      const topPath = join(skillsDir, top.name)
      const topSkill = join(topPath, 'SKILL.md')

      // Check for sub-skills (like gstack/review/SKILL.md)
      let foundSub = false
      try {
        const subEntries = readdirSync(topPath, { withFileTypes: true })
        for (const sub of subEntries) {
          if (!sub.isDirectory()) continue
          const subSkill = join(topPath, sub.name, 'SKILL.md')
          if (existsSync(subSkill)) {
            const parsed = parseSkillMd(subSkill)
            if (parsed) {
              skills.push({
                name: parsed.name,
                pack: top.name,
                path: join(topPath, sub.name),
                description: parsed.description
              })
              foundSub = true
            }
          }
        }
      } catch {}

      // If no sub-skills, check top-level SKILL.md
      if (!foundSub && existsSync(topSkill)) {
        const parsed = parseSkillMd(topSkill)
        if (parsed) {
          skills.push({
            name: parsed.name,
            pack: top.name,
            path: topPath,
            description: parsed.description
          })
        }
      }
    }
  } catch {}
  // Deduplicate by skill name — keep the first one found (sub-skill > standalone)
  const seen = new Set<string>()
  const unique = skills.filter(s => {
    if (seen.has(s.name)) return false
    seen.add(s.name)
    return true
  })
  return unique
})

app.whenReady().then(() => {
  if (butlerRoutineMode.headless) {
    if ('duplicate' in butlerRoutineMode) return
    // A scheduled run also keeps the Feishu session alive while Hive is closed.
    feishu.init()
    void feishu.keepAlive()
    return // [butler:mail-routines] --butler-routine run: no window
  }
  app.setName('Hive')
  electronApp.setAppUserModelId('com.hive.app')

  // Reap chat claude children orphaned by a prior Hive that died uncleanly,
  // before spawning anything new. Fixes the zombie-accumulation memory drain.
  reapOrphanedClaudeChildren()

  // Memory self-observation → ~/.hive/mem-log.jsonl. Hive kept no record of its
  // own memory, so "is it leaking?" meant ad-hoc ps sampling after the fact.
  // One snapshot/min (main heap + every Electron child's working set + cpu) turns
  // that into a real timeline: a leak is a monotonic climb, normal load isn't.
  // Best-effort — a log-write failure must never crash the app. UNTESTABLE: the
  // interval + fs append is glue; the snapshot shape is unit-tested (buildMemSample).
  const memLogTimer = setInterval(() => {
    try {
      const sample = buildMemSample(Date.now(), process.memoryUsage(), app.getAppMetrics())
      appendFileSync(join(DATA_DIR, MEM_LOG_FILENAME), JSON.stringify(sample) + '\n')
    } catch { /* diagnostics only — swallow */ }
  }, MEM_LOG_INTERVAL_MS)
  memLogTimer.unref()

  // v2.4.0: application menu with "Check for Updates…" — macOS convention
  // is under the app menu, below About. On other platforms we install
  // the same menu structure but macOS puts it in the top-most system bar.
  installAppMenu()

  // Fire a silent auto-check ~5s after startup so we don't slow app
  // launch. Only surfaces a dialog when there's actually a new release.
  setTimeout(() => { autoCheckIfDue().catch(() => {}) }, 5_000)

  // Catch every way a renderer or helper can die — these fire even when
  // there is no JS exception (SIGKILL, OOM, GPU process abort, etc.).
  // `render-process-gone` replaces the deprecated `crashed` event.
  app.on('render-process-gone', (_event, webContents, details) => {
    writeCrashLog('renderer-gone', {
      reason: details.reason,
      exitCode: details.exitCode,
      url: webContents.getURL?.()
    })
  })
  app.on('child-process-gone', (_event, details) => {
    writeCrashLog('child-process-gone', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      name: details.name,
      serviceName: details.serviceName
    })
  })

  // IPC entry so a renderer ErrorBoundary (or any caught throw) can
  // forward a stack trace into the same crash-log.jsonl. Without this,
  // a React render-throw caught by the boundary would leave no trace.
  ipcMain.handle('crash:report', (_e, payload: { kind: string; info: Record<string, unknown> }) => {
    writeCrashLog(payload?.kind || 'renderer-reported', payload?.info || {})
    return { ok: true }
  })

  // OAuth sign-in. Spawns `claude auth login` and streams stdout/stderr
  // to the renderer as `auth:output` events so the user can see the
  // device-code URL (and click it if claude's auto-open doesn't fire).
  // Resolves with the final exit code; renderer treats 0 as success.
  // The live `claude auth login` child, if one is running. `claude auth login`
  // is interactive: it waits on a paste-code that may never come (the user
  // closes the browser, or — for a region/country block — login can't help).
  // Without a handle to kill it, the renderer's promise never resolves and the
  // sign-in modal traps the user in 'in-progress' forever. auth:cancel kills it.
  let authChild: ReturnType<typeof spawn> | null = null
  ipcMain.handle('auth:login', () => {
    return new Promise<{ ok: boolean; code: number; error?: string }>((resolve) => {
      const child = spawn(claudeBin(), ['auth', 'login'], {
        env: process.env,
        stdio: ['pipe', 'pipe', 'pipe']
      })
      // One sign-in at a time: a newer one replaces one left waiting in another chat.
      authChild?.kill('SIGTERM')
      authChild = child
      // Dedupe browser-opens: claude prints the sign-in URL on stdout AND
      // stderr (and across chunks), so without this the browser opened twice.
      const openedUrls = new Set<string>()
      const broadcastAuth = (kind: 'stdout' | 'stderr', s: string) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('auth:output', { kind, text: s })
        }
        const url = authUrlToOpen(s, openedUrls)
        if (url) {
          openedUrls.add(url)
          shell.openExternal(url).catch(() => {})
        }
      }
      child.stdout.on('data', (c: Buffer) => broadcastAuth('stdout', c.toString('utf-8')))
      child.stderr.on('data', (c: Buffer) => broadcastAuth('stderr', c.toString('utf-8')))
      child.on('error', (err) => { if (authChild === child) authChild = null; resolve({ ok: false, code: -1, error: err.message }) })
      child.on('exit', (code) => { if (authChild === child) authChild = null; resolve({ ok: code === 0, code: code ?? -1 }) })
    })
  })

  ipcMain.handle('auth:logout', () => new Promise<{ ok: boolean; error?: string }>(resolve => {
    execFile(claudeBin(), ['auth', 'logout'], { timeout: 20_000, env: process.env }, (err, _out, stderr) =>
      resolve(err ? { ok: false, error: stderr.trim() || err.message } : { ok: true }))
  }))

  // Write a pasted authorization code to the live `claude auth login` child's
  // stdin. `claude auth login` normally finishes via a localhost browser
  // redirect, but when that callback can't be reached it prompts for a pasted
  // code — and Hive previously had NO input wired to the child's stdin, so the
  // sign-in hung forever at "Paste code here". The renderer reveals its input
  // only when expectsPasteCode() sees that prompt, then calls this.
  // UNTESTABLE: writes to a real child's stdin; the paste-prompt *detection* is
  // unit-tested (authPrompt.test.ts).
  ipcMain.handle('auth:submitCode', (_e, { code }: { code: string }): { ok: boolean; error?: string } => {
    if (!authChild || !authChild.stdin) return { ok: false, error: 'no_active_login' }
    try {
      authChild.stdin.write((code ?? '').trim() + '\n')
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e) }
    }
  })

  // Kill a hung `claude auth login` so the renderer can always escape the
  // sign-in modal. Best-effort: SIGTERM the child (its 'exit' handler resolves
  // the pending login promise). Safe to call when nothing is running.
  // UNTESTABLE: spawns/kills a real `claude auth login` child + keychain OAuth;
  // the *decision* of when to kill is unit-tested via dismissActionForAuthState
  // (dismiss-auth-state.test.ts). Manual reproducer in docs/manual-test-plan.md.
  ipcMain.handle('auth:cancel', (): { ok: boolean } => {
    if (authChild) {
      try { authChild.kill('SIGTERM') } catch { /* already gone */ }
      authChild = null
      return { ok: true }
    }
    return { ok: false }
  })

  // Is the claude CLI runnable by Hive? This is the only environment fact Hive
  // gates on. PATH is hydrated at boot (hydratePathFromShell), so the bare spawn
  // is usually the truth — but as defense-in-depth we also probe via an
  // interactive login shell, so a stale/failed hydration can never produce a
  // FALSE "not found" that wrongly blocks the app behind the install gate.
  // Headless (e2e) short-circuits to installed so the gate never blocks tests.
  function claudeCanRun(): boolean {
    const shell = process.env.SHELL || '/bin/zsh'
    // Absolute path resolved at boot is the strongest signal AND is exactly
    // what chat.ts will spawn — so a green gate now guarantees a spawnable
    // session (the two used to diverge). Probe strategies remain as fallback.
    const strategies = [
      { file: claudeBin(), args: ['--version'] },
      ...claudeProbeStrategies(shell)
    ]
    for (const { file, args } of strategies) {
      try {
        execFileSync(file, args, { timeout: 7000, stdio: 'ignore' })
        return true
      } catch {
        // Try the next probe strategy.
      }
    }
    return false
  }

  ipcMain.handle('claude:status', (): ClaudeStatus => {
    if (isHeadlessMode(process.env)) return claudeStatus(true)
    return claudeStatus(claudeCanRun())
  })

  // "Install for me" — run the official native installer (no node/npm), stream
  // its output to the renderer, then re-check. The installer drops claude at
  // ~/.local/bin/claude, so we make sure that dir is on the live PATH before
  // the re-check (mirrors what the user's shell rc would do on next launch).
  // UNTESTABLE: actually runs the official installer (network + writes to
  // ~/.local/bin). Can't run in unit/e2e without downloading. Component-side
  // behavior is covered by claude-gate.test.tsx; the subprocess is in
  // docs/manual-test-plan.md.
  ipcMain.handle('claude:install', (): Promise<{ ok: boolean }> => {
    return new Promise((resolve) => {
      const child = spawn('bash', ['-lc', CLAUDE_INSTALL_COMMAND], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const broadcast = (kind: 'stdout' | 'stderr', text: string) => {
        for (const w of BrowserWindow.getAllWindows()) {
          w.webContents.send('claude:install:output', { kind, text })
        }
      }
      child.stdout.on('data', (c: Buffer) => broadcast('stdout', c.toString('utf-8')))
      child.stderr.on('data', (c: Buffer) => broadcast('stderr', c.toString('utf-8')))
      child.on('error', (err) => {
        broadcast('stderr', err.message)
        resolve({ ok: false })
      })
      child.on('exit', () => {
        const localBin = join(app.getPath('home'), '.local', 'bin')
        const parts = (process.env.PATH ?? '').split(':')
        if (!parts.includes(localBin)) process.env.PATH = [localBin, ...parts].join(':')
        resolve({ ok: claudeCanRun() })
      })
    })
  })

  registerChatIpc()
  registerStorageIpc()

  // File-link click in HiveChat → open the file with the default app.
  // Used by Read/Edit/Write tool headers etc. (Reveal-in-Finder for
  // the same paths is already wired via the older `fs:revealInFinder`
  // handler — kept untouched for compatibility.) shell.openPath
  // returns "" on success, error string on failure.
  ipcMain.handle('fs:openPath', async (_e, { path }: { path: string }) => {
    if (!path) return { ok: false, error: 'no path' }
    const err = await shell.openPath(path)
    return err ? { ok: false, error: err } : { ok: true }
  })
  // Write port lock file — single source of truth for hive-report.sh
  const portLockFile = join(DATA_DIR, 'port.lock')
  const existingLock = existsSync(portLockFile) ? readFileSync(portLockFile, 'utf-8').trim().split('\n') : []
  const holder = existingLock.length >= 2 ? parseInt(existingLock[1]) : 0
  // A second Hive (another copy, a double launch) must not take the lock from
  // a running one: it cannot bind the port, and removing "its" lock at quit
  // left the first Hive unreachable to Butler.
  if (holder > 0 && holder !== process.pid && isHiveProcess(holder)) {
    console.log(`[Hive] PID ${holder} already holds port.lock, keeping it`)
    portLockLog(`kept pid ${holder}'s lock (second launch)`)
  } else {
    writeFileSync(portLockFile, `${HIVE_PORT}\n${process.pid}`)
    portLockLog(`wrote port ${HIVE_PORT}`)
  }
  statusServer.on('error', e => console.log(`[Hive] Status server: ${e.message}`))

  // Fit the Butler allow-list to the tools this owner's own MCP servers offer
  // (their credentials, from ~/.claude.json): now, then once a day.
  const refreshButlerTools = () => {
    const folder = butlerDir(DATA_DIR)
    void discoverTools(folder, claudeJsonPath(app.getPath('home')), s => createMcpClient(s).listTools().then(ts => ts.map(t => t.name)))
      .then(c => { if (existsSync(folder) && Object.keys(c.servers).length) installButlerFiles(butlerResourcesDir(), folder) })
      .catch(e => console.log(`[butler] tool discovery: ${e instanceof Error ? e.message : e}`))
  }
  // A new Hive brings new skill text: write the Butler files now, not only after tool discovery.
  try { if (existsSync(butlerDir(DATA_DIR))) installButlerFiles(butlerResourcesDir(), butlerDir(DATA_DIR)) } catch (e) { console.log(`[butler] install: ${e instanceof Error ? e.message : e}`) }
  // A skill the owner rewrote got a new shipped version: ask once (Overwrite / Keep mine / Save mine as a copy in Settings › Skills).
  try {
    if (existsSync(butlerDir(DATA_DIR))) {
      for (const u of newSkillUpdates({ defaultsDir: join(butlerResourcesDir(), 'skills'), butlerDir: butlerDir(DATA_DIR) }))
        void notifications.emit({ kind: 'butlerApproval', key: `skill:${u.id}:${u.version}`, title: `Skill updated · ${u.name} v${u.version}`, body: u.changes[0] ?? 'Review in Settings › Skills', target: { kind: 'skills' } })
    }
  } catch (e) { console.log(`[butler] skill updates: ${e instanceof Error ? e.message : e}`) }
  refreshButlerTools()
  setInterval(refreshButlerTools, 24 * 3600_000).unref?.()

  statusServer.listen(HIVE_PORT, '127.0.0.1', () => {
    // Create the butler token now so a client's very first call can read it.
    try { butlerToken() } catch {}
    console.log(`[Hive] Status server on http://127.0.0.1:${HIVE_PORT}`)
  })

  // Stuck task detection — poll every 60s, max 3 notifications per task
  // Stuck notification counter — persisted
  const STUCK_COUNT_FILE = join(DATA_DIR, 'stuck-count.json')
  function loadStuckCounts(): Record<string, number> {
    try { if (existsSync(STUCK_COUNT_FILE)) return JSON.parse(readFileSync(STUCK_COUNT_FILE, 'utf-8')) } catch {}
    return {}
  }
  function saveStuckCounts(counts: Record<string, number>) {
    try { writeFileSync(STUCK_COUNT_FILE, JSON.stringify(counts)) } catch {}
  }
  let stuckCounts = loadStuckCounts()
  const stuckNotifyCount = new Map<string, number>(Object.entries(stuckCounts))
  setInterval(() => {
    const d = loadData()
    const tgs = (d.taskGroups || []) as any[]
    for (const tg of tgs) {
      const tasks = listTasks(DATA_DIR, tg.projectId)
      const now = Date.now()
      // Resolve project + agent names for readable notifications
      const project = (d.projects || []).find((p: any) => p.id === tg.projectId) as any
      const projectName = project?.name || tg.projectId
      for (const task of tasks) {
        if ((task.status !== 'assigned' && task.status !== 'in_progress') || !task.assignedAt) continue
        // Skip agents waiting for 5h limit reset — they're not stuck, just paused
        if (task.owner && limitResets.has(task.owner)) continue
        // Reset counter when task status changes (done/blocked/abandoned clear the key)
        if (task.status === 'done' || task.status === 'blocked' || task.status === 'abandoned') {
          stuckNotifyCount.delete(task.id)
          continue
        }
        const elapsed = (now - new Date(task.assignedAt).getTime()) / 60000
        const limit = task.estimatedMinutes || 10
        if (elapsed > limit) {
          const count = stuckNotifyCount.get(task.id) || 0
          const workerAgent = (d.agents || []).find((a: any) => a.id === task.owner) as any
          const workerName = workerAgent?.name || task.owner || 'unknown'
          // Always log to dispatcher (silent polling)
          dispatchLog('stuck', `⏰ [${projectName}] ${task.id} "${task.title}" — ${Math.round(elapsed)}m elapsed (est. ${limit}m, notify ${count + 1}/3)`, task.owner || undefined)
          if (count < 3) {
            // First 3 times: notify human + ping worker
            sendToAgent(task.owner!, 'MSG', { ping: task.id, message: `Task ${task.id} exceeded estimated time (${limit}m). Status?` })
            void notifications.emit({
              kind: 'taskStuck', key: `stuck:${task.id}`, title: `Task stuck · ${workerName}`,
              body: `[${projectName}] ${task.id} "${task.title}" — ${Math.round(elapsed)}m (est. ${limit}m)`,
              target: { kind: 'agent', agentId: task.owner! }
            })
            stuckNotifyCount.set(task.id, count + 1)
            saveStuckCounts(Object.fromEntries(stuckNotifyCount))
          }
          // No longer bump assignedAt — let stuck tasks remain visible
        }
      }
    }
  }, 60000)

  // 5-hour whip: auto-restart agents after limit reset
  setInterval(() => {
    const now = Date.now()
    for (const [agentId, info] of limitResets) {
      if (info.whipScheduled) continue
      if (now < info.resetTime.getTime()) continue
      // Reset time has passed — whip the agent
      info.whipScheduled = true
      const term = terminals.get(agentId)
      if (!term) {
        dispatchLog('whip', `⚠️ Cannot whip ${agentId} — no terminal`, agentId)
        limitResets.delete(agentId)
        continue
      }
      dispatchLog('whip', `🔄 Whipping ${agentId} — limit reset, resuming session`, agentId)
      notifyHuman('Agent Whip', `Auto-restarting agent after 5h limit reset`)
      // Send Enter to dismiss any prompt, then resume claude session
      term.write('\r')
      setTimeout(() => {
        const t = terminals.get(agentId)
        if (t) t.write('claude -c\r')
      }, 2000)
      // Clean up after whip
      setTimeout(() => limitResets.delete(agentId), 10000)
    }
  }, 30000) // check every 30s for faster response after reset

  // Daily report trigger — schedule precisely at 00:01
  function scheduleDailyReport() {
    const now = new Date()
    const next = new Date(now)
    next.setHours(0, 1, 0, 0)
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)
    const ms = next.getTime() - now.getTime()
    setTimeout(() => {
      const dateStr = new Date().toISOString().slice(0, 10)
      const d = loadData()
      const tgs = (d.taskGroups || []) as any[]
      for (const tg of tgs) {
        if (!tg.dailyReportEnabled) continue
        const sent = sendToAgent(tg.managerId, 'HUMAN', { action: 'daily-report', date: dateStr })
        dispatchLog('daily-report', `📋 Triggered daily report for ${dateStr}`, tg.managerId)
        if (!sent) dispatchLog('daily-report', `⚠️ Manager terminal offline — daily report not sent`, tg.managerId)
      }
      scheduleDailyReport() // schedule next day
    }, ms)
  }
  scheduleDailyReport()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })
  startPtyHealthMonitor()

  createWindow()
  butler.restore()
  feishu.init()
  void feishu.keepAlive()
  setInterval(() => { void feishu.keepAlive() }, 6 * 3600_000).unref?.()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // Kill all terminals — full subtree, so a wedged claude can't outlive Hive
  // as an orphaned 99%-CPU process (see killProcessTree).
  for (const [, term] of terminals) {
    killProcessTree(term)
  }
  terminals.clear()
  // port.lock stays: on macOS closing the window leaves Hive running in the
  // Dock (its API, chats and Butler too), and the lock is how Butler finds it.
  // Removing it here made a phone Butler report "Hive is not running" for a
  // user who had only closed the window. It goes at quit (below).
  if (process.platform !== 'darwin') app.quit()
})

/** pid is a live Hive (packaged or dev Electron), not a reused pid. */
function isHiveProcess(pid: number): boolean {
  try {
    process.kill(pid, 0)
    const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf-8', timeout: 3000 })
    return /Hive|Electron/.test(cmd)
  } catch { return false }
}
/** Only the instance that wrote port.lock removes it (a forwarded second launch must not). */
function removeOwnPortLock(reason: string) {
  const portLockFile = join(DATA_DIR, 'port.lock')
  try {
    const pid = Number(readFileSync(portLockFile, 'utf-8').trim().split('\n')[1])
    if (pid === process.pid) { unlinkSync(portLockFile); portLockLog(`removed (${reason})`) }
  } catch { /* none */ }
}
/** ~/.hive/port-lock.log: when a user's Butler says "Hive is not running", this says why. */
function portLockLog(msg: string) {
  try { appendFileSync(join(DATA_DIR, 'port-lock.log'), `${new Date().toISOString()} pid ${process.pid} v${app.getVersion()} ${msg}\n`) } catch { /* diagnostics only */ }
}
app.on('will-quit', () => { remote.close(); removeOwnPortLock('quit') })

// Kill every chat `claude --print` child when Hive quits, so none orphan to
// launchd. before-quit covers Cmd-Q / app.quit / auto-update relaunch; the
// SIGTERM/SIGINT handlers cover a terminal kill or a controlled shutdown (the
// signals Electron does not always surface as before-quit). A hard SIGKILL/OOM
// can't run any of this — that case is swept on the NEXT launch by
// reapOrphanedClaudeChildren().
app.on('before-quit', () => {
  removeOwnPortLock('quit')
  try { killAllChatChildren() } catch { /* best-effort */ }
  try { butler.shutdown() } catch { /* best-effort */ }
  // Never leave the voice helper behind holding the microphone.
  try { speechProcess?.kill() } catch { /* best-effort */ }
})
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    removeOwnPortLock(sig)
    try { killAllChatChildren() } catch { /* best-effort */ }
    try { butler.shutdown() } catch { /* best-effort */ }
    try { speechProcess?.kill() } catch { /* best-effort */ }
    for (const [, term] of terminals) {
      try { killProcessTree(term) } catch { /* best-effort */ }
    }
    process.exit(0)
  })
}
