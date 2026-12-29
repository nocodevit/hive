// palette.ts — accent-palette overlay. Independent of light/dark theme;
// the palette only shifts accent tokens (--accent, --accent-hover, etc.)
// and the sidebar-active tint. Base bg/text tokens stay stable so
// switching palettes doesn't reflow the layout or muddy the type contrast.
//
// v2.6.0: three palettes shipped — neon-purple (default, historic Hive
// look), tech-blue, future-pink. Extend by:
//   1) adding a new entry to PALETTES + PALETTE_META
//   2) adding matching CSS overrides in assets/index.css
// No renderer code has to know about the specific hue values — everything
// downstream reads through the semantic CSS vars.

export const PALETTES = ['neon-purple', 'tech-blue', 'future-pink', 'botanic', 'halloween', 'christmas', 'new-year', 'new-year-blue'] as const
export type Palette = (typeof PALETTES)[number]

// v2.9.0: Style is orthogonal to Palette. Accent = the calm shipping look
// (Inter Tight, rounded surfaces, soft borders). Prime = HUD/CRT visual
// language (JetBrains Mono everywhere, hex avatars, glow shadows,
// scanlines). Pink is Accent-only — warm hues fight the Prime vocabulary.
export const STYLES = ['accent', 'prime', 'glass'] as const
export type Style = (typeof STYLES)[number]

export interface StyleMeta {
  id: Style
  name: string
  tagline: string
  compatiblePalettes: readonly Palette[]
}

export const STYLE_META: Record<Style, StyleMeta> = {
  accent: {
    id: 'accent',
    name: 'Accent',
    tagline: 'Calm, editorial · Inter Tight · rounded surfaces',
    compatiblePalettes: PALETTES,   // all 3
  },
  prime: {
    id: 'prime',
    name: 'Prime',
    tagline: 'HUD / CRT · JetBrains Mono · glow · hex avatars',
    compatiblePalettes: PALETTES,   // all 3 — pink was excluded until v2.25.0
  },
  glass: {
    id: 'glass',
    name: 'Liquid Glass',
    tagline: 'Clear panes over soft light · edges that bend it · springy buttons',
    compatiblePalettes: PALETTES,
  },
}

export interface PaletteMeta {
  id: Palette
  name: string      // display label
  swatch: string    // representative hex for the settings preview chip
  tagline: string   // one-line explanation shown under the swatch
}

const PALETTE_STORAGE_KEY = 'hive:palette'

/// Read the persisted palette from localStorage; falls back to the default
/// if none saved or the saved value is stale (e.g. an old build shipped a
/// palette id we no longer recognize).
export function loadPalette(now = new Date()): Palette {
  const saved = localStorage.getItem(PALETTE_STORAGE_KEY)
  const p = isPalette(saved) ? saved : 'neon-purple'
  // Out of season a limited skin hands back what the owner had before it.
  if (isLimited(p) && !inSeason(p, now)) {
    const before = localStorage.getItem(beforeKey(p))
    const back = isPalette(before) && !isLimited(before) ? before : 'neon-purple'
    localStorage.setItem(PALETTE_STORAGE_KEY, back)
    return back
  }
  return p
}

// ── Limited skins: each has a season, first and last day included ─────
/** One skin in two colors: rose gold goes on by itself, ice gold is in Settings. */
export type NewYearPalette = 'new-year' | 'new-year-blue'
export const isNewYear = (p: Palette): p is NewYearPalette => p === 'new-year' || p === 'new-year-blue'
export type LimitedPalette = 'halloween' | 'christmas' | NewYearPalette
/** [month, day], months from 1. Seasons never overlap; the first skin listed for a season is the one that goes on. */
export const SEASONS: Record<LimitedPalette, { from: [number, number]; to: [number, number]; badge: string; until: string }> = {
  halloween: { from: [10, 24], to: [11, 2], badge: '🎃 HALLOWEEN', until: 'Nov 2' },
  christmas: { from: [12, 20], to: [12, 26], badge: 'CHRISTMAS', until: 'Dec 26' },
  'new-year': { from: [12, 27], to: [1, 5], badge: 'NEW YEAR', until: 'Jan 5' },
  'new-year-blue': { from: [12, 27], to: [1, 5], badge: 'NEW YEAR', until: 'Jan 5' }
}
const beforeKey = (p: LimitedPalette) => `hive:palette-before-${isNewYear(p) ? 'new-year' : p}`

export function isLimited(p: Palette): p is LimitedPalette {
  return p in SEASONS
}

export function inSeason(p: LimitedPalette, now = new Date()): boolean {
  const day = (now.getMonth() + 1) * 100 + now.getDate()
  const [from, to] = [SEASONS[p].from, SEASONS[p].to].map(([m, d]) => m * 100 + d)
  return from <= to ? day >= from && day <= to : day >= from || day <= to
}

const seasonNow = (now: Date) => (Object.keys(SEASONS) as LimitedPalette[]).find(p => inSeason(p, now))

/** The year a New Year skin is about: 2027 from Dec 27, 2026 on. */
export function newYearOf(now = new Date()): number {
  return now.getFullYear() + (now.getMonth() === 11 ? 1 : 0)
}

/** Palettes the picker offers today (a limited skin only in its season). */
export function availablePalettes(now = new Date()): Palette[] {
  return PALETTES.filter(p => !isLimited(p) || inSeason(p, now))
}

/**
 * Once per season, the first launch in season switches to the limited skin and
 * remembers the palette it replaced. After that the owner's choice stands —
 * Settings › Theme palette switches back to anything.
 */
export function seasonTakeover(current: Palette, now = new Date()): Palette {
  const p = seasonNow(now)
  if (!p) return current
  const key = `hive:${p}-${p === 'new-year' ? newYearOf(now) : now.getFullYear()}`
  if (localStorage.getItem(key)) return current
  localStorage.setItem(key, '1')
  if (current === p) return current
  localStorage.setItem(beforeKey(p), current)
  return p
}

// ── 🌿 Botanic: put on once for everyone (owner, 11-04) ──────────────
const BOTANIC_KEY = 'hive:botanic-takeover'

/**
 * The first launch of this version switches to Botanic, once. After that the
 * owner's choice stands. Waits while a limited skin is in season.
 */
export function botanicTakeover(current: Palette, now = new Date()): Palette {
  if (seasonNow(now) || localStorage.getItem(BOTANIC_KEY)) return current
  localStorage.setItem(BOTANIC_KEY, '1')
  return 'botanic'
}

/// Persist + apply a palette to the DOM. Removing the attribute for the
/// default palette lets base CSS variables win (no override layer needed).
export function applyPalette(p: Palette): void {
  const root = document.documentElement
  if (p === 'neon-purple') root.removeAttribute('data-palette')
  else root.setAttribute('data-palette', p)
  localStorage.setItem(PALETTE_STORAGE_KEY, p)
}

function isPalette(v: unknown): v is Palette {
  return typeof v === 'string' && (PALETTES as readonly string[]).includes(v)
}

// v2.9.0 · Style persistence + apply (mirrors palette pair).
const STYLE_STORAGE_KEY = 'hive:style'

const GLASS_DEFAULT_KEY = 'hive:glass-default'

/** Liquid Glass is the default. An install that ran on Accent gets it once; Prime, or glass turned off later, stays. */
export function loadStyle(): Style {
  const saved = localStorage.getItem(STYLE_STORAGE_KEY)
  if (!localStorage.getItem(GLASS_DEFAULT_KEY)) {
    localStorage.setItem(GLASS_DEFAULT_KEY, '1')
    if (saved !== 'prime') { localStorage.setItem(STYLE_STORAGE_KEY, 'glass'); return 'glass' }
  }
  return isStyle(saved) ? saved : 'glass'
}

/**
 * Apply a style to the DOM. If the current palette isn't compatible with
 * the new style, coerce to the style's first compatible palette (which
 * also means writing localStorage so a reload doesn't flap back).
 * Removing the data-style attribute for the default style keeps the
 * un-attributed baseline as pure Accent.
 */
export function applyStyle(s: Style, currentPalette: Palette): Palette {
  const root = document.documentElement
  if (s === 'accent') root.removeAttribute('data-style')
  else root.setAttribute('data-style', s)
  localStorage.setItem(STYLE_STORAGE_KEY, s)

  // Reconcile palette if the style narrowed the compatible set.
  const compat = STYLE_META[s].compatiblePalettes
  if (!compat.includes(currentPalette)) {
    const next = compat[0]
    applyPalette(next)
    return next
  }
  return currentPalette
}

const BEFORE_GLASS_KEY = 'hive:style-before-glass'

/** The title bar's 💧 button: Liquid Glass on, or back to the style it replaced. */
export function toggledGlass(s: Style): Style {
  if (s !== 'glass') { localStorage.setItem(BEFORE_GLASS_KEY, s); return 'glass' }
  const before = localStorage.getItem(BEFORE_GLASS_KEY)
  return isStyle(before) && before !== 'glass' ? before : 'accent'
}

function isStyle(v: unknown): v is Style {
  return typeof v === 'string' && (STYLES as readonly string[]).includes(v)
}

export const PALETTE_META: Record<Palette, PaletteMeta> = {
  'neon-purple': {
    id: 'neon-purple',
    name: 'Neon Purple',
    swatch: '#c4a0ff',
    tagline: 'Signature Hive · calm violet',
  },
  'tech-blue': {
    id: 'tech-blue',
    name: 'Tech Blue',
    swatch: '#38bdf8',
    tagline: 'Cool cyan · terminal / IDE energy',
  },
  'future-pink': {
    id: 'future-pink',
    name: 'Future Pink',
    swatch: '#ff2eaa',
    tagline: 'Neon fuchsia · vaporwave forward',
  },
  botanic: {
    id: 'botanic',
    name: '🌿 Botanic',
    swatch: '#5f8f68',
    tagline: 'Greenhouse by day, dark garden by night · frosted glass · a succulent to send',
  },
  halloween: {
    id: 'halloween',
    name: '🎃 Halloween',
    swatch: '#ffb020',
    tagline: 'Limited · gold pumpkin + night violet · ghosts & spiders · until Nov 2',
  },
  christmas: {
    id: 'christmas',
    name: '🎄 Christmas',
    swatch: '#2ee6a6',
    tagline: 'Limited · emerald and rose aurora, ink or frosted white · a tree of light, fine snow, a gift to send · until Dec 26',
  },
  'new-year': {
    id: 'new-year',
    name: '🎆 New Year Rose Gold',
    swatch: '#ff8abe',
    tagline: 'Limited · pink with points of gold, black or frosted white · the year in gold light, a countdown, fireworks at midnight · until Jan 5',
  },
  'new-year-blue': {
    id: 'new-year-blue',
    name: '🎆 New Year Ice Gold',
    swatch: '#9ed6ff',
    tagline: 'Limited · pale blue and gold, midnight ink or frosted white · the year in points of light, a countdown, fireworks at midnight · until Jan 5',
  },
}
