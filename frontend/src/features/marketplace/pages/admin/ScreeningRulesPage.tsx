import { useEffect, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { ApiRequestError } from '@/common/api/client'
import {
  createScreeningRule,
  deleteScreeningRule,
  fetchScreeningRules,
  updateScreeningRule,
  type ApiScreeningRule,
} from '../../api/screening'
import { useTindahan } from '../../context/TindahanContext'
import './AdminSubpages.css'

/**
 * AI-10: the two lists the screening reads. An administrator adds a phrase the
 * moment a seller finds a way around the old list; the change is live on the
 * next item screened, and every change is in the audit log.
 */
export function ScreeningRulesPage() {
  const { isStaffUser } = useTindahan()

  const [rows, setRows] = useState<ApiScreeningRule[]>([])
  const [kind, setKind] = useState<'prohibited' | 'scam'>('prohibited')
  const [phrase, setPhrase] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  async function load() {
    setLoading(true)
    try {
      setRows(await fetchScreeningRules())
      setError(null)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'The rules could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function add() {
    const value = phrase.trim().toLowerCase()
    if (value.length < 2) {
      setError('A phrase needs at least two characters.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await createScreeningRule({ phrase: value, kind, note: note.trim() })
      setPhrase('')
      setNote('')
      await load()
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'That phrase could not be added.')
    } finally {
      setBusy(false)
    }
  }

  async function toggle(rule: ApiScreeningRule) {
    setBusy(true)
    try {
      await updateScreeningRule(rule.id, { is_active: !rule.is_active })
      await load()
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'That change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(rule: ApiScreeningRule) {
    setBusy(true)
    try {
      await deleteScreeningRule(rule.id)
      await load()
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'That phrase could not be removed.')
    } finally {
      setBusy(false)
    }
  }

  const shown = rows.filter((r) => r.kind === kind)
  const activeCount = shown.filter((r) => r.is_active).length

  if (!isStaffUser) {
    return (
      <div className="card stack">
        <b>This page is for RTU staff accounts only.</b>
      </div>
    )
  }

  return (
    <div className="adm-subpage">
      <div className="adm-sub-head">
        <div>
          <span className="eyebrow">STAFF · SCREENING RULES</span>
          <h1>Screening rules</h1>
          <p className="small muted">
            The phrases the automatic check looks for. A change takes effect on the next item
            screened - no release needed - and is written to the audit log.
          </p>
        </div>
        <div className="tabs adm-sub-tabs" role="tablist" aria-label="Rule kind">
          {(['prohibited', 'scam'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={`tab ${kind === k ? 'on' : ''}`.trim()}
              onClick={() => setKind(k)}
            >
              {k === 'prohibited' ? 'Prohibited' : 'Scam patterns'}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="adm-sub-alert" role="alert">
          {error}
        </p>
      )}

      <div className="card stack adm-sub-item-card" style={{ gap: 8 }}>
        <b className="small">Add a phrase</b>
        <div className="adm-sub-form-grid">
          <div className="field">
            <label htmlFor="adm-rule-phrase">Phrase</label>
            <input
              className="input"
              id="adm-rule-phrase"
              maxLength={120}
              value={phrase}
              placeholder={
                kind === 'prohibited' ? 'e.g. fake transcript' : 'e.g. send gcash first'
              }
              onChange={(e) => setPhrase(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="adm-rule-note">Why (optional)</label>
            <input
              className="input"
              id="adm-rule-note"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void add()}
          >
            <Icon name="plus" size="sm" /> Add to {kind === 'prohibited' ? 'prohibited' : 'scam'}
          </button>
        </div>
        <p className="tiny muted">
          {kind === 'prohibited'
            ? 'A prohibited phrase on its own is enough to hold a listing or post for review.'
            : 'A scam phrase describes a pay-first or off-app pattern; it only applies to listing text.'}
        </p>
      </div>

      <div className="row between small muted">
        <span>
          {shown.length} phrase{shown.length === 1 ? '' : 's'} · {activeCount} active
        </span>
        <button type="button" className="link" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {loading ? (
        <p className="small muted">Loading…</p>
      ) : (
        <div className="card stack" style={{ gap: 6 }}>
          {shown.map((rule) => (
            <div key={rule.id} className="adm-sub-rule-row">
              <span className="adm-sub-rule-text">
                <b style={{ opacity: rule.is_active ? 1 : 0.5 }}>{rule.phrase}</b>
                {rule.note && <span className="tiny muted"> · {rule.note}</span>}
              </span>
              <span className={`pill ${rule.is_active ? 'green' : 'navy'}`}>
                {rule.is_active ? 'Active' : 'Off'}
              </span>
              <div className="adm-sub-rule-actions">
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={busy}
                  onClick={() => void toggle(rule)}
                >
                  {rule.is_active ? 'Switch off' : 'Switch on'}
                </button>
                <button
                  type="button"
                  className="link"
                  style={{ color: 'var(--red)' }}
                  disabled={busy}
                  onClick={() => void remove(rule)}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
          {shown.length === 0 && (
            <p className="small muted" style={{ margin: 0 }}>
              No phrases of this kind. With the table empty the shipped list is used, so screening
              keeps working.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
