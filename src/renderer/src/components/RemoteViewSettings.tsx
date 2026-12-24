import { useEffect, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'

type State = Awaited<ReturnType<typeof window.api.remoteView.state>>

/** Settings → Remote View: page for the owner's phone or other Mac, over Tailscale (main/remoteView). */
export function RemoteViewSettings() {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<{ code: string; expires: number } | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const saveName = async () => {
    if (!editing) return
    const e = editing
    setEditing(null)
    // On failure the list keeps the old name, which is what the owner sees.
    if (e.name.trim()) setState(await window.api.remoteView.rename(e.id, e.name).catch(() => state))
  }

  useEffect(() => {
    let alive = true
    window.api.remoteView.state().then(s => { if (alive) setState(s) }).catch(() => {})
    const off = window.api.remoteView.onChange(s => {
      setState(prev => { if (prev && s.devices.some(d => !prev.devices.some(p => p.id === d.id && p.pairedAt === d.pairedAt))) setCode(null); return s })
    })
    return () => { alive = false; off() }
  }, [])
  useEffect(() => {
    if (!code) return
    const t = setTimeout(() => setCode(null), Math.max(0, code.expires - Date.now()))
    return () => clearTimeout(t)
  }, [code])

  const enabled = state?.enabled ?? false
  const toggle = async () => {
    if (busy) return
    setBusy(true)
    setCode(null)
    try { setState(await window.api.remoteView.setEnabled(!enabled)) } finally { setBusy(false) }
  }
  const url = state?.url ?? ''
  const qr = useMemo(() => {
    if (!code || !url) return ''
    const q = qrcode(0, 'M')
    q.addData(`${url}/#pair=${code.code}`)
    q.make()
    return q.createDataURL(5, 12)
  }, [code, url])

  return (
    <div>
      <label className="block text-xs font-heading font-semibold text-text-muted uppercase tracking-wider mb-2">Remote View</label>
      <div className="rounded-xl bg-bg-secondary border border-border px-4 py-2.5 text-[13px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-text-primary">See my agents from my phone or another Mac</span>
          <button
            role="switch"
            aria-checked={enabled}
            aria-label="See my agents from my phone or another Mac"
            disabled={!state || busy}
            onClick={toggle}
            className={`w-9 h-5 shrink-0 rounded-full cursor-pointer transition-colors relative disabled:opacity-50 ${enabled ? 'bg-accent' : 'bg-bg-hover'}`}
          >
            <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${enabled ? 'left-[18px]' : 'left-0.5'}`} />
          </button>
        </div>
        {busy && <div role="status" className="mt-1.5 text-text-muted">Checking Tailscale…</div>}
        {enabled && state?.error && <div role="alert" className="mt-1.5 text-red-400">{state.error}</div>}
        {enabled && url && (
          <div className="mt-2 flex flex-col gap-2">
            <code className="select-text text-text-primary">{url}</code>
            <div className="flex items-center justify-between gap-3">
              <span className="text-text-primary">Let paired devices control agents</span>
              <button
                role="switch"
                aria-checked={state!.replies}
                aria-label="Let paired devices control agents"
                onClick={async () => setState(await window.api.remoteView.setReplies(!state!.replies))}
                className={`w-9 h-5 shrink-0 rounded-full cursor-pointer transition-colors relative ${state!.replies ? 'bg-accent' : 'bg-bg-hover'}`}
              >
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${state!.replies ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </div>
            {code ? (
              <div className="flex items-center gap-4">
                <img src={qr} alt="Pairing QR code" className="rounded-lg" />
                <div>
                  <div className="font-mono text-xl text-text-primary select-text" aria-label="Pairing code value">{code.code.slice(0, 4)} {code.code.slice(4)}</div>
                  <div className="text-text-muted">Works once, for 5 minutes</div>
                </div>
              </div>
            ) : (
              <button onClick={async () => setCode(await window.api.remoteView.newCode())} className="self-start px-3 py-1 rounded-lg bg-accent text-text-on-purple cursor-pointer">Pair a device</button>
            )}
            {state!.devices.map(d => (
              <div key={d.id} className="flex items-center justify-between gap-3">
                {editing?.id === d.id ? (
                  <input
                    autoFocus
                    aria-label="Device name"
                    value={editing.name}
                    maxLength={40}
                    onChange={e => setEditing({ id: d.id, name: e.target.value })}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void saveName() }
                      else if (e.key === 'Escape') { e.preventDefault(); setEditing(null) }
                    }}
                    onBlur={() => void saveName()}
                    className="flex-1 min-w-0 px-2 py-0.5 rounded-md bg-bg-hover text-text-primary outline-none focus:ring-1 focus:ring-accent"
                  />
                ) : (
                  <span className="text-text-primary">{d.name} <span className="text-text-muted">{d.via ? `· ${d.via} ` : ''}· paired {new Date(d.pairedAt).toLocaleDateString()} · seen {new Date(d.lastSeen).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</span></span>
                )}
                {editing?.id !== d.id && <button aria-label={`Rename ${d.name}`} onClick={() => setEditing({ id: d.id, name: d.name })} className="text-text-muted hover:text-text-primary cursor-pointer">Rename</button>}
                <button aria-label={`Remove ${d.name}`} onClick={async () => setState(await window.api.remoteView.revoke(d.id))} className="text-text-muted hover:text-red-400 cursor-pointer">Remove</button>
              </div>
            ))}
          </div>
        )}
        <p className="mt-1.5 text-[12px] text-text-muted">{state?.replies ? 'Paired devices can message, start chats, answer, allow tools and approve.' : 'Read only.'} Only devices on your Tailscale network that you paired. Pair a phone once in Safari, then add it to the Home Screen.</p>
      </div>
    </div>
  )
}
