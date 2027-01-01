import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const web = (f: string) => readFileSync(join(__dirname, '..', 'remoteView', 'web', f), 'utf8')

/** Hue in degrees, or null for a gray. */
function hue(hex: string): number | null {
  const h = hex.length < 6 ? [...hex.slice(0, 3)].map(c => c + c).join('') : hex.slice(0, 6)
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  if (d < 0.06) return null
  return ((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360
}

describe('Remote View colors', () => {
  it('has no yellow, amber or orange', () => {
    const warm = ['app.css', 'index.html', 'manifest.webmanifest'].flatMap(f =>
      [...web(f).replace(/url\([^)]*\)/g, '').matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi)]
        .filter(m => { const h = hue(m[1]); return h !== null && h > 12 && h < 80 }).map(m => `${f} ${m[0]}`))
    expect(warm).toEqual([])
  })
  it('defines every color it uses', () => {
    const css = web('app.css') + web('app.js')
    const set = new Set([...css.matchAll(/(--[\w-]+)['"]?\s*[:,]/g)].map(m => m[1]))
    expect([...web('app.css').matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]).filter(v => !set.has(v))).toEqual([])
  })
})
