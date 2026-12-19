import { useEffect, useRef, useState } from 'react'
import type { HelpKind, HelpRequest, HelpStatus, SeatLookup, SeatMatch } from '../types'
import { api, errorText, isNotFound } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { heatColor } from '../lib/colors'
import { fmtC } from '../lib/format'
import { absoluteUrl } from '../lib/router'
import { useLang } from '../lib/i18n'
import Logo from '../components/Logo'
import RouteMap from '../components/RouteMap'
import LangToggle from '../components/LangToggle'
import { useTitle } from '../lib/title'

type T = ReturnType<typeof useLang>[2]

export default function FindSeat({ id }: { id: string }) {
  const [lang, setLang, t] = useLang()
  const [q, setQ] = useState('')
  const [data, setData] = useState<SeatLookup | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const seq = useRef(0)
  useTitle(data ? `${t.findTitle.replace(/^[^!]*!\s*/, '')} · ${data.event.name}` : 'Find your table · Baithak')

  useEffect(() => {
    // load the venue/event header even before a search
    api.seat(id, '').then(setData).catch((e) => { setMissing(isNotFound(e)); setErr(errorText(e)) })
  }, [id])

  useEffect(() => {
    const n = ++seq.current
    if (q.trim().length < 2) { setPick(null); return }
    setBusy(true)
    const timer = setTimeout(() => {
      api.seat(id, q).then((d) => { if (n === seq.current) { setData(d); setPick(d.matches[0]?.guestId ?? null) } })
        .catch((e) => n === seq.current && setErr(errorText(e)))
        .finally(() => n === seq.current && setBusy(false))
    }, 280)
    return () => clearTimeout(timer)
  }, [q, id])

  const matches = q.trim().length >= 2 ? data?.matches ?? [] : []
  const chosen = matches.find((m) => m.guestId === pick) ?? matches[0]

  if (missing && !data) return <NotFoundWedding guest />
  return (
    <div className={`seat-page lang-${lang}`}>
      <div className="seat-topbar"><LangToggle lang={lang} onChange={setLang} /></div>
      <header className="seat-head">
        <Logo size={30} />
        <div className="grow">
          <div className="eyebrow">{t.welcome}</div>
          <h1>{data?.event.name ?? '…'}</h1>
          <div className="muted small">{data?.event.subtitle}</div>
        </div>
      </header>
      <div className="seat-search">
        <label htmlFor="seat-q">{t.findTitle}</label>
        <input id="seat-q" className="input input-big" placeholder={t.namePlaceholder} value={q} autoFocus autoComplete="off"
          onChange={(e) => setQ(e.target.value)} />
        {busy && <div className="muted small">{t.looking}</div>}
        {err && <div className="alert alert-bad small">{err}</div>}
      </div>
      {q.trim().length >= 2 && !busy && matches.length === 0 && (
        data?.notComing?.length
          ? <div className="empty seat-notcoming">{data.notComing.slice(0, 2).map((p) => <div key={p.name}>{t.notComing(p.name)}</div>)}</div>
          : <div className="empty">{t.noMatch}</div>
      )}
      {matches.length > 1 && (
        <div className="seat-matches">
          {matches.map((m) => (
            <button key={m.guestId} className={`chip${chosen?.guestId === m.guestId ? ' is-on' : ''}`} onClick={() => setPick(m.guestId)}>{m.name}</button>
          ))}
        </div>
      )}
      {chosen && data && <SeatCard m={chosen} data={data} eventId={id} t={t} />}
      <footer className="seat-foot muted small">{t.footer}</footer>
    </div>
  )
}

function SeatCard({ m, data, eventId, t }: { m: SeatMatch; data: SeatLookup; eventId: string; t: T }) {
  const shareText = t.shareText(m.name, m.table.label, data.event.name, absoluteUrl(`/e/${eventId}/seat`))
  return (
    <div className="seat-card">
      <div className="seat-card-top">
        <div>
          <div className="eyebrow">{m.name} · {m.relation}</div>
          <div className="seat-table">{t.table} <b>{m.table.label}</b></div>
          <div className="seat-temp" style={{ color: heatColor(m.feelsC) }}>{t.feelsLike(fmtC(m.feelsC))} · {t.band[m.band] ?? m.band}</div>
        </div>
      </div>
      <RouteMap venue={data.venue} table={m.table} startLabel={t.youAreHere} />
      {m.tablemates.length > 0 && (
        <div className="mates">
          <div className="eyebrow">{t.sharing}</div>
          <div className="mates-list">{m.tablemates.map((n) => <span key={n} className="pill">{n}</span>)}</div>
        </div>
      )}
      <SayButton eventId={eventId} guestId={m.guestId} name={m.name} table={m.table.label} />
      <a className="wa-share" href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
        <svg viewBox="0 0 24 24" width={18} height={18} aria-hidden="true">
          <path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 12 12 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.2-.2-.4-.3z" />
        </svg>
        {t.share}
      </a>
      <HelpBox key={m.guestId} eventId={eventId} guestId={m.guestId} t={t} />
    </div>
  )
}

const HELP_ICONS: { kind: HelpKind; icon: string }[] = [
  { kind: 'wheelchair', icon: '♿' }, { kind: 'walker', icon: '🦯' }, { kind: 'elder', icon: '👵' },
]
const STEPS: HelpStatus[] = ['open', 'on_the_way', 'done']

/** "Need help getting there?": the guest asks, a volunteer at the gate sees it in the queue. */
function HelpBox({ eventId, guestId, t }: { eventId: string; guestId: string; t: T }) {
  const storeKey = `baithak-help-${eventId}-${guestId}`
  const [kind, setKind] = useState<HelpKind | null>(null)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [req, setReq] = useState<HelpRequest | null>(null)
  const reqId = req?.id ?? (typeof localStorage !== 'undefined' ? localStorage.getItem(storeKey) : null)

  // keep the status live: open -> on the way (by a volunteer) -> done
  useEffect(() => {
    if (!reqId) return
    let stop = false
    const tick = () => api.helpQueue(eventId)
      .then((q) => { const r = q.requests.find((x) => x.id === reqId); if (!stop && r) setReq(r) })
      .catch(() => { /* keep the last status; try again in 5 s */ })
    tick()
    const timer = window.setInterval(tick, 5000)
    return () => { stop = true; window.clearInterval(timer) }
  }, [eventId, reqId])

  async function send() {
    if (!kind) return
    setSending(true); setErr(null)
    try {
      const r = await api.helpRequest(eventId, guestId, kind, note.trim())
      setReq(r)
      try { localStorage.setItem(storeKey, r.id) } catch { /* fine */ }
    } catch (e) { setErr(errorText(e)) } finally { setSending(false) }
  }

  if (req) {
    const step = STEPS.indexOf(req.status)
    const label = (s: HelpStatus) => (s === 'open' ? t.stepAsked : s === 'on_the_way' ? (req.by ? t.stepOnWayBy(req.by) : t.stepOnWay) : t.stepDone)
    return (
      <div className={`help-box help-sent is-${req.status}`} aria-live="polite">
        <div className="help-head">
          <span className="help-big-ico">{req.status === 'done' ? '✓' : HELP_ICONS.find((o) => o.kind === req.kind)?.icon ?? '🙏'}</span>
          <div>
            <b>{req.status === 'done' ? t.helpDone : req.status === 'on_the_way' ? t.helpOnWay(req.by || t.someone) : t.helpOpen}</b>
            {req.status !== 'done' && <span>{t.stay(req.table?.label ?? '')}</span>}
          </div>
        </div>
        <ol className="help-steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'is-past' : i === step ? 'is-now' : undefined}><i />{label(s)}</li>
          ))}
        </ol>
        {req.status !== 'done' && <div className="help-live"><span className="nw-live" /> {t.live}</div>}
      </div>
    )
  }

  return (
    <div className="help-box">
      <div className="help-q">{t.needHelp}</div>
      <div className="help-opts" role="radiogroup" aria-label={t.needHelp}>
        {HELP_ICONS.map((o) => (
          <button key={o.kind} role="radio" aria-checked={kind === o.kind} className={`help-opt${kind === o.kind ? ' is-on' : ''}`}
            onClick={() => setKind(kind === o.kind ? null : o.kind)}>
            <span className="help-opt-ico">{o.icon}</span>
            <span className="help-opt-txt"><b>{t.helpOpt[o.kind][0]}</b><span>{t.helpOpt[o.kind][1]}</span></span>
          </button>
        ))}
      </div>
      {kind && (
        <div className="help-send">
          <input className="input" placeholder={t.notePlaceholder} maxLength={140}
            value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
          <button className="btn btn-big" disabled={sending} onClick={send}>{sending ? t.sending : t.ask}</button>
        </div>
      )}
      {err && <div className="alert alert-bad small">{err}</div>}
    </div>
  )
}


/** "Sunaiye": the phone says the table out loud (Amazon Polly, Hindi or English) for elders who can't read small text. */
function SayButton({ eventId, guestId, name, table }: { eventId: string; guestId: string; name: string; table: string }) {
  const [busy, setBusy] = useState(false)
  const hindi = () => !!document.querySelector('.seat-page.lang-hi')
  async function speak() {
    setBusy(true)
    const lang = hindi() ? 'hi' : 'en'
    try {
      const r = await api.say(eventId, guestId, lang)
      if (r) {
        await new Audio(`data:audio/mpeg;base64,${r.audio}`).play()
      } else if ('speechSynthesis' in window) {
        const first = name.split(' ')[0]
        const u = new SpeechSynthesisUtterance(lang === 'hi' ? `${first} जी, आपकी टेबल नंबर ${table} है।` : `${first} ji, your table is number ${table}.`)
        u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'
        window.speechSynthesis.speak(u)
      }
    } catch { /* audio is a nice-to-have; the table is already on screen */ }
    setBusy(false)
  }
  return (
    <button className="say-btn" onClick={speak} disabled={busy} aria-label="Read my table out loud">
      <span aria-hidden="true">🔊</span> {busy ? '…' : (hindi() ? 'सुनाइए' : 'Read it out to me')}
    </button>
  )
}
