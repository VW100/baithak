import { useMemo, useRef, useState } from 'react'
import type { EventView, VenueFromPhoto } from '../types'
import { api, errorText, MOCK } from '../api'
import { navigate } from '../lib/router'
import { prepareShot, sampleShot, type Shot } from '../lib/image'
import Logo from '../components/Logo'
import VenueMap from '../components/VenueMap'
import { useTitle } from '../lib/title'

const NO_SET = new Set<string>()
const FORMATS = ['png', 'jpeg']
const FEATURE_NAME: Record<string, [string, string]> = {
  stage: ['🎤', 'stage'], dj: ['♪', 'DJ'], buffet: ['🍽', 'buffet'], washroom: ['🚻', 'washrooms'],
  angithi: ['🔥', 'angithi'], gate: ['❄', 'gate'], aisle: ['▥', 'paved path'], ramp: ['♿', 'ramp'],
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

const READ_STEPS = ['Finding the tables', 'Stage, DJ & buffet', 'Heaters & angithis', 'Gates & the paved path', 'Working out the heat-map']

function SizeFields({ w, h, setW, setH, disabled }: { w: string; h: string; setW: (s: string) => void; setH: (s: string) => void; disabled?: boolean }) {
  return (
    <div className="nv-size">
      <input className="input input-small" inputMode="numeric" placeholder="width" value={w} disabled={disabled} aria-label="Lawn width in metres"
        onChange={(e) => setW(e.target.value.replace(/[^\d.]/g, ''))} />
      <span>m ×</span>
      <input className="input input-small" inputMode="numeric" placeholder="depth" value={h} disabled={disabled} aria-label="Lawn depth in metres"
        onChange={(e) => setH(e.target.value.replace(/[^\d.]/g, ''))} />
      <span>m</span>
    </div>
  )
}

export default function NewWedding() {
  const [shot, setShot] = useState<Shot | null>(null)
  const [shotBusy, setShotBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [venueName, setVenueName] = useState('')
  const [w, setW] = useState('')
  const [h, setH] = useState('')
  const [reading, setReading] = useState(false)
  const [res, setRes] = useState<VenueFromPhoto | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [couple, setCouple] = useState('')
  const [town, setTown] = useState('')
  const [date, setDate] = useState('2026-12-26')
  const [creating, setCreating] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useTitle('Plan your own wedding · Baithak')

  async function take(blob: Blob, name: string) {
    setShotBusy(true); setErr(null)
    try { setShot(await prepareShot(blob, name, FORMATS)); setRes(null) } catch (e) { setErr(errorText(e)) } finally { setShotBusy(false) }
  }
  async function sample() {
    setShotBusy(true); setErr(null)
    try {
      setShot(await sampleShot('mock/layout_sketch.jpg', 'layout_sketch.jpg', FORMATS)); setRes(null)
      if (!venueName) setVenueName('Mehta Farm')
    } catch (e) { setErr(errorText(e)) } finally { setShotBusy(false) }
  }

  const wNum = Number(w), hNum = Number(h)
  const sizeBad = (w && !(wNum >= 10 && wNum <= 300)) || (h && !(hNum >= 10 && hNum <= 300))

  async function read() {
    if (!shot) return
    if (sizeBad) { setErr('Lawn size must be 10 to 300 metres.'); return }
    setReading(true); setErr(null)
    try {
      const r = await api.aiVenue({
        image: { format: shot.format, data: shot.data },
        ...(venueName.trim() ? { name: venueName.trim() } : {}),
        ...(w ? { widthM: wNum } : {}), ...(h ? { heightM: hNum } : {}),
      })
      setRes(r)
      if (!venueName.trim() && r.venue.name && r.venue.name !== 'Our venue') setVenueName(r.venue.name)
    } catch (e) { setErr(errorText(e)) } finally { setReading(false) }
  }

  async function create() {
    if (!res) return
    setCreating(true); setErr(null)
    const base = venueName.trim() || res.venue.name || 'Our venue'
    const name = town.trim() && !base.toLowerCase().includes(town.trim().toLowerCase()) ? `${base}, ${town.trim()}` : base
    try {
      const { id } = await api.createFromPhoto({
        venue: { ...res.venue, name }, name: couple.trim() || 'Our winter wedding',
        ...(town.trim() ? { place: town.trim() } : {}), ...(date ? { date } : {}),
      })
      navigate(`/e/${id}`)
    } catch (e) { setErr(errorText(e)); setCreating(false) }
  }

  // the preview uses the planner's own map: a view with the venue and nobody seated yet
  const preview = useMemo<EventView | null>(() => res && ({
    event: {
      id: 'preview', name: couple || 'Preview', subtitle: '', households: [], guests: [], rules: [], version: 1,
      venue: { ...res.venue, nightOf: res.venue.nightOf ?? date },
      policies: { wheelchairAccess: true, smokeFree: true, keepWarm: true, quietForHearing: true, kidsAwayFromFire: true, sideHarmony: true },
    },
    derived: res.derived, plan: null, scenarios: [],
  }), [res, couple, date])

  const step = res ? (couple.trim() ? 3 : 2) : 1
  const stats = res?.stats
  const heaters = stats?.features.heater ?? 0
  const extras = stats ? Object.entries(stats.features).filter(([k]) => k !== 'heater' && FEATURE_NAME[k]) : []

  return (
    <div className="nv-page">
      <nav className="land-nav">
        <a className="brand" href="#/" onClick={(e) => { e.preventDefault(); navigate('/') }}><Logo /><span>Baithak</span></a>
        <span className="muted small">{MOCK ? 'offline demo · ' : ''}Plan your own wedding</span>
      </nav>

      <header className="nv-head">
        <h1>Your lawn, from a <em>photo</em></h1>
        <p className="lede">Snap the tent-house layout sketch (or any drawing of the lawn). Amazon Nova turns it into a venue Baithak can seat: tables, stage, heaters, angithis, gates and the paved path.</p>
        <ol className="nv-steps">
          {['Layout photo', 'Check the lawn', 'Wedding details'].map((t, i) => (
            <li key={t} className={step > i + 1 ? 'is-done' : step === i + 1 ? 'is-now' : undefined}><span>{step > i + 1 ? '✓' : i + 1}</span>{t}</li>
          ))}
        </ol>
      </header>

      {err && <div className="alert alert-bad nv-err">{err}</div>}

      {!res ? (
        <section className="nv-card nv-upload" onPaste={(e) => {
          const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'))
          if (f) { e.preventDefault(); take(f, f.name || 'pasted photo') }
        }}>
          <div className={`ib-drop nv-drop${drag ? ' is-drag' : ''}${shot ? ' has-shot' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) take(f, f.name) }}
            onClick={() => !shot && !reading && fileRef.current?.click()} role="button" tabIndex={0}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !shot) fileRef.current?.click() }}>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f, f.name); e.target.value = '' }} />
            {shotBusy ? <span className="muted">Getting the photo ready…</span> : shot ? (
              <div className="nv-shot">
                <img src={shot.url} alt="Layout photo" />
                {reading && (
                  <div className="nv-scan" aria-hidden="true"><i /></div>
                )}
              </div>
            ) : (
              <>
                <span className="ib-drop-ico">📐</span>
                <b>Drop the layout photo here</b>
                <span className="muted small">or click to choose one, or paste it (Ctrl+V). A phone photo of a paper sketch is fine.</span>
              </>
            )}
          </div>

          <div className="nv-side">
            {reading ? (
              <div className="nv-reading">
                <div className="typing"><i /><i /><i /></div>
                <b>Amazon Nova is reading your sketch…</b>
                <ul>{READ_STEPS.map((s, i) => <li key={s} style={{ animationDelay: `${i * 1.4}s` }}>{s}</li>)}</ul>
              </div>
            ) : (
              <>
                <label className="nv-field">
                  <span>Venue name <i>(optional)</i></span>
                  <input className="input" placeholder="e.g. Mehta Farm" value={venueName} maxLength={60} onChange={(e) => setVenueName(e.target.value)} />
                </label>
                <div className="nv-field">
                  <span>Lawn size <i>(only if it isn't written on the sketch)</i></span>
                  <SizeFields w={w} h={h} setW={setW} setH={setH} />
                </div>
                {shot && <div className="muted small">{shot.name} · {shot.w}×{shot.h} · {shot.kb} KB</div>}
                <div className="row gap8 wrap">
                  <button className="btn btn-big" disabled={!shot || shotBusy} onClick={read}>Read the layout ✦</button>
                  {shot
                    ? <button className="btn btn-ghost" onClick={() => setShot(null)}>Choose another</button>
                    : <button className="btn-link" onClick={sample} disabled={shotBusy}>Try a sample sketch</button>}
                </div>
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="nv-result">
          <div className="nv-mapcol">
            <div className="nv-stats">
              <span><b>{stats!.tables}</b> tables</span>
              <span><b>{stats!.seats}</b> seats</span>
              <span><b>{heaters}</b> heater{heaters === 1 ? '' : 's'}</span>
              <span><b>{stats!.accessibleTables}</b> wheelchair-friendly tables</span>
              <span className="muted">{res.venue.width} × {res.venue.height} m</span>
            </div>
            <div className="nv-map">
              <VenueMap view={preview!} selectedTable={null} onSelectTable={() => {}} highlightGuest={null}
                pulseTables={NO_SET} freshGuests={NO_SET} movedGuests={NO_SET} />
            </div>
            <div className="nv-feats">
              {extras.map(([k, n]) => <span key={k} className="pill">{FEATURE_NAME[k][0]} {n > 1 ? plural(n, FEATURE_NAME[k][1]) : FEATURE_NAME[k][1]}</span>)}
              {res.notes && <span className="muted small nv-notes">Nova's note: {res.notes}</span>}
            </div>
          </div>

          <div className="nv-panel">
            <div className="nv-compare">
              {shot && <img src={shot.url} alt="Your layout photo" />}
              <div>
                <b>Does this match your lawn?</b>
                <span className="muted small">Compare with your photo. Hover a table on the map to see how warm it feels. If something's off, fix the size and read it again.</span>
                <div className="nv-field">
                  <span>Lawn size</span>
                  <SizeFields w={w} h={h} setW={setW} setH={setH} disabled={reading} />
                </div>
                <div className="row gap8 wrap">
                  <button className="btn btn-ghost btn-small" disabled={reading || !shot} onClick={read}>{reading ? 'Reading again…' : '↻ Re-read'}</button>
                  <button className="btn-link" disabled={reading} onClick={() => { setRes(null); setShot(null) }}>Use another photo</button>
                </div>
              </div>
            </div>

            <div className="nv-details">
              <div className="eyebrow">Wedding details</div>
              <label className="nv-field">
                <span>Couple</span>
                <input className="input" placeholder="Simran weds Arjun" value={couple} maxLength={80} onChange={(e) => setCouple(e.target.value)} />
              </label>
              <div className="nv-two">
                <label className="nv-field">
                  <span>Town</span>
                  <input className="input" placeholder="Ludhiana" value={town} maxLength={60} onChange={(e) => setTown(e.target.value)} />
                </label>
                <label className="nv-field">
                  <span>Date</span>
                  <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
              </div>
              <label className="nv-field">
                <span>Venue name</span>
                <input className="input" placeholder="e.g. Mehta Farm" value={venueName} maxLength={60} onChange={(e) => setVenueName(e.target.value)} />
              </label>
              <button className="btn btn-big btn-glow" disabled={creating || reading} onClick={create}>
                {creating ? 'Setting up the lawn…' : 'Create wedding with the demo guest list →'}
              </button>
              <span className="muted small">
                {!town.trim() ? 'Add the town so Night Watch can follow the real forecast. '
                  : MOCK ? `Offline demo: no live forecast here. With the live API, Night Watch follows the ${town.trim()} forecast. `
                    : `Night Watch will follow the ${town.trim()} forecast for that night. `}
                Your own guest list can be pasted later in the RSVP inbox.
              </span>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
