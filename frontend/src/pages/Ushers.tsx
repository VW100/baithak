import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { HelpQueue, HelpRequest, HelpStatus, SeatLookup } from '../types'
import { api, errorText, isNotFound } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { navigate } from '../lib/router'
import { NEED_ICON } from '../lib/guests'
import { useLang } from '../lib/i18n'
import LangToggle from '../components/LangToggle'
import Logo from '../components/Logo'
import Modal from '../components/Modal'
import RouteMap from '../components/RouteMap'
import { useTitle } from '../lib/title'

const KIND_ICON: Record<string, string> = { wheelchair: '♿', walker: '🦯', elder: '👵', other: '🙏' }
const NAME_KEY = 'baithak-volunteer'

function minutesSince(iso: string | null, now: number): number {
  if (!iso) return 0
  const t = Date.parse(iso)
  return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60000)) : 0
}
type T = ReturnType<typeof useLang>[2]

function RequestCard({ r, venue, me, busy, now, onAct, t }: {
  r: HelpRequest; venue: SeatLookup['venue'] | null; me: string; busy: boolean; now: number
  onAct: (r: HelpRequest, status: HelpStatus) => void; t: T
}) {
  const waited = minutesSince(r.createdAt, now)
  const ago = (min: number) => (min < 1 ? t.justNow : min < 60 ? t.mins(min) : t.hours(Math.floor(min / 60), min % 60))
  const mine = r.status === 'on_the_way' && !!me && r.by === me
  return (
    <article className={`us-card is-${r.status}`}>
      <div className="us-info">
        <div className="us-top">
          <span className="us-kind"><span className="us-kind-ico">{KIND_ICON[r.kind] ?? '🙏'}</span>{t.kindLabel[r.kind] ?? r.label}</span>
          <span className={`us-wait${r.status === 'open' && waited >= 5 ? ' is-long' : ''}`}>
            {r.status === 'open' ? t.waitingFor(ago(waited)) : r.status === 'on_the_way' ? t.byOnWay(r.by || t.someone) : t.done}
          </span>
        </div>
        <h3>{r.name}</h3>
        <div className="muted small">{r.relation}</div>
        {r.needs.length > 0 && (
          <div className="us-needs">{r.needs.map((n) => <span key={n} className="pill">{NEED_ICON[n]} {t.need[n] ?? n}</span>)}</div>
        )}
        {r.note && <blockquote className="us-note">“{r.note}”</blockquote>}
        <div className="us-table">{r.table ? <>{t.takeThem[0]} <b>{t.tableWord} {r.table.label}</b> {t.takeThem[1]}</> : <span className="muted">{t.noTable}</span>}</div>
        <div className="us-actions">
          {r.status === 'open' && <button className="btn btn-big" disabled={busy} onClick={() => onAct(r, 'on_the_way')}>{t.imOnIt}</button>}
          {r.status === 'on_the_way' && (
            <>
              <button className="btn btn-big" disabled={busy} onClick={() => onAct(r, 'done')}>{t.doneSeated}</button>
              {!mine && <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => onAct(r, 'on_the_way')}>{t.takeOver}</button>}
            </>
          )}
          {r.status === 'done' && <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => onAct(r, 'open')}>{t.reopen}</button>}
        </div>
      </div>
      {venue && r.table && r.status !== 'done' && <RouteMap venue={venue} table={r.table} className="us-map" />}
    </article>
  )
}

export default function Ushers({ id }: { id: string }) {
  const [lang, setLang, t] = useLang()
  const [q, setQ] = useState<HelpQueue | null>(null)
  const [lookup, setLookup] = useState<SeatLookup | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [me, setMe] = useState(() => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } })
  const [asking, setAsking] = useState<{ r: HelpRequest | null; status: HelpStatus } | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [showDone, setShowDone] = useState(false)
  const alive = useRef(true)
  useTitle(`${t.queue} · ${lookup?.event.name ?? 'Baithak'}`)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const refresh = useCallback(() => api.helpQueue(id)
    .then((x) => { if (alive.current) { setQ(x); setErr(null); setNow(Date.now()) } })
    .catch((e) => { if (alive.current) { setMissing(isNotFound(e)); setErr(errorText(e)) } }), [id])

  useEffect(() => {
    api.seat(id, '').then((s) => alive.current && setLookup(s)).catch(() => { /* the queue still works without maps */ })
    refresh()
    const t = window.setInterval(refresh, 5000)
    return () => window.clearInterval(t)
  }, [id, refresh])

  async function act(r: HelpRequest, status: HelpStatus, name = me) {
    if (status === 'on_the_way' && !name) { setNameDraft(''); setAsking({ r, status }); return }
    setBusy(r.id)
    try { await api.helpUpdate(id, r.id, status, status === 'on_the_way' ? name : undefined); await refresh() }
    catch (e) { setErr(errorText(e)) } finally { setBusy(null) }
  }

  function saveName() {
    const n = nameDraft.trim().slice(0, 40)
    if (!n) return
    try { localStorage.setItem(NAME_KEY, n) } catch { /* fine */ }
    setMe(n)
    const pending = asking
    setAsking(null)
    if (pending?.r) act(pending.r, pending.status, n)
  }

  const active = (q?.requests ?? []).filter((r) => r.status !== 'done')
  const done = (q?.requests ?? []).filter((r) => r.status === 'done')
  const byTable = useMemo(() => {
    const out = new Map<string, NonNullable<HelpQueue['expected']>>()
    for (const e of q?.expected ?? []) {
      const k = e.table?.label ?? '–'
      out.set(k, [...(out.get(k) ?? []), e])
    }
    return [...out.entries()]
  }, [q?.expected])

  if (missing && !q) return <NotFoundWedding />
  return (
    <div className={`us-page lang-${lang}`}>
      <header className="us-head">
        <a className="brand" href="#/" onClick={(e) => { e.preventDefault(); navigate(`/e/${id}`) }}><Logo size={28} /></a>
        <div className="us-title">
          <div className="eyebrow">{t.queue}</div>
          <h1>{lookup?.event.name ?? 'Escort help'}</h1>
          <div className="muted small">{lookup?.venue.name}</div>
        </div>
        <div className="us-counts">
          <span className={`us-count${q?.counts.open ? ' is-hot' : ''}`}><b>{q?.counts.open ?? '–'}</b>{t.waiting}</span>
          <span className="us-count"><b>{q?.counts.on_the_way ?? '–'}</b>{t.onTheWay}</span>
          <span className="us-count"><b>{q?.counts.done ?? '–'}</b>{t.done}</span>
        </div>
        <LangToggle lang={lang} onChange={setLang} />
      </header>
      <div className="us-bar">
        <span className="help-live"><span className="nw-live" /> {t.liveQueue}</span>
        <span className="muted small">
          {me ? <>{t.youAre} <b className="us-me">{me}</b> · <button className="btn-link" onClick={() => { setNameDraft(me); setAsking({ r: null, status: 'open' }) }}>{t.change}</button></> : t.tapHint}
        </span>
      </div>
      {err && <div className="alert alert-bad small">{err}</div>}

      <div className="us-grid">
        <section className="us-queue">
          {!q ? (
            <div className="us-empty muted">{t.loadingQueue}</div>
          ) : active.length === 0 ? (
            <div className="us-empty">
              <span className="us-empty-ico">🙏</span>
              <b>{t.nobodyWaiting}</b>
              <span className="muted small">{t.nobodyHint}</span>
            </div>
          ) : (
            active.map((r) => <RequestCard key={r.id} r={r} venue={lookup?.venue ?? null} me={me} busy={busy === r.id} now={now} onAct={act} t={t} />)
          )}
          {done.length > 0 && (
            <div className="us-done">
              <button className="btn-link" onClick={() => setShowDone(!showDone)}>{showDone ? t.hideDone(done.length) : t.showDone(done.length)}</button>
              {showDone && done.map((r) => <RequestCard key={r.id} r={r} venue={null} me={me} busy={busy === r.id} now={now} onAct={act} t={t} />)}
            </div>
          )}
        </section>

        <aside className="us-expected">
          <h2>{t.expected}</h2>
          <p className="muted small">{t.expectedHint}</p>
          {byTable.length === 0 ? <div className="muted small">{t.nobodyListed}</div> : (
            <ul>
              {byTable.map(([label, people]) => (
                <li key={label}>
                  <span className="us-tno">{label === '–' ? '–' : `T${label}`}</span>
                  <span className="us-people">
                    {people.map((p) => (
                      <span key={p.guestId} title={p.relation}>{p.name} <i>{p.needs.filter((n) => n !== 'hearing').map((n) => NEED_ICON[n]).join(' ')}</i></span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {asking && (
        <Modal title={t.yourName} onClose={() => setAsking(null)}>
          <p className="muted small">{t.nameHint}</p>
          <div className="row gap8">
            <input className="input grow" autoFocus placeholder={t.namePh} value={nameDraft} maxLength={40}
              onChange={(e) => setNameDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveName()} />
            <button className="btn" disabled={!nameDraft.trim()} onClick={saveName}>{t.save}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
