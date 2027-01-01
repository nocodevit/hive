# Hive Design System

## Identity

**Style**: Glassmorphism — frosted glass surfaces over deep purple backgrounds, bright violet accents, Apple emoji icons.

**Mood**: Mission control for AI agents. Professional but futuristic. Dense information, zero decoration.

---

## Color Palette

### Dark Theme (Primary)

| Token | Hex | Usage |
|-------|-----|-------|
| `--bg-primary` | `#0f0a1a` | Main background |
| `--bg-secondary` | `#1a1128` | Cards, modals, panels |
| `--bg-tertiary` | `#231838` | Nested surfaces |
| `--bg-hover` | `#2d1f48` | Hover states |
| `--bg-active` | `#3b2a5e` | Active/selected |
| `--bg-terminal` | `#0a0a0a` | Terminal background |

| Token | Hex | Usage |
|-------|-----|-------|
| `--text-primary` | `#f0ecf9` | Primary text |
| `--text-secondary` | `#d4bcfa` | Secondary text (brighter) |
| `--text-muted` | `#8d7fb0` | Labels, captions (brighter) |
| `--text-on-purple` | `#ffffff` | Text on accent bg |

| Token | Hex | Usage |
|-------|-----|-------|
| `--accent` | `#b794f6` | Primary interactive (bright violet) |
| `--accent-hover` | `#d4bcfa` | Hover accent |
| `--accent-subtle` | `#2d1f48` | Tinted backgrounds |
| `--accent-muted` | `#8b5cf6` | Deeper accent |

| Token | Hex | Usage |
|-------|-----|-------|
| `--status-working` | `#4ade80` | Active / online |
| `--status-waiting` | `#fbbf24` | Waiting / blocked |
| `--status-done` | `#64748b` | Completed / idle |

| Token | Hex | Usage |
|-------|-----|-------|
| `--border-default` | `#2d1f48` | Standard borders |
| `--border-subtle` | `#231838` | Subtle dividers |

### Light Theme

| Token | Hex |
|-------|-----|
| `--bg-primary` | `#faf5ff` |
| `--bg-secondary` | `#ffffff` |
| `--bg-hover` | `#ede9fe` |
| `--text-primary` | `#1e1b4b` |
| `--text-secondary` | `#4c1d95` |
| `--accent` | `#7c3aed` |
| `--status-working` | `#22c55e` |
| `--status-waiting` | `#f59e0b` |
| `--status-done` | `#94a3b8` |

### Role Colors (Task Group)

| Role | Color | Background |
|------|-------|------------|
| Manager | `#F59E0B` | `rgba(245,158,11,0.15)` |
| Worker | `#3B82F6` | `rgba(59,130,246,0.15)` |
| QA | `#10B981` | `rgba(16,185,129,0.15)` |
| Critic | `#8B5CF6` | `rgba(139,92,246,0.15)` |

---

## Typography

| Role | Font | Weight | Sizes |
|------|------|--------|-------|
| Headings | Space Grotesk | 600-700 | 14-28px |
| Body | DM Sans | 400-500 | 12-14px |
| Data/Stats | JetBrains Mono | 400-500 | 10-13px |
| Labels | DM Sans | 600-700 | 9-10px, uppercase, tracking 0.08em |
| List items & tabs | DM Sans | 400 normal, 600 only when selected | 12-13px |
| Terminal | Noto Mono / MesloLGS NF / Menlo | 400 | 13px |

### Scale (all sizes bumped +1px from original)

- `28px` — Page titles
- `16px` — Modal titles
- `15px` — Section headings
- `14px` — Body
- `13px` — Card body text, terminal
- `12px` — Small UI text, badges
- `11px` — Tags, micro labels

---

## Spacing

Base grid: **4px**. All spacing is a multiple of 4.

| Token | Value | Usage |
|-------|-------|-------|
| `xs` | 4px | Tight gaps, dot spacing |
| `sm` | 8px | Compact element gaps |
| `md` | 12px | Standard component spacing |
| `lg` | 16px | Card gaps, section spacing |
| `xl` | 20px | Card padding |
| `2xl` | 24px | Page padding, section margins |

---

## Surfaces

### Glass Card (Primary)
```css
background: rgba(124, 58, 237, 0.08);
backdrop-filter: blur(20px);
border: 1px solid rgba(124, 58, 237, 0.15);
border-radius: 16px;
box-shadow: 0 4px 24px rgba(124, 58, 237, 0.06),
            inset 0 1px 0 rgba(255, 255, 255, 0.08);
```

### Glass Card Warm (Secondary)
```css
background: rgba(16, 185, 129, 0.08);
backdrop-filter: blur(20px);
border: 1px solid rgba(16, 185, 129, 0.15);
border-radius: 16px;
box-shadow: 0 4px 24px rgba(16, 185, 129, 0.06),
            inset 0 1px 0 rgba(255, 255, 255, 0.08);
```

### Flat Card (Inner surfaces — no glass-on-glass)
```css
background: var(--bg-secondary);
border: 1px solid var(--border-default);
border-radius: 12px;
```

### Rule: Glass is for top-level containers only. Inner elements use flat cards.

---

## Layout (v2.21 · unified canvas)

Source of truth: `ui-preview-unified.html` (scheme B, approved 2026-10-09).

- One canvas color for the whole window (`--sidebar-bg`). The project list sits directly on it; agents, main panel and files are `.hive-card` (18px radius, soft shadow, no border) with a 10px gutter.
- No divider lines between or inside columns — spacing does the separation.
- Every column header is `.hive-head` (52px) with `.hive-head-title` + optional `.hive-head-sub` (muted, same baseline).
- Chat follows the app theme. `CRUSH` / `CHAT` (hive-chat/crush-styles.ts) are CSS variables; light values = white card, dark values = original Crush hexes (assets/index.css).
- Chat prose uses `FONT_PROSE` (Inter Tight); mono is only for code, commands and numbers. User turns are right-aligned bubbles; no speaker glyphs.
- Composer = one rounded box: textarea on top, control row below (voice 中/EN, Streaming, context, Compact, ⋮, Send/Stop). Model + usage are a single muted status line under it.
- One accent — the palette's (`--accent`: violet / sky / fuchsia / sage). Chat
  surfaces, text and its primary accent (`--crush-charple`, `--chat-*`) are
  derived from the palette tokens, so every palette recolors the chat. Other
  Crush hues are semantic (tool families, success, warning) and stay fixed —
  except 🌿 Botanic, which softens them (no neon, no pure white/black) so
  long sessions are easy on the eyes.
- The composer (`.hive-composer`) has a neon outline in the accent, stronger
  on focus.
- All three styles (Accent, Prime, Liquid Glass) work with every palette.
- 💧 Liquid Glass, the default (`assets/glass.css`, `GlassFX.tsx`): colors come only from the palette's tokens.
  The pane is `::before`, never `backdrop-filter` on the element: that would trap the fixed menus inside it.
  Reading surfaces are 78% solid, the sidebar 46% (by day 58% and 26%, with an accent edge); only the sidebar bends light. Nothing moves by itself.
  The title bar's top right holds Butler, 💧 and light/dark, on every screen.
- Status colors only on small dots.

- `--status-working` is green in every skin; a skin never recolors it (gold or pink there reads as another state).
- 🎆 New Year Rose Gold: surfaces and buttons are pink or gold, never a color mixed from the two (it turns orange).
  A gradient between them is fine on small details and passes through near-white.
  Gold stays bright (champagne): never darkened or faded, that reads as brown.
- 🎆 New Year Ice Gold is the exception, by the owner's choice (2026-12-29): blue and warm gold light meet in the background, as shipped in 2.50.1. Keep it.

## Border Radius

| Size | Value | Usage |
|------|-------|-------|
| `sm` | 6px | Buttons, inputs, small elements |
| `md` | 8px | Standard components, nav items |
| `lg` | 12px | Cards, panels |
| `xl` | 16px | Glass cards, modals |
| `full` | 9999px | Dots, badges, progress bars |

---

## Buttons

### Primary
- Background: `var(--accent)`
- Text: `var(--text-on-purple)`
- Padding: `8px 12px`
- Radius: `8px`
- Hover: `var(--accent-hover)`

### Secondary
- Background: `var(--bg-hover)`
- Text: `var(--text-muted)`
- Border: `1px solid var(--border-default)`
- Hover: text becomes `var(--text-primary)`

### Ghost
- Background: transparent
- Text: `var(--text-muted)`
- Hover: background `var(--bg-hover)`

### Icon Button
- Size: `28px x 28px`
- Radius: `8px`
- Hover: background `var(--bg-hover)`

---

## Badges & Tags

### Status Badge
- Dot: `6-8px` circle, `rounded-full`
- With border: `2px solid var(--bg-primary)` (for overlay on avatars)
- Colors: status tokens

### Label Tag
- Font: `9-10px`, `uppercase`, `font-weight: 700`, `letter-spacing: 0.05-0.08em`
- Padding: `2px 8px`
- Radius: `6px`
- Background: role/status color at 15% opacity
- Text: role/status color at full

---

## Status Indicators

| Status | Color | Dot | Label |
|--------|-------|-----|-------|
| Working | `--status-working` | Solid green | `WORKING` |
| Waiting | `--status-waiting` | Theme color, never yellow in a default theme | `WAITING` |
| Idle/Done | `--status-done` | Solid slate | `IDLE` |

Dot placement: bottom-right corner of avatar/icon, with 2px border matching parent background.

---

## Icons

- **Inline SVG** — 12-16px for text-level, 20-24px for buttons
- **Stroke-based** — `stroke-width: 2`, `stroke-linecap: round`, `stroke-linejoin: round`
- **Color**: `currentColor` inheritance
- **Apple Emoji** — Role icons: 👑 Manager, 🔧 Worker, 🛡️ QA, 🔍 Critic
- **No icon library** — all SVG inline + Apple emoji for roles

---

## Animations

| Effect | Duration | Easing |
|--------|----------|--------|
| Color transitions | 200ms | ease |
| Slide-in panels | 200ms | ease-out |
| Hover scale (avatar) | 200ms | ease |
| Progress bar fill | 300ms | ease |
| Button press (`:active`): sink 1px, scale 0.97, inset shadow | 80ms | motion-ease |
| Async button (Resume, Send…): spinner + "…ing" label, disabled until done | — | — |

### Motion system (v2.39, micro-interactions skill)
Library: `motion` (`motion/react`). Tokens and shared pieces live in `src/renderer/src/lib/motion.tsx`.

| Token | Value | Use |
|---|---|---|
| `SMOOTH` (spring.smooth) | spring 0.35s, no bounce | layout moves, expand/collapse, sliding indicators |
| `SNAPPY` (spring.snappy) | spring 0.25s, light bounce | state changes, numbers rolling |
| `FADE_IN` / `FADE_OUT` | 150ms ease-out / 120ms ease-in | entries / exits (exit is always faster) |

Rules: animate only transform / opacity (height via `layout` or `AnimatePresence mode="popLayout"`); every animation is interruptible; leaving items finish their exit before removal; numbers use tabular figures; `MotionConfig reducedMotion="user"` around panels (CSS keyframes fall back to a 150ms fade). Professional tone: no bounce on cards or data.

Patterns in use: list rows (`row`: fade+scale in, siblings slide), menus (`popover(origin)` / `.hive-pop-in`), count badges (`CountBadge`: roll + bump), Undo toast (`offerUndo`: instant remove + 5s Undo with a draining line), async buttons (label kept invisible so width never jumps, spinner → ✓), Butler tab background (`layoutId`), sent message rise (`.hive-sent-in`), recording bar (VoiceGroup, spec 📘6).

### Keyframes
```css
@keyframes slide-in {
  from { transform: translateX(100%); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}
```

---

## Layout Patterns

### Main Shell
3-column resizable: Projects | Agents | Content (terminal/editor/dashboard)

### Overview (decision desk)
- Top: Decide — one row per agent that is blocked (question, permission) plus one for Butler's approvals; answered in place
- Left: Activity, newest first — Working, Replied, Earlier; what the agent was told, what it said last
- Right: the hive — one cell per agent, honey = context used, filled = needs a decision, rim = replied / working
- One set of columns (`.ov-row`: face, who, what, state, time) for Decide and Activity; Decide and the hive start on the same line
- Rows come from main's `viewAgents()`, shared with Remote View

### Dashboard
- Top row: Progress + Task Group status (2-col glass cards)
- Middle: Todo list (unified, single glass card)
- Bottom: Work Zones list

### Task Group
- Agent Roster: Vertical list table (icon | name+subtitle | dept | role | stats)
- Batch Status: Glass card with progress bar + task list
- Proposal/Merge: Accent-bordered glass cards with action buttons

### Agent Kanban
3-column grid: Working | Waiting | Idle

---

## Scrollbar

```css
::-webkit-scrollbar { width: 6px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 3px;
}
::-webkit-scrollbar-thumb:hover {
  background: var(--accent-muted);
}
```

---

## Modal

- Backdrop: `bg-black/50` + `backdrop-blur-sm`
- Container: `bg-bg-secondary`, `border border-border`, `rounded-2xl`, `shadow-2xl`
- Width: `520px`, max-height `80vh`, overflow-y auto
- Header: `px-6 py-4`, border-bottom
- Content: `p-6`

---

## Rules

1. **Glass only on top-level containers.** No glass-on-glass nesting.
2. **Monospace for data.** Stats, counters, timestamps use JetBrains Mono.
3. **Color means something.** Purple = interactive, green = success/active, the theme's waiting color = waiting, slate = done/muted.
4. **Labels are uppercase.** Section headers, tags, role badges — always uppercase + tracking.
5. **4px grid.** All spacing is a multiple of 4.
6. **Dark first.** Design in dark theme, adapt to light.
7. **Dense but readable.** Maximize information density without sacrificing scan-ability.

## Hexagons

- Always soft, rounded corners, never sharp points, at any size: cells, badges, icons, saved images.
- Draw them with `hexagon()` in `src/shared/hexagon.ts`, or mask with `src/main/remoteView/web/hex.svg`. Do not write another one.

## Remote View (`src/main/remoteView/web`)

- Liquid Glass, violet into blue, dark and light (follows the device). Solids are violet or blue; they meet only in a gradient.
- No yellow or amber, ever: the owner never approved it.
- "Needs you" is the one filled, lit thing on the page. Green dot = working. Red = an error, P1 or a nearly full context.
- Panes are clear with a rim of light. Blur only what floats over content (tab bar, toast, dialog backdrop).
- The phone tab bar floats; lists end above it, and it is gone inside a chat.

## Year in review (Dec 20 – Jan 2)

- Way in: `YearEntry` in the Butler chat tab, in the layout above the chat, never over it. One line once it has been seen. `reviewYear()` in `src/shared/year-review.ts` holds the dates.
- First visit: page by page, ending on the overview. After that the overview opens at once.
- One color for what counts: the accent.
- No commits (no R&D folder): no commit block, no 0, and the word does not appear.
- Swear words carry a lock and stay on this Mac: not in the shared image, not in the text sent to Butler.
- Posters (`YearShare.tsx`) are drawn at their real pixel size and saved from a page of their own, so their styles must work outside `.yr`.
- Counting runs in `yearReviewWorker.ts`, line by line. Keep it under 300 MB.
