import { useCallback, useEffect, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { apiDownload, ApiRequestError } from '@/common/api/client'
import { fetchOutbox, outboxExportPath, type ApiOutboxMessage } from '../../api/store'
import { useTindahan } from '../../context/TindahanContext'
import './AdminSubpages.css'

/**
 * EM-06: the Official Store's outbox, as the office reads it.
 *
 * Every row here is a message the system *prepared*, never one it sent - EM-05
 * keeps the sending switch off until the IT Office decides. That is why the
 * screen says "prepared" rather than "sent", and why there is no resend button:
 * this is a record to read, preview and hand to whoever needs it as a file.
 */
export function OutboxPage() {
  const { isStaffUser } = useTindahan()

  const [rows, setRows] = useState<ApiOutboxMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState<'all' | 'student' | 'staff'>('all')
  const [state, setState] = useState<'all' | 'prepared' | 'skipped'>('all')
  const [openId, setOpenId] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setRows(
        await fetchOutbox({
          kind: kind === 'all' ? undefined : kind,
          state: state === 'all' ? undefined : state,
        }),
      )
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? err.message
          : 'The outbox could not be loaded. Office Staff only.',
      )
    } finally {
      setLoading(false)
    }
  }, [kind, state])

  useEffect(() => {
    void load()
  }, [load])

  async function download() {
    setBusy(true)
    setError(null)
    try {
      const { blob, filename } = await apiDownload(
        outboxExportPath({
          kind: kind === 'all' ? undefined : kind,
          state: state === 'all' ? undefined : state,
        }),
      )
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename || 'tindahan-outbox.json'
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That export could not be prepared.')
    } finally {
      setBusy(false)
    }
  }

  const stamp = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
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
          <span className="eyebrow">STAFF · EMAIL OUTBOX</span>
          <h1>Email outbox</h1>
          <p className="small muted">
            Messages the store prepared for students and for the office. Nothing here has been
            sent - sending stays switched off until the IT Office decides, so this is the record
            of what would go out.
          </p>
        </div>
        <button
          type="button"
          className="btn sm"
          disabled={busy}
          onClick={() => void download()}
        >
          <Icon name="dl" size="sm" /> {busy ? 'Preparing…' : 'Download JSON'}
        </button>
      </div>

      {error && (
        <p className="adm-sub-alert" role="alert">
          {error}
        </p>
      )}

      <div className="card adm-outbox-filters">
        <div className="field">
          <label htmlFor="adm-outbox-kind">Audience</label>
          <SelectDropdown
            id="adm-outbox-kind"
            value={kind}
            options={[
              { label: 'Everyone', value: 'all' },
              { label: 'Students', value: 'student' },
              { label: 'Office staff', value: 'staff' },
            ]}
            onChange={(val) => setKind(val as typeof kind)}
            aria-label="Outbox audience filter"
            portal
          />
        </div>
        <div className="field">
          <label htmlFor="adm-outbox-state">State</label>
          <SelectDropdown
            id="adm-outbox-state"
            value={state}
            options={[
              { label: 'Both', value: 'all' },
              { label: 'Prepared', value: 'prepared' },
              { label: 'Skipped', value: 'skipped' },
            ]}
            onChange={(val) => setState(val as typeof state)}
            aria-label="Outbox state filter"
            portal
          />
        </div>
        <div className="adm-outbox-count">
          <span className="adm-outbox-badge tnum">
            {rows.length} message{rows.length === 1 ? '' : 's'}
          </span>
          {loading && <span className="tiny muted">Loading…</span>}
        </div>
      </div>

      <div className="stack" style={{ gap: 8 }}>
        {rows.map((m) => {
          const open = openId === m.id
          return (
            <div key={m.id} className="adm-sub-item-card" style={{ gap: 8 }}>
              <button
                type="button"
                className="row between wrap"
                aria-expanded={open}
                style={{
                  background: 'none',
                  border: 0,
                  textAlign: 'left',
                  cursor: 'pointer',
                  gap: 8,
                  width: '100%',
                }}
                onClick={() => setOpenId(open ? null : m.id)}
              >
                <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <b style={{ overflowWrap: 'anywhere' }}>{m.subject}</b>
                  <span className="tiny muted">
                    {m.kind_display} · {m.event} · {stamp(m.created_at)}
                    {m.ticket_reference ? ` · #${m.ticket_reference}` : ''}
                  </span>
                </span>
                <span className="row" style={{ gap: 6 }}>
                  <span className={`pill ${m.state === 'skipped' ? 'yellow' : ''}`.trim()}>
                    {m.state_display}
                  </span>
                  <span className="tiny muted">{open ? 'Hide' : 'Preview'}</span>
                </span>
              </button>

              {open && (
                <div className="stack" style={{ gap: 6 }}>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="tiny muted">To:</span>
                    {m.recipients.length ? (
                      m.recipients.map((r) => (
                        <span key={r} className="pill">{r}</span>
                      ))
                    ) : (
                      <span className="pill yellow">No address - skipped</span>
                    )}
                  </div>
                  <div className="adm-sub-quote">
                    <pre className="small" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                      {m.body}
                    </pre>
                  </div>
                  {m.note && <p className="tiny muted" style={{ margin: 0 }}>{m.note}</p>}
                  <p className="tiny muted" style={{ margin: 0 }}>
                    Prepared, not sent. The sending switch is off by design (EM-05).
                  </p>
                </div>
              )}
            </div>
          )
        })}

        {!loading && !rows.length && (
          <div className="adm-sub-empty">
            <b>Nothing in the outbox yet.</b>
            <p className="small muted">
              It fills as tickets change status and as stock runs low.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
