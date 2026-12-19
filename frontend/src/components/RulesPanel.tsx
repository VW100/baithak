import { useMemo, useState } from 'react'
import type { AiRuleResult, EventView, Rule } from '../types'
import { api, errorText } from '../api'

const TYPE_ICON: Record<Rule['type'], string> = { apart: '⚔️', together: '🤝', near: '📍', far: '🚫', pin: '📌' }
const TYPE_LABEL: Record<Rule['type'], string> = { apart: 'Keep apart', together: 'Together', near: 'Near', far: 'Away from', pin: 'Pinned' }
const EXAMPLES = [
  'Keep Kunal and Bunty apart, they fight over cricket',
  'Seat Savitri near the washrooms',
  'Megha and Payal together please',
]

function whoText(rule: Rule, names: Map<string, string>): string {
  const n = (ids: string[]) => ids.map((i) => names.get(i) ?? i).join(', ')
  switch (rule.type) {
    case 'apart': return `${n(rule.a)} ↔ ${n(rule.b)} · at least ${rule.minMeters} m`
    case 'together': return n(rule.who)
    case 'near': case 'far': return `${n(rule.who)} · ${rule.feature}`
    case 'pin': return `${n(rule.who)} · table ${rule.table.replace(/^T0?/, '')}`
  }
}

interface Props {
  view: EventView
  onChangeRules: (rules: Rule[]) => Promise<void>
}

export default function RulesPanel({ view, onChangeRules }: Props) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [draft, setDraft] = useState<AiRuleResult | null>(null)
  const names = useMemo(() => new Map(view.event.guests.map((g) => [g.id, g.name])), [view.event.guests])
  const outcomes = view.plan?.evaluation.rules ?? {}
  const stale = !!view.plan && view.plan.eventVersion < view.event.version
  const rules = view.event.rules

  async function parse(t = text) {
    if (!t.trim()) return
    setBusy(true); setErr(null); setDraft(null); setText(t)
    try { setDraft(await api.aiRule(view.event.id, t)) } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  async function add() {
    if (!draft?.rule) return
    setBusy(true)
    try { await onChangeRules([...rules, draft.rule]); setDraft(null); setText('') } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  return (
    <div className="panel-body">
      <div className="ai-box">
        <div className="eyebrow">Add a rule in plain words · Amazon Nova</div>
        <div className="row gap8">
          <input className="input grow" placeholder="e.g. Keep Pappu and Tinku apart" aria-label="A rule in plain words" value={text}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && parse()} disabled={busy} />
          <button className="btn btn-small" onClick={() => parse()} disabled={busy || !text.trim()}>{busy ? '…' : 'Add'}</button>
        </div>
        {!draft && !busy && (
          <div className="examples">
            {EXAMPLES.map((ex) => <button key={ex} className="chip chip-small" onClick={() => parse(ex)}>{ex}</button>)}
          </div>
        )}
        {busy && <div className="muted small shimmer-text">Nova is reading your rule…</div>}
        {err && <div className="alert alert-bad small">{err}</div>}
        {draft && (
          <div className="draft">
            <div className="small">{draft.interpretation}</div>
            {draft.rule && (
              <div className="rule rule-draft">
                <span className="rule-ico">{TYPE_ICON[draft.rule.type]}</span>
                <div className="rule-body">
                  <div className="rule-text">{TYPE_LABEL[draft.rule.type]}: {whoText(draft.rule, names)}</div>
                </div>
                <span className={`pill ${draft.rule.hard ? 'pill-hard' : 'pill-soft'}`}>{draft.rule.hard ? 'HARD' : 'wish'}</span>
              </div>
            )}
            {draft.affects && (draft.affects.a?.length || draft.affects.who?.length || draft.affects.note) && (
              <div className="rule-affects small">
                {draft.affects.a?.length && draft.affects.b?.length
                  ? <div>Keeps apart: <b>{draft.affects.a.join(', ')}</b> <span className="muted">↔</span> <b>{draft.affects.b.join(', ')}</b></div>
                  : draft.affects.who?.length ? <div>Applies to: <b>{draft.affects.who.join(', ')}</b></div> : null}
                {draft.affects.note && <div className="muted">{draft.affects.note}</div>}
              </div>
            )}
            {draft.options && draft.options.length > 0 && (
              <div className="rule-options">
                <span className="small muted">Which one did you mean?</span>
                <div className="examples">
                  {draft.options.map((o) => (
                    <button key={o.label} className="chip chip-small" onClick={() => parse(o.text)} disabled={busy}>{o.label}</button>
                  ))}
                </div>
              </div>
            )}
            {draft.unresolved.length > 0 && !draft.options?.length && <div className="small warn">Couldn't find: {draft.unresolved.join(', ')}</div>}
            <div className="row gap8">
              {draft.rule && <button className="btn btn-small" onClick={add} disabled={busy}>Add rule</button>}
              <button className="btn btn-ghost btn-small" onClick={() => setDraft(null)}>Discard</button>
            </div>
          </div>
        )}
      </div>

      {stale && <div className="alert alert-warn small">Rules changed since this plan was made. Re-seat to apply them.</div>}

      <div className="rules">
        {rules.map((r) => {
          const o = outcomes[r.id]
          const enabled = r.enabled !== false
          return (
            <div key={r.id} className={`rule${enabled ? '' : ' is-off'}`}>
              <span className="rule-ico">{TYPE_ICON[r.type]}</span>
              <div className="rule-body">
                <div className="rule-text">{r.text}</div>
                {r.reason && <div className="rule-reason">“{r.reason}”</div>}
                <div className="rule-who">{whoText(r, names)}</div>
                {o && enabled && !o.na && !stale && (
                  <div className={`rule-out ${o.ok ? 'ok' : 'bad'}`}>{o.ok ? '✓' : '✗'} {o.detail}</div>
                )}
              </div>
              <div className="rule-side">
                <span className={`pill ${r.hard ? 'pill-hard' : 'pill-soft'}`}>{r.hard ? 'HARD' : 'wish'}</span>
                <label className="switch" title={enabled ? 'Turn off' : 'Turn on'}>
                  <input type="checkbox" checked={enabled}
                    onChange={() => onChangeRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: !enabled } : x)))} />
                  <i />
                </label>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
