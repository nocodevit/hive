import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexagon } from '../../shared/hexagon'

const points = (d: string) => (d.match(/-?[\d.]+ -?[\d.]+/g) ?? []).map(p => p.split(' ').map(Number))

describe('hexagon', () => {
  it('rounds every corner', () => {
    for (const flat of [false, true]) expect(hexagon(0, 0, 10, { flat }).match(/Q/g)).toHaveLength(6)
  })

  it('is the shape Overview and Remote View use', () => {
    const svg = readFileSync(join(__dirname, '../remoteView/web/hex.svg'), 'utf8').match(/ d="([^"]+)"/)![1]
    const ours = points(hexagon(50, 57.735, 57.735)), theirs = points(svg)
    expect(ours).toHaveLength(theirs.length)
    for (const [x, y] of theirs) expect(ours.some(([a, b]) => Math.hypot(a - x, b - y) < 0.1), `${x} ${y}`).toBe(true)
  })
})
