import { useMemo, useState, useRef, useCallback, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/common/components/Icon'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { DatePicker } from '@/common/components/DatePicker'
import { navigate } from '@/common/router/router'
import { playSuccess } from '@/common/sounds'
import {
  BAO_LTYPES,
  baoDownloadCsv,
  baoIsLow,
  baoItemType,
  baoLedgerCheck,
  baoLowUnits,
  baoReserved,
  baoThreshold,
  baoUnitName,
  baoUnits,
} from '../../baoHelpers'
import { CATEGORIES, stamp } from '../../constants'
import { useTindahan } from '../../context/TindahanContext'
import type { BaoItemType } from '../../types'
import './StoreInventoryPage.css'

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA')

export function StoreInventoryPage() {
  const {
    db,
    currentAccount,
    isStaffUser,
    invTab,
    setInvTab,
    baoSaveItemTypes,
    baoSaveStoreWindowAndLimit,
    baoSaveDailyReconciliation,
    confirmDlg,
    openModal,
    toast,
  } = useTindahan()

  // Stock tab search & low filter
  const [itemQ, setItemQ] = useState('')
  const [onlyLow, setOnlyLow] = useState(false)

  // Stock tab quick filter driven by the summary KPI cards
  const [stockFilter, setStockFilter] = useState<
    'all' | 'reserved' | 'available' | 'low_or_out'
  >('all')

  const stockFilterLabel = (f: string): string => {
    switch (f) {
      case 'reserved':
        return 'Reserved (open tickets)'
      case 'available':
        return 'Available (shown to students)'
      case 'low_or_out':
        return 'Low / out of stock'
      default:
        return 'All items'
    }
  }

  // Row actions 3-dot menu (one open at a time)
  const invMenuAnchorRef = useRef<HTMLButtonElement | null>(null)
  const [invMenuOpen, setInvMenuOpen] = useState<{
    key: string
    anchor: HTMLButtonElement | null
  } | null>(null)
  const [invMenuPos, setInvMenuPos] = useState<{
    top: string
    bottom: string
    right: string
  } | null>(null)

  // Compute fixed-position menu coordinates from the clicked button's viewport rect.
  // Open downward when there's room below; flip upward near the bottom edge so the
  // menu is never clipped by the viewport or the page footer. The threshold is the
  // menu height (conservative upper bound) plus a gap, not a hardcoded 110px.
  const MENU_H = 160 // conservative upper bound for the action menu height (px)
  const GAP = 8
  const computeInvMenuPos = useCallback((rect: DOMRect) => {
    const right = Math.max(8, window.innerWidth - rect.right)
    const flipUp = rect.bottom + MENU_H + GAP > window.innerHeight
    const roomAbove = rect.top > MENU_H + GAP
    return {
      top: flipUp && roomAbove ? 'auto' : `${rect.bottom + GAP}px`,
      bottom: flipUp && roomAbove ? `${window.innerHeight - rect.top + GAP}px` : 'auto',
      right: `${right}px`,
    }
  }, [])

  // Close row actions menu on click outside / Escape / scroll / resize
  useEffect(() => {
    if (invMenuOpen === null) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element
      if (invMenuAnchorRef.current?.contains(target)) return
      if (target.closest('.inv-row-menu')) return
      setInvMenuOpen(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInvMenuOpen(null)
      }
    }
    const onScroll = () => setInvMenuOpen(null)
    const onResize = () => setInvMenuOpen(null)
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [invMenuOpen])

  // Stock ledger filters
  const [lgTicket, setLgTicket] = useState('')
  const [lgType, setLgType] = useState('')
  const [lgItem, setLgItem] = useState('')
  const [lgFrom, setLgFrom] = useState('')
  const [lgTo, setLgTo] = useState('')

  // Item types state
  const [editTypes, setEditTypes] = useState<BaoItemType[]>(() =>
    db.bao.types.map((t) => ({ ...t })),
  )
  const [newTypeName, setNewTypeName] = useState('')
  const [newTypeCat, setNewTypeCat] = useState<string>('Other Items')

  // Windows & limits state
  const wCfg = db.bao.settings.window
  const [winEnabled, setWinEnabled] = useState<boolean>(wCfg.enabled)
  const [winStart, setWinStart] = useState<string>(
    wCfg.start ? String(wCfg.start).slice(0, 16) : '',
  )
  const [winEnd, setWinEnd] = useState<string>(wCfg.end ? String(wCfg.end).slice(0, 16) : '')
  const [winMsg, setWinMsg] = useState<string>(wCfg.message || '')
  const [limitPerStu, setLimitPerStu] = useState<string>(
    String(db.bao.settings.limitPerStudent || 0),
  )

  // Daily Count (reconciliation) state
  const [rcCounts, setRcCounts] = useState<Record<string, string>>({})
  const [rcReasons, setRcReasons] = useState<Record<string, string>>({})

  const unitRows = useMemo(() => {
    const q = itemQ.trim().toLowerCase()
    const out: Array<{
      u: ReturnType<typeof baoUnits>[0]
      first: boolean
      t: BaoItemType | null
    }> = []
    db.official
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((p) => {
        const t = baoItemType(db.bao, p)
        if (q && !(p.name + ' ' + (t ? t.name : '')).toLowerCase().includes(q)) return
        baoUnits(p).forEach((u, i) => {
          if (onlyLow && !baoIsLow(u)) return
          if (stockFilter === 'reserved' && baoReserved(u) <= 0) return
          if (stockFilter === 'available' && u.available <= 0) return
          if (
            stockFilter === 'low_or_out' &&
            !baoIsLow(u) &&
            u.available !== 0
          )
            return
          out.push({ u, first: i === 0, t })
        })
      })
    return out
  }, [db.official, db.bao, itemQ, onlyLow, stockFilter])

  const allUnitRows = useMemo(() => {
    const out: Array<{
      u: ReturnType<typeof baoUnits>[0]
      first: boolean
      t: BaoItemType | null
    }> = []
    db.official
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((p) => {
        const t = baoItemType(db.bao, p)
        baoUnits(p).forEach((u, i) => out.push({ u, first: i === 0, t }))
      })
    return out
  }, [db.official, db.bao])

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
          Store inventory can only be opened by BAU and RTU staff accounts.
        </p>
        <button type="button" className="btn" onClick={() => navigate('marketplace')}>
          Back to marketplace
        </button>
      </div>
    )
  }

  const lowList = baoLowUnits(db.official)
  const totalOnHand = allUnitRows.reduce((a, r) => a + r.u.onHand, 0)
  const totalAvailable = allUnitRows.reduce((a, r) => a + r.u.available, 0)
  const totalReserved = Math.max(0, totalOnHand - totalAvailable)

  // Filtered ledger
  const filteredLedger = db.bao.ledger
    .filter((e) => {
      if (lgType && e.type !== lgType) return false
      if (lgItem && e.pid !== lgItem) return false
      if (lgFrom && dayKey(e.ts) < lgFrom) return false
      if (lgTo && dayKey(e.ts) > lgTo) return false
      const q = lgTicket.trim().toLowerCase()
      if (
        q &&
        !(e.ticket + ' ' + e.reason + ' ' + e.item + ' ' + e.by).toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
    .slice()
    .reverse()

  const ledgerItemOptions = [
    ...db.official.map((p) => [p.id, p.name] as const),
    ...[...new Set(db.bao.ledger.map((e) => e.pid))]
      .filter((id) => !db.official.some((p) => p.id === id))
      .map(
        (id) =>
          [
            id,
            `${db.bao.ledger.find((e) => e.pid === id)?.item || id} (removed)`,
          ] as const,
      ),
  ]

  const tabs: Array<['items' | 'ledger' | 'types' | 'rules' | 'recon', string]> = [
    ['items', 'Stock'],
    ['ledger', 'Stock ledger'],
    ['types', 'Item types'],
    ['rules', 'Windows and limits'],
    ['recon', 'Daily count'],
  ]

  return (
    <div className="inv-page stack" style={{ gap: 16 }}>
      <div className="row between wrap">
        <div style={{ maxWidth: '70ch' }}>
          <span className="eyebrow">BAU · OFFICIAL RTU STORE</span>
          <h1>Store inventory</h1>
          <p className="muted small">
            Stock for the Official RTU Store. Every change is a ledger line with who, when and
            why. Nothing is changed silently.
          </p>
        </div>
      </div>

      {/* Live Inventory Summary Cards (clickable KPI filters) */}
      <div className="inv-summary no-print">
        <button
          type="button"
          className={`card flat stack bao-stat ${
            stockFilter === 'all' && invTab === 'items' ? 'on' : ''
          }`.trim()}
          style={{ gap: 2, textAlign: 'left' }}
          onClick={() => {
            setStockFilter('all')
            setItemQ('')
            setOnlyLow(false)
            setInvTab('items')
          }}
        >
          <span className="small muted">On Hand (Store room)</span>
          <b className="tnum" style={{ fontSize: 24 }}>
            {totalOnHand}
          </b>
        </button>
        <button
          type="button"
          className={`card flat stack bao-stat ${
            stockFilter === 'reserved' && invTab === 'items' ? 'on' : ''
          }`.trim()}
          style={{ gap: 2, textAlign: 'left' }}
          onClick={() => {
            setStockFilter(stockFilter === 'reserved' ? 'all' : 'reserved')
            setItemQ('')
            setOnlyLow(false)
            setInvTab('items')
          }}
        >
          <span className="small muted">Reserved (Open tickets)</span>
          <b className="tnum" style={{ fontSize: 24 }}>
            {totalReserved}
          </b>
        </button>
        <button
          type="button"
          className={`card flat stack bao-stat ${
            stockFilter === 'available' && invTab === 'items' ? 'on' : ''
          }`.trim()}
          style={{ gap: 2, textAlign: 'left' }}
          onClick={() => {
            setStockFilter(stockFilter === 'available' ? 'all' : 'available')
            setItemQ('')
            setOnlyLow(false)
            setInvTab('items')
          }}
        >
          <span className="small muted">Available (Shown to students)</span>
          <b className="tnum" style={{ fontSize: 24, color: 'var(--green)' }}>
            {totalAvailable}
          </b>
        </button>
        <button
          type="button"
          className={`card flat stack bao-stat ${
            stockFilter === 'low_or_out' && invTab === 'items' ? 'on' : ''
          }`.trim()}
          style={{ gap: 2, textAlign: 'left' }}
          onClick={() => {
            setStockFilter(stockFilter === 'low_or_out' ? 'all' : 'low_or_out')
            setItemQ('')
            setOnlyLow(false)
            setInvTab('items')
          }}
        >
          <span className="small muted">Low / Out of stock</span>
          <b
            className="tnum"
            style={{
              fontSize: 24,
              color: lowList.length ? 'var(--red, #b33939)' : undefined,
            }}
          >
            {lowList.length}
          </b>
        </button>
      </div>

      <div className="tabs no-print" role="tablist">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`tab ${invTab === k ? 'on' : ''}`.trim()}
            role="tab"
            aria-selected={invTab === k}
            onClick={() => {
              if (k === 'types') {
                setEditTypes(db.bao.types.map((t) => ({ ...t })))
              }
              setInvTab(k)
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: STOCK */}
      {invTab === 'items' && (
        <>
          {lowList.length > 0 && (
            <div className="note" role="status" data-bao-low>
              <Icon name="clock" />
              <span>
                <b>
                  {lowList.length} low stock warning{lowList.length === 1 ? '' : 's'}.
                </b>{' '}
                {lowList
                  .map((u) => `${baoUnitName(u)} (${u.available} available)`)
                  .join(', ')}
              </span>
            </div>
          )}

          <div className="row between wrap" style={{ alignItems: 'flex-end' }}>
            <div className="field" style={{ minWidth: 0, flex: 1 }}>
              <label htmlFor="iv-q">Search items</label>
              <input
                className="input"
                id="iv-q"
                value={itemQ}
                placeholder="Item name or type"
                onChange={(e) => setItemQ(e.target.value)}
              />
            </div>
            <span className="row wrap" style={{ gap: 8 }}>
              {onlyLow && (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setOnlyLow(false)}
                >
                  Show all items
                </button>
              )}
              {stockFilter !== 'all' && (
                <span className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
                  <span className="small muted">
                    Filter: {stockFilterLabel(stockFilter)}
                  </span>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setStockFilter('all')}
                  >
                    Clear filter
                  </button>
                </span>
              )}
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  const bad = baoLedgerCheck(db.bao, db.official, db.txn)
                  toast(
                    bad.length
                      ? `The ledger does not match the stock for ${bad.length} item${
                          bad.length === 1 ? '' : 's'
                        }: ${bad[0].item}.`
                      : 'The ledger matches the stock numbers and the open tickets.',
                  )
                }}
              >
                Check ledger
              </button>
            </span>
          </div>

          <div className="note blue">
            <Icon name="info" size="sm" />
            <span className="small">
              <b>On Hand</b> is what is in the store room. <b>Reserved</b> is held for open
              tickets. <b>Available</b> = On Hand minus Reserved, and it is the only number
              students see.
            </span>
          </div>

          {unitRows.length ? (
            <div className="card inv-table-card" style={{ padding: 0 }}>
              <div className="scroll-x">
                <table className="tbl inv-tbl" id="inv-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Type</th>
                      <th>Size or variation</th>
                      <th>On hand</th>
                      <th>Reserved</th>
                      <th>Available</th>
                      <th>Low at</th>
                      <th />
                      <th className="no-print"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {unitRows.map(({ u, first, t }) => {
                      const lowVal = baoThreshold(u)
                      const isLow = baoIsLow(u)
                      return (
                        <tr key={`${u.p.id}|${u.vid}`} data-pid={u.p.id} data-vid={u.vid}>
                          <td data-label="Item">
                            {first ? (
                              <>
                                <b>{u.p.name}</b>
                                {u.p.hidden && (
                                  <>
                                    {' '}
                                    <span className="pill yellow">Hidden</span>
                                  </>
                                )}
                              </>
                            ) : (
                              <>
                                <span className="inv-desktop-only muted">same item</span>
                                <b className="inv-mobile-only">{u.p.name}</b>
                              </>
                            )}
                          </td>
                          <td data-label="Type">
                            {first && t ? (
                              <>
                                <span className="inv-desktop-only">{t.name}</span>
                                <span className="inv-mobile-only">{t.name}</span>
                              </>
                            ) : (
                              <>
                                <span className="inv-desktop-only">{t ? t.name : ''}</span>
                                <span className="inv-mobile-only">{t ? t.name : ''}</span>
                              </>
                            )}
                          </td>
                          <td data-label="Size / variation">
                            {u.label ? u.label : <span className="muted">No sizes</span>}
                          </td>
                          <td data-label="On hand" className="tnum">
                            {u.onHand}
                          </td>
                          <td data-label="Reserved" className="tnum">
                            {baoReserved(u)}
                          </td>
                          <td data-label="Available" className="tnum">
                            <b>{u.available}</b>
                          </td>
                          <td data-label="Low at" className="tnum">
                            {lowVal == null ? <span className="muted">Off</span> : lowVal}
                          </td>
                          <td data-label="Status">
                            {isLow && (
                              <span
                                className={`pill ${u.available === 0 ? 'red' : 'yellow'}`}
                              >
                                {u.available === 0 ? 'Out' : 'Low'}
                              </span>
                            )}
                          </td>
                          <td data-label="Actions" className="inv-row-actions">
                            <div className="inv-row-actions-inner">
                              {first && (
                                <button
                                  type="button"
                                  className="btn ghost sm inv-settings-btn no-print"
                                  style={{ whiteSpace: 'nowrap' }}
                                  onClick={() =>
                                    openModal({ kind: 'bao-item', pid: u.p.id })
                                  }
                                >
                                  Item settings
                                </button>
                              )}
                              <div className="inv-menu-wrap" style={{ position: 'relative' }}>
                                <button
                                  ref={invMenuAnchorRef}
                                  type="button"
                                  className="inv-more-btn no-print"
                                  aria-label={`More actions for ${baoUnitName(u)}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const isSame =
                                      invMenuOpen?.key === `${u.p.id}|${u.vid}`
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    const pos = computeInvMenuPos(rect)
                                    setInvMenuOpen(
                                      isSame
                                        ? null
                                        : {
                                            key: `${u.p.id}|${u.vid}`,
                                            anchor: e.currentTarget as HTMLButtonElement,
                                          },
                                    )
                                    setInvMenuPos(isSame ? null : pos)
                                  }}
                                >
                                  ⋮
                                </button>
                                {invMenuOpen?.key === `${u.p.id}|${u.vid}` && invMenuPos && (
                                  createPortal(
                                    <div
                                      className="inv-row-menu no-print"
                                      style={{
                                        position: 'fixed',
                                        zIndex: 1200,
                                        right: invMenuPos.right,
                                        left: 'auto',
                                        top: invMenuPos.top,
                                        bottom: invMenuPos.bottom,
                                      }}
                                      onMouseDown={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                    >
                                      <button
                                        type="button"
                                        className="inv-row-menu-item"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setInvMenuOpen(null)
                                          openModal({
                                            kind: 'bao-move',
                                            pid: u.p.id,
                                            vid: u.vid,
                                            type: 'Stock In',
                                          })
                                        }}
                                      >
                                        Stock in
                                      </button>
                                      <button
                                        type="button"
                                        className="inv-row-menu-item"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setInvMenuOpen(null)
                                          openModal({
                                            kind: 'bao-move',
                                            pid: u.p.id,
                                            vid: u.vid,
                                            type: 'Sold',
                                          })
                                        }}
                                      >
                                        Record sale
                                      </button>
                                      <button
                                        type="button"
                                        className="inv-row-menu-item"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          setInvMenuOpen(null)
                                          openModal({
                                            kind: 'bao-move',
                                            pid: u.p.id,
                                            vid: u.vid,
                                            type: 'Adjustment',
                                          })
                                        }}
                                      >
                                        Adjust
                                      </button>
                                    </div>,
                                    document.body,
                                  )
                                )}
                              </div>
                            </div>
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
              <b>{db.official.length ? 'No items match' : 'No official products yet'}</b>
              <p className="small muted">Add official products via Sell an item or manage them in Admin | RTU Shop.</p>
              {!db.official.length && (
                <div className="row wrap" style={{ justifyContent: 'center', gap: 8 }}>
                  <button type="button" className="btn yellow" onClick={() => navigate('create')}>
                    <Icon name="plus" size="sm" />
                    Add official product
                  </button>
                  <button type="button" className="btn ghost" onClick={() => navigate('shop')}>
                    Admin | RTU Shop
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 2: STOCK LEDGER */}
      {invTab === 'ledger' && (
        <>
          <div className="card inv-ledger-filters no-print">
            <div className="field">
              <label htmlFor="lg-t">Search ticket, reason or staff</label>
              <input
                className="input"
                id="lg-t"
                value={lgTicket}
                placeholder="TXN id, reason or name"
                onChange={(e) => setLgTicket(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="lg-type">Type</label>
              <SelectDropdown
                id="lg-type"
                value={lgType}
                options={[
                  { label: 'All', value: '' },
                  ...BAO_LTYPES.map((x) => ({ label: x, value: x })),
                ]}
                onChange={(val) => setLgType(val)}
                aria-label="Stock ledger type filter"
              />
            </div>
            <div className="field">
              <label htmlFor="lg-item">Item</label>
              <SelectDropdown
                id="lg-item"
                value={lgItem}
                options={[
                  { label: 'All', value: '' },
                  ...ledgerItemOptions.map(([id, name]) => ({ label: name, value: id })),
                ]}
                onChange={(val) => setLgItem(val)}
                aria-label="Stock ledger item filter"
              />
            </div>
            <div className="field">
              <label htmlFor="lg-from">From</label>
              <DatePicker
                id="lg-from"
                value={lgFrom}
                onChange={(v) => setLgFrom(v)}
                aria-label="Stock ledger from date"
              />
            </div>
            <div className="field">
              <label htmlFor="lg-to">To</label>
              <DatePicker
                id="lg-to"
                value={lgTo}
                onChange={(v) => setLgTo(v)}
                aria-label="Stock ledger to date"
              />
            </div>
          </div>

          <div className="row between wrap">
            <span className="small muted tnum">
              {filteredLedger.length} of {db.bao.ledger.length} line
              {db.bao.ledger.length === 1 ? '' : 's'}. Lines are never edited or deleted.
            </span>
            <span className="row wrap no-print" style={{ gap: 8 }}>
              {(lgType || lgItem || lgFrom || lgTo || lgTicket) && (
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setLgTicket('')
                    setLgType('')
                    setLgItem('')
                    setLgFrom('')
                    setLgTo('')
                  }}
                >
                  Clear filters
                </button>
              )}
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => {
                  if (!filteredLedger.length) {
                    toast('No ledger lines match the filters.')
                    return
                  }
                  const head = [
                    'Line',
                    'When',
                    'Item',
                    'Size or variation',
                    'Type',
                    'Quantity',
                    'On hand change',
                    'Reserved change',
                    'Reason',
                    'Ticket',
                    'Staff',
                    'On hand after',
                    'Reserved after',
                    'Available after',
                  ]
                  baoDownloadCsv(
                    `rtu-stock-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
                    [
                      head,
                      ...filteredLedger.map((e) => [
                        e.id,
                        e.ts,
                        e.item,
                        e.label,
                        e.type,
                        e.qty,
                        e.ohD,
                        e.rsD,
                        e.reason,
                        e.ticket,
                        e.by,
                        e.after.onHand,
                        e.after.reserved,
                        e.after.available,
                      ]),
                    ],
                  )
                }}
              >
                <Icon name="upload" size="sm" />
                Export CSV
              </button>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => window.print()}
              >
                <Icon name="print" size="sm" />
                Print
              </button>
            </span>
          </div>

          {filteredLedger.length ? (
            <div className="card inv-table-card" style={{ padding: 0 }}>
              <div className="scroll-x">
                <table className="tbl inv-tbl" id="ledger-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Item</th>
                      <th>Type</th>
                      <th>Qty</th>
                      <th>Reason</th>
                      <th>Ticket</th>
                      <th>Staff</th>
                      <th>On hand</th>
                      <th>Reserved</th>
                      <th>Available</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLedger.map((e) => (
                      <tr key={e.id}>
                        <td data-label="When" className="tnum" style={{ whiteSpace: 'nowrap' }}>
                          {stamp(e.ts)}
                        </td>
                        <td data-label="Item">
                          {e.item}
                          {e.label ? <span className="muted"> ({e.label})</span> : null}
                        </td>
                        <td data-label="Type">{e.type}</td>
                        <td data-label="Qty" className="tnum">
                          {e.type === 'Adjustment' ? (e.ohD > 0 ? '+' : '-') : ''}
                          {e.qty}
                        </td>
                        <td data-label="Reason">{e.reason}</td>
                        <td data-label="Ticket" className="tnum">
                          {e.ticket ? (
                            <button
                              type="button"
                              className="link"
                              onClick={() =>
                                openModal({ kind: 'bao-ticket', txnId: e.ticket })
                              }
                            >
                              {e.ticket}
                            </button>
                          ) : (
                            ''
                          )}
                        </td>
                        <td data-label="Staff">{e.by}</td>
                        <td data-label="On hand" className="tnum">{e.after.onHand}</td>
                        <td data-label="Reserved" className="tnum">{e.after.reserved}</td>
                        <td data-label="Available" className="tnum">{e.after.available}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="card" style={{ textAlign: 'center', padding: 36 }}>
              <b>No ledger lines</b>
            </div>
          )}
        </>
      )}

      {/* TAB 3: ITEM TYPES */}
      {invTab === 'types' && (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            const next = editTypes.map((t) => ({ ...t }))
            if (newTypeName.trim()) {
              next.push({
                id: 'ty-' + Date.now().toString(36),
                name: newTypeName.trim(),
                category: newTypeCat || 'Other Items',
                sub: '',
                tone: 't-drink',
                icon: 'tag',
                active: true,
              })
            }
            if (baoSaveItemTypes(next)) {
              setEditTypes(next)
              setNewTypeName('')
              setNewTypeCat('Other Items')
            }
          }}
        >
          <div className="note blue">
            <Icon name="info" size="sm" />
            <span className="small">
              The starting list is Sablay, Book, Uniform, Merchandise and Other. Add, rename or
              switch off types here. The category decides where the item appears in Browse and the
              Official RTU Store tabs. A type that is switched off cannot be picked for new items,
              and existing items keep it.
            </span>
          </div>

          <div className="card inv-table-card" style={{ padding: 0 }}>
            <div className="scroll-x">
              <table className="tbl inv-tbl" id="types-table">
                <thead>
                  <tr>
                    <th>Type name</th>
                    <th>Category</th>
                    <th>Items</th>
                    <th>In use</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {editTypes.map((t, i) => {
                    const count = db.official.filter((p) => {
                      const pt = baoItemType(db.bao, p)
                      return pt && pt.id === t.id
                    }).length
                    return (
                      <tr key={t.id}>
                        <td data-label="Type name">
                          <input
                            className="input"
                            value={t.name}
                            maxLength={30}
                            aria-label="Type name"
                            onChange={(e) => {
                              const val = e.target.value
                              setEditTypes((prev) =>
                                prev.map((item, idx) =>
                                  idx === i ? { ...item, name: val } : item,
                                ),
                              )
                            }}
                          />
                        </td>
                        <td data-label="Category">
                          <SelectDropdown
                            portal
                            value={t.category}
                            options={CATEGORIES.map((c) => ({ label: c, value: c }))}
                            onChange={(val) => {
                              setEditTypes((prev) =>
                                prev.map((item, idx) =>
                                  idx === i ? { ...item, category: val } : item,
                                ),
                              )
                            }}
                            aria-label="Category"
                          />
                        </td>
                        <td data-label="Items" className="tnum">
                          {count}
                        </td>
                        <td data-label="In use">
                          <label className="inv-checkbox-row">
                            <input
                              type="checkbox"
                              className="inv-checkbox"
                              checked={t.active}
                              onChange={(e) => {
                                const checked = e.target.checked
                                setEditTypes((prev) =>
                                  prev.map((item, idx) =>
                                    idx === i ? { ...item, active: checked } : item,
                                  ),
                                )
                              }}
                            />
                            Active
                          </label>
                        </td>
                        <td data-label="Actions" className="inv-td-actions">
                          <button
                            type="button"
                            className={`btn ghost sm inv-type-delete ${(count > 0 || editTypes.length <= 1) ? 'disabled' : ''}`.trim()}
                            disabled={count > 0 || editTypes.length <= 1}
                            title={
                              count > 0
                                ? 'Turn it off instead: items still use this type'
                                : 'Keep at least one item type'
                            }
                            onClick={() => {
                              confirmDlg({
                                title: 'Delete item type?',
                                msg: `Remove "${t.name}" from Store inventory item types?`,
                                yes: 'Delete',
                                no: 'Cancel',
                                run: () => {
                                  const next = editTypes.filter((item) => item.id !== t.id)
                                  if (baoSaveItemTypes(next)) {
                                    setEditTypes(next)
                                    toast(`Item type "${t.name}" deleted.`)
                                  }
                                },
                              })
                            }}
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                  <tr>
                    <td data-label="Type name">
                      <input
                        className="input"
                        maxLength={30}
                        placeholder="New type name"
                        aria-label="New type name"
                        value={newTypeName}
                        onChange={(e) => setNewTypeName(e.target.value)}
                      />
                    </td>
                    <td data-label="Category">
                      <SelectDropdown
                        portal
                        value={newTypeCat}
                        options={CATEGORIES.map((c) => ({ label: c, value: c }))}
                        onChange={setNewTypeCat}
                        aria-label="Category for the new type"
                      />
                    </td>
                    <td data-label="Items" />
                    <td data-label="In use" className="small muted">
                      Added when you save
                    </td>
                    <td className="inv-hide-empty-mobile" />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn">
              Save item types
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: WINDOWS AND LIMITS */}
      {invTab === 'rules' && (
        <form
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            baoSaveStoreWindowAndLimit(
              {
                enabled: winEnabled,
                start: winStart,
                end: winEnd,
                message: winMsg,
              },
              parseInt(limitPerStu, 10) || 0,
            )
          }}
        >
          <div className="card stack">
            <b>Store-wide ordering window</b>
            <p className="small muted">
              Optional. When it is on, students can only send requests between the start and the
              end. An item can also have its own window in Item settings.
            </p>
            <label className="inv-checkbox-row">
              <input
                type="checkbox"
                className="inv-checkbox"
                checked={winEnabled}
                onChange={(e) => setWinEnabled(e.target.checked)}
              />
              Use a store-wide ordering window
            </label>
            <div className="grid2">
              <div className="field">
                <label htmlFor="gw-s">Opens</label>
                <DatePicker
                  id="gw-s"
                  value={winStart}
                  onChange={(v) => setWinStart(v)}
                  showTime
                  aria-label="Ordering window opens"
                />
              </div>
              <div className="field">
                <label htmlFor="gw-e">Closes</label>
                <DatePicker
                  id="gw-e"
                  value={winEnd}
                  onChange={(v) => setWinEnd(v)}
                  showTime
                  aria-label="Ordering window closes"
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="gw-m">Message shown to students (optional)</label>
              <input
                className="input"
                id="gw-m"
                maxLength={140}
                value={winMsg}
                onChange={(e) => setWinMsg(e.target.value)}
              />
            </div>
          </div>

          <div className="card stack">
            <b>Store-wide limit per student</b>
            <p className="small muted">
              0 means no limit. Counted per item. Cancelled tickets are not counted. The BAU has
              not set a limit, so it starts at 0.
            </p>
            <div className="field" style={{ maxWidth: 200 }}>
              <label htmlFor="gl-n">Units per student</label>
              <input
                className="input tnum"
                id="gl-n"
                type="number"
                min="0"
                value={limitPerStu}
                onChange={(e) => setLimitPerStu(e.target.value)}
              />
            </div>
          </div>

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn">
              Save
            </button>
          </div>
        </form>
      )}

      {/* TAB 5: DAILY COUNT (RECONCILIATION) */}
      {invTab === 'recon' && (
        <>
          <div className="note blue">
            <Icon name="info" size="sm" />
            <span className="small">
              Count what is physically on the shelf and type it in. A number that matches is
              recorded as matched. A number that is different needs a reason, and it is written to
              the ledger as an Adjustment. No stock number is changed until you press Save. Leave a
              row empty to skip it.
            </span>
          </div>

          {allUnitRows.length ? (
            <form
              className="stack"
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                const res = baoSaveDailyReconciliation(rcCounts, rcReasons)
                if (!res.ok) {
                  toast(res.msg || 'Could not save count.')
                  return
                }
                playSuccess()
                setRcCounts({})
                setRcReasons({})
                toast(`Count ${res.recId} saved.`)
              }}
            >
              <div className="row between wrap">
                <span className="small muted">
                  Enter physical counts below or pre-fill matched rows first.
                </span>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    const next: Record<string, string> = { ...rcCounts }
                    allUnitRows.forEach(({ u }) => {
                      const k = `${u.p.id}|${u.vid}`
                      if (next[k] === undefined || next[k] === '') {
                        next[k] = String(u.onHand)
                      }
                    })
                    setRcCounts(next)
                  }}
                >
                  Fill empty rows with system On Hand
                </button>
              </div>

              <div className="card inv-table-card" style={{ padding: 0 }}>
                <div className="scroll-x">
                  <table className="tbl inv-tbl" id="recon-table">
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Size</th>
                        <th>On hand (system)</th>
                        <th>Reserved</th>
                        <th>Counted</th>
                        <th>Difference</th>
                        <th>Reason (required if different)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allUnitRows.map(({ u }) => {
                        const k = `${u.p.id}|${u.vid}`
                        const cVal = rcCounts[k]
                        const has = cVal !== undefined && cVal !== ''
                        const diff = has ? parseInt(cVal, 10) - u.onHand : null

                        return (
                          <tr key={k} data-key={k}>
                            <td data-label="Item">
                              <b>{u.p.name}</b>
                            </td>
                            <td data-label="Size">
                              {u.label ? u.label : <span className="muted">No sizes</span>}
                            </td>
                            <td data-label="On hand (system)" className="tnum">
                              {u.onHand}
                            </td>
                            <td data-label="Reserved" className="tnum">
                              {baoReserved(u)}
                            </td>
                            <td data-label="Counted">
                              <input
                                className="input tnum"
                                type="number"
                                min="0"
                                step="1"
                                value={has ? cVal : ''}
                                aria-label={`Counted ${baoUnitName(u)}`}
                                onChange={(e) =>
                                  setRcCounts((prev) => ({
                                    ...prev,
                                    [k]: e.target.value,
                                  }))
                                }
                              />
                            </td>
                            <td data-label="Difference" className={`tnum ${!has ? 'inv-hide-empty-mobile' : ''}`}>
                              {diff === null || Number.isNaN(diff) ? (
                                ''
                              ) : diff === 0 ? (
                                <span className="pill green">Matched</span>
                              ) : (
                                <span className={`pill ${diff < 0 ? 'red' : 'yellow'}`}>
                                  {diff > 0 ? '+' : ''}
                                  {diff}
                                </span>
                              )}
                            </td>
                            <td data-label="Reason" className={`${!has ? 'inv-hide-empty-mobile' : ''}`}>
                              {diff ? (
                                <input
                                  className="input"
                                  maxLength={160}
                                  placeholder="Reason for difference..."
                                  value={rcReasons[k] || ''}
                                  aria-label={`Reason for ${baoUnitName(u)}`}
                                  onChange={(e) =>
                                    setRcReasons((prev) => ({
                                      ...prev,
                                      [k]: e.target.value,
                                    }))
                                  }
                                />
                              ) : null}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="row between wrap">
                <span className="small muted">
                  Counted by {currentAccount?.name || 'Staff'}
                </span>
                <span className="row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      setRcCounts({})
                      setRcReasons({})
                    }}
                  >
                    Clear
                  </button>
                  <button type="submit" className="btn">
                    Save count
                  </button>
                </span>
              </div>
            </form>
          ) : (
            <div className="card" style={{ textAlign: 'center', padding: 36 }}>
              <b>No official products yet</b>
            </div>
          )}

          <div className="card stack">
            <b>Previous counts</b>
            {db.bao.recon.length ? (
              db.bao.recon
                .slice(-8)
                .reverse()
                .map((r) => {
                  const diffs = r.lines.filter((l) => l.diff !== 0)
                  return (
                    <div
                      key={r.id}
                      style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}
                      className="stack"
                    >
                      <div className="row between wrap">
                        <b className="small tnum">{r.id}</b>
                        <span className="tiny muted">
                          {stamp(r.ts)} · {r.by}
                        </span>
                      </div>
                      <div className="tiny muted">
                        {r.lines.length} counted, {diffs.length} different
                      </div>
                      {diffs.map((l, idx) => (
                        <div key={idx} className="small">
                          {l.item}
                          {l.label ? ` (${l.label})` : ''}: system {l.expected}, counted{' '}
                          {l.counted} ({l.diff > 0 ? '+' : ''}
                          {l.diff}). {l.reason}
                        </div>
                      ))}
                    </div>
                  )
                })
            ) : (
              <p className="small muted">No counts saved yet.</p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
