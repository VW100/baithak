import { useRef, useState } from 'react'
import type { InboxChange, InboxProposal, InboxResult } from '../types'
import { api, errorText } from '../api'
import Modal from './Modal'
import { prepareShot, type Shot } from '../lib/image'

const ICON: Record<string, string> = { cancel: '🙅', needs: '🩹', join_family: '🙋', new_family: '🚗', not_seating: '💬' }
const KIND: Record<string, string> = {
  cancel: "Can't come", needs: 'New need', join_family: 'Joining a family', new_family: 'New family', not_seating: 'Just chatting',
}
const SENDER = ['#e8618c', '#5fb0ff', '#b48cff', '#57d39a', '#ffb347', '#2bb3a3']
const senderColor = (name: string) => SENDER[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % SENDER.length]

const DEMO_SHOT = `${import.meta.env.BASE_URL || './'}mock/family_group_chat.png`

function ProposalCard({ p, on, onToggle }: { p: InboxProposal; on: boolean; onToggle: () => void }) {
  const actionable = !!p.change && p.kind !== 'not_seating'
  const unsure = typeof p.confidence === 'number' && p.confidence < 0.6
  return (
    <label className={`ib-prop${actionable ? '' : ' is-info'}${actionable && on ? ' is-on' : ''}`}>
      {actionable ? (
        <span className="ib-check"><input type="checkbox" checked={on} onChange={onToggle} /><i /></span>
      ) : <span className="ib-check is-none" />}
      <span className="ib-ico" aria-hidden="true">{ICON[p.kind] ?? '•'}</span>
      <span className="ib-body">
        <span className="ib-kind">{KIND[p.kind] ?? p.kind}{unsure && <span className="pill pill-warn tiny">please check</span>}</span>
        {actionable
          ? <><span className="ib-title">{p.title}</span>{p.detail && <span className="ib-detail">{p.detail}</span>}</>
          : <span className="ib-detail">No seating change. {p.detail}</span>}
        {(p.evidence || p.from) && (
          <span className="ib-bubble">
            {p.from && <b style={{ color: senderColor(p.from) }}>{p.from}</b>}
            {p.evidence && <span>{p.evidence}</span>}
          </span>
        )}
      </span>
    </label>
  )
}

export default function InboxModal({ eventId, onClose, onApply }: {
  eventId: string
  onClose: () => void
  onApply: (changes: InboxChange[], count: number) => void
}) {
  const [text, setText] = useState('')
  const [shot, setShot] = useState<Shot | null>(null)
  const [shotBusy, setShotBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [reading, setReading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<InboxResult | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)

  async function takeImage(blob: Blob, name: string) {
    setShotBusy(true); setErr(null)
    try { setShot(await prepareShot(blob, name)) } catch (e) { setErr(errorText(e)) } finally { setShotBusy(false) }
  }

  async function demoShot() {
    setShotBusy(true); setErr(null)
    try {
      const res = await fetch(DEMO_SHOT)
      if (!res.ok) throw new Error("Couldn't load the demo screenshot.")
      setShot(await prepareShot(await res.blob(), 'family_group_chat.png'))
    } catch (e) { setErr(errorText(e)) } finally { setShotBusy(false) }
  }

  async function read() {
    if (!text.trim() && !shot) { setErr('Paste some messages or add a screenshot first.'); return }
    setReading(true); setErr(null); setResult(null)
    try {
      const r = await api.inbox(eventId, { text: text.trim() || undefined, image: shot ? { format: shot.format, data: shot.data } : undefined })
      setResult(r)
      setChecked(new Set(r.proposals.filter((p) => p.change && p.kind !== 'not_seating').map((p) => p.id)))
    } catch (e) { setErr(errorText(e)) } finally { setReading(false) }
  }

  const chosen = result ? result.proposals.filter((p) => p.change && p.kind !== 'not_seating' && checked.has(p.id)) : []
  const toggle = (id: string) => setChecked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <Modal title="RSVP inbox" onClose={onClose} wide>
      <div className="ib" onPaste={(e) => {
        const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'))
        if (f) { e.preventDefault(); takeImage(f, f.name || 'pasted screenshot') }
      }}>
        <div className="ib-in">
          <p className="muted small ib-lede">Paste WhatsApp messages or drop a screenshot of the family group. Amazon Nova reads the Hinglish, matches people to your guest list and suggests what to change.</p>
          <textarea className="input ib-text" rows={6} value={text} disabled={reading} onChange={(e) => setText(e.target.value)}
            placeholder={'[10:15] Kunal Mathur: Sorry yaar, office trip aa gaya, can\'t make it tonight\n[10:21] Meena Chachi: Pinky ko thand lag gayi hai…'} />
          <div className={`ib-drop${drag ? ' is-drag' : ''}${shot ? ' has-shot' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) takeImage(f, f.name) }}
            onClick={() => !shot && fileRef.current?.click()} role="button" tabIndex={0}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !shot) fileRef.current?.click() }}>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) takeImage(f, f.name); e.target.value = '' }} />
            {shotBusy ? (
              <span className="muted small">Getting the screenshot ready…</span>
            ) : shot ? (
              <div className="ib-shot">
                <img src={shot.url} alt="Screenshot to read" />
                <div className="ib-shot-meta">
                  <b title={shot.name}>{shot.name}</b>
                  <span className="muted small">{shot.w}×{shot.h} · {shot.kb} KB{shot.resized ? ' · resized' : ''}</span>
                  <button className="btn btn-ghost btn-small" disabled={reading} onClick={(e) => { e.stopPropagation(); setShot(null) }}>Remove</button>
                </div>
              </div>
            ) : (
              <>
                <span className="ib-drop-ico">🖼</span>
                <b>Drop a screenshot here</b>
                <span className="muted small">or click to choose one, or paste it (Ctrl+V)</span>
              </>
            )}
          </div>
          <div className="row gap8 wrap ib-in-actions">
            <button className="btn" onClick={read} disabled={reading || shotBusy || (!text.trim() && !shot)}>
              {reading ? 'Reading…' : 'Read messages'}
            </button>
            {!shot && <button className="btn-link" onClick={demoShot} disabled={shotBusy || reading}>Try the demo screenshot</button>}
          </div>
        </div>

        <div className="ib-out">
          {reading ? (
            <div className="ib-reading">
              <div className="typing"><i /><i /><i /></div>
              <b>Amazon Nova is reading…</b>
              <span className="muted small">Working out who's coming, who isn't and who needs what.</span>
            </div>
          ) : result ? (
            <>
              <div className="ib-summary">
                <span className="eyebrow">Read by Amazon Nova</span>
                <b>{result.summary}</b>
              </div>
              <div className="ib-props">
                {result.proposals.map((p) => <ProposalCard key={p.id} p={p} on={checked.has(p.id)} onToggle={() => toggle(p.id)} />)}
                {result.proposals.length === 0 && <div className="muted small">Nothing about seating in there.</div>}
              </div>
              <div className="ib-apply">
                <button className="btn" disabled={chosen.length === 0}
                  onClick={() => onApply(chosen.map((p) => p.change!), chosen.length)}>
                  Apply {chosen.length} change{chosen.length === 1 ? '' : 's'} &amp; re-seat
                </button>
                <span className="muted small">Only the people affected move.</span>
              </div>
            </>
          ) : (
            <div className="ib-hint">
              <b>What it picks up</b>
              <ul>
                <li><span>🙅</span>"Sorry yaar, can't make it": a cancellation</li>
                <li><span>🙋</span>"Dinesh ji ki mummy bhi aayengi": a +1 joining a family</li>
                <li><span>🩹</span>"thand lag gayi, dhuen se door rakhna": new needs</li>
                <li><span>💬</span>"Kitne baje shuru hai?": nothing to change</li>
              </ul>
              <span className="muted small">You approve every change before anyone moves.</span>
            </div>
          )}
          {err && <div className="alert alert-bad small nw-err">{err}</div>}
        </div>
      </div>
    </Modal>
  )
}
