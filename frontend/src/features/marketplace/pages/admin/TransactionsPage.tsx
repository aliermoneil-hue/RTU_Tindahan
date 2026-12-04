import { useRef, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { DatePicker } from '@/common/components/DatePicker'
import { navigate } from '@/common/router/router'
import { BAO_PILL, baoIsOfficialTxn, baoStatusOf } from '../../baoHelpers'
import { TX_PILL, normCat, peso, stamp, varLabel, findVar } from '../../constants'
import { useTindahan } from '../../context/TindahanContext'
import { imgSrc } from '../../imageStore'
import { API_ID_PREFIX } from '../../api/listings'
import type { ApiOrder } from '../../api/orders'
import type { ListingKind, TransactionLine, TransactionRecord } from '../../types'
import './TransactionsPage.css'

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA')
const cleanId = (id: string) => String(id || '').replace(/^api:/, '')

export function TransactionsPage() {
  const { db, isStaffUser, apiOrders, exportTransactionsCsv, openModal, byId } =
    useTindahan()

  const [tab, setTab] = useState<'all' | 'student' | 'official'>('all')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [kind, setKind] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const tableRef = useRef<HTMLDivElement>(null)

  if (!isStaffUser) {
    return (
      <div
        className="card stack"
        style={{ alignItems: 'center', textAlign: 'center', padding: 40 }}
      >
        <span style={{ color: 'var(--blue)' }}>
          <Icon name="lock" />
        </span>
        <b>RTU staff only</b>
        <p className="small muted">
          Transaction records can only be opened by RTU staff accounts.
        </p>
        <button
          type="button"
          className="btn"
          onClick={() => navigate('marketplace')}
        >
          Back to marketplace
        </button>
      </div>
    )
  }

  const apiTxnRows: TransactionRecord[] = apiOrders.map((order) => {
    const lines: TransactionLine[] = order.lines.map((line) => ({
      pid: API_ID_PREFIX + line.listing_slug,
      name: line.title,
      qty: line.quantity,
      price: Number(line.unit_price),
      kind: 'product' as ListingKind,
    }))
    const qty = lines.reduce((a, l) => a + l.qty, 0)
    const first = lines[0]?.name ?? 'Order'
    const summary =
      lines.length > 1 ? `${first} + ${lines.length - 1} more` : first
    const statusMap: Record<ApiOrder['status'], TransactionRecord['status']> = {
      requested: 'Pending',
      accepted: 'Confirmed',
      completed: 'Completed',
      declined: 'Cancelled',
      cancelled: 'Cancelled',
    }
    const kinds = new Set(lines.map((l) => l.kind))
    // The uploader name tells us who took the handover photo; match it against
    // the two parties so the ticket pill shows the right role (buyer/seller).
    let proofRole: 'buyer' | 'seller' | undefined
    if (order.proof_uploaded_by_name) {
      if (order.proof_uploaded_by_name === order.seller_name) proofRole = 'seller'
      else if (order.proof_uploaded_by_name === order.buyer_name) proofRole = 'buyer'
    }
    return {
      id: order.reference,
      orderId: order.reference,
      type: 'student' as const,
      kind: kinds.size === 1
        ? (kinds.values().next().value as TransactionRecord['kind'])
        : 'mixed',
      lines,
      summary,
      qty,
      total: Number(order.total_amount),
      buyerEmail: order.buyer_email,
      buyerName: order.buyer_name,
      buyerSid: '',
      sellerEmail: order.seller_email,
      sellerName: order.seller_name,
      sellerSid: '',
      meetup: order.meetup_place || 'Campus meetup',
      created: order.created_at,
      updated: order.updated_at,
      status: statusMap[order.status],
      history: [],
      // The seller's uploaded pickup proof photo, gated to the order's parties by the API.
      proofPhoto: order.proof_photo_url ?? null,
      proofBy: order.proof_uploaded_by_name ?? null,
      proofRole,
      proofAt: order.proof_at ?? null,
    }
  })

  const apiOrderIds = new Set(apiTxnRows.map((r) => r.orderId))
  const mergedTxn = [
    ...apiTxnRows,
    ...db.txn.filter((t) => !apiOrderIds.has(t.orderId)),
  ]

  const scope = mergedTxn.filter((t) => tab === 'all' || t.type === tab)
  const cnt = (s: string) => scope.filter((t) => t.status === s).length
  const doneVal = scope
    .filter((t) => t.status === 'Completed')
    .reduce((a, t) => a + t.total, 0)

  const rows = mergedTxn
    .filter((t) => {
      if (tab !== 'all' && t.type !== tab) return false
      if (status && t.status !== status) return false
      if (kind && t.kind !== kind) return false
      if (from && dayKey(t.created) < from) return false
      if (to && dayKey(t.created) > to) return false
      const sq = q.trim().toLowerCase()
      if (
        sq &&
        !(
          t.id +
          ' ' +
          cleanId(t.id) +
          ' ' +
          t.orderId +
          ' ' +
          cleanId(t.orderId) +
          ' ' +
          t.summary +
          ' ' +
          t.buyerName +
          ' ' +
          t.buyerEmail +
          ' ' +
          t.buyerSid +
          ' ' +
          t.sellerName +
          ' ' +
          (t.sellerEmail || '') +
          ' ' +
          t.sellerSid
        )
          .toLowerCase()
          .includes(sq)
      ) {
        return false
      }
      return true
    })
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))

  const tabs: ['all' | 'student' | 'official', string, number][] = [
    ['all', 'All transactions', mergedTxn.length],
    ['student', 'Campus sellers', mergedTxn.filter((t) => t.type === 'student').length],
    ['official', 'Official RTU Store', mergedTxn.filter((t) => t.type === 'official').length],
  ]

  const clearFilters = () => {
    setQ('')
    setStatus('')
    setKind('')
    setFrom('')
    setTo('')
  }

  return (
    <>
      <div className="row between wrap">
        <div style={{ maxWidth: '66ch' }}>
          <span className="eyebrow">STAFF · TRANSACTIONS</span>
          <h1>Transaction history</h1>
          <p className="muted small">
            Every request made on Tindahan is recorded here with its buyer, seller, items and
            total. A record starts as Pending when the buyer sends a request, not when someone
            sends a message. Records stay even if a listing is changed or removed.
          </p>
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label="Source">
        {tabs.map((t) => (
          <button
            key={t[0]}
            type="button"
            className={`tab ${tab === t[0] ? 'on' : ''}`.trim()}
            role="tab"
            aria-selected={tab === t[0]}
            onClick={() => setTab(t[0])}
          >
            {t[1]} <span className="tnum">({t[2]})</span>
          </button>
        ))}
      </div>

      <div className="txstat">
        {(
          [
            ['Pending', String(cnt('Pending'))],
            ['Confirmed', String(cnt('Confirmed'))],
            ['Completed', String(cnt('Completed'))],
            ['Cancelled', String(cnt('Cancelled'))],
            ['Completed value', peso(doneVal)],
          ] as const
        ).map((x) => {
          const isActive = status === x[0]
          const isValueCard = x[0] === 'Completed value'
          const handleCardClick = () => {
            if (isValueCard) {
              setStatus('Completed')
              tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              return
            }
            setStatus((prev) => (prev === x[0] ? '' : x[0]))
          }
          return (
            <div
              key={x[0]}
              className={`card flat stack txstat-card${isActive ? ' txstat-card--active' : ''}`.trim()}
              style={{ gap: 2, cursor: 'pointer' }}
              role="button"
              tabIndex={0}
              aria-pressed={isActive}
              aria-label={
                x[0] === 'Completed value'
                  ? `Filter to Completed transactions (${x[1]})`
                  : `${x[0]}: ${x[1]}`
              }
              onClick={handleCardClick}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  handleCardClick()
                }
              }}
            >
              <span className={`small muted${isActive ? ' txstat-card--label-active' : ''}`}>
                {x[0]}
              </span>
              <b
                className={`tnum${isActive ? ' txstat-card--value-active' : ''}`}
                style={{ fontSize: 22 }}
              >
                {x[1]}
              </b>
              {isActive && (
                <span className="txstat-card--active-indicator" aria-hidden="true" />
              )}
            </div>
          )
        })}
      </div>

      <div className="card tx-filters">
        <div className="field">
          <label htmlFor="tx-q">Search</label>
          <input
            className="input"
            id="tx-q"
            value={q}
            placeholder="ID, item, buyer, seller or student number"
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="tx-status">Status</label>
          <SelectDropdown
            id="tx-status"
            value={status}
            options={[
              { label: 'All', value: '' },
              { label: 'Pending', value: 'Pending' },
              { label: 'Confirmed', value: 'Confirmed' },
              { label: 'Completed', value: 'Completed' },
              { label: 'Cancelled', value: 'Cancelled' },
            ]}
            onChange={(val) => setStatus(val)}
            aria-label="Transaction status filter"
          />
        </div>
        <div className="field">
          <label htmlFor="tx-kind">Type</label>
          <SelectDropdown
            id="tx-kind"
            value={kind}
            options={[
              { label: 'Products and services', value: '' },
              { label: 'Products', value: 'product' },
              { label: 'Services', value: 'service' },
            ]}
            onChange={(val) => setKind(val)}
            aria-label="Transaction type filter"
          />
        </div>
        <div className="field">
          <label htmlFor="tx-from">From</label>
          <DatePicker
            id="tx-from"
            value={from}
            onChange={(v) => setFrom(v)}
            aria-label="Transaction from date"
          />
        </div>
        <div className="field">
          <label htmlFor="tx-to">To</label>
          <DatePicker
            id="tx-to"
            value={to}
            onChange={(v) => setTo(v)}
            aria-label="Transaction to date"
          />
        </div>
      </div>

      <div className="row between wrap tx-table-bar">
        <span className="small muted tnum">
          {rows.length} of {mergedTxn.length} record{mergedTxn.length === 1 ? '' : 's'}
        </span>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          {(q || status || kind || from || to) && (
            <button type="button" className="link" onClick={clearFilters}>
              Clear filters
            </button>
          )}
          <button
            type="button"
            className="btn ghost sm no-print"
            disabled={rows.length === 0}
            onClick={() => exportTransactionsCsv(rows)}
          >
            <Icon name="upload" size="sm" />
            Export as CSV
          </button>
        </div>
      </div>

      {rows.length ? (
        <div className="card tx-table-card" ref={tableRef} style={{ padding: 0 }}>
          <div className="scroll-x">
            <table className="tbl tx-tbl">
              <thead>
                <tr>
                  <th className="col-id">ID</th>
                  <th className="col-date">Date</th>
                  <th className="col-item">Item</th>
                  <th className="col-qty">Qty</th>
                  <th className="col-buyer">Buyer</th>
                  <th className="col-seller">Seller</th>
                  <th className="col-total">Total</th>
                  <th className="col-status">Status</th>
                  <th className="col-actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const isOff = baoIsOfficialTxn(t)
                  const bSt = isOff ? baoStatusOf(t) : null
                  return (
                    <tr key={t.id}>
                      <td data-label="ID" className="tnum col-id">
                        <b>{cleanId(t.id)}</b>
                        {cleanId(t.orderId) !== cleanId(t.id) && (
                          <div className="tiny muted">{cleanId(t.orderId)}</div>
                        )}
                      </td>
                      <td data-label="Date" className="tnum col-date">
                        {stamp(t.created)}
                      </td>
                      <td data-label="Item" className="col-item">
                        <div className="tx-itms">
                          {t.lines.length ? (
                            t.lines.map((l, i) => {
                              // ITEM column - stacked multi-line block, exactly the
                              // "Incoming orders" format: qty × title (bold), the
                              // variation in parentheses (muted, if present), and
                              // the category (muted) on its own line.
                              const p = l.pid ? byId(l.pid) : undefined
                              const title = p
                                ? p.name
                                : String(l.name).replace(/^\d+\s*[×x]\s*/i, '').trim()
                              const variation = p && l.vid ? varLabel(p, findVar(p, l.vid)) : ''
                              const category = p ? normCat(p) : ''
                              return (
                                <div key={i} className="tx-itm">
                                  <div className="tx-itm-main">
                                    <span className="tx-itm-qty">{l.qty} ×</span>{' '}
                                    <b className="tx-itm-title">{title}</b>
                                    {variation && (
                                      <span className="tx-itm-var"> ({variation})</span>
                                    )}
                                  </div>
                                  {category ? (
                                    <div className="tx-itm-cat">{category}</div>
                                  ) : t.kind !== 'product' ? (
                                    <span className="srcpill svc">Service</span>
                                  ) : null}
                                </div>
                              )
                            })
                          ) : (
                            <span className="tx-itm-fallback">{t.summary}</span>
                          )}
                        </div>
                      </td>
                      <td data-label="Qty" className="tnum col-qty">{t.qty}</td>
                      <td data-label="Buyer" className="col-buyer">
                        {t.buyerName}
                        <div className="tiny muted">{t.buyerSid || ''}</div>
                      </td>
                      <td data-label="Seller" className="col-seller">
                        {t.sellerName}
                        <div>
                          <span
                            className={`srcpill ${
                              t.type === 'official' ? 'school' : 'student'
                            }`}
                          >
                            {t.type === 'official' ? 'Official RTU Store' : 'Campus seller'}
                          </span>
                        </div>
                      </td>
                      <td data-label="Total" className="tnum col-total">{peso(t.total)}</td>
                      <td data-label="Status" className="col-status">
                        <div className="row wrap" style={{ gap: 4, alignItems: 'center' }}>
                          {isOff && bSt ? (
                            <span className={`pill ${BAO_PILL[bSt] || ''}`.trim()}>
                              {bSt}
                            </span>
                          ) : (
                            <span className={`pill ${TX_PILL[t.status] || ''}`.trim()}>
                              {t.status}
                            </span>
                          )}
                          {isOff && bSt === 'Claimed' && t.proofPhoto && imgSrc(t.proofPhoto) && (
                            <button
                              type="button"
                              className="rowbtn"
                              title="View claim proof photo"
                              onClick={() =>
                                openModal({ kind: 'bao-ticket', txnId: t.id })
                              }
                            >
                              <Icon name="img" size="sm" />
                            </button>
                          )}
                        </div>
                      </td>
                      <td data-label="Actions" className="tx-td-actions col-actions">
                        <button
                          type="button"
                          className="rowbtn"
                          onClick={() =>
                            openModal(
                              isOff
                                ? { kind: 'bao-ticket', txnId: t.id }
                                : { kind: 'txn-view', txnId: t.id },
                            )
                          }
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          className="card stack"
          style={{ alignItems: 'center', textAlign: 'center', padding: 40 }}
        >
          <span style={{ color: 'var(--blue)' }}>
            <Icon name="bag" />
          </span>
          <b>{mergedTxn.length ? 'No records match' : 'No transactions yet'}</b>
          <p className="small muted" style={{ maxWidth: '52ch' }}>
            {mergedTxn.length
              ? 'Try clearing a filter or searching for something else.'
              : 'When a buyer sends a request for a product or service, it is recorded here as Pending.'}
          </p>
          {mergedTxn.length > 0 && (
            <button type="button" className="btn" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}
    </>
  )
}
