import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errorText } from '../api'
import { scrollBehavior } from '../lib/motion'

type Msg = { role: 'user' | 'assistant'; text: string; actions?: { type: string; detail: string }[] }

// ---- voice: the browser's own speech recognition (Chrome, Edge, Safari) and speech synthesis
interface SpeechAlt { transcript: string }
interface SpeechResult { isFinal: boolean; 0: SpeechAlt }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognizer {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number
  onresult: ((e: SpeechEvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null
  start(): void; stop(): void; abort(): void
}
function recognizer(): (new () => Recognizer) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}
type MicLang = 'en-IN' | 'hi-IN'
const store = (k: string, v?: string) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch { /* fine */ } return null }

function sayAloud(text: string) {
  const synth = window.speechSynthesis
  if (!synth) return
  synth.cancel()
  const hindi = /[\u0900-\u097F]/.test(text)
  const want = hindi ? 'hi-IN' : 'en-IN'
  const u = new SpeechSynthesisUtterance(text)
  u.lang = want
  const voice = synth.getVoices().find((v) => v.lang === want) ?? synth.getVoices().find((v) => v.lang.startsWith(want.slice(0, 2)))
  if (voice) u.voice = voice
  u.rate = 1
  synth.speak(u)
}
const SUGGEST = ['Who is sitting near the side gate?', 'Why is Kamla Devi at her table?', 'How is the plan doing overall?']

export default function AskDrawer({ eventId, onJob }: { eventId: string; onJob: (jobId: string) => Promise<string | null> }) {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const SR = useMemo(recognizer, [])
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [listening, setListening] = useState(false)
  const [micLang, setMicLang] = useState<MicLang>(() => (store('baithak-mic-lang') === 'hi-IN' ? 'hi-IN' : 'en-IN'))
  const [aloud, setAloud] = useState(() => store('baithak-aloud') === '1')
  const [micErr, setMicErr] = useState<string | null>(null)
  const rec = useRef<Recognizer | null>(null)
  useEffect(() => () => { rec.current?.abort(); if (canSpeak) window.speechSynthesis.cancel() }, [canSpeak])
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
      if (aloud && canSpeak) sayAloud(r.reply)
      if (r.jobId) {
        // the agent started a re-seat: say how it went once it's done
        onJob(r.jobId).then((done) => {
          if (!done) return
          setMsgs((x) => [...x, { role: 'assistant', text: done }])
          if (aloud && canSpeak) sayAloud(done)
        }).catch(() => { /* the planner shows the error */ })
      }
    } catch (e) {
      setMsgs((x) => [...x, { role: 'assistant', text: `Sorry, that didn't work: ${errorText(e)}` }])
    } finally { setBusy(false) }
  }

  function listen() {
    if (!SR) return
    if (listening) { rec.current?.stop(); return }
    setMicErr(null)
    const r = new SR()
    r.lang = micLang
    r.interimResults = true
    r.continuous = false
    r.maxAlternatives = 1
    let finalText = ''
    r.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        if (res.isFinal) finalText += res[0].transcript
        else interim += res[0].transcript
      }
      setText((finalText + interim).trim())
    }
    r.onerror = (e) => {
      setListening(false)
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setMicErr('The microphone is blocked. Allow it in the browser, or type instead.')
      else if (e.error === 'no-speech') setMicErr("Didn't catch that. Tap the mic and try again.")
      else if (e.error !== 'aborted') setMicErr('Voice input stopped. You can type instead.')
    }
    r.onend = () => {
      setListening(false)
      rec.current = null
      if (finalText.trim()) send(finalText.trim())   // said it, so send it
    }
    rec.current = r
    try { r.start(); setListening(true) } catch { setListening(false) }
  }

  function toggleAloud() {
    const next = !aloud
    setAloud(next)
    store('baithak-aloud', next ? '1' : '0')
    if (!next && canSpeak) window.speechSynthesis.cancel()
  }

  if (!open) {
    return <button className="ask-fab" onClick={() => setOpen(true)}><span>✦</span> Ask Baithak</button>
  }
  return (
    <div className="ask">
      <div className="ask-head">
        <div><b>Ask Baithak</b><div className="muted small">Strands agent on Amazon Bedrock (Nova)</div></div>
        <div className="row">
          {canSpeak && (
            <button className={`icon-btn ask-aloud${aloud ? ' is-on' : ''}`} onClick={toggleAloud} aria-pressed={aloud}
              aria-label={aloud ? 'Stop reading replies aloud' : 'Read replies aloud'} title={aloud ? 'Replies are read aloud' : 'Read replies aloud'}>{aloud ? '🔊' : '🔈'}</button>
          )}
          <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">✕</button>
        </div>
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
      {micErr && <div className="ask-mic-err small">{micErr}</div>}
      <div className={`ask-input${listening ? ' is-listening' : ''}`}>
        {SR && (
          <div className="ask-mic">
            <button className={`ask-mic-btn${listening ? ' is-on' : ''}`} onClick={listen} disabled={busy} aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : `Speak your question (${micLang === 'hi-IN' ? 'Hindi' : 'English'})`}
              title={listening ? 'Listening… tap to stop' : 'Speak instead of typing'}>🎤</button>
            <button className="ask-mic-lang" onClick={() => { const l = micLang === 'en-IN' ? 'hi-IN' : 'en-IN'; setMicLang(l); store('baithak-mic-lang', l) }}
              disabled={listening} aria-label={`Voice language: ${micLang === 'hi-IN' ? 'Hindi' : 'English'}. Switch`}>{micLang === 'hi-IN' ? 'हिं' : 'EN'}</button>
          </div>
        )}
        <input className="input grow" placeholder={listening ? (micLang === 'hi-IN' ? 'बोलिए…' : 'Listening… go ahead') : "e.g. Who's near the side gate?"} value={text}
          aria-label="Your question" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
        <button className="btn btn-small" onClick={() => send()} disabled={busy || !text.trim()}>Send</button>
      </div>
    </div>
  )
}
