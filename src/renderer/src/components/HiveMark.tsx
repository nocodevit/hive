/** Hive's mark: the app icon's six cells, in the palette's accent. */
const hex = (x: number, y: number) => `M${[0, 1, 2, 3, 4, 5].map(i => `${(x + 5 * Math.cos((i * Math.PI) / 3)).toFixed(2)} ${(y + 5 * Math.sin((i * Math.PI) / 3)).toFixed(2)}`).join('L')}Z`
const DX = 10.35, DY = 11.95
const CELLS: [number, number, number][] = [[0, -DY, 0.8], [-DX, -DY / 2, 0.62], [DX, -DY / 2, 0.95], [0, 0, 1], [-DX, DY / 2, 0.45], [DX, DY / 2, 0.72]]

export const HiveMark = ({ size = 22 }: { size?: number }) => (
  <svg data-testid="hive-mark" aria-hidden width={size} height={size} viewBox="-18 -20.8 36 36" className="flex-shrink-0 text-accent" fill="currentColor" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
    {CELLS.map(([x, y, o]) => <path key={`${x},${y}`} d={hex(x, y)} opacity={o} />)}
  </svg>
)
