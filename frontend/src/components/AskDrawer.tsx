import { useEffect, useRef, useState } from 'react'
import { api, errorText } from '../api'
import { scrollBehavior } from '../lib/motion'

type Msg = { role: 'user' | 'assistant'; text: string; actions?: { type: string; detail: string }[] }
const SUGGEST = ['Who is sitting near the side gate?', 'Why is Kamla Devi at her table?', 'How is the plan doing overall?']

export default function AskDrawer({ eventId, onJob }: { eventId: string; onJob: (jobId: string) => void }) {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: scrollBehavior() }) }, [msgs, busy])

  async function send(t = text) {
    const m = t.trim()
    if (!m || busy) return
    const history = msgs.map(({ role, text }) => ({ role, text }))
    setMsgs((x) => [...x, { role: 'user', text: m }])
    setText(''); setBusy(true)
    try {
      const r = await api.ask(eventId, m, history)
      setMsgs((x) => [...x, { role: 'assistant', text: r.reply, actions: r.actions }])
      if (r.jobId) onJob(r.jobId)
    } catch (e) {
      setMsgs((x) => [...x, { role: 'assistant', text: `Sorry, that didn't work: ${errorText(e)}` }])
    } finally { setBusy(false) }
  }

  if (!open) {
    return <button className="ask-fab" onClick={() => setOpen(true)}><span>✦</span> Ask Baithak</button>
  }
  return (
    <div className="ask">
      <div className="ask-head">
        <div><b>Ask Baithak</b><div className="muted small">Strands agent on Amazon Bedrock (Nova)</div></div>
        <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">✕</button>
      </div>
      <div className="ask-body">
        {msgs.length === 0 && (
          <div className="ask-empty">
            <p>Ask anything about tonight's seating, or tell me what changed. I can look up guests, explain a seat, add a rule or re-seat.</p>
            {SUGGEST.map((s) => <button key={s} className="chip chip-small" onClick={() => send(s)}>{s}</button>)}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble bubble-${m.role}`}>
            <div>{m.text}</div>
            {m.actions && m.actions.length > 0 && (
              <div className="bubble-actions">{m.actions.map((a, k) => <span key={k} className="pill tiny" title={a.type}>⚙ {a.detail}</span>)}</div>
            )}
          </div>
        ))}
        {busy && <div className="bubble bubble-assistant typing"><i /><i /><i /></div>}
        <div ref={end} />
      </div>
      <div className="ask-input">
        <input className="input grow" placeholder="e.g. Move the hostel gang somewhere warmer" value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
        <button className="btn btn-small" onClick={() => send()} disabled={busy || !text.trim()}>Send</button>
      </div>
    </div>
  )
}
