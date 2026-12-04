# Butler API

Local HTTP routes that let a controller on the same machine drive Hive's
chats — built for `hive-butler` (a `claude remote-control` session the
owner reaches from a phone). Code: `src/main/butlerApi.ts` (pure helpers),
`handleButlerRequest` in `src/main/index.ts` (wiring).

Served by the existing status server: `http://127.0.0.1:<port>` where the
port is the first line of `~/.hive/port.lock`.

## Auth

- Header `X-Hive-Token: <contents of ~/.hive/api-token>` (created at
  startup, mode 600).
- Any request carrying an `Origin` header is refused (403). Together with
  the custom header this keeps web pages from reaching these routes.

## Routes

| Route | Purpose |
|---|---|
| `GET /agents` | Every agent: project, name, role, note, `chatLive`, `activity` (`working` / `waiting` / `off`) |
| `GET /chat/tail?agentId=…&n=10` | Last n readable items (user / assistant / tool / result) of that agent's chat log |
| `POST /chat/send` `{agentId \| project+agent, text}` | Type `text` into the chat. 409 `no_session` if the chat is not running — never auto-starts |
| `POST /chat/start` `{agentId \| project+agent, mode}` | Start the chat (`resume` = ctx-based resume / compact+resume, `new` = fresh). Waits until it is live |

Targets resolve by `agentId`, or by exact `agent` name (+ exact `project`
name when the agent name repeats). No fuzzy matching: `not_found` /
`ambiguous` come back with `candidates`.

## Behaviour notes

- A remote start mounts the pane the way "Whip lazy bones" does: it does
  not change the selected agent and never LRU-evicts another chat.
- A message sent through the API is written to claude's stdin by the same
  function the input box uses, and mirrored into the window as a user
  bubble (`chat:externalUser:<id>`).
- Hive must be running; these routes live in its main process.

## Butler panel (v2.30.0)

- **Button**: right end of the rightmost column header (Files panel when
  open, else the main panel). Green dot = phone session connected; red
  number = agents waiting for you.
- **Panel** (`components/butler/ButlerPanel.tsx`): Chat (a HiveChat with id
  `chat-butler`, cwd `~/.hive/butler`, auto-resumed on first open) and
  Sessions (waiting → working → off, Answer / Open / Resume). One element
  for drawer and page so the chat never remounts; the whole panel is
  `no-drag` because it floats over header drag regions.
- **Page + pin**: ⤢ opens it as a page with a Butler entry at the top of
  the project list; 📌 keeps the entry (`butler.json` `pinned`); ✕ on an
  unpinned entry closes it.
- **First-run card**: "Set up Hive with Butler?" under the button (Start →
  setup wizard).

## Setup wizard (v2.31.0)

`components/butler/ButlerWizard.tsx`, steps in `lib/butler-setup.ts`.

- Groups Basics / Connect / Automate; only steps for features Hive has
  are listed (email, calendar and the daily routine join when built).
- Steps reuse the real settings: palette/style setters, the Butler switch
  (`ButlerSettings`), Feishu sign-in (`FeishuConnection`), the OpenAI key.
  "Claude Code" runs `claude auth status` (IPC `claude:auth`) and warns
  when the account is not claude.ai (phone control needs one).
- "About you" is saved to `~/.hive/butler/profile.json` and rendered to
  `profile.md` (`main/butlerProfile.ts`); the built-in CLAUDE.md tells the
  session to follow it.
- Progress per step (`done` / `skipped`) is in `butler.json` `setup`. The
  Butler panel shows "Setup n/m" with "Set up" for the first open steps;
  Hide sets `setupCardHidden`.
- e2e isolation: with `HIVE_DATA_DIR` set, Electron `userData` (and so
  localStorage) moves to `$HIVE_DATA_DIR/electron-user-data` — before
  v2.31 every e2e run shared the real app's storage.

## Email + daily routines (Butler phase 4)

- **Accounts** (App Settings → Email, wizard step Email): presets 腾讯企业邮箱 /
  QQ / 163 / Gmail (IMAP 993 + SMTP 465, SSL) or Other. Address + client
  (app) password; Test shows "✓ Connected · N unread" or the server's own
  error. Settings in `butler/mail/accounts.json`, each password in
  `butler/mail/<accountId>.bin` (safeStorage; plain only with an isolated
  `HIVE_DATA_DIR` + `HIVE_MAIL_PLAIN_STORE=1`). Code: `main/butlerMail*.ts`.
- **Sorting**: per account, mail with UID > the last one (`mail/state.json`,
  with UIDVALIDITY; first run looks back 50 UIDs, unread only) goes to a
  fresh `claude -p` naming the `sort-inbox` skill → needs-reply / customer /
  fyi / notice / noise. Needs-reply and customer get a `reply-email` draft
  in the approval queue (`email.reply`, button Send). Every handled message
  is in `mail/processed.jsonl` and never handled twice (UID key, plus
  Message-ID across a UIDVALIDITY change). Sending happens only when the
  owner approves: SMTP from the receiving account, `In-Reply-To` +
  `References` set (`mail/sent.jsonl`).
- **`claude -p` runs** (`main/butlerClaude.ts`): Butler folder, new session
  every time, prompt on stdin, `--permission-mode dontAsk` and no
  Bash/Edit/Write/Web tools (mail and chat text are untrusted input).
- **Routines** (App Settings → Daily routine, wizard step Daily routine):
  morning plan 08:30, sort inbox every 30 min 09–19, Feishu digest
  11:00·16:00, Jira check 09:00, evening report 19:00; Mon–Fri by default.
  Settings in `butler/routines.json`. Each enabled routine is a LaunchAgent
  `~/Library/LaunchAgents/com.hive.butler.<id>.plist` (StartCalendarInterval,
  loaded with `launchctl bootstrap gui/<uid>`); off = `bootout` + plist
  removed. An isolated `HIVE_DATA_DIR` uses `$HIVE_DATA_DIR/LaunchAgents`
  and no real launchctl (unless `HIVE_LAUNCHD_REAL=1`).
- **`Hive --butler-routine=<id>`** (what launchd runs): a running Hive gets
  it through the single-instance lock and runs it; otherwise Hive runs it
  headless (no window, no dock icon) and quits. A scheduled run that starts
  more than 15 min after its slot (Mac was asleep) is marked late.
- **Journal**: `butler/journal/YYYY-MM-DD.md`, sections `## Plan` (checklist,
  ` #draft` / ` #jira` = pills), `## Feishu`, `## Jira`, `## Summary`.
  The Today tab shows the plan (ticking writes back, by exact index +
  text), yesterday's summary folded, and older days. Morning plan reads
  the previous Summary, sorted mail, agents (calendar: phase 5 hook);
  evening report reads today's chat logs (turns, last lines) and commits;
  Feishu digest reads chats/messages with the user token and keeps only
  messages that mention the owner; Jira check says "not connected" unless
  `butler/.mcp.json` has a `jira` / `atlassian` server.

## Built-in Butler (v2.28.0)

App Settings → Remote Control (the first section) → "Allow remote control
from my phone (Butler)", off by default.

- **Offer:** once, at launch, someone who already has agents and never
  answered gets "Control Hive from your phone?" (Turn on / Not now; after
  the resume-chats dialog if that shows). Either answer, or ever turning
  the switch on, is final (`butler.json` `offered`). "Turn on" opens App
  Settings so the status and the trust OK are in view. Creating the first
  agent never triggers it mid-flow. Skipped with an isolated
  `HIVE_DATA_DIR` (the e2e suites) unless `HIVE_BUTLER_OFFER=1`. Code: `src/main/butler.ts`, bundled files in
`resources/butler/` (shipped as `extraResources/butler`).

- **On:** Hive writes `CLAUDE.md` (rules), `hive` (the CLI) and
  `.claude/settings.json` into `~/.hive/butler/` (`$HIVE_DATA_DIR/butler`),
  overwriting them every start so upgrades ship new rules and local edits
  don't stick, then runs
  `claude remote-control --name "Hive Butler" --permission-mode dontAsk`
  there in a pty. It shows up as "Hive Butler" in the Claude app's Code
  list on the same account.
- **Permissions:** `dontAsk` refuses anything not allow-listed; the
  settings allow only `./hive agents|tail|send|start` and deny
  Edit/Write/NotebookEdit.
- **Prompts:** `remote-control` asks "Trust <folder>? [y/N]" (default No)
  and then "Enable Remote Control? (y/n)" on every start, even in a folder
  already trusted. Hive types `y` to the trust question itself only when
  both hold, checked at that start (not live for a running session):
  the owner clicked "Trust and continue" since the switch was last turned
  on (`butler.json` `trusted`; switching off clears it), and Claude Code's
  own record still trusts the folder (`hasTrustDialogAccepted` in
  `.claude.json`, read fresh, never written by Hive). Otherwise it waits
  for the click in Settings. The second question Hive always answers (the
  switch is the yes).
- **Status:** connected once the `https://claude.ai/code?environment=…`
  link is printed. A session that dies before connecting is shown as an
  error with its last output (e.g. not logged in) and is not retried in a
  loop. A connected session that exits is restarted with backoff (2 s,
  10 s, 30 s, 2 min; the budget resets after 10 min up).
- **Same session every time:** once connected, Hive reads the session id
  remote-control recorded in
  `~/.claude/projects/<slug>/bridge-pointer.json` (read only) and keeps it
  in `butler/.session-id`. Later starts use `--session-id <id>`, so the
  phone keeps one "Hive Butler" with its history however long Hive was
  closed. If that fails: `--continue` (works within ~4 h), then a new
  session. A butler left behind by a crash (pid in `butler/.pid`, command
  checked) is killed first.
- **Restart of Hive:** with the switch on (`~/.hive/butler.json`), the
  session comes back at launch the same way.
- **Off:** stops the session (Remote Control ends with it) and keeps the
  folder.
- **Requirements:** Claude Code logged in with a claude.ai subscription
  account; `python3` for the CLI (present with Xcode Command Line Tools,
  which git needs anyway).

## Client

`~/.hive/butler/hive` (`agents` / `tail` / `send` / `start`) wraps these
routes; `~/.hive/butler/CLAUDE.md` holds the butler's operating rules.
Both are written by Hive from `resources/butler/`. The old hand-built
`hive-butler` folder predates this and is no longer needed.

## Remote view

App Settings → Remote View, off by default. Code: `src/main/remoteView/`.

- A page (agents, last task and reply, chats) for the owner's phone
  or other Mac. Own listener on `127.0.0.1:17741`; `tailscale serve` gives it
  HTTPS inside the tailnet (never funnel). It never replaces an existing entry.
- A device pairs with an 8-digit code (QR or typed; one use, 5 minutes, 5
  tries) and gets an HttpOnly cookie. `remote-view.json` keeps only its hash.
- An isolated `HIVE_DATA_DIR` skips Tailscale and serves plain localhost.
- Control has its own switch, off by default. With it on the page can: message an
  agent (a chat that is off is started first, as a click in Hive would), answer an
  open question, allow or deny a tool permission (`remoteView/questions.ts`, sent
  as claude's own control_response; the Mac card goes too), approve or reject
  Approve cards, and add or tick off todos (`GET /api/todos`, `POST /api/todo`).
- Layout: top bar names the Mac being controlled (macOS computer name); a left
  menu (Overview, Approve, Todos, Butler, agents by state) that is a drawer on a
  phone. Pages are hash routes (`#/`, `#/approve`, `#/todos`, `#/a/<agentId>`).
- A renamed Tailscale machine is picked up on the next retry (every minute): its
  own serve entry under the old name is moved; anything else stays.
- Paired devices can be renamed in Settings › Remote View.
