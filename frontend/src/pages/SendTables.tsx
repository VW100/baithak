import { useEffect, useMemo, useState } from 'react'
import type { EventView } from '../types'
import { api, errorText, isNotFound } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { absoluteUrl, navigate } from '../lib/router'
import { useLang } from '../lib/i18n'
import { useTitle } from '../lib/title'
import Logo from '../components/Logo'
import LangToggle from '../components/LangToggle'

interface Family { id: string; label: string; first: string; members: number; tables: string[]; sortKey: number }

const tablesText = (t: string[], hi: boolean) => (hi
  ? `टेबल ${t.join(' और ')}`
  : t.length > 1 ? `Tables ${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}` : `Table ${t[0]}`)

/** Namaste! one warm message per family, with their table and the find-my-seat link */
const HI_MONTHS = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']
/** "Reception · 23 Dec 2026 · 7 pm onwards" in Hindi, built from the wedding's own date and start hour */
function hindiSubtitle(view: EventView): string | null {
  const w = view.event.weather
  if (!w?.date) return null
  const [y, m, d] = w.date.split('-').map(Number)
  const h = (w.startHour ?? 19) % 12 || 12
  return `रिसेप्शन · ${d} ${HI_MONTHS[m - 1]} ${y} · शाम ${h} बजे से`
}

function message(f: Family, event: string, url: string, hi: boolean): string {
  const name = f.first.replace(/^Baby\s+/, '')
  return hi
    ? `नमस्ते ${name} जी! ${event} में आपके परिवार की ${tablesText(f.tables, true)} है। यहाँ देखिए: ${url}`
    : `Namaste ${name} ji! Your family's ${f.tables.length > 1 ? 'tables' : 'table'} at ${event} ${f.tables.length > 1 ? 'are' : 'is'} ${tablesText(f.tables, false)}. Find it here: ${url}`
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const ta = document.createElement('textarea')
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
    document.body.appendChild(ta); ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

export default function SendTables({ id }: { id: string }) {
  const [lang, setLang] = useLang()
  const hi = lang === 'hi'
  const [view, setView] = useState<EventView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [q, setQ] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  useTitle(view ? `Send everyone their table · ${view.event.name}` : 'Send everyone their table · Baithak')

  function load() {
    setErr(null)
    api.getEvent(id).then(setView).catch((e) => { setMissing(isNotFound(e)); setErr(errorText(e)) })
  }
  useEffect(load, [id])

  const url = absoluteUrl(`/e/${id}/seat`)
  const families = useMemo<Family[]>(() => {
    if (!view?.plan) return []
    const plan = view.plan
    const tlabel = new Map(view.event.venue.tables.map((t) => [t.id, t.label]))
    const out: Family[] = []
    for (const h of view.event.households) {
      const members = view.event.guests.filter((g) => g.household === h.id && g.rsvp === 'yes')
      const seated = members.filter((g) => plan.assignment[g.id])
      if (!seated.length) continue
      const tables = [...new Set(seated.map((g) => tlabel.get(plan.assignment[g.id]) ?? '?'))].sort((a, b) => Number(a) - Number(b))
      const first = members.find((g) => g.age !== 'child' && g.age !== 'infant') ?? members[0]
      out.push({ id: h.id, label: h.label, first: first.name, members: members.length, tables, sortKey: Number(tables[0]) || 999 })
    }
    return out.sort((a, b) => a.sortKey - b.sortKey || a.label.localeCompare(b.label))
  }, [view])

  const needle = q.trim().toLowerCase()
  const shown = needle
    ? families.filter((f) => `${f.label} ${f.first} ${f.tables.join(' ')}`.toLowerCase().includes(needle)
      || view!.event.guests.some((g) => g.household === f.id && g.name.toLowerCase().includes(needle)))
    : families

  async function copy(key: string, text: string) {
    if (await copyText(text)) { setCopied(key); window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600) }
  }

  const allText = () => [
    hi ? `${view!.event.name}: अपनी टेबल यहाँ देखिए ${url}` : `${view!.event.name}: find your table here ${url}`,
    '',
    ...families.map((f) => `${f.label} (${f.first}${hi ? ' जी' : ' ji'}): ${tablesText(f.tables, hi)}`),
  ].join('\n')

  if (err && missing) return <NotFoundWedding />
  if (err) {
    return (
      <div className="center-page">
        <Logo size={40} />
        <h2>We couldn't load the families</h2>
        <p className="muted">{err}</p>
        <div className="row gap8"><button className="btn" onClick={load}>Try again</button><button className="btn btn-ghost" onClick={() => navigate(`/e/${id}`)}>Back to planner</button></div>
      </div>
    )
  }
  if (!view) return <div className="center-page"><div className="loader"><Logo size={40} /></div><p className="muted">Getting the families…</p></div>
  if (!view.plan) {
    return (
      <div className="center-page">
        <Logo size={40} />
        <h2>Seat everyone first</h2>
        <p className="muted">Once there's a plan, every family gets their table in one tap.</p>
        <button className="btn" onClick={() => navigate(`/e/${id}`)}>Back to planner</button>
      </div>
    )
  }

  return (
    <div className={`send-page lang-${lang}`}>
      <header className="send-head">
        <a className="brand" href={`#/e/${id}`} onClick={(e) => { e.preventDefault(); navigate(`/e/${id}`) }} aria-label="Back to the planner"><Logo size={28} /></a>
        <div className="grow">
          <div className="eyebrow">{hi ? 'सबको उनकी टेबल भेजिए' : 'Send everyone their table'}</div>
          <h1>{view.event.name}</h1>
          <div className="muted small">{hi ? `${families.length} परिवार · ${hindiSubtitle(view) ?? view.event.subtitle}` : `${families.length} families · ${view.event.subtitle}`}</div>
        </div>
        <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}`)}>← {hi ? 'प्लानर' : 'Planner'}</button>
        <LangToggle lang={lang} onChange={setLang} />
      </header>

      <div className="send-tools">
        <input className="input" type="search" placeholder={hi ? 'परिवार, नाम या टेबल ढूँढिए' : 'Search a family, a name or a table'} value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search families" />
        <button className="btn btn-ghost" onClick={() => copy('all', allText())}>{copied === 'all' ? (hi ? '✓ कॉपी हो गया' : '✓ Copied') : (hi ? '⧉ पूरी लिस्ट कॉपी करें' : '⧉ Copy all as text')}</button>
      </div>
      <p className="muted small send-hint">
        {hi
          ? 'हर परिवार को WhatsApp पर उनकी टेबल भेजिए, या "Copy all" से पूरी लिस्ट फ़ैमिली ग्रुप में चिपका दीजिए।'
          : 'Tap WhatsApp to send each family their table, or "Copy all as text" and paste one list into the family group.'}
      </p>

      <ul className="send-list">
        {shown.map((f) => {
          const text = message(f, view.event.name, url, hi)
          return (
            <li key={f.id}>
              <span className="send-t" aria-label={tablesText(f.tables, false)}>{f.tables.map((t) => <b key={t}>{t}</b>)}</span>
              <span className="send-who">
                <b>{f.label}</b>
                <span className="muted small">{f.first} · {f.members} {hi ? 'लोग' : f.members === 1 ? 'guest' : 'guests'}</span>
              </span>
              <span className="send-actions">
                <a className="btn btn-small send-wa" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"
                  aria-label={`Send ${f.label} their table on WhatsApp`}>WhatsApp</a>
                <button className="btn btn-ghost btn-small" onClick={() => copy(f.id, text)} aria-label={`Copy the message for ${f.label}`}>
                  {copied === f.id ? '✓' : '⧉'}<span className="send-copy-txt">{copied === f.id ? (hi ? ' हो गया' : ' Copied') : (hi ? ' कॉपी' : ' Copy')}</span>
                </button>
              </span>
            </li>
          )
        })}
        {shown.length === 0 && <li className="send-empty muted">{hi ? 'कोई परिवार नहीं मिला।' : 'No family matches that.'}</li>}
      </ul>
    </div>
  )
}
