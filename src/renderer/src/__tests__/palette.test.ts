import { join } from 'path'
import { readFileSync } from 'fs'
// @vitest-environment jsdom
//
// Palette module tests — the module is small but load-bearing (settings
// UI enumerates PALETTES, applies data-palette). A missing entry or a
// swatch typo would silently render an empty-looking picker.

import { describe, it, expect, beforeEach } from 'vitest'
import { PALETTES, PALETTE_META, type Palette, loadPalette, applyPalette, availablePalettes, seasonTakeover, botanicTakeover, inSeason, newYearOf, SEASONS } from '../palette'
import { newYearText } from '../components/NewYearFX'

describe('palette', () => {
  it('lists the shipped palettes in the expected order (the last three are seasonal)', () => {
    expect(PALETTES).toEqual(['neon-purple', 'tech-blue', 'future-pink', 'botanic', 'halloween', 'christmas', 'new-year', 'new-year-blue'])
  })

  it('has a metadata entry for every listed palette', () => {
    for (const id of PALETTES) {
      const meta = PALETTE_META[id]
      expect(meta, `palette meta missing for ${id}`).toBeDefined()
      expect(meta.id).toBe(id)
      expect(meta.name.length).toBeGreaterThan(0)
      expect(meta.tagline.length).toBeGreaterThan(0)
    }
  })

  it('every swatch is a well-formed 6-digit hex color', () => {
    for (const id of PALETTES) {
      expect(PALETTE_META[id].swatch).toMatch(/^#[0-9a-fA-F]{6}$/)
    }
  })

  it('PALETTE_META has no extra keys beyond PALETTES', () => {
    // Guards against a stale entry after a palette gets removed —
    // stale rows would render as ghost buttons in the settings picker.
    const metaKeys = Object.keys(PALETTE_META).sort()
    const expected = [...PALETTES].sort()
    expect(metaKeys).toEqual(expected)
  })

  it('narrows correctly for `Palette` type at runtime', () => {
    // Sanity: the tuple derives Palette correctly.
    const p: Palette = 'tech-blue'
    expect(PALETTES).toContain(p)
  })
})

describe('loadPalette / applyPalette', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-palette')
  })

  it('defaults to neon-purple when nothing saved', () => {
    expect(loadPalette()).toBe('neon-purple')
  })

  it('returns the saved palette when it is a known value', () => {
    localStorage.setItem('hive:palette', 'future-pink')
    expect(loadPalette()).toBe('future-pink')
  })

  it('ignores unknown or stale saved values', () => {
    // Simulates a downgrade or a rogue write from an old build.
    localStorage.setItem('hive:palette', 'retro-orange')
    expect(loadPalette()).toBe('neon-purple')
  })

  it('applyPalette sets data-palette attribute for non-default palettes', () => {
    applyPalette('tech-blue')
    expect(document.documentElement.getAttribute('data-palette')).toBe('tech-blue')
    expect(localStorage.getItem('hive:palette')).toBe('tech-blue')
  })

  it('applyPalette REMOVES data-palette attribute for the default palette', () => {
    // First set something so the attr exists, then apply default and expect removal.
    applyPalette('future-pink')
    expect(document.documentElement.getAttribute('data-palette')).toBe('future-pink')
    applyPalette('neon-purple')
    expect(document.documentElement.hasAttribute('data-palette')).toBe(false)
    // But localStorage still records the choice so load returns the right default.
    expect(localStorage.getItem('hive:palette')).toBe('neon-purple')
  })

  it('load→apply→load round-trip preserves the palette', () => {
    applyPalette('tech-blue')
    expect(loadPalette()).toBe('tech-blue')
  })
})

describe('🎃 Halloween, a limited skin', () => {
  beforeEach(() => localStorage.clear())
  const oct27 = new Date(2026, 9, 27), nov2 = new Date(2026, 10, 2, 23), nov3 = new Date(2026, 10, 3), oct23 = new Date(2026, 9, 23)

  it('is in season Oct 24 – Nov 2 only, and only then in the picker', () => {
    expect([oct23, new Date(2026, 9, 24), oct27, nov2, nov3].map(d => inSeason('halloween', d))).toEqual([false, true, true, true, false])
    expect(availablePalettes(oct27)).toContain('halloween')
    expect(availablePalettes(nov3)).not.toContain('halloween')
  })

  it('puts itself on once per season and remembers what it replaced; the owner can switch back', () => {
    expect(seasonTakeover('tech-blue', oct27)).toBe('halloween')
    applyPalette('halloween')
    applyPalette('future-pink')
    expect(seasonTakeover('future-pink', oct27)).toBe('future-pink')
    expect(seasonTakeover('neon-purple', nov3)).toBe('neon-purple')
  })

  it('after the season it hands back the palette from before', () => {
    seasonTakeover('tech-blue', oct27)
    applyPalette('halloween')
    expect(loadPalette(oct27)).toBe('halloween')
    expect(loadPalette(nov3)).toBe('tech-blue')
    expect(localStorage.getItem('hive:palette')).toBe('tech-blue')
  })

  it('next year it comes back once more', () => {
    seasonTakeover('tech-blue', oct27)
    expect(seasonTakeover('tech-blue', new Date(2027, 9, 25))).toBe('halloween')
  })
})

describe('🎄 Christmas and 🎆 New Year', () => {
  beforeEach(() => localStorage.clear())
  const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h)

  it('seasons: Dec 20 – 26, then Dec 27 – Jan 5; on any day at most one season', () => {
    expect([[12, 19], [12, 20], [12, 26], [12, 27]].map(([m, d]) => inSeason('christmas', day(2026, m, d)))).toEqual([false, true, true, false])
    expect([day(2026, 12, 26, 23), day(2026, 12, 27, 0), day(2027, 1, 5, 23), day(2027, 1, 6, 0)].map(d => inSeason('new-year', d))).toEqual([false, true, true, false])
    for (let i = 0; i < 365; i++) {
      const on = new Set((Object.keys(SEASONS) as (keyof typeof SEASONS)[]).filter(p => inSeason(p, day(2026, 1, 1 + i))).map(p => SEASONS[p].until))
      expect(on.size).toBeLessThanOrEqual(1)
    }
  })

  it('Christmas hands over to New Year, and New Year back to what the owner had before both', () => {
    applyPalette(seasonTakeover('botanic', day(2026, 12, 25)))
    expect(loadPalette(day(2026, 12, 25))).toBe('christmas')
    applyPalette(seasonTakeover(loadPalette(day(2026, 12, 27)), day(2026, 12, 27)))
    expect(loadPalette(day(2026, 12, 31))).toBe('new-year')
    expect(loadPalette(day(2027, 1, 6))).toBe('botanic')
  })

  it('Ice Gold picked in Settings stays for the season, then hands back the same palette', () => {
    applyPalette(seasonTakeover('botanic', day(2026, 12, 27)))
    expect(availablePalettes(day(2026, 12, 27))).toEqual(expect.arrayContaining(['new-year', 'new-year-blue']))
    applyPalette('new-year-blue')
    expect(seasonTakeover(loadPalette(day(2027, 1, 2)), day(2027, 1, 2))).toBe('new-year-blue')
    expect(loadPalette(day(2027, 1, 6))).toBe('botanic')
  })

  it('switched off by the owner on Dec 31, New Year stays off on Jan 1', () => {
    expect(seasonTakeover('botanic', day(2026, 12, 31))).toBe('new-year')
    expect(seasonTakeover('tech-blue', day(2027, 1, 1))).toBe('tech-blue')
    expect([newYearOf(day(2026, 12, 27)), newYearOf(day(2027, 1, 1))]).toEqual([2027, 2027])
  })

  it('counts down to midnight', () => {
    expect(newYearText(day(2026, 12, 27, 20))).toBe('2027 in 4d 4h')
    expect(newYearText(day(2026, 12, 30, 20))).toBe('2027 in 1d 4h')
    expect(newYearText(new Date(2026, 11, 31, 21, 30))).toBe('2027 in 2h 30m')
    expect(newYearText(new Date(2026, 11, 31, 23, 50, 1))).toBe('2027 in 09:59')
    expect(newYearText(new Date(2027, 0, 1))).toBe('2027')
  })
})

describe('🌿 Botanic takeover', () => {
  const nov4 = new Date(2026, 10, 4), oct27 = new Date(2026, 9, 27)
  beforeEach(() => localStorage.clear())

  it('puts itself on once; after that the owner\'s choice stands', () => {
    expect(botanicTakeover('tech-blue', nov4)).toBe('botanic')
    applyPalette('botanic')
    applyPalette('future-pink')
    expect(botanicTakeover(loadPalette(nov4), nov4)).toBe('future-pink')
    expect(botanicTakeover('neon-purple', new Date(2027, 5, 1))).toBe('neon-purple')
  })

  it('waits while Halloween is in season, then comes on', () => {
    expect(botanicTakeover('halloween', oct27)).toBe('halloween')
    expect(botanicTakeover('tech-blue', nov4)).toBe('botanic')
  })
})

describe('status colors', () => {
  it('working is green in every skin', () => {
    const css = readFileSync(join(__dirname, '../assets/index.css'), 'utf-8')
    const all = [...css.matchAll(/--status-working:\s*#([0-9a-f]{6})/g)].map(m => m[1])
    expect(all.length).toBeGreaterThan(2)
    for (const hex of all) {
      const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
      expect(g > r && g > b, `#${hex}`).toBe(true)
    }
  })
})
