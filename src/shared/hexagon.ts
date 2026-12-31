/** Hive's one hexagon: soft corners, the shape of remoteView/web/hex.svg. `soft` is how much of each side a corner takes: more for small ones, or they look sharp. */
export function hexagon(x: number, y: number, r: number, { flat = false, soft = 0.225 } = {}): string {
  const at = (i: number): [number, number] => { const a = (Math.PI / 3) * i - (flat ? 0 : Math.PI / 2); return [x + r * Math.cos(a), y + r * Math.sin(a)] }
  const p = (a: [number, number], b: [number, number], t: number) => `${(a[0] + (b[0] - a[0]) * t).toFixed(2)} ${(a[1] + (b[1] - a[1]) * t).toFixed(2)}`
  return [0, 1, 2, 3, 4, 5].map(i => `${i ? 'L' : 'M'}${p(at(i), at(i - 1), soft)}Q${p(at(i), at(i), 0)} ${p(at(i), at(i + 1), soft)}`).join('') + 'Z'
}
