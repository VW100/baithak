import { useCallback, useEffect, useRef, useState } from 'react'
import type { EventView, InboxChange, JobStatus, Policies, Rule, Scenario, WatchState } from '../types'
import { api, ApiError, errorText, isNotFound, isOffline, MOCK } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { navigate } from '../lib/router'
import { fmtInt } from '../lib/format'
import Logo from '../components/Logo'
import VenueMap from '../components/VenueMap'
import ScorePanel from '../components/ScorePanel'
import PipelineStepper from '../components/PipelineStepper'
import Scenarios from '../components/Scenarios'
import DiffBanner from '../components/DiffBanner'
import SelectionDetail from '../components/SelectionDetail'
import GuestsPanel from '../components/GuestsPanel'
import RulesPanel from '../components/RulesPanel'
import CarePanel from '../components/CarePanel'
import AskDrawer from '../components/AskDrawer'
import QrModal from '../components/QrModal'
import NightWatch from '../components/NightWatch'
import HeaterPlanner, { type HeaterPreview } from '../components/HeaterPlanner'
import InboxModal from '../components/InboxModal'
import PlanHistory from '../components/PlanHistory'
import Tour, { PLANNER_TOUR } from '../components/Tour'
import MoreMenu from '../components/MoreMenu'
import { useTitle } from '../lib/title'
import { absoluteUrl } from '../lib/router'

type LeftTab = 'guests' | 'rules' | 'care'
type RightTab = 'plan' | 'details' | 'watch' | 'heaters'
type JobKind = 'solve' | 'watch'
interface SavedJob { eid: string; jobId: string; startedAt: number; kind: JobKind; label: string }
const jobKey = (eid: string) => `baithak.job.${eid}`
function rememberJob(j: SavedJob) { try { sessionStorage.setItem(jobKey(j.eid), JSON.stringify(j)) } catch { /* private mode */ } }
function forgetJob(eid: string) { try { sessionStorage.removeItem(jobKey(eid)) } catch { /* fine */ } }
function savedJob(eid: string): SavedJob | null {
  try { const j = JSON.parse(sessionStorage.getItem(jobKey(eid)) || 'null') as SavedJob | null; return j && j.jobId ? j : null } catch { return null }
}
interface Job { id: string | null; label: string; status: JobStatus | null; kind: JobKind }

const EMPTY = new Set<string>()

export default function Planner({ id }: { id: string }) {
  const [view, setView] = useState<EventView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [selectedTable, setSelectedTable] = useState<string | null>(null)
  const [highlightGuest, setHighlightGuest] = useState<string | null>(null)
  const [leftTab, setLeftTab] = useState<LeftTab>('guests')
  const [rightTab, setRightTab] = useState<RightTab>('plan')
  const [job, setJob] = useState<Job | null>(null)
  const [conflicts, setConflicts] = useState<{ kind: string; text: string }[] | null>(null)
  const [conflictKind, setConflictKind] = useState<JobKind>('solve')
  const [watch, setWatch] = useState<WatchState | null>(null)
  const [watchSeen, setWatchSeen] = useState(false)
  const [heatersSeen, setHeatersSeen] = useState(false)
  const [hpPreview, setHpPreview] = useState<HeaterPreview | null>(null)
  const [hpHidden, setHpHidden] = useState(false)
  const onHeaterPreview = useCallback((p: HeaterPreview | null) => { setHpPreview(p); setHpHidden(false) }, [])
  const [anim, setAnim] = useState<{ pulse: Set<string>; fresh: Set<string>; moved: Set<string> }>({ pulse: EMPTY, fresh: EMPTY, moved: EMPTY })
  const [showDiff, setShowDiff] = useState(false)
  const [qr, setQr] = useState(false)
  const [tour, setTour] = useState(false)
  const [forbidden, setForbidden] = useState<string | null>(null)
  useEffect(() => {
    const on = (e: Event) => setForbidden((e as CustomEvent<string>).detail || 'Only the browser that created this wedding can change it.')
    window.addEventListener('baithak:forbidden', on)
    return () => window.removeEventListener('baithak:forbidden', on)
  }, [])
  const [tourOffer, setTourOffer] = useState(() => { try { return !localStorage.getItem('baithak-tour') } catch { return false } })
  useTitle(view ? `${view.event.name} · Baithak` : 'Baithak · Winter-wedding seating')
  const dismissTourOffer = () => { setTourOffer(false); try { localStorage.setItem('baithak-tour', 'offered') } catch { /* fine */ } }
  const [inbox, setInbox] = useState(false)
  const [inboxKey, setInboxKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const animTimer = useRef<number | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  useEffect(() => {
    setView(null); setError(null)
    api.getEvent(id).then((v) => alive.current && setView(v)).catch((e) => { if (alive.current) { setMissing(isNotFound(e)); setError(errorText(e)) } })
  }, [id])

  // the API sends the Night Watch state with every view; keep the newest copy
  const viewWatch = view?.watch
  useEffect(() => { if (viewWatch) setWatch(viewWatch) }, [viewWatch])
  useEffect(() => { if (rightTab === 'watch') setWatchSeen(true) }, [rightTab])
  useEffect(() => { if (rightTab === 'heaters') setHeatersSeen(true) }, [rightTab])

  const applyView = useCallback((next: EventView, prev: EventView | null) => {
    const np = next.plan
    const changed = np && (!prev?.plan || prev.plan.version !== np.version)
    if (np && changed && (np.moves.length || np.newlySeated.length)) {
      const pulse = new Set<string>()
      np.moves.forEach((m) => { pulse.add(m.from); pulse.add(m.to) })
      np.newlySeated.forEach((g) => pulse.add(np.assignment[g]))
      setAnim({ pulse, fresh: new Set(np.newlySeated), moved: new Set(np.moves.map((m) => m.guest)) })
      window.clearTimeout(animTimer.current)
      animTimer.current = window.setTimeout(() => setAnim({ pulse: EMPTY, fresh: EMPTY, moved: EMPTY }), 7000)
    }
    if (np && changed) setShowDiff(np.mode === 'repair' && (!!np.changeSummary || np.moves.length > 0 || np.newlySeated.length > 0))
    setView(next)
  }, [])

  const runJob = useCallback(async (label: string, start: () => Promise<{ jobId: string }>, kind: JobKind = 'solve',
    opts: { resumed?: boolean } = {}): Promise<EventView | null> => {
    setConflicts(null)
    setConflictKind(kind)
    if (kind === 'solve') setRightTab('plan')   // Night Watch re-seats stay on their own tab
    setJob({ id: null, label, status: null, kind })
    const fail = (e: unknown) => {
      setJob(null)
      forgetJob(id)
      setConflicts([{ kind: e instanceof ApiError && e.status === 403 ? 'forbidden' : 'error', text: errorText(e) }])
    }
    let jobId: string
    try {
      jobId = (await start()).jobId
    } catch (e) { fail(e); return null }
    // survive a reload: the planner picks the job up again from here
    if (!opts.resumed) rememberJob({ eid: id, jobId, startedAt: Date.now(), kind, label })
    setJob({ id: jobId, label, status: null, kind })
    for (;;) {
      await new Promise((r) => setTimeout(r, 800))
      if (!alive.current) return null
      let st: JobStatus
      try { st = await api.job(jobId) } catch (e) {
        if (opts.resumed && e instanceof ApiError && e.status === 404) {
          // that job is gone (e.g. the offline demo restarted): just show whatever the server has now
          setJob(null); forgetJob(id)
          try { const next = await api.getEvent(id); if (alive.current) setView(next) } catch { /* keep current */ }
          return null
        }
        fail(e); return null
      }
      setJob({ id: jobId, label, status: st, kind })
      if (st.status === 'SUCCEEDED') {
        forgetJob(id)
        const prev = viewRef.current
        const next = await api.getEvent(id)
        if (!alive.current) return null
        applyView(next, prev)
        setTimeout(() => alive.current && setJob((j) => (j?.id === jobId ? null : j)), 2200)
        return next
      }
      if (st.status === 'FAILED') {
        forgetJob(id)
        setConflicts(st.conflicts?.length ? st.conflicts.map((c) => ({ ...c, kind: c.kind || 'conflict' }))
          : [{ kind: 'error', text: st.error || 'The re-seat stopped before it finished.' }])
        try { const next = await api.getEvent(id); if (alive.current) setView(next) } catch { /* keep current */ }
        setTimeout(() => alive.current && setJob((j) => (j?.id === jobId ? null : j)), 1500)
        return null
      }
    }
  }, [id, applyView])

  // a reload in the middle of "Seat everyone" (or any re-seat) carries on where it was
  const resumed = useRef(false)
  useEffect(() => {
    if (!view || resumed.current) return
    resumed.current = true
    const saved = savedJob(id)
    if (saved && Date.now() - saved.startedAt < 3 * 60_000) {
      runJob(saved.label, async () => ({ jobId: saved.jobId }), saved.kind, { resumed: true })
    } else if (saved) forgetJob(id)
  }, [view, id, runJob])

  const viewRef = useRef<EventView | null>(null)
  viewRef.current = view

  const pickGuest = useCallback((gid: string) => {
    const tid = viewRef.current?.plan?.assignment[gid]
    setHighlightGuest(gid)
    if (tid) { setSelectedTable(tid); setRightTab('details') }
  }, [])

  const selectTable = useCallback((tid: string | null) => {
    setSelectedTable(tid)
    setHighlightGuest(null)
    setRightTab((t) => (tid ? 'details' : t === 'details' ? 'plan' : t))
  }, [])

  // Plan history: a new version with an older version's seats. Show what changed like any re-seat.
  const restorePlan = useCallback(async (version: number) => {
    const prev = viewRef.current
    const next = await api.restorePlan(id, version)
    if (!alive.current) return
    if (prev?.plan && next.plan && !next.plan.moves.length) {
      const moves: { guest: string; from: string; to: string }[] = []
      for (const [g, t] of Object.entries(next.plan.assignment)) {
        const from = prev.plan.assignment[g]
        if (from && from !== t) moves.push({ guest: g, from, to: t })
      }
      next.plan = { ...next.plan, moves }
    }
    applyView(next, prev)
    setShowDiff(!!next.plan?.changeSummary)
  }, [id, applyView])

  // Night Watch started a minimal-move re-seat: show the colder venue right away, then poll like any solve
  const watchJob = useCallback((label: string, jobId: string) => {
    runJob(label, async () => {
      try { const v = await api.getEvent(id); if (alive.current) setView(v) } catch { /* the job still runs */ }
      return { jobId }
    }, 'watch')
  }, [id, runJob])

  async function update(patch: { rules?: Rule[]; policies?: Policies }) {
    setSaving(true)
    try { const next = await api.updateEvent(id, patch); setView(next) } catch (e) { setConflicts([{ kind: 'error', text: errorText(e) }]) } finally { setSaving(false) }
  }

  if (error && missing) return <NotFoundWedding />
  if (error) {
    return (
      <div className="center-page">
        <Logo size={40} />
        <h2>We couldn't open this wedding</h2>
        <p className="muted">{error}</p>
        <div className="row gap8 wrap">
          <button className="btn" onClick={() => { setError(null); api.getEvent(id).then((v) => alive.current && setView(v)).catch((e) => alive.current && setError(errorText(e))) }}>Try again</button>
          <button className="btn btn-ghost" onClick={() => navigate('/')}>Back to start</button>
        </div>
        {!MOCK && isOffline(error) && <a className="small" href="?mock=1#/">Or open the offline demo, which runs without the internet</a>}
      </div>
    )
  }
  if (!view) {
    return (
      <div className="center-page">
        <div className="loader"><Logo size={44} /></div>
        <p className="muted">Lighting the angithis…</p>
      </div>
    )
  }

  const plan = view.plan
  const stale = !!plan && plan.eventVersion < view.event.version
  const busy = !!job && job.status?.status !== 'SUCCEEDED' && job.status?.status !== 'FAILED'
  const attending = view.event.guests.filter((g) => g.rsvp === 'yes').length
  const heaterPreview = rightTab === 'heaters' && !hpHidden ? hpPreview : null

  return (
    <div className="planner">
      <header className="topbar">
        <a className="brand" href="#/" onClick={(e) => { e.preventDefault(); navigate('/') }}><Logo /><span>Baithak</span></a>
        <div className="event-title">
          <b>{view.event.name}</b>
          <span>{view.event.subtitle} · {view.event.venue.name}</span>
        </div>
        <div className="top-stats">
          <span className="pill">{fmtInt(attending)} guests</span>
          <span className="pill">{view.event.venue.tables.length} tables</span>
          {plan && <PlanHistory eventId={id} version={plan.version} busy={busy} onRestore={restorePlan} />}
          {stale && <span className="pill pill-warn">out of date</span>}
          {MOCK && <span className="pill pill-grey" title="Running on bundled demo data">offline demo</span>}
        </div>
        <div className="top-actions">
          <button className="btn btn-ghost btn-small" onClick={() => setTour(true)} title="A 2-minute tour of what Baithak does">✦ Tour</button>
          <button className="btn btn-ghost btn-small" data-tour="inbox" onClick={() => setInbox(true)} disabled={!plan || busy} title="Paste WhatsApp messages or drop a screenshot">💬 <span className="ta-long">RSVP inbox</span><span className="ta-short">Inbox</span></button>
          <button className="btn btn-ghost btn-small" data-tour="qr" onClick={() => setQr(true)} disabled={!plan} title="Find-my-seat QR for the gate">▦ <span className="ta-long">Find-my-seat QR</span><span className="ta-short">QR</span></button>
          <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}/print`)} disabled={!plan} title="Printable table cards">⎙ <span className="ta-long">Table cards</span><span className="ta-short">Cards</span></button>
          <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}/caterer`)} disabled={!plan} title="Diets per table, high chairs and chai rounds">🍲 <span className="ta-long">Caterer sheet</span><span className="ta-short">Caterer</span></button>
          <MoreMenu items={[
            { icon: '📺', label: 'Control room', hint: 'Big screen for the night: play the forecast hour by hour', onClick: () => navigate(`/e/${id}/live`) },
            { icon: '✉', label: 'Send everyone their table', hint: 'One WhatsApp per family', onClick: () => navigate(`/e/${id}/send`), disabled: !plan },
            { icon: '🙏', label: 'Volunteer queue ↗', hint: 'Escort requests from the gate', href: absoluteUrl(`/e/${id}/ushers`), disabled: !plan },
            { icon: '✦', label: 'Take the tour', hint: 'Six stops, two minutes', onClick: () => setTour(true) },
          ]} />
        </div>
      </header>

      <aside className="left">
        <div className="tabs" role="tablist" aria-label="Guests, rules and care">
          {(['guests', 'rules', 'care'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={leftTab === t} className={`tab${leftTab === t ? ' is-on' : ''}`} onClick={() => setLeftTab(t)}>
              {t === 'guests' ? `Guests` : t === 'rules' ? `Rules · ${view.event.rules.length}` : 'Care'}
            </button>
          ))}
          {saving && <span className="saving">saving…</span>}
        </div>
        {leftTab === 'guests' && <GuestsPanel view={view} highlightGuest={highlightGuest} onPickGuest={pickGuest} />}
        {leftTab === 'rules' && <RulesPanel view={view} onChangeRules={(rules) => update({ rules })} />}
        {leftTab === 'care' && <CarePanel view={view} onChange={(policies) => update({ policies })} />}
      </aside>

      <main className={`center${!plan && !busy ? ' has-cta' : ''}${showDiff && plan && !heaterPreview ? ' has-diff' : ''}`}>
        {forbidden && (
          <div className="readonly-bar" role="status">
            <span aria-hidden="true">🔒</span>
            <span><b>View only.</b> {forbidden}</span>
            <a className="btn btn-small" href="#/" onClick={(e) => { e.preventDefault(); navigate('/') }}>Get your own copy</a>
            <button className="icon-btn" onClick={() => setForbidden(null)} aria-label="Dismiss">✕</button>
          </div>
        )}
        {showDiff && plan && !heaterPreview && <DiffBanner view={view} onPickGuest={pickGuest} onClose={() => setShowDiff(false)} />}
        {!plan && !busy && (
          <div className="map-cta">
            <div>
              <b>{fmtInt(attending)} guests, {view.event.rules.length} family rules, one cold December night.</b>
              <span>The heat-map shows where it's cozy and where the side gate lets the cold in.</span>
            </div>
            <button className="btn btn-glow" onClick={() => runJob('Seating everyone', () => api.solve(id, { mode: 'fresh' }))}>Seat everyone ✦</button>
          </div>
        )}
        <VenueMap view={view} selectedTable={selectedTable} onSelectTable={selectTable} highlightGuest={highlightGuest}
          pulseTables={anim.pulse} freshGuests={anim.fresh} movedGuests={anim.moved} onWeatherClick={() => setRightTab('watch')}
          heaterPreview={heaterPreview} onClearPreview={() => setHpHidden(true)} />
        <AskDrawer eventId={id} onJob={async (jobId) => {
          const next = await runJob('Agent is re-seating', async () => ({ jobId }))
          const p = next?.plan
          if (!p) return null
          const moved = p.moves.length
          const what = moved ? `${moved} guest${moved === 1 ? '' : 's'} moved` : 'nobody had to move'
          return `Done. Plan v${p.version}, ${what}${p.newlySeated.length ? `, ${p.newlySeated.length} newly seated` : ''}, score ${p.evaluation.score}.`
        }} />
      </main>

      <aside className="right">
        <div className="tabs" role="tablist" aria-label="Plan, table, night watch and heaters">
          <button role="tab" aria-selected={rightTab === 'plan'} className={`tab${rightTab === 'plan' ? ' is-on' : ''}`} onClick={() => setRightTab('plan')}>Plan</button>
          <button role="tab" aria-selected={rightTab === 'details'} className={`tab${rightTab === 'details' ? ' is-on' : ''}`} onClick={() => setRightTab('details')} disabled={!selectedTable}>
            {selectedTable ? `Table ${view.event.venue.tables.find((t) => t.id === selectedTable)?.label}` : 'Table'}
          </button>
          <button role="tab" aria-selected={rightTab === 'watch'} data-tour="nightwatch" className={`tab tab-watch${rightTab === 'watch' ? ' is-on' : ''}`} onClick={() => setRightTab('watch')}>
            Night watch{watch?.enabled && <i className="tab-dot" title="Watching the night" />}
          </button>
          <button role="tab" aria-selected={rightTab === 'heaters'} data-tour="heaters" className={`tab${rightTab === 'heaters' ? ' is-on' : ''}`} onClick={() => setRightTab('heaters')}>Heaters</button>
        </div>
        {(watchSeen || rightTab === 'watch') && (
          <div className="panel-body" hidden={rightTab !== 'watch'}>
            <NightWatch eventId={id} view={view} watch={watch} onWatch={setWatch} onView={setView} onWatchJob={watchJob}
              onReseat={() => runJob('Re-seating for the new forecast', () => api.solve(id, { mode: 'repair' }))}
              onUndo={restorePlan}
              job={job?.kind === 'watch' ? job : null} jobError={conflictKind === 'watch' ? conflicts : null} busy={busy} />
          </div>
        )}
        {(heatersSeen || rightTab === 'heaters') && (
          <div className="panel-body" hidden={rightTab !== 'heaters'}>
            <HeaterPlanner eventId={id} view={view} busy={busy} onView={setView} onPreview={onHeaterPreview}
              onReseat={() => runJob('Seating around the new heaters', () => api.solve(id, { mode: 'fresh' }))} />
          </div>
        )}
        <div className="panel-body" hidden={rightTab === 'watch' || rightTab === 'heaters'}>
          {rightTab === 'details' && selectedTable ? (
            <SelectionDetail view={view} tableId={selectedTable} highlightGuest={highlightGuest} onPickGuest={pickGuest} />
          ) : (
            <>
              {tourOffer && view.event.isSample && !tour && (
                <div className="tour-offer" role="region" aria-label="Tour">
                  <span className="tour-offer-ico" aria-hidden="true">✦</span>
                  <div>
                    <b>New here? Take the 2-minute tour</b>
                    <span>Six stops: the heat-map, seating, the WhatsApp inbox, Night Watch, heaters and the night itself.</span>
                    <div className="row gap8">
                      <button className="btn btn-small" onClick={() => { dismissTourOffer(); setTour(true) }}>Start the tour</button>
                      <button className="btn-link" onClick={dismissTourOffer}>No thanks</button>
                    </div>
                  </div>
                </div>
              )}
              {job && <PipelineStepper label={job.label} status={job.status} />}
              {conflicts && conflicts[0]?.kind === 'forbidden' ? (
                <div className="alert alert-warn conflict-forbidden">
                  <b>You can look, but not change this wedding</b>
                  <p>{conflicts[0].text}</p>
                  <a href="#/" onClick={(e) => { e.preventDefault(); navigate('/') }}>Get your own copy of the demo wedding →</a>
                </div>
              ) : conflicts && conflicts[0]?.kind === 'error' ? (
                <div className="alert alert-bad">
                  <b>That didn't go through</b>
                  {conflicts.map((c, i) => <p key={i}>{c.text}</p>)}
                </div>
              ) : conflicts && (
                <div className="alert alert-bad conflict">
                  <b>No valid plan with these rules</b>
                  {conflicts.map((c, i) => <p key={i}>{c.text}</p>)}
                  <span className="small muted">Turn one of them off in Rules or Care, then try again.</span>
                </div>
              )}
              {plan ? (
                <>
                  {stale && !busy && (
                    <div className="alert alert-warn">
                      <b>Something changed since plan v{plan.version}.</b>
                      <div className="row gap8 wrap">
                        <button className="btn btn-small" onClick={() => runJob('Re-seating (minimal moves)', () => api.solve(id, { mode: 'repair' }))}>Re-seat, minimal moves</button>
                        <button className="btn btn-ghost btn-small" onClick={() => runJob('Re-seating from scratch', () => api.solve(id, { mode: 'fresh' }))}>From scratch</button>
                      </div>
                    </div>
                  )}
                  {!stale && !busy && (plan.evaluation.unseated?.length ?? 0) > 0 && (
                    <div className="alert alert-warn">
                      <b>{plan.evaluation.unseated.length} guest{plan.evaluation.unseated.length === 1 ? '' : 's'} not seated yet.</b>
                      <span className="small"> They joined after the version you restored.</span>
                      <div className="row gap8 wrap">
                        <button className="btn btn-small" onClick={() => runJob('Seating the newcomers (minimal moves)', () => api.solve(id, { mode: 'repair' }))}>Re-seat with minimal moves</button>
                      </div>
                    </div>
                  )}
                  <ScorePanel plan={plan} />
                  <button className="ib-card" onClick={() => setInbox(true)} disabled={busy}>
                    <span className="ib-card-ico">💬</span>
                    <span className="ib-card-body">
                      <b>RSVP inbox</b>
                      <span>Paste WhatsApp messages or drop a screenshot of the family group.</span>
                    </span>
                    <span className="ib-card-go">Open →</span>
                  </button>
                  <Scenarios scenarios={view.scenarios} busy={busy}
                    onApply={(s: Scenario) => runJob(s.title, () => api.solve(id, { mode: 'repair', change: s }))} />
                  <div className="row gap8 resolve-row">
                    <button className="btn btn-ghost btn-small" disabled={busy} onClick={() => runJob('Re-seating from scratch', () => api.solve(id, { mode: 'fresh' }))}>↻ Re-seat from scratch</button>
                    <span className="muted small">Click any table to see who sits there and why.</span>
                  </div>
                </>
              ) : !job && (
                <div className="empty-plan">
                  <div className="eyebrow">No plan yet</div>
                  <h3>Ready when you are</h3>
                  <p className="muted">Baithak will seat all {fmtInt(attending)} guests in about 25 seconds, keeping families together, feuds apart and Dadi warm.</p>
                  <button className="btn btn-glow" onClick={() => runJob('Seating everyone', () => api.solve(id, { mode: 'fresh' }))}>Seat everyone ✦</button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      {qr && <QrModal eventId={id} eventName={view.event.name} onClose={() => setQr(false)} />}
      {tour && <Tour steps={PLANNER_TOUR} onClose={() => { setTour(false); dismissTourOffer() }}
        link={{ label: 'Open the control room →', onClick: () => navigate(`/e/${id}/live`) }} />}
      {/* stays mounted while closed, so a half-read inbox is still there when you come back */}
      <div hidden={!inbox}>
        <InboxModal key={inboxKey} eventId={id} onClose={() => setInbox(false)}
          onApply={(changes: InboxChange[], n: number) => {
            setInbox(false)
            setInboxKey((k) => k + 1)
            runJob(`Applying ${n} RSVP change${n === 1 ? '' : 's'}`, () => api.solve(id, { mode: 'repair', changes }))
          }} />
      </div>
    </div>
  )
}
