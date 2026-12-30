import { useEffect, useRef, useState } from 'react'
import { badgesOf, type YearReview } from '../../../../shared/year-review'
import { HiveMark } from '../HiveMark'
import { paint } from '../GlassFX'
import { BadgeMark, Heat, Hours, Months, Words, statsOf } from './parts'

/** The poster in three sizes, drawn at its real pixel size and shown scaled down. */
const SIZES = {
  x: { name: 'X / Twitter', ratio: '16:9', w: 1600, h: 900, scale: 1 },
  ig: { name: 'Instagram', ratio: '4:5', w: 1080, h: 1350, scale: 1 },
  a4: { name: 'A4', ratio: 'Print', w: 1240, h: 1754, scale: 2 }
} as const
type Size = keyof typeof SIZES

function Poster({ r, size, names, words, silk }: { r: YearReview; size: Size; names: boolean; words: boolean; silk: string }) {
  const stats = statsOf(r), badges = badgesOf(r).filter(b => !b.locked), extra = names || words
  const stat = ([n, l]: [string, string], key = false) => <div key={l} className={key ? 'key' : ''}><span className="yr-num">{n}</span><span className="cap">{l}</span></div>
  const badge = (n: number) => <div className="bx">{badges.slice(0, n).map(b => <div key={b.title} className="bdg"><BadgeMark icon={b.icon} /><div><b>{b.title}</b><small>{b.note}</small></div></div>)}</div>
  const list = (scale: number, n: number, p: number) => extra && (
    <div className="ex" style={{ gridTemplateColumns: names && words ? 'minmax(0,1fr) minmax(0,2fr)' : 'minmax(0,1fr)' }}>
      {names && <div><div className="lab">Most active</div><div className="pj">{r.topProjects.slice(0, p).map(x => <div key={x.id}><b>{x.name}</b><i style={{ width: `${(x.messages / Math.max(1, r.topProjects[0].messages)) * 100}%` }} /></div>)}</div></div>}
      {words && <div><div className="lab">Said most</div><Words r={r} shared scale={scale} max={n} /></div>}
    </div>
  )
  const top = <div className="top"><b>{r.year}</b><span>Looking back</span></div>
  const foot = <div className="foot">Made with <HiveMark size={48} /></div>
  const rest = <div className="rest">{stats.slice(1).map(s => stat(s))}</div>
  return (
    <div className={`yr-poster ${size}`} data-testid="year-poster">
      {silk && <img className="silk" alt="" src={silk} />}
      {top}
      {size === 'x' && <><div className="stats">{stats.map((s, i) => stat(s, !i))}</div><Heat r={r} />{list(names ? 1.1 : 1.4, names ? 8 : 10, 3) || badge(4)}</>}
      {size === 'ig' && <>{stat(stats[0], true)}{rest}<div className="heatx">{extra ? <Heat r={r} /> : <><Heat r={r} to={5} /><Heat r={r} from={6} /></>}</div>{list(names ? 1.3 : 1.7, names ? 8 : 11, 4)}{badge(4)}</>}
      {size === 'a4' && <>{stat(stats[0], true)}{rest}<Heat r={r} /><div className="two"><div><div className="lab">Month by month</div><Months r={r} /></div><div><div className="lab">When I work</div><Hours r={r} height={230} /></div></div><div><div className="lab">Achievements</div>{badge(extra ? 3 : 6)}</div>{list(names ? 1.2 : 1.35, names ? 8 : 12, 3)}</>}
      {foot}
    </div>
  )
}

/** The poster with every style it needs, as a page of its own. */
function pageOf(poster: HTMLElement): string {
  const css = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules].map(r => r.cssText) } catch { return s.href ? [`@import url("${s.href}");`] : [] } })
  css.sort((a, b) => Number(b.startsWith('@import')) - Number(a.startsWith('@import')))
  const attrs = [...document.documentElement.attributes].filter(a => a.name.startsWith('data-')).map(a => `${a.name}="${a.value}"`).join(' ')
  const copy = poster.cloneNode(true) as HTMLElement
  return `<!doctype html><html ${attrs}><meta charset="utf-8"><style>${css.join('\n').replace(/<\//g, '<\\/')}</style><style>html,body{margin:0!important;overflow:hidden!important}</style><body>${copy.outerHTML}</body></html>`
}

const Toggle = ({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) => (
  <button role="switch" aria-checked={on} onClick={() => set(!on)} className="yr-toggle">{label}<i /></button>
)

export function YearShare({ r, onClose }: { r: YearReview; onClose: () => void }) {
  const [size, setSize] = useState<Size>('x'), [names, setNames] = useState(false), [words, setWords] = useState(false)
  const [silk, setSilk] = useState(''), [saved, setSaved] = useState<{ path?: string; error?: string; busy?: boolean }>({})
  const fit = useRef<HTMLDivElement>(null)
  const s = SIZES[size], q = Math.min(620 / s.w, 600 / s.h)
  useEffect(() => { const c = document.createElement('canvas'); paint(c, s.w, s.h, 1); setSilk(c.toDataURL('image/jpeg', 0.92)); setSaved({}) }, [s])
  useEffect(() => setSaved({}), [names, words])
  const save = async () => {
    const el = fit.current?.querySelector<HTMLElement>('.yr-poster')
    if (!el) return
    setSaved({ busy: true })
    const a = await window.api.year.image({ html: pageOf(el), width: s.w, height: s.h, scale: s.scale, name: `Hive-${r.year}-${size === 'x' ? 'X' : size === 'ig' ? 'Instagram' : 'A4'}` })
    setSaved(a.ok ? { path: a.value } : { error: a.error })
  }
  return (
    <div className="yr-veil" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="yr-share" role="dialog" aria-modal aria-label="Save image">
        <div className="stage"><div ref={fit} className="fit" style={{ width: s.w * q, height: s.h * q }}><div style={{ transform: `scale(${q})`, transformOrigin: '0 0', width: s.w }}><Poster r={r} size={size} names={names} words={words} silk={silk} /></div></div></div>
        <div className="side">
          <h2>Save image</h2>
          <div className="sizes">
            {(Object.keys(SIZES) as Size[]).map(k => { const z = SIZES[k], u = 26 / Math.max(z.w, z.h); return <button key={k} aria-pressed={k === size} onClick={() => setSize(k)}><i style={{ width: z.w * u, height: z.h * u }} />{z.name}<small>{z.ratio}</small></button> })}
          </div>
          {r.topProjects.length > 0 && <Toggle on={names} set={setNames} label="Project names" />}
          {r.words.some(w => !w.locked) && <Toggle on={words} set={setWords} label="Hot words" />}
          <p className="yr-hint">Locked items are never in the image.</p>
          <div className="mt-auto flex flex-col gap-2">
            {saved.path && <p role="status" className="yr-hint">Saved to Downloads. <button className="text-accent font-semibold cursor-pointer" onClick={() => { void window.api.year.reveal(saved.path!) }}>Show</button></p>}
            {saved.error && <p role="alert" className="yr-hint text-status-danger">Could not save the image.</p>}
            <div className="flex gap-2"><button className="yr-btn go" disabled={saved.busy} onClick={() => { void save() }}>{saved.busy ? 'Saving' : 'Save'}</button><button className="yr-btn" onClick={onClose}>Close</button></div>
          </div>
        </div>
      </div>
    </div>
  )
}
