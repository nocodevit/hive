import { contextBridge, ipcRenderer } from 'electron'
import type { YearImage, YearProgress, YearState } from '../shared/year-review'

export type FeishuStatus =
  | { state: 'signed_out' }
  | { state: 'signing_in' }
  | { state: 'signed_in'; name: string; openId: string; scope: string; refreshExpiresAt: number }
  | { state: 'expired' }
  | { state: 'error'; error: string }

export type ButlerAgentRow = {
  agentId: string; agent: string; projectId: string; project: string
  role: string; note: string; chatLive: boolean; activity: 'working' | 'waiting' | 'off'; updatedAt: number
  /** Mid-turn, but blocked on a question or permission (only from butler.agents). */
  asks?: boolean
}

export type ApprovalItem = {
  id: string; kind: string; title: string; subtitle: string; draft: string
  payload: Record<string, unknown>; action: string; status: string; createdAt: number; resolvedAt?: number; error?: string
}

export type ButlerSetup = { marks: Record<string, 'done' | 'skipped'>; cardHidden: boolean }

export type ButlerState = {
  enabled: boolean
  status: 'off' | 'starting' | 'needs_trust' | 'connected' | 'error'
  url?: string
  error?: string
}

// [butler:wake]
export type RemoteView = {
  enabled: boolean; listening: boolean; address: string; port: number; listenError: string
  tailscale: { installed: boolean; state: string; selfName?: string; selfIp?: string; selfLogin?: string; error?: string }
  devices: Array<{ id: string; name: string; ips: string[]; login: string; userName: string; online: boolean; os: string; allowed: { name: string; login: string; mode: 'ask' | 'auto'; port?: number } | null }>
  allowed: Array<{ id: string; name: string; login: string; mode: 'ask' | 'auto'; port?: number; device: unknown }>
  log: Array<{ id: string; at: number; dir: 'in' | 'out'; peerId: string; peerName: string; text: string; result: string }>
}
export type WakeState = { enabled: boolean; status: 'off' | 'starting' | 'listening' | 'error'; error?: string }
export type WakePlan =
  | { kind: 'agent'; row: ButlerAgentRow; text: string }
  | { kind: 'no_session'; row: ButlerAgentRow; text: string }
  | { kind: 'ambiguous'; name: string; project?: string; candidates: ButlerAgentRow[]; text: string }
  | { kind: 'not_found'; name: string; project?: string; candidates: ButlerAgentRow[]; text: string }
  | { kind: 'butler'; live: boolean; text: string }
  | { kind: 'empty' }
export type WakeProposal = { id: string; heard: string; plan: WakePlan }
export type WakeEvent =
  | { type: 'state'; state: WakeState }
  | { type: 'wake' } | { type: 'cancel' } | { type: 'timeout' }
  | { type: 'proposal'; proposal: WakeProposal }
export type WakeSendResult = { ok: true; to: string } | { ok: false; error: string }

type TelegramStep = { ok: true; status: import('../shared/notify').TelegramStatus } | { ok: false; error: string }

const api = {
  pty: {
    create: (id: string, cwd?: string) => ipcRenderer.invoke('pty:create', { id, cwd }),
    write: (id: string, data: string) => ipcRenderer.invoke('pty:write', { id, data }),
    resize: (id: string, cols: number, rows: number) =>
      ipcRenderer.invoke('pty:resize', { id, cols, rows }),
    kill: (id: string) => ipcRenderer.invoke('pty:kill', { id }),
    hasAgentSession: (id: string) =>
      ipcRenderer.invoke('pty:hasAgentSession', { id }) as Promise<{ alive: boolean; error?: string }>,
    onData: (id: string, cb: (data: string) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: string) => cb(data)
      ipcRenderer.on(`pty:data:${id}`, handler)
      return () => ipcRenderer.removeListener(`pty:data:${id}`, handler)
    },
    onExit: (id: string, cb: (code: number) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, code: number) => cb(code)
      ipcRenderer.on(`pty:exit:${id}`, handler)
      return () => ipcRenderer.removeListener(`pty:exit:${id}`, handler)
    }
  },
  dialog: {
    selectFolder: (title?: string) => ipcRenderer.invoke('dialog:selectFolder', { title }),
    selectFiles: () => ipcRenderer.invoke('dialog:selectFiles') as Promise<string[]>
  },
  data: {
    load: () => ipcRenderer.invoke('data:load'),
    save: (data: Record<string, unknown>) => ipcRenderer.invoke('data:save', data)
  },
  tasks: {
    list: (projectId: string) => ipcRenderer.invoke('tasks:list', { projectId })
  },
  dispatcher: {
    loadLog: () => ipcRenderer.invoke('dispatcher:loadLog') as Promise<any[]>,
    clearLog: (keepAfter?: string) => ipcRenderer.invoke('dispatcher:clearLog', { keepAfter }) as Promise<any[]>,
  },
  inbox: {
    list: (projectId: string) => ipcRenderer.invoke('inbox:list', { projectId }) as Promise<{ agentId: string; messages: any[] }[]>,
  },
  fs: {
    hasGit: (path: string) => ipcRenderer.invoke('fs:hasGit', { path }),
    scanFiles: (dirPath: string, limit?: number) => ipcRenderer.invoke('fs:scanFiles', { dirPath, limit }),
    revealInFinder: (filePath: string) => ipcRenderer.invoke('fs:revealInFinder', { filePath }),
    openPath: (path: string) => ipcRenderer.invoke('fs:openPath', { path }) as Promise<{ ok: boolean; error?: string }>,
    readFile: (filePath: string) => ipcRenderer.invoke('fs:readFile', { filePath }) as Promise<string | null>,
    writeFile: (filePath: string, content: string) => ipcRenderer.invoke('fs:writeFile', { filePath, content }) as Promise<boolean>
  },
  git: {
    currentBranch: (cwd: string) => ipcRenderer.invoke('git:currentBranch', { cwd }) as Promise<string>,
    commitHistory: (cwd: string, days: number) => ipcRenderer.invoke('git:commitHistory', { cwd, days }) as Promise<Record<string, number>>,
    createTargetBranch: (repoPath: string, branch: string) =>
      ipcRenderer.invoke('git:createTargetBranch', { repoPath, branch }) as Promise<{ ok: boolean; existed?: boolean; error?: string }>,
    worktreeAdd: (repoPath: string, agentId: string, agentName: string) =>
      ipcRenderer.invoke('git:worktreeAdd', { repoPath, agentId, agentName }),
    worktreeRemove: (repoPath: string, worktreePath: string) =>
      ipcRenderer.invoke('git:worktreeRemove', { repoPath, worktreePath }),
    worktreeList: (repoPath: string) =>
      ipcRenderer.invoke('git:worktreeList', { repoPath }),
    clone: (url: string, destPath: string, token?: string, provider?: string) =>
      ipcRenderer.invoke('git:clone', { url, destPath, token, provider }) as Promise<{ ok: boolean; path?: string; name?: string; error?: string }>,
    createIntegration: (repoPath: string, batchNum: number, workerBranches: string[]) =>
      ipcRenderer.invoke('git:createIntegration', { repoPath, batchNum, workerBranches })
  },
  system: {
    username: () => ipcRenderer.invoke('system:username') as Promise<string>
  },
  auth: {
    login: () => ipcRenderer.invoke('auth:login') as Promise<{ ok: boolean; code: number; error?: string }>,
    logout: () => ipcRenderer.invoke('auth:logout') as Promise<{ ok: boolean; error?: string }>,
    cancel: () => ipcRenderer.invoke('auth:cancel') as Promise<{ ok: boolean }>,
    submitCode: (code: string) => ipcRenderer.invoke('auth:submitCode', { code }) as Promise<{ ok: boolean; error?: string }>,
    onOutput: (cb: (payload: { kind: 'stdout' | 'stderr'; text: string }) => void) => {
      const handler = (_e: any, data: { kind: 'stdout' | 'stderr'; text: string }) => cb(data)
      ipcRenderer.on('auth:output', handler)
      return () => ipcRenderer.removeListener('auth:output', handler)
    }
  },
  crash: {
    report: (kind: string, info: Record<string, unknown>) =>
      ipcRenderer.invoke('crash:report', { kind, info }) as Promise<{ ok: boolean }>
  },
  settings: {
    get: (key: string) => ipcRenderer.invoke('settings:get', { key }) as Promise<any>,
    set: (key: string, value: unknown) => ipcRenderer.invoke('settings:set', { key, value }) as Promise<boolean>,
    addClaudeAllowRule: (rulesOrSuggestion: { toolName: string; ruleContent: string }[] | { rules?: any; type?: string; mode?: string; directories?: string[]; destination?: string }) => {
      // Two call modes for back-compat:
      //   - array of rules (old) → wrapped as { rules }
      //   - full suggestion object (new) → wrapped as { suggestion }
      const payload = Array.isArray(rulesOrSuggestion)
        ? { rules: rulesOrSuggestion }
        : { suggestion: rulesOrSuggestion }
      return ipcRenderer.invoke('settings:addClaudeAllowRule', payload) as Promise<{ ok: boolean; added?: number; error?: string }>
    }
  },
  chat: {
    start: (id: string, opts: { cwd?: string; agent?: string; name?: string; continueSession?: boolean; rebaseOnStart?: boolean; resumeSid?: string; forkSession?: boolean; forceCompact?: boolean }) =>
      ipcRenderer.invoke('chat:start', { id, ...opts }) as Promise<{ ok: boolean; compacted?: boolean; error?: string }>,
    // agentIds whose --print child is live right now — renderer seeds these as
    // non-gray at boot instead of the blanket 'done' reset.
    liveAgents: () => ipcRenderer.invoke('chat:liveAgents') as Promise<string[]>,
    getPrevSessionInfo: (cwd: string, chatId?: string) =>
      ipcRenderer.invoke('chat:getPrevSessionInfo', { cwd, chatId }) as Promise<{ sid: string; model: string; contextSize: string; peakInputTokens: number; lastActiveMs: number; cwd: string } | null>,
    getRecentSessions: (cwd: string, limit?: number) =>
      ipcRenderer.invoke('chat:getRecentSessions', { cwd, limit }) as Promise<{
        sid: string
        title: string
        preview: string
        lastActiveMs: number
        ctxPct: number
        totalTokens: number
      }[]>,
    scrapeContext: (id: string, force?: boolean) =>
      ipcRenderer.invoke('chat:scrapeContext', { id, force: !!force }) as Promise<{
        ok: boolean
        error?: string
        data?: {
          model: string
          totalTokens: number
          totalLimit: number
          totalPct: number
          categories: { name: string; tokens: number; pct: number }[]
          mcpTools: { name: string; server?: string; tokens: number }[]
          customAgents: { name: string; tokens: number }[]
          memoryFiles: { name: string; tokens: number }[]
          skills: { name: string; source?: string; tokens: number }[]
          scrapedAtMs: number
        }
      }>,
    send: (id: string, text: string) =>
      ipcRenderer.invoke('chat:send', { id, text }) as Promise<{ ok: boolean; error?: string }>,
    discussWith: (agentId: string, text: string) => ipcRenderer.invoke('chat:discussWith', agentId, text) as Promise<{ ok: boolean; error?: string }>,
    sendAsUser: (id: string, text: string) =>
      ipcRenderer.invoke('chat:sendAsUser', { id, text }) as Promise<{ ok: boolean; error?: string }>,
    respondPermission: (id: string, requestId: string, decision: 'allow' | 'deny', input?: Record<string, unknown>, denyMessage?: string) =>
      ipcRenderer.invoke('chat:respondPermission', { id, requestId, decision, input, denyMessage }) as Promise<{ ok: boolean; error?: string }>,
    allowToolForSession: (id: string, toolName: string) =>
      ipcRenderer.invoke('chat:allowToolForSession', { id, toolName }) as Promise<{ ok: boolean; error?: string }>,
    stop: (id: string) => ipcRenderer.invoke('chat:stop', { id }) as Promise<{ ok: boolean }>,
    loadOlder: (id: string, batch?: number) =>
      ipcRenderer.invoke('chat:loadOlder', { id, batch }) as Promise<{ loaded: number; hasOlder: boolean; error?: string }>,
    startRemoteControl: (id: string) =>
      ipcRenderer.invoke('chat:startRemoteControl', { id }) as Promise<{ ok: boolean; sid?: string; error?: string }>,
    resumeFromRemoteControl: (id: string) =>
      ipcRenderer.invoke('chat:resumeFromRemoteControl', { id }) as Promise<{ ok: boolean; sid?: string; error?: string }>,
    setModel: (id: string, model: string | null) => ipcRenderer.invoke('chat:setModel', id, model) as Promise<{ ok: boolean; live: boolean; error?: string }>,
    getModel: (id: string) => ipcRenderer.invoke('chat:getModel', id) as Promise<string | null>,
    interrupt: (id: string) =>
      ipcRenderer.invoke('chat:interrupt', { id }) as Promise<{ ok: boolean; error?: string }>,
    compact: (id: string) =>
      ipcRenderer.invoke('chat:compact', { id }) as Promise<{ ok: boolean; error?: string }>,
    resumeSmart: (id: string) =>
      ipcRenderer.invoke('chat:resumeSmart', { id }) as Promise<{ ok: boolean; sid?: string; compacted?: boolean; error?: string }>,
    startWithSummary: (id: string) =>
      ipcRenderer.invoke('chat:startWithSummary', { id }) as Promise<{ ok: boolean; error?: string }>,
    cancelAutoContinue: (id: string) =>
      ipcRenderer.invoke('chat:cancelAutoContinue', { id }) as Promise<{ ok: boolean }>,
    onAutoContinue: (id: string, cb: (payload: { at: number } | null) => void) => {
      const handler = (_e: any, data: any) => cb(data)
      ipcRenderer.on(`chat:autoContinue:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:autoContinue:${id}`, handler)
    },
    onRcOutput: (id: string, cb: (data: string) => void) => {
      const handler = (_e: any, data: string) => cb(data)
      ipcRenderer.on(`chat:rc_output:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:rc_output:${id}`, handler)
    },
    onRcExit: (id: string, cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on(`chat:rc_exit:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:rc_exit:${id}`, handler)
    },
    onEvent: (id: string, cb: (ev: any) => void) => {
      const handler = (_e: any, data: any) => cb(data)
      ipcRenderer.on(`chat:event:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:event:${id}`, handler)
    },
    listUnclosed: () => ipcRenderer.invoke('chat:listUnclosed') as Promise<Array<{
      agentId: string; agent: string; project: string; lastTask: string; lastActiveMs: number
      contextSize: string; peakInputTokens: number; hasSession: boolean
    }>>,
    resolveUnclosed: () => ipcRenderer.invoke('chat:resolveUnclosed') as Promise<{ ok: boolean }>,
    /** True once after an update restart: resume the open chats without asking. */
    takeResumeAfterUpdate: () => ipcRenderer.invoke('chat:takeResumeAfterUpdate') as Promise<boolean>,
    onExternalUser: (id: string, cb: (payload: { text: string }) => void) => {
      const handler = (_e: any, data: { text: string }) => cb(data)
      ipcRenderer.on(`chat:externalUser:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:externalUser:${id}`, handler)
    },
    onPrepend: (id: string, cb: (payload: { events: any[]; hasOlder: boolean }) => void) => {
      const handler = (_e: any, data: any) => cb(data)
      ipcRenderer.on(`chat:prepend:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:prepend:${id}`, handler)
    },
    onStderr: (id: string, cb: (line: string) => void) => {
      const handler = (_e: any, data: string) => cb(data)
      ipcRenderer.on(`chat:stderr:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:stderr:${id}`, handler)
    },
    onExit: (id: string, cb: (code: number) => void) => {
      const handler = (_e: any, code: number) => cb(code)
      ipcRenderer.on(`chat:exit:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:exit:${id}`, handler)
    },
    onUsage: (id: string, cb: (usage: any) => void) => {
      const handler = (_e: any, data: any) => cb(data)
      ipcRenderer.on(`chat:usage:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:usage:${id}`, handler)
    },
    // Watchdog signal: emitted once when /compact has been running
    // > 5 min AND claude hasn't output a byte in > 60s. Renderer shows
    // a Cancel button — onClick should `window.api.chat.stop(id)` and
    // clear pendingPermissions / pendingQuestion.
    onCompactStuck: (id: string, cb: (payload: { elapsedMs: number; lastOutputAgeMs: number }) => void) => {
      const handler = (_e: any, data: any) => cb(data)
      ipcRenderer.on(`chat:compactStuck:${id}`, handler)
      return () => ipcRenderer.removeListener(`chat:compactStuck:${id}`, handler)
    }
  },
  storage: {
    claudeLogStats: (retentionDays: number) =>
      ipcRenderer.invoke('storage:claudeLogStats', { retentionDays }) as Promise<{
        totalFiles: number; totalBytes: number
        mainFiles: number; mainBytes: number
        subagentFiles: number; subagentBytes: number
        staleFiles: number; staleBytes: number
        staleMainFiles: number; staleMainBytes: number
        staleSubagentFiles: number; staleSubagentBytes: number
        topStale: { path: string; bytes: number; mtimeMs: number }[]
      }>,
    cleanClaudeLogs: (retentionDays: number, dryRun: boolean) =>
      ipcRenderer.invoke('storage:cleanClaudeLogs', { retentionDays, dryRun }) as Promise<{
        deletedFiles: number; deletedBytes: number; removedDirs: number; errors: string[]
      }>
  },
  claude: {
    auth: () => ipcRenderer.invoke('claude:auth') as Promise<{ ok: boolean; loggedIn: boolean; authMethod: string; error?: string }>,
    status: () =>
      ipcRenderer.invoke('claude:status') as Promise<{ installed: boolean; installCommand: string }>,
    install: () => ipcRenderer.invoke('claude:install') as Promise<{ ok: boolean }>,
    onInstallOutput: (cb: (data: { kind: 'stdout' | 'stderr'; text: string }) => void) => {
      const handler = (_: any, data: { kind: 'stdout' | 'stderr'; text: string }) => cb(data)
      ipcRenderer.on('claude:install:output', handler)
      return () => ipcRenderer.removeListener('claude:install:output', handler)
    }
  },
  /** The Botanic skin's title bar is taller; the traffic lights follow. */
  setTallBar: (tall: boolean) => ipcRenderer.send('window:tall-bar', tall),
  /** A short message from Hive (e.g. a manual update check), shown in Hive's own dialog. */
  onNotice: (cb: (n: { title: string; message: string }) => void) => {
    const handler = (_e: any, n: { title: string; message: string }) => cb(n)
    ipcRenderer.on('hive:notice', handler)
    return () => ipcRenderer.removeListener('hive:notice', handler)
  },
  butler: {
    onStartAgent: (cb: (payload: { agentId: string; mode: 'resume' | 'new' }) => void) => {
      const handler = (_e: any, data: { agentId: string; mode: 'resume' | 'new' }) => cb(data)
      ipcRenderer.on('butler:startAgent', handler)
      return () => ipcRenderer.removeListener('butler:startAgent', handler)
    },
    /** Remote View changed the note on an agent ('' removes it). */
    onSetNote: (cb: (payload: { agentId: string; note: string }) => void) => {
      const handler = (_e: any, data: { agentId: string; note: string }) => cb(data)
      ipcRenderer.on('remoteView:setNote', handler)
      return () => ipcRenderer.removeListener('remoteView:setNote', handler)
    },
    /** Remote View sent Butler a message while its chat is off: mount (and so resume) it. */
    onMountChat: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('butler:mountChat', handler)
      return () => ipcRenderer.removeListener('butler:mountChat', handler)
    },
    state: () => ipcRenderer.invoke('butler:state') as Promise<ButlerState>,
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('butler:setEnabled', enabled) as Promise<ButlerState>,
    confirmTrust: () => ipcRenderer.invoke('butler:confirmTrust') as Promise<{ ok: boolean }>,
    retry: () => ipcRenderer.invoke('butler:retry') as Promise<ButlerState>,
    shouldOffer: () => ipcRenderer.invoke('butler:shouldOffer') as Promise<boolean>,
    folder: () => ipcRenderer.invoke('butler:folder') as Promise<string>,
    setup: () => ipcRenderer.invoke('butler:setup') as Promise<ButlerSetup>,
    markSetup: (step: string, mark: 'done' | 'skipped' | null) => ipcRenderer.invoke('butler:markSetup', step, mark) as Promise<ButlerSetup>,
    hideSetupCard: (hidden: boolean) => ipcRenderer.invoke('butler:hideSetupCard', hidden) as Promise<ButlerSetup>,
    profile: () => ipcRenderer.invoke('butler:profile') as Promise<Record<string, string>>,
    saveProfile: (p: Record<string, string>) => ipcRenderer.invoke('butler:saveProfile', p) as Promise<Record<string, string>>,
    pinned: () => ipcRenderer.invoke('butler:pinned') as Promise<boolean>,
    setPinned: (v: boolean) => ipcRenderer.invoke('butler:setPinned', v) as Promise<boolean>,
    agents: () => ipcRenderer.invoke('butler:agents') as Promise<ButlerAgentRow[]>,
    lastTurns: () => ipcRenderer.invoke('butler:lastTurns') as Promise<Record<string, { task: string; reply: string; at: number }>>,
    offerAnswered: () => ipcRenderer.invoke('butler:offerAnswered') as Promise<{ ok: boolean }>,
    onState: (cb: (s: ButlerState) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: ButlerState) => cb(s)
      ipcRenderer.on('butler:state', handler)
      return () => ipcRenderer.removeListener('butler:state', handler)
    }
  },
  todos: {
    list: () => ipcRenderer.invoke('todos:list'),
    add: (input: { title: string; due?: string; priority?: 1 | 2 | 3 }) => ipcRenderer.invoke('todos:add', input),
    setStatus: (id: string, status: 'open' | 'done' | 'dropped') => ipcRenderer.invoke('todos:setStatus', id, status) as Promise<boolean>,
    note: (id: string, text: string) => ipcRenderer.invoke('todos:note', id, text) as Promise<boolean>,
    setDue: (ids: string[], due: string) => ipcRenderer.invoke('todos:setDue', ids, due) as Promise<number>,
    setPriority: (ids: string[], p: 1 | 2 | 3) => ipcRenderer.invoke('todos:setPriority', ids, p) as Promise<number>,
    fromApproval: (id: string, note?: string) => ipcRenderer.invoke('todos:fromApproval', id, note),
    sendBack: (id: string, note: string) => ipcRenderer.invoke('todos:sendBack', id, note) as Promise<{ ok: boolean; error?: string }>,
    onChange: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('todos:changed', handler)
      return () => ipcRenderer.removeListener('todos:changed', handler)
    }
  },
  approvals: {
    list: () => ipcRenderer.invoke('approvals:list') as Promise<ApprovalItem[]>,
    history: () => ipcRenderer.invoke('approvals:history') as Promise<ApprovalItem[]>,
    approve: (id: string, draft?: string) => ipcRenderer.invoke('approvals:approve', id, draft) as Promise<{ ok: boolean; error?: string }>,
    reject: (id: string) => ipcRenderer.invoke('approvals:reject', id) as Promise<boolean>,
    reopen: (id: string) => ipcRenderer.invoke('approvals:reopen', id) as Promise<boolean>,
    onChange: (cb: (pending: ApprovalItem[]) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, p: ApprovalItem[]) => cb(p)
      ipcRenderer.on('approvals:changed', handler)
      return () => ipcRenderer.removeListener('approvals:changed', handler)
    }
  },
  // [butler:skills]
  butlerSkills: {
    profilePreview: (p: Record<string, string>) => ipcRenderer.invoke('butler:profilePreview', p),
    list: () => ipcRenderer.invoke('butlerSkills:list'),
    get: (id: string) => ipcRenderer.invoke('butlerSkills:get', id),
    saveOverlay: (id: string, overlay: unknown) => ipcRenderer.invoke('butlerSkills:saveOverlay', id, overlay),
    saveOverride: (id: string, md: string) => ipcRenderer.invoke('butlerSkills:saveOverride', id, md),
    reset: (id: string) => ipcRenderer.invoke('butlerSkills:reset', id),
    ackDefault: (id: string) => ipcRenderer.invoke('butlerSkills:ackDefault', id),
    useDefault: (id: string) => ipcRenderer.invoke('butlerSkills:useDefault', id),
    saveNew: (id: string) => ipcRenderer.invoke('butlerSkills:saveNew', id),
    merge: (id: string) => ipcRenderer.invoke('butlerSkills:merge', id),
    compare: (id: string) => ipcRenderer.invoke('butlerSkills:compare', id),
    tryIt: (id: string, sample: string, md?: string) => ipcRenderer.invoke('butlerSkills:try', id, sample, md),
    propose: (id: string, request: string) => ipcRenderer.invoke('butlerSkills:propose', id, request),
    reveal: (id: string) => ipcRenderer.invoke('butlerSkills:reveal', id)
  },

  // [butler:mail-routines]
  mail: {
    list: () => ipcRenderer.invoke('mail:list'),
    test: (input: unknown) => ipcRenderer.invoke('mail:test', input),
    save: (input: unknown) => ipcRenderer.invoke('mail:save', input),
    remove: (id: string) => ipcRenderer.invoke('mail:remove', id),
    sortNow: () => ipcRenderer.invoke('mail:sortNow'),
    answer: (id: string, text: string) => ipcRenderer.invoke('mail:answer', id, text),
    openHelp: (presetId: string) => ipcRenderer.invoke('mail:openHelp', presetId)
  },
  jira: {
    get: () => ipcRenderer.invoke('jira:get'),
    save: (settings: unknown) => ipcRenderer.invoke('jira:save', settings),
    discover: () => ipcRenderer.invoke('jira:discover'),
    saveConnection: (conn: unknown, token?: string | null) => ipcRenderer.invoke('jira:saveConnection', conn, token),
    testConnection: (conn: unknown, token?: string) => ipcRenderer.invoke('jira:testConnection', conn, token)
  },
  routines: {
    get: () => ipcRenderer.invoke('routines:get'),
    save: (settings: unknown) => ipcRenderer.invoke('routines:save', settings),
    run: (id: string) => ipcRenderer.invoke('routines:run', id)
  },
  journal: {
    day: (date?: string) => ipcRenderer.invoke('journal:day', date),
    dates: () => ipcRenderer.invoke('journal:dates'),
    toggle: (date: string, index: number, text: string, done: boolean) => ipcRenderer.invoke('journal:toggle', date, index, text, done),
    ignore: (date: string, index: number, text: string) => ipcRenderer.invoke('journal:ignore', date, index, text)
  },

  // [butler:feishu-agent-calendar]
  feishuAgent: {
    get: () => ipcRenderer.invoke('feishuAgent:get') as Promise<import('./feishuAgentTypes').FeishuAgentView>,
    set: (patch: Partial<import('./feishuAgentTypes').FeishuAgentSettings>) => ipcRenderer.invoke('feishuAgent:set', patch) as Promise<import('./feishuAgentTypes').FeishuAgentView>,
    log: () => ipcRenderer.invoke('feishuAgent:log'),
    scanNow: () => ipcRenderer.invoke('feishuAgent:scanNow') as Promise<{ ok: boolean; handled: number; error?: string }>,
    setPerson: (id: string, relation: string) => ipcRenderer.invoke('feishuAgent:setPerson', id, relation) as Promise<import('./feishuAgentTypes').FeishuLogEntry[]>,
    recall: (id: string) => ipcRenderer.invoke('feishuAgent:recall', id) as Promise<{ ok: boolean; error?: string }>,
    onChange: (cb: () => void) => {
      const handler = () => cb()
      ipcRenderer.on('feishuAgent:changed', handler)
      return () => ipcRenderer.removeListener('feishuAgent:changed', handler)
    }
  },
  calendar: {
    get: () => ipcRenderer.invoke('calendar:get') as Promise<import('./feishuAgentTypes').CalendarSettings>,
    set: (patch: Partial<import('./feishuAgentTypes').CalendarSettings>) => ipcRenderer.invoke('calendar:set', patch) as Promise<import('./feishuAgentTypes').CalendarSettings>,
    allowMac: () => ipcRenderer.invoke('calendar:allowMac') as Promise<{ ok: boolean; granted: boolean; error?: string }>,
    agenda: (date?: string) => ipcRenderer.invoke('calendar:agenda', date) as Promise<import('./feishuAgentTypes').DayAgenda>
  },

  year: {
    state: (year: number) => ipcRenderer.invoke('year:state', year) as Promise<YearState>,
    seen: (year: number) => ipcRenderer.invoke('year:seen', year) as Promise<YearState>,
    count: (year: number) => ipcRenderer.invoke('year:count', year) as Promise<{ ok: true; value: YearState } | { ok: false; error: string }>,
    write: (year: number) => ipcRenderer.invoke('year:write', year) as Promise<{ ok: true; value: YearState } | { ok: false; error: string }>,
    image: (o: YearImage) => ipcRenderer.invoke('year:image', o) as Promise<{ ok: true; value: string } | { ok: false; error: string }>,
    reveal: (path: string) => ipcRenderer.invoke('fs:revealInFinder', { filePath: path }) as Promise<void>,
    onProgress: (cb: (p: YearProgress) => void) => {
      const h = (_: unknown, p: YearProgress) => cb(p)
      ipcRenderer.on('year:progress', h)
      return () => { ipcRenderer.removeListener('year:progress', h) }
    }
  },
  overview: {
    agents: () => ipcRenderer.invoke('overview:agents') as Promise<import('../main/remoteView/server').ViewAgent[]>,
    answer: (agentId: string, requestId: string, answers: (string | string[])[]) => ipcRenderer.invoke('overview:answer', agentId, requestId, answers) as Promise<{ ok: boolean; error?: string }>,
    permit: (agentId: string, requestId: string, allow: boolean) => ipcRenderer.invoke('overview:permit', agentId, requestId, allow) as Promise<{ ok: boolean; error?: string }>
  },
  remoteView: {
    state: () => ipcRenderer.invoke('remoteView:state') as Promise<RemoteViewState>,
    setEnabled: (on: boolean) => ipcRenderer.invoke('remoteView:setEnabled', on) as Promise<RemoteViewState>,
    setReplies: (on: boolean) => ipcRenderer.invoke('remoteView:setReplies', on) as Promise<RemoteViewState>,
    newCode: () => ipcRenderer.invoke('remoteView:newCode') as Promise<{ code: string; expires: number }>,
    revoke: (id: string) => ipcRenderer.invoke('remoteView:revoke', id) as Promise<RemoteViewState>,
    rename: (id: string, name: string) => ipcRenderer.invoke('remoteView:rename', id, name) as Promise<RemoteViewState>,
    onChange: (cb: (v: RemoteViewState) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, v: RemoteViewState) => cb(v)
      ipcRenderer.on('remoteView:changed', handler)
      return () => ipcRenderer.removeListener('remoteView:changed', handler)
    }
  },
  remote: {
    view: () => ipcRenderer.invoke('remote:view') as Promise<RemoteView>,
    refresh: () => ipcRenderer.invoke('remote:refresh') as Promise<RemoteView>,
    setEnabled: (on: boolean) => ipcRenderer.invoke('remote:setEnabled', on) as Promise<{ ok: boolean; error?: string; message: string; view: RemoteView }>,
    setPeer: (id: string, peer: { name?: string; mode?: 'ask' | 'auto'; port?: number } | null) => ipcRenderer.invoke('remote:setPeer', id, peer) as Promise<RemoteView>,
    setPort: (port: number) => ipcRenderer.invoke('remote:setPort', port) as Promise<{ ok: boolean; error?: string; view: RemoteView }>,
    openTailscale: (what: 'app' | 'download') => ipcRenderer.invoke('remote:openTailscale', what) as Promise<void>,
    onChange: (cb: (v: RemoteView) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, v: RemoteView) => cb(v)
      ipcRenderer.on('remote:changed', handler)
      return () => ipcRenderer.removeListener('remote:changed', handler)
    },
    onChat: (cb: (e: import('../shared/remote-message').RemoteChatEvent) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, v: import('../shared/remote-message').RemoteChatEvent) => cb(v)
      ipcRenderer.on('remote:chat', handler)
      return () => ipcRenderer.removeListener('remote:chat', handler)
    }
  },
  // [butler:wake]
  wake: {
    state: () => ipcRenderer.invoke('wake:state') as Promise<WakeState>,
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('wake:setEnabled', enabled) as Promise<WakeState>,
    send: (id: string, agentId?: string) => ipcRenderer.invoke('wake:send', id, agentId) as Promise<WakeSendResult>,
    dismiss: (id: string) => ipcRenderer.invoke('wake:dismiss', id) as Promise<{ ok: boolean }>,
    onEvent: (cb: (ev: WakeEvent) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, ev: WakeEvent) => cb(ev)
      ipcRenderer.on('wake:event', handler)
      return () => ipcRenderer.removeListener('wake:event', handler)
    }
  },

  notify: {
    get: () => ipcRenderer.invoke('notify:get') as Promise<import('../shared/notify').NotifyView>,
    save: (settings: import('../shared/notify').NotifySettings) => ipcRenderer.invoke('notify:save', settings) as Promise<import('../shared/notify').NotifyView>,
    test: () => ipcRenderer.invoke('notify:test') as Promise<{ ok: boolean; shown: boolean }>,
    openSystemSettings: () => ipcRenderer.invoke('notify:openSystemSettings') as Promise<{ ok: boolean }>,
    /** Where the owner is looking ('agent:<id>', 'approvals', 'routines', ''): no popup for that place while focused. */
    setPlace: (place: string) => ipcRenderer.send('notify:place', place),
    onOpen: (cb: (target: import('../shared/notify').NotifyTarget) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, t: import('../shared/notify').NotifyTarget) => cb(t)
      ipcRenderer.on('notify:open', handler)
      return () => ipcRenderer.removeListener('notify:open', handler)
    }
  },
  telegram: {
    openBotFather: () => ipcRenderer.invoke('telegram:openBotFather') as Promise<{ ok: boolean }>,
    setToken: (token: string) => ipcRenderer.invoke('telegram:setToken', token) as Promise<TelegramStep>,
    findChat: () => ipcRenderer.invoke('telegram:findChat') as Promise<TelegramStep>,
    test: () => ipcRenderer.invoke('telegram:test') as Promise<{ ok: boolean; error?: string }>,
    disconnect: () => ipcRenderer.invoke('telegram:disconnect') as Promise<TelegramStep>
  },

  feishu: {
    status: () => ipcRenderer.invoke('feishu:status') as Promise<FeishuStatus>,
    login: () => ipcRenderer.invoke('feishu:login') as Promise<FeishuStatus>,
    logout: () => ipcRenderer.invoke('feishu:logout') as Promise<FeishuStatus>,
    onStatus: (cb: (s: FeishuStatus) => void) => {
      const handler = (_e: Electron.IpcRendererEvent, s: FeishuStatus) => cb(s)
      ipcRenderer.on('feishu:status', handler)
      return () => ipcRenderer.removeListener('feishu:status', handler)
    }
  },
  speech: {
    start: () => ipcRenderer.invoke('speech:start') as Promise<{ ok: boolean; error?: string }>,
    stop: () => ipcRenderer.invoke('speech:stop') as Promise<{ ok: boolean }>,
    onTranscript: (cb: (line: string) => void) => {
      const handler = (_: any, line: string) => cb(line)
      ipcRenderer.on('speech:transcript', handler)
      return () => ipcRenderer.removeListener('speech:transcript', handler)
    }
  },
  project: {
    scan: (zones: { path: string; type: string }[]) => ipcRenderer.invoke('project:scan', { zones }),
    readClaudeMd: (projectPath: string) => ipcRenderer.invoke('project:readClaudeMd', { projectPath })
  },
  templates: {
    list: () => ipcRenderer.invoke('templates:list'),
    save: (template: any) => ipcRenderer.invoke('templates:save', { template }),
    delete: (id: string) => ipcRenderer.invoke('templates:delete', { id }),
  },
  skills: {
    scan: () => ipcRenderer.invoke('skills:scan'),
    readContent: (path: string) => ipcRenderer.invoke('skills:readContent', { path })
  },
  agent: {
    writeDefinition: (cwd: string, config: {
      agentId: string; name: string; role: string; department: string;
      soul: string; skills: string[]; model: string; effort: string;
    }) => ipcRenderer.invoke('agent:writeDefinition', { cwd, config }),
    deleteDefinition: (cwd: string, agentId: string) =>
      ipcRenderer.invoke('agent:deleteDefinition', { cwd, agentId }),
    loadLogs: (agentId: string) => ipcRenderer.invoke('agent:loadLogs', { agentId }),
    clearLogs: (agentId: string) => ipcRenderer.invoke('agent:clearLogs', { agentId }),
    // Returns { active: boolean } — true when any subagent JSONL under
    // this agent's cwd has been touched within SUBAGENT_ACTIVE_WINDOW_MS.
    // Used by the right-panel status badge to override 'waiting' →
    // 'working' while a Task tool is mid-flight (see App.tsx poller).
    checkSubagentActivity: (agentId: string) =>
      ipcRenderer.invoke('agent:checkSubagentActivity', { agentId }) as Promise<{ active: boolean }>,
    send: (agentId: string, type: string, payload: object) =>
      ipcRenderer.invoke('agent:send', { agentId, type, payload }),
    onStatus: (cb: (data: { agentId: string; status: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: { agentId: string; status: string }) => cb(data)
      ipcRenderer.on('agent:status', handler)
      return () => ipcRenderer.removeListener('agent:status', handler)
    },
    onReport: (cb: (data: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: any) => cb(data)
      ipcRenderer.on('agent:report', handler)
      return () => ipcRenderer.removeListener('agent:report', handler)
    },
    onTaskUpdate: (cb: (data: { projectId: string; tasks: any[] }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: any) => cb(data)
      ipcRenderer.on('task:update', handler)
      return () => ipcRenderer.removeListener('task:update', handler)
    },
    onManagerReport: (cb: (data: { title: string; message: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: any) => cb(data)
      ipcRenderer.on('manager:report', handler)
      return () => ipcRenderer.removeListener('manager:report', handler)
    },
    onBatchProposal: (cb: (data: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: any) => cb(data)
      ipcRenderer.on('batch:proposal', handler)
      return () => ipcRenderer.removeListener('batch:proposal', handler)
    },
    onDispatcherLog: (cb: (data: { time: string; action: string; detail: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, data: any) => cb(data)
      ipcRenderer.on('dispatcher:log', handler)
      return () => ipcRenderer.removeListener('dispatcher:log', handler)
    }
  },
  handoff: {
    start: (input: {
      chatId: string
      goals: string[]
      breakers: {
        maxTurns?: number
        maxCostUsd?: number
        maxWallTimeMs?: number
        gateScriptPath?: string
        stopOnAskUserQuestion?: boolean
      }
    }) =>
      ipcRenderer.invoke('handoff:start', input) as Promise<{ ok: boolean; runId?: string; error?: string }>,
    stop: (runId: string) =>
      ipcRenderer.invoke('handoff:stop', { runId }) as Promise<{ ok: boolean }>,
    resume: (runId: string) =>
      ipcRenderer.invoke('handoff:resume', { runId }) as Promise<{ ok: boolean }>,
    list: () =>
      ipcRenderer.invoke('handoff:list') as Promise<Array<{ runId: string; chatId: string; agentId: string; status: string; turnCount: number; totalCostUsd: number; startedAt: number; elapsedMs: number; pausedMs: number; stopReason?: string }>>,
    activeAgentIds: () =>
      ipcRenderer.invoke('handoff:activeAgentIds') as Promise<string[]>,
    activeChatIds: () =>
      ipcRenderer.invoke('handoff:activeChatIds') as Promise<string[]>,
    onProgress: (cb: (state: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: any) => cb(state)
      ipcRenderer.on('handoff:progress', handler)
      return () => ipcRenderer.removeListener('handoff:progress', handler)
    },
    onDone: (cb: (state: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: any) => cb(state)
      ipcRenderer.on('handoff:done', handler)
      return () => ipcRenderer.removeListener('handoff:done', handler)
    },
    onPaused: (cb: (state: any) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: any) => cb(state)
      ipcRenderer.on('handoff:paused', handler)
      return () => ipcRenderer.removeListener('handoff:paused', handler)
    }
  }
}

// Expose getDropPaths: renderer calls this from drop event with file list
// Preload runs in same process but isolated world — we can use webUtils to get path
const { webUtils } = require('electron')

type RemoteViewState = import('../main/remoteView').RemoteViewState
contextBridge.exposeInMainWorld('api', {
  ...api,
  // Seasonal skins stay out of tests unless a test asks for one (HIVE_LIMITED=1).
  seasonal: { limited: process.env.NODE_ENV !== 'test' || process.env.HIVE_LIMITED === '1', botanic: process.env.NODE_ENV !== 'test' || process.env.HIVE_BOTANIC === '1' },
  getFilePath: (file: File) => {
    try { return webUtils.getPathForFile(file) } catch { return null }
  }
})
