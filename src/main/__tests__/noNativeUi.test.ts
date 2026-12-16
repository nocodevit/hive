import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'

// Every Hive surface uses Hive's own components (components/Select.tsx, ConfirmDialog, the Remote View's own box).
const ROOT = join(__dirname, '..', '..')
const NATIVE: [RegExp, string][] = [
  [/(^|[^.\w])(window\.)?(confirm|alert|prompt)\(/, 'browser confirm/alert/prompt'],
  [/dialog\.(showMessageBox|showMessageBoxSync|showErrorBox)\(/, 'Electron message box'],
  [/<select[\s>]/, 'native <select>'],
  [/type=["'](date|time|datetime-local|month|week|color)["']/, 'native date/time/colour picker']
]
const files = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n)
  if (statSync(p).isDirectory()) return n === '__tests__' || n === 'node_modules' ? [] : files(p)
  return /\.(tsx?|js|html)$/.test(n) ? [p] : []
})
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/^\s*\/\/.*$/, '').replace(/\s\/\/ .*$/, ''))

describe('no native UI', () => {
  it('no system dialogs, dropdowns or pickers anywhere in src', () => {
    const hits: string[] = []
    for (const f of files(ROOT)) code(readFileSync(f, 'utf8')).forEach((l, i) => {
      for (const [re, what] of NATIVE) if (re.test(l)) hits.push(`${f.slice(ROOT.length + 1)}:${i + 1} ${what}: ${l.trim().slice(0, 90)}`)
    })
    expect(hits).toEqual([])
  })
})
