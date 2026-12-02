import { useEffect, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { ApiRequestError } from '@/common/api/client'
import {
  decideAppeal,
  fetchAppeals,
  type ApiAppeal,
  type AppealStatus,
} from '../../api/appeals'
import { useTindahan } from '../../context/TindahanContext'
import './AdminSubpages.css'

/**
 * The queue AI-06 and RM-08 ask for: who appealed what, why, and the two
 * buttons that end it. A decision needs a reason, and the server refuses the
 * reviewer who made the original call - so a moderator sees that refusal here
 * rather than a mystery.
 */
export function AppealsPage() {
  const { isStaffUser } = useTindahan()

  const [rows, setRows] = useState<ApiAppeal[]>([])
  const [filter, setFilter] = useState<AppealStatus | 'all'>('pending')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  async function load(status: AppealStatus | 'all') {
    setLoading(true)
    try {
      setRows(await fetchAppeals(status === 'all' ? undefined : status))
      setError(null)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'The queue could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(filter)
  }, [filter])

  async function decide(appeal: ApiAppeal, grant: boolean) {
    const note = (notes[appeal.id] || '').trim()
    if (!note) {
      setError('Give a reason: the appellant is told what you decided and why.')
      return
    }
    setBusyId(appeal.id)
    setError(null)
    try {
      await decideAppeal(appeal.id, grant, note)
      await load(filter)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'That decision was not saved.')
    } finally {
      setBusyId(null)
    }
  }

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
          <span className="eyebrow">STAFF · APPEALS</span>
          <h1>Appeals</h1>
          <p className="small muted">
            A person disagreeing with a decision. Whoever made the original call cannot decide the
            appeal, and every decision needs a reason.
          </p>
        </div>
        <div className="tabs adm-sub-tabs" role="tablist" aria-label="Appeal status">
          {(['pending', 'granted', 'denied', 'all'] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={filter === s}
              className={`tab ${filter === s ? 'on' : ''}`.trim()}
              onClick={() => setFilter(s)}
            >
              {s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="adm-sub-alert" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="small muted">Loading…</p>
      ) : rows.length === 0 ? (
        <div className="adm-sub-empty">
          <b>Nothing {filter === 'all' ? '' : filter} here.</b>
          <p className="small muted">
            An appeal appears the moment a member files one.
          </p>
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {rows.map((appeal) => (
            <div key={appeal.id} className="adm-sub-item-card">
              <div className="row between wrap" style={{ gap: 8 }}>
                <span className="row wrap" style={{ gap: 8 }}>
                  <b>{appeal.appellant_name}</b>
                  <span className="pill">
                    {appeal.kind === 'account' ? 'Account suspension' : appeal.kind}
                  </span>
                  <span
                    className={`pill ${
                      appeal.status === 'granted'
                        ? 'green'
                        : appeal.status === 'denied'
                          ? 'red'
                          : 'yellow'
                    }`}
                  >
                    {appeal.status}
                  </span>
                </span>
                <span className="tiny muted">
                  {new Date(appeal.created_at).toLocaleString('en-PH', {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              <p className="small" style={{ margin: 0 }}>
                <b>{appeal.target_label || 'Account'}</b>
              </p>
              <div className="adm-sub-quote">
                <p className="small" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                  {appeal.reason}
                </p>
              </div>

              {appeal.status === 'pending' ? (
                <>
                  {appeal.original_decider_name && (
                    <p className="tiny muted" style={{ margin: 0 }}>
                      Decided originally by {appeal.original_decider_name}; they cannot review it.
                    </p>
                  )}
                  <div className="field">
                    <label htmlFor={`adm-appeal-note-${appeal.id}`}>
                      Decision reason
                    </label>
                    <textarea
                      className="input"
                      id={`adm-appeal-note-${appeal.id}`}
                      rows={2}
                      maxLength={600}
                      placeholder="The reason, in the appellant's own terms."
                      value={notes[appeal.id] || ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [appeal.id]: e.target.value }))
                      }
                    />
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busyId === appeal.id}
                      onClick={() => void decide(appeal, true)}
                    >
                      <Icon name="check" size="sm" /> Grant
                    </button>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busyId === appeal.id}
                      onClick={() => void decide(appeal, false)}
                    >
                      <Icon name="x" size="sm" /> Deny
                    </button>
                  </div>
                </>
              ) : (
                <p className="small" style={{ margin: 0 }}>
                  <b>{appeal.status === 'granted' ? 'Granted' : 'Denied'}</b> by{' '}
                  {appeal.decided_by_name || 'staff'}: {appeal.decision_note}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
