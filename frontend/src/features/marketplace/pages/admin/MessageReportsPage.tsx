import { useEffect, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { ApiRequestError } from '@/common/api/client'
import {
  fetchMessageReports,
  resolveMessageReport,
  type ApiMessageReport,
} from '../../api/messages'
import { useTindahan } from '../../context/TindahanContext'
import './AdminSubpages.css'

/**
 * MS-05, on screen: the reported message and nothing else from a private
 * conversation. A moderator picks what to do - dismiss, warn, suspend - and has
 * to say what the sender will be told, because that sentence is the reason on
 * the record.
 */
export function MessageReportsPage() {
  const { isStaffUser, refreshAdminData } = useTindahan()

  const [allReports, setAllReports] = useState<ApiMessageReport[]>([])
  // RM-02: the same three statuses the forum queue uses.
  const [status, setStatus] = useState<'received' | 'under_review' | 'resolved'>('received')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  async function load() {
    setLoading(true)
    try {
      setAllReports(await fetchMessageReports())
      setError(null)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'The queue could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const counts: Record<typeof status, number> = {
    received: allReports.filter((r) => r.status === 'received').length,
    under_review: allReports.filter((r) => r.status === 'under_review').length,
    resolved: allReports.filter((r) => r.status === 'resolved').length,
  }
  const list = allReports.filter((r) => r.status === status)

  async function resolve(report: ApiMessageReport, action: 'dismiss' | 'warn' | 'suspend') {
    const note = (notes[report.id] || '').trim()
    if (action !== 'dismiss' && !note) {
      setError('Say what the sender is being told, so the record has a reason.')
      return
    }
    setBusyId(report.id)
    setError(null)
    try {
      await resolveMessageReport(report.id, action, note)
      await load()
      // Suspend writes directly to the user account on the server; refresh
      // admin data so Users and audit (and the appeal gate) see the new status.
      if (action === 'suspend') await refreshAdminData()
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
          <span className="eyebrow">STAFF · MESSAGE REPORTS</span>
          <h1>Message reports</h1>
          <p className="small muted">
            A reported conversation shows only the message it was reported for. The rest of the
            thread stays private, and the person reported is not told a report exists.
          </p>
        </div>
        <div className="tabs adm-sub-tabs" role="tablist" aria-label="Report status">
          {(
            [
              ['received', 'Received'],
              ['under_review', 'Under Review'],
              ['resolved', 'Resolved'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={status === value}
              className={`tab ${status === value ? 'on' : ''}`.trim()}
              onClick={() => setStatus(value)}
            >
              {value === 'received' && counts.received > 0 && (
                <span className="tab-alert-dot" aria-hidden="true" />
              )}
              {label} ({counts[value]})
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
      ) : list.length === 0 ? (
        <div className="adm-sub-empty">
          <b>Nothing {status} here.</b>
          <p className="small muted">Message reports will appear in this list.</p>
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {list.map((report) => (
            <div key={report.id} className="adm-sub-item-card">
              <div className="row between wrap" style={{ gap: 8 }}>
                <span className="row wrap" style={{ gap: 8 }}>
                  <b>{report.reason_display}</b>
                  <span className="pill">{report.is_thread_report ? 'Whole thread' : 'One message'}</span>
                  <span
                    className={`pill ${
                      report.status === 'resolved'
                        ? 'green'
                        : report.status === 'under_review'
                          ? 'yellow'
                          : 'red'
                    }`}
                  >
                    {report.status_display}
                    {report.resolution ? ` - ${report.resolution === 'actioned' ? 'action taken' : 'no action taken'}` : ''}
                  </span>
                </span>
                <span className="tiny muted">
                  {new Date(report.created_at).toLocaleString('en-PH', {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              <p className="small" style={{ margin: 0 }}>
                Reported by <b>{report.reporter_name}</b> against <b>{report.reported_user_name}</b>
              </p>

              {report.reported_messages.length > 0 ? (
                <div className="adm-sub-quote">
                  “{report.reported_messages[0].body}”
                  <span className="tiny muted" style={{ display: 'block', marginTop: 6 }}>
                    - the message the report is about
                  </span>
                </div>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  The whole thread was reported, so no message is shown - read the reporter's words
                  below instead.
                </p>
              )}

              {report.details && (
                <p className="small" style={{ margin: 0 }}>
                  <b>Reporter says:</b> {report.details}
                </p>
              )}

              {report.status !== 'resolved' ? (
                <>
                  <div className="field">
                    <label htmlFor={`adm-msg-note-${report.id}`}>
                      What the sender will be told
                    </label>
                    <input
                      className="input"
                      id={`adm-msg-note-${report.id}`}
                      maxLength={600}
                      placeholder="What the sender will be told, if anything."
                      value={notes[report.id] || ''}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [report.id]: e.target.value }))
                      }
                    />
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busyId === report.id}
                      onClick={() => void resolve(report, 'warn')}
                    >
                      <Icon name="flag" size="sm" /> Warn the sender
                    </button>
                    <button
                      type="button"
                      className="btn danger sm"
                      disabled={busyId === report.id}
                      onClick={() => void resolve(report, 'suspend')}
                    >
                      <Icon name="lock" size="sm" /> Suspend
                    </button>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busyId === report.id}
                      onClick={() => void resolve(report, 'dismiss')}
                    >
                      <Icon name="x" size="sm" /> Dismiss
                    </button>
                  </div>
                </>
              ) : (
                <p className="small" style={{ margin: 0 }}>
                  <b>{report.action === 'dismiss' ? 'Dismissed' : 'Action taken'}</b>
                  {report.handled_by_name ? ` by ${report.handled_by_name}` : ''}
                  {report.note ? `: ${report.note}` : '.'}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
