import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { DatePicker } from '@/common/components/DatePicker'
import { navigate } from '@/common/router/router'
import { playSuccess } from '@/common/sounds'
import {
  BAO_OPEN,
  BAO_PILL,
  BAO_SOURCES,
  BAO_STATUSES,
  baoDate,
  baoDownloadCsv,
  baoIsOfficialTxn,
  baoReserved,
  baoStatusOf,
  baoUnit,
} from '../../baoHelpers'
import { findVar, hasVars, normCat, OFFICIAL_PICKUP_PLACE, OFFICIAL_PICKUP_WINDOW, peso, stamp, stockOf, unitPrice, vLineName, varLabel } from '../../constants'
import { useTindahan } from '../../context/TindahanContext'
import { rescheduleOrder } from '../../api/orders'
import type { BaoStatus, TransactionRecord } from '../../types'
import './StoreOrdersPage.css'

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA')
/** Tickets that came from the store API carry an `api:` id prefix; the
 * permanent reference the office quotes is the part after it. */
const ticketRef = (t: { id: string }) => t.id.replace(/^api:/, '')
const todayIso = () => new Date().toLocaleDateString('en-CA')

/** Button label for the quick status-advance action (arrow-free, unified wording). */
const advanceLabel = (next: BaoStatus): string => {
  if (next === 'Confirmed') return 'Confirm'
  if (next === 'Ready for Pickup') return 'Ready for Pickup'
  if (next === 'Claimed') return 'Mark claimed'
  return next
}

export function StoreOrdersPage() {
  const {
    db,
    currentAccount,
    isStaffUser,
    byId,
    baoTab,
    setBaoTab,
    baoSearch,
    setBaoSearch,
    baoStatusFilter,
    setBaoStatusFilter,
    baoTransitionTicket,
    baoCreateFaceToFaceOrder,
    openModal,
    openThreadWith,
    toast,
    refreshOrders,
  } = useTindahan()

  // Ticket list additional filters
  const [srcFilter, setSrcFilter] = useState('')
  const [itemFilter, setItemFilter] = useState('')
  const [fromFilter, setFromFilter] = useState('')
  const [toFilter, setToFilter] = useState('')
  const [pickFilter, setPickFilter] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filtersPopoverPosition, setFiltersPopoverPosition] = useState<{
    top: number
    left: number
    maxHeight: number
  } | null>(null)
  const [rescheduleTxnId, setRescheduleTxnId] = useState<string | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleNote, setRescheduleNote] = useState('')
  const filtersAnchorRef = useRef<HTMLDivElement>(null)
  const filtersPopoverRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!filtersOpen) return

    const updatePosition = () => {
      const anchor = filtersAnchorRef.current
      const popover = filtersPopoverRef.current
      if (!anchor || !popover) return

      const rect = anchor.getBoundingClientRect()
      const viewportMargin = 12
      const gap = 8
      const popoverWidth = Math.min(400, window.innerWidth - viewportMargin * 2)
      const left = Math.max(
        viewportMargin,
        Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - viewportMargin),
      )
      const maxViewportHeight = window.innerHeight - viewportMargin * 2
      const popoverHeight = Math.min(popover.scrollHeight, maxViewportHeight)
      const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - gap - viewportMargin)
      const spaceAbove = Math.max(0, rect.top - gap - viewportMargin)
      const openAbove = popoverHeight > spaceBelow && spaceAbove > spaceBelow
      const maxHeight = Math.min(maxViewportHeight, openAbove ? spaceAbove : spaceBelow)

      setFiltersPopoverPosition({
        top: openAbove ? rect.top - gap - Math.min(popoverHeight, maxHeight) : rect.bottom + gap,
        left,
        maxHeight,
      })
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [filtersOpen])

  const handleRescheduleSave = async () => {
    const t = officialTxns.find((x) => x.id === rescheduleTxnId)
    if (!t) {
      setRescheduleTxnId(null)
      return
    }
    try {
      await rescheduleOrder(ticketRef(t), {
        place: OFFICIAL_PICKUP_PLACE,
        date: rescheduleDate || null,
        time: OFFICIAL_PICKUP_WINDOW,
        note: rescheduleNote || undefined,
      })
      setRescheduleTxnId(null)
      await refreshOrders()
      toast('Pickup date updated.')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not reschedule pickup.')
    }
  }

  // Admin Store orders row actions overflow menu (one row open at a time)
  const actionsAnchorEl = useRef<HTMLButtonElement | null>(null)
  const [actionsMenuState, setActionsMenuState] = useState<{
    txnId: string | null
    top: string
    bottom: string
    right: string
  } | null>(null)

  // Compute fixed-position menu coordinates from the clicked button's viewport rect.
  // Horizontal: menu's right edge aligns with button's right edge, never clips off
  // the right edge of the screen. Vertical: opens below the button, flipping upward
  // if there isn't enough space below.
  const computeMenuPos = (rect: DOMRect) => {
    const right = Math.max(8, window.innerWidth - rect.right)
    const flipUp = window.innerHeight - rect.bottom < 110
    return {
      top: flipUp ? 'auto' : `${rect.bottom + 6}px`,
      bottom: flipUp ? `${window.innerHeight - rect.top + 6}px` : 'auto',
      right: `${right}px`,
    }
  }

  // Close row actions menu on click outside / Escape / scroll / resize
  useEffect(() => {
    if (actionsMenuState === null) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element
      // Don't close if clicking the anchor button
      if (actionsAnchorEl.current?.contains(target)) return
      // Don't close if clicking inside the portaled menu
      if (target.closest('.bao-row-menu')) return
      setActionsMenuState(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActionsMenuState(null)
      }
    }
    const onScroll = () => setActionsMenuState(null)
    const onResize = () => setActionsMenuState(null)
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
  }, [actionsMenuState])

  // Close filters popover on click outside
  useEffect(() => {
    if (!filtersOpen) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        !filtersAnchorRef.current?.contains(target) &&
        !filtersPopoverRef.current?.contains(target) &&
        !(target as Element)?.closest('.select-dropdown-menu--portal') &&
        !(target as Element)?.closest('.sales-cal-popover')
      ) {
        setFiltersOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [filtersOpen])

  // Face-to-Face quick entry form state
  const [f2fName, setF2fName] = useState('')
  const [f2fSid, setF2fSid] = useState('')
  const [f2fEmail, setF2fEmail] = useState('')
  const [f2fDate, setF2fDate] = useState(todayIso)
  const [f2fNotes, setF2fNotes] = useState('')
  const [f2fLines, setF2fLines] = useState<Array<{ pid: string; vid: string; qty: number }>>([])
  const [f2fPid, setF2fPid] = useState('')
  const [f2fVid, setF2fVid] = useState('')
  const [f2fQty, setF2fQty] = useState('1')
  const [f2fLast, setF2fLast] = useState<{ id: string; queue?: string | null } | null>(null)
  const [showF2fExplanation, setShowF2fExplanation] = useState(false)
  const [f2fFindStudent, setF2fFindStudent] = useState('')
  const [f2fErrors, setF2fErrors] = useState<{ name: boolean; sid: boolean }>({ name: false, sid: false })

  // Compiled Order Sheet filter state
  const [shItem, setShItem] = useState('')
  const [shStatus, setShStatus] = useState('')
  const [shFrom, setShFrom] = useState('')
  const [shTo, setShTo] = useState('')

  // Mobile tab dropdown state (3-tab navigation)
  const baoTabDropdownRef = useRef<HTMLDivElement>(null)
  const [baoTabDropdownOpen, setBaoTabDropdownOpen] = useState(false)

  // Close tab dropdown on outside click / Escape
  useEffect(() => {
    if (!baoTabDropdownOpen) return
    const onDocClick = (e: MouseEvent) => {
      if (baoTabDropdownRef.current && !baoTabDropdownRef.current.contains(e.target as Node)) {
        setBaoTabDropdownOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBaoTabDropdownOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [baoTabDropdownOpen])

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
          Store orders can only be opened by BAU and RTU staff accounts.
        </p>
        <button type="button" className="btn" onClick={() => navigate('marketplace')}>
          Back to marketplace
        </button>
      </div>
    )
  }

  const officialTxns = db.txn.filter(baoIsOfficialTxn)

  // Item options for ticket filter
  const itemOptions = (() => {
    const m = new Map<string, string>()
    officialTxns.forEach((t) =>
      t.lines.forEach((l) => {
        if (!l.pid) return
        const p = byId(l.pid)
        m.set(l.pid, p ? p.name : String(l.name).replace(/ \(.*\)$/, ''))
      }),
    )
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  })()

  // Filtered tickets
  const filteredRows = officialTxns
    .filter((t) => {
      const st = baoStatusOf(t)
      if (baoStatusFilter && st !== baoStatusFilter) return false
      if (srcFilter && (t.src || 'Online') !== srcFilter) return false
      if (itemFilter && !t.lines.some((l) => l.pid === itemFilter)) return false
      if (fromFilter && dayKey(t.created) < fromFilter) return false
      if (toFilter && dayKey(t.created) > toFilter) return false
      if (pickFilter && t.pickup !== pickFilter) return false
      const q = baoSearch.trim().toLowerCase()
      if (q) {
        const hay = [
          t.id,
          ticketRef(t),
          t.queue || '',
          t.orderId,
          t.buyerName,
          t.buyerEmail,
          t.buyerSid,
          t.summary,
          t.lines.map((l) => l.name).join(' '),
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))

  const resetFilters = () => {
    setBaoSearch('')
    setBaoStatusFilter('')
    setSrcFilter('')
    setItemFilter('')
    setFromFilter('')
    setToFilter('')
    setPickFilter('')
  }

  const activeFilterCount = [
    baoSearch,
    baoStatusFilter,
    srcFilter,
    itemFilter,
    fromFilter,
    toFilter,
    pickFilter,
  ].filter(Boolean).length

  const handleQuickNextStep = (t: TransactionRecord, nextSt: BaoStatus) => {
    if (nextSt === 'Claimed') {
      openModal({ kind: 'bao-ticket', txnId: t.id, preselect: 'Claimed' })
      return
    }
    if (db.bao.settings.reasonRequired.includes(nextSt)) {
      openModal({ kind: 'bao-ticket', txnId: t.id })
      return
    }
    const r = baoTransitionTicket(t.id, nextSt)
    if (!r.ok) {
      toast(r.msg || 'Could not update status.')
      return
    }
    playSuccess()
    toast(`Ticket ${ticketRef(t)} is now ${nextSt}.`)
  }

  const exportTicketsCsv = () => {
    if (!filteredRows.length) {
      toast('No tickets match the filters.')
      return
    }
    const head = [
      'TXN id',
      'Queue number',
      'Source',
      'Requested',
      'Pickup date',
      'Buyer',
      'Student number',
      'Email',
      'Items',
      'Quantity',
      'Total (PHP)',
      'Status',
      'Latest note',
    ]
    const body = filteredRows.map((t) => [
      ticketRef(t),
      t.queue || '',
      t.src || 'Online',
      stamp(t.created),
      t.pickup || '',
      t.buyerName,
      t.buyerSid || '',
      t.buyerEmail || '',
      t.summary,
      t.qty,
      t.total,
      baoStatusOf(t),
      t.note || '',
    ])
    baoDownloadCsv(
      `rtu-store-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      [head, ...body],
    )
    toast(`${filteredRows.length} ticket${filteredRows.length === 1 ? '' : 's'} exported.`)
  }

  // Face-to-Face helpers
  const saleItems = db.official
    .filter((p) => !p.hidden)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
  const selectedF2fProd = f2fPid ? byId(f2fPid) : undefined
  const f2fHasVars = Boolean(selectedF2fProd && hasVars(selectedF2fProd))
  const f2fTaken = (pid: string, vid: string) =>
    f2fLines
      .filter((l) => l.pid === pid && (l.vid || '') === (vid || ''))
      .reduce((a, l) => a + l.qty, 0)

  const handleF2fAddLine = () => {
    if (!selectedF2fProd) {
      toast('Choose an item.')
      return
    }
    if (f2fHasVars && !f2fVid) {
      toast(`Choose the ${selectedF2fProd.vars!.attrs[0].name.toLowerCase()}.`)
      return
    }
    const q = parseInt(f2fQty, 10)
    if (!(q >= 1)) {
      toast('Quantity must be 1 or more.')
      return
    }
    const vid = f2fHasVars ? f2fVid : ''
    const have = f2fTaken(selectedF2fProd.id, vid)
    const av = stockOf(selectedF2fProd, vid)
    if (have + q > av) {
      toast(av - have > 0 ? `Only ${av - have} available.` : 'None available.')
      return
    }
    setF2fLines((prev) => {
      const copy = prev.map((x) => ({ ...x }))
      const ex = copy.find((l) => l.pid === selectedF2fProd.id && l.vid === vid)
      if (ex) ex.qty += q
      else copy.push({ pid: selectedF2fProd.id, vid, qty: q })
      return copy
    })
    setF2fQty('1')
  }

  const f2fTotal = f2fLines.reduce((acc, l) => {
    const p = byId(l.pid)
    return acc + (p ? unitPrice(p, l.vid) * l.qty : 0)
  }, 0)
  const f2fTotalQty = f2fLines.reduce((acc, l) => acc + l.qty, 0)

  // Compiled Order Sheet rows
  const sheetRows = (() => {
    const map = new Map<
      string,
      { pid: string; vid: string; requested: number; tickets: Set<string> }
    >()
    officialTxns.forEach((t) => {
      const s = baoStatusOf(t)
      if ((t.src || 'Online') !== 'Online' || !BAO_OPEN.includes(s)) return
      if (shStatus && s !== shStatus) return
      if (shFrom && dayKey(t.created) < shFrom) return
      if (shTo && dayKey(t.created) > shTo) return
      t.lines.forEach((l) => {
        if (!l.pid) return
        if (shItem && l.pid !== shItem) return
        const k = `${l.pid}|${l.vid || ''}`
        const r = map.get(k) || {
          pid: l.pid,
          vid: l.vid || '',
          requested: 0,
          tickets: new Set<string>(),
        }
        r.requested += l.qty
        r.tickets.add(t.id)
        map.set(k, r)
      })
    })
    return [...map.values()]
      .map((r) => {
        const p = byId(r.pid)
        const u = p ? baoUnit(p, r.vid) : null
        return {
          ...r,
          name: p ? p.name : 'Removed item',
          label: u ? u.label : '',
          onHand: u ? u.onHand : 0,
          reserved: u ? baoReserved(u) : 0,
          available: u ? u.available : 0,
          short: Math.max(0, r.requested - (u ? u.onHand : 0)),
          refs: [...r.tickets],
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.label.localeCompare(b.label))
  })()

  const tabs: Array<['list' | 'f2f' | 'sheet', string]> = [
    ['list', 'Tickets'],
    ['f2f', 'Face to face'],
    ['sheet', 'Order sheet'],
  ]

  return (
    <>
      <div className="row between wrap bao-header">
        <div style={{ maxWidth: '66ch', minWidth: 0 }}>
          <span className="eyebrow">BAU · OFFICIAL RTU STORE</span>
          <h1>Store orders</h1>
          <p className="muted small">
            Every request to the Official RTU Store has a ticket here. The TXN id is the permanent
            reference. Cancelled tickets stay in the list.
          </p>
        </div>
      </div>

      {/* Quick KPI status bar visible across tabs */}
      <div className="bao-stats no-print">
        {BAO_STATUSES.map((s) => {
          const count = officialTxns.filter((t) => baoStatusOf(t) === s).length
          const isSelected = baoStatusFilter === s && baoTab === 'list'
          return (
            <button
              key={s}
              type="button"
              className={`card flat stack bao-stat ${isSelected ? 'on' : ''}`.trim()}
              style={{ gap: 2, textAlign: 'left' }}
              onClick={() => {
                setBaoStatusFilter(baoStatusFilter === s && baoTab === 'list' ? '' : s)
                setBaoTab('list')
              }}
            >
              <span className="small muted">{s}</span>
              <b className="tnum" style={{ fontSize: 24 }}>
                {count}
              </b>
            </button>
          )
        })}
      </div>

      <div className="bao-tabs no-print" role="tablist">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            className={`bao-tab ${baoTab === k ? 'on' : ''}`.trim()}
            role="tab"
            aria-selected={baoTab === k}
            onClick={() => setBaoTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Mobile tab dropdown */}
      <div className="bao-tab-dropdown orders-tab-dropdown" ref={baoTabDropdownRef}>
        <button
          type="button"
          className="orders-tab-trigger"
          aria-haspopup="listbox"
          aria-expanded={baoTabDropdownOpen}
          onClick={(e) => {
            e.stopPropagation()
            setBaoTabDropdownOpen((prev) => !prev)
          }}
        >
          <span className="orders-tab-label">
            {tabs.find((t) => t[0] === baoTab)?.[1] ?? 'Tickets'}
          </span>
          <Icon name="chev" size="sm" className="orders-tab-chevron" />
        </button>
        {baoTabDropdownOpen && (
          <div
            className="orders-tab-menu"
            role="listbox"
            onClick={(e) => e.stopPropagation()}
          >
            {tabs.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`orders-tab-option ${baoTab === k ? 'active' : ''}`.trim()}
                role="option"
                aria-selected={baoTab === k}
                onClick={() => {
                  setBaoTab(k)
                  setBaoTabDropdownOpen(false)
                }}
              >
                <span className="orders-tab-option-label">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: TICKETS LIST */}
      {baoTab === 'list' && (
        <>
          {/* Compact toolbar - unified search + filters popover + chips */}
          <div className="card bao-toolbar no-print">
            <div className="toolbar-top row between wrap" style={{ gap: 10 }}>
              {/* Unified search box: magnifying-glass icon inside the input */}
              <div className="toolbar-search" style={{ position: 'relative', flex: 1, minWidth: 0 }}>
                <span
                  className="search-icon"
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--muted)',
                    pointerEvents: 'none',
                  }}
                >
                  <Icon name="search" size="sm" />
                </span>
                <input
                  className="input"
                  id="bo-q"
                  value={baoSearch}
                  placeholder="TXN id, queue number, student, student number or item"
                  onChange={(e) => setBaoSearch(e.target.value)}
                  style={{ paddingLeft: 36, flex: 1, minWidth: 0 }}
                />
              </div>
              {/* Filters button - opens floating popover */}
              <div className="filters-anchor" ref={filtersAnchorRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  className={`btn sm ${filtersOpen ? 'on' : ''} no-print`}
                  aria-haspopup="listbox"
                  aria-expanded={filtersOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (filtersOpen) {
                      setFiltersOpen(false)
                    } else {
                      setFiltersPopoverPosition(null)
                      setFiltersOpen(true)
                    }
                  }}
                >
                  Filters
                  {activeFilterCount > 0 && (
                    <span className="bao-chip-pill">{activeFilterCount}</span>
                  )}
                  <Icon name="chev" size="sm" />
                </button>
                {filtersOpen && createPortal((
                  <div
                    ref={filtersPopoverRef}
                    className="filters-popover"
                    style={{
                      top: filtersPopoverPosition?.top ?? 0,
                      left: filtersPopoverPosition?.left ?? 0,
                      maxHeight: filtersPopoverPosition?.maxHeight,
                      visibility: filtersPopoverPosition ? 'visible' : 'hidden',
                    }}
                  >
                    <div className="popover-grid">
                      <div className="popover-col">
                        <label className="popover-label">Status</label>
                        <SelectDropdown
                          id="bo-status"
                          value={baoStatusFilter}
                          options={[{ value: '', label: 'All' }, ...BAO_STATUSES.map((s) => ({ value: s, label: s }))]}
                          onChange={(v) => setBaoStatusFilter(v)}
                          aria-label="Ticket status filter"
                          portal
                        />
                      </div>
                      <div className="popover-col">
                        <label className="popover-label">Source</label>
                        <SelectDropdown
                          id="bo-src"
                          value={srcFilter}
                          options={[{ value: '', label: 'All' }, ...BAO_SOURCES.map((s) => ({ value: s, label: s }))]}
                          onChange={(v) => setSrcFilter(v)}
                          aria-label="Source filter"
                          portal
                        />
                      </div>
                      <div className="popover-col-full">
                        <label className="popover-label">Item</label>
                        <SelectDropdown
                          id="bo-item"
                          value={itemFilter}
                          options={[{ value: '', label: 'All' }, ...itemOptions.map(([id, name]) => ({ value: id, label: name }))]}
                          onChange={(v) => setItemFilter(v)}
                          aria-label="Item filter"
                          portal
                        />
                      </div>
                      <div className="popover-col">
                        <label className="popover-label">Requested from</label>
                        <DatePicker
                          id="bo-from"
                          value={fromFilter}
                          onChange={(v) => setFromFilter(v)}
                          aria-label="Requested from"
                        />
                      </div>
                      <div className="popover-col">
                        <label className="popover-label">Requested to</label>
                        <DatePicker
                          id="bo-to"
                          value={toFilter}
                          onChange={(v) => setToFilter(v)}
                          aria-label="Requested to"
                        />
                      </div>
                      <div className="popover-col-full">
                        <label className="popover-label">Pickup date</label>
                        <DatePicker
                          id="bo-pick"
                          value={pickFilter}
                          onChange={(v) => setPickFilter(v)}
                          aria-label="Pickup date"
                        />
                      </div>
                    </div>
                    <div className="popover-footer">
                      <button
                        type="button"
                        className="link small"
                        onClick={(e) => {
                          e.preventDefault()
                          resetFilters()
                          setFiltersOpen(false)
                        }}
                      >
                        Clear all
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setFiltersOpen(false)}
                      >
                        Apply
                      </button>
                    </div>
                  </div>
                ), document.body)}
              </div>
              <div className="toolbar-actions row wrap no-print" style={{ gap: 8 }}>
                <button type="button" className="btn ghost sm" onClick={exportTicketsCsv}>
                  <Icon name="upload" size="sm" />
                  Export CSV
                </button>
                <button type="button" className="btn ghost sm" onClick={() => window.print()}>
                  <Icon name="print" size="sm" />
                  Print
                </button>
              </div>
            </div>

            {/* Compact footer: chips + Clear all on left, count on right */}
            <div className="toolbar-bottom row between wrap" style={{ gap: 8, marginTop: 8 }}>
              <div className="toolbar-chips row wrap" style={{ gap: 6, alignItems: 'center' }}>
                {baoStatusFilter && (
                  <span className="bao-chip">
                    Status: {baoStatusFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Status filter"
                      onClick={() => setBaoStatusFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {srcFilter && (
                  <span className="bao-chip">
                    Source: {srcFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Source filter"
                      onClick={() => setSrcFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {itemFilter && (
                  <span className="bao-chip">
                    Item: {itemOptions.find(([id]) => id === itemFilter)?.[1] || itemFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Item filter"
                      onClick={() => setItemFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {fromFilter && (
                  <span className="bao-chip">
                    Requested from: {fromFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Requested from filter"
                      onClick={() => setFromFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {toFilter && (
                  <span className="bao-chip">
                    Requested to: {toFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Requested to filter"
                      onClick={() => setToFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {pickFilter && (
                  <span className="bao-chip">
                    Pickup: {pickFilter}
                    <button
                      type="button"
                      className="link small"
                      aria-label="Remove Pickup filter"
                      onClick={() => setPickFilter('')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {(baoSearch ||
                  baoStatusFilter ||
                  srcFilter ||
                  itemFilter ||
                  fromFilter ||
                  toFilter ||
                  pickFilter) && (
                  <a
                    href="#"
                    className="link small"
                    onClick={(e) => {
                      e.preventDefault()
                      resetFilters()
                    }}
                  >
                    Clear all
                  </a>
                )}
              </div>
              <span className="small muted tnum">
                {filteredRows.length} of {officialTxns.length} ticket
                {officialTxns.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          {rescheduleTxnId && (
            <div className="card stack" style={{ marginBottom: 10 }}>
              <b className="small">Reschedule pickup</b>
              <div className="grid2">
                <div className="field">
                  <label htmlFor="asd">Date</label>
                  <input
                    className="input"
                    id="asd"
                    type="date"
                    min={todayIso()}
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value || todayIso())}
                  />
                </div>
                <div className="field">
                  <label htmlFor="ast">Time window</label>
                  <span className="input" style={{ display: 'block', padding: 6, border: '1px solid var(--line)', borderRadius: 6 }}>
                    {OFFICIAL_PICKUP_WINDOW}
                  </span>
                </div>
              </div>
              <div className="grid2">
                <div className="field">
                  <label htmlFor="asp">Location</label>
                  <span className="input" style={{ display: 'block', padding: 6, border: '1px solid var(--line)', borderRadius: 6 }}>
                    {OFFICIAL_PICKUP_PLACE}
                  </span>
                </div>
              </div>
              <div className="field">
                <label htmlFor="asn">Note / reason (optional)</label>
                <textarea
                  className="input"
                  id="asn"
                  value={rescheduleNote}
                  onChange={(e) => setRescheduleNote(e.target.value)}
                  placeholder="e.g. Item restocking, moved pickup to Dec 10"
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn ghost sm" onClick={() => setRescheduleTxnId(null)}>
                  Cancel
                </button>
                <button type="button" className="btn sm" onClick={handleRescheduleSave}>
                  Save
                </button>
              </div>
            </div>
          )}
          {filteredRows.length ? (
            <div className="card" style={{ padding: 0 }}>
              <div className="scroll-x bao-scroll">
                <table className="tbl" id="bao-table">
                  <thead>
                    <tr>
                      <th className="col-txn">Ticket</th>
                      <th className="col-date">Requested</th>
                      <th className="col-student">Student</th>
                      <th className="col-items">Items</th>
                      <th className="col-qty">Qty</th>
                      <th className="col-src">Source</th>
                      <th className="col-pickup">Pickup</th>
                      <th className="col-status">Status</th>
                      <th className="no-print col-actions" style={{ textAlign: 'right' }}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.map((t) => {
                      const st = baoStatusOf(t)
                      const nextAllowed = db.bao.settings.transitions[st] || []
                      const primaryNext = nextAllowed.find(
                        (cand) =>
                          cand !== 'On Hold' &&
                          cand !== 'Cancelled' &&
                          !db.bao.settings.reasonRequired.includes(cand),
                      )
                      return (
                        <tr key={t.id}>
                          <td className="tnum col-txn">
                            <b>{ticketRef(t)}</b>
                            {t.queue && <div className="tiny muted">Queue {t.queue}</div>}
                          </td>
                          <td className="tnum col-date">{stamp(t.created)}</td>
                          <td className="col-student">
                            {t.buyerName}
                            <div className="tiny muted">{t.buyerSid || ''}</div>
                          </td>
                          <td className="bao-items col-items">
                            {t.lines.map((l, i) => {
                              const p = byId(l.pid)
                              const title = p ? p.name : String(l.name).replace(/ \(.*\)$/, '')
                              const variation = p && l.vid ? varLabel(p, findVar(p, l.vid)) : ''
                              const category = p ? normCat(p) : ''
                              return (
                                <div key={`${l.pid}-${l.vid ?? ''}-${i}`} className="boi">
                                  <div className="boi-main">
                                    <span className="boi-qty">{l.qty} &times;</span>{' '}
                                    <b className="boi-title">{title}</b>
                                    {variation && <span className="boi-var"> ({variation})</span>}
                                  </div>
                                  {category && <div className="boi-cat">{category}</div>}
                                </div>
                              )
                            })}
                          </td>
                          <td className="tnum col-qty">{t.qty}</td>
                          <td className="col-src">{t.src || 'Online'}</td>
                          <td className="tnum col-pickup">
                            {t.pickup ? (
                              baoDate(t.pickup)
                            ) : (
                              <span className="muted">Not set</span>
                            )}
                          </td>
                          <td className="col-status">
                            <span className={`pill ${BAO_PILL[st] || ''}`}>{st}</span>
                          </td>
                          <td className="no-print col-actions">
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                gap: 4,
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {primaryNext && (
                                <button
                                  type="button"
                                  className="btn sm"
                                  title={`Quick transition to ${primaryNext}`}
                                  onClick={() => {
                                    setActionsMenuState(null)
                                    handleQuickNextStep(t, primaryNext)
                                  }}
                                >
                                  {advanceLabel(primaryNext)}
                                </button>
                              )}
                              <div className="bao-row-actions-wrap" style={{ display: 'inline-flex' }}>
                                <button
                                  ref={actionsAnchorEl}
                                  type="button"
                                  className={`bao-row-more ${actionsMenuState?.txnId === t.id ? 'active' : ''}`.trim()}
                                  aria-label="More actions"
                                  aria-expanded={actionsMenuState?.txnId === t.id}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    const pos = computeMenuPos(rect)
                                    const isSame = actionsMenuState?.txnId === t.id
                                    setActionsMenuState(
                                      isSame
                                        ? null
                                        : { txnId: t.id, ...pos },
                                    )
                                  }}
                                >
                                  •••
                                </button>
                                {actionsMenuState?.txnId === t.id && actionsMenuState && (
                                  createPortal(
                                    <div
                                      className="bao-row-menu"
                                      style={{
                                        position: 'fixed',
                                        zIndex: 2000,
                                        right: actionsMenuState.right,
                                        left: 'auto',
                                        top: actionsMenuState.top,
                                        bottom: actionsMenuState.bottom,
                                      }}
                                    >
                                      <button
                                        type="button"
                                        className="bao-row-menu-item"
                                        onClick={() => {
                                          setActionsMenuState(null)
                                          openModal({ kind: 'bao-ticket', txnId: t.id })
                                        }}
                                      >
                                        <Icon name="order" size="sm" />
                                        <span className="menu-item-label">Ticket</span>
                                      </button>
                                      {(t.src || 'Online') !== 'Face to face' && Boolean(t.buyerEmail) && (
                                        <button
                                          type="button"
                                          className="bao-row-menu-item"
                                          onClick={() => {
                                            setActionsMenuState(null)
                                            if (
                                              t.buyerEmail &&
                                              typeof window !== 'undefined'
                                            ) {
                                              void openThreadWith({
                                                buyerEmail: t.buyerEmail,
                                                listingSlug: null,
                                              })
                                            } else {
                                              navigate('messages')
                                            }
                                          }}
                                        >
                                          <Icon name="msg" size="sm" />
                                          <span className="menu-item-label">Message buyer</span>
                                        </button>
                                      )}
                                      {['Request Received', 'Confirmed', 'Ready for Pickup'].includes(baoStatusOf(t)) && (
                                        <button
                                          type="button"
                                          className="bao-row-menu-item"
                                          onClick={() => {
                                            setActionsMenuState(null)
                                            setRescheduleTxnId(t.id)
                                            setRescheduleDate(t.pickup || todayIso())
                                            setRescheduleNote('')
                                          }}
                                        >
                                          <span className="menu-item-label">Reschedule pickup</span>
                                        </button>
                                      )}
                                    </div>,
                                    document.body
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
              <b>{officialTxns.length ? 'No tickets match' : 'No tickets yet'}</b>
              <p className="small muted" style={{ maxWidth: '52ch' }}>
                {officialTxns.length
                  ? 'Try clearing a filter or searching for something else.'
                  : 'When a buyer sends a request to the Official RTU Store, it appears here.'}
              </p>
              {officialTxns.length > 0 && (
                <button type="button" className="btn" onClick={resetFilters}>
                  Clear filters
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 3: FACE TO FACE QUICK ENTRY */}
      {baoTab === 'f2f' && (
        <>
          {f2fLast && (
            <div className="note" role="status" data-f2f-last>
              <Icon name="check" />
              <span>
                <b>Saved.</b> Ticket <b className="tnum">{f2fLast.id}</b>
                {f2fLast.queue ? (
                  <>
                    {' '}
                    · Queue number <b className="tnum">{f2fLast.queue}</b>
                  </>
                ) : null}
                . Stock was updated once.
              </span>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => openModal({ kind: 'bao-ticket', txnId: f2fLast.id })}
              >
                View ticket
              </button>
            </div>
          )}

          <form
            className="stack"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault()
              const missingName = !f2fName.trim()
              const missingSid = !f2fSid.trim()
              const missingLines = !f2fLines.length
              setF2fErrors({ name: missingName, sid: missingSid })
              if (missingName || missingSid || missingLines) {
                toast('Please fill in Student name, Student number, and add at least 1 item.')
                return
              }
              const res = await baoCreateFaceToFaceOrder({
                name: f2fName,
                sid: f2fSid,
                email: f2fEmail,
                date: f2fDate,
                notes: f2fNotes,
                lines: f2fLines,
              })
              if (!res.ok) {
                toast(res.msg || 'Could not save face to face entry.')
                return
              }
              playSuccess()
              setF2fLast({ id: res.txnId!, queue: res.queue })
              setF2fName('')
              setF2fSid('')
              setF2fEmail('')
              setF2fDate(todayIso())
              setF2fNotes('')
              setF2fLines([])
              setF2fPid('')
              setF2fVid('')
              setF2fQty('1')
              setF2fFindStudent('')
              toast(`Face to face entry ${res.txnId} saved.`)
            }}
          >
            {/* Compact info banner + expandable explanation toggle */}
            <div className="note blue f2f-banner" style={{ gap: 8, alignItems: 'flex-start' }}>
              <Icon name="info" size="sm" />
              <span className="small" style={{ flex: 1, minWidth: 0 }}>
                For a student served at the counter. Stock goes down right away.
                {' '}
                <button
                  type="button"
                  className="f2f-explain-toggle"
                  onClick={() => setShowF2fExplanation(!showF2fExplanation)}
                >
                  {showF2fExplanation ? 'Hide details' : 'How limits and ordering windows work'}
                </button>
              </span>
            </div>
            {showF2fExplanation && (
              <div className="note" style={{ marginTop: 8, fontSize: '12.5px' }}>
                <span className="small muted">
                  <b>Sold ledger line:</b> each face-to-face sale writes a &ldquo;Sold&rdquo; line to
                  the stock ledger, so on-hand drops immediately.{' '}
                  <b>Ordering window:</b> the store&rsquo;s ordering window is not checked here -
                  counter sales can be entered any time.{' '}
                  <b>Per-student limit:</b> when the student is identified by student number or
                  email, their purchases count toward the per-student limit.
                </span>
              </div>
            )}

            {/* 2-column desktop layout: Student card + Items card (left) | Summary card (right, sticky) */}
            <div className="f2f-two-col">
              {/* Left column - Student card + Items card stacked */}
              <div className="stack">
                {/* Student card */}
                <div className="card stack">
                  <b className="f2f-card-heading">Student</b>
                  <div className="field">
                  <label htmlFor="ff-find-student">Find registered student</label>
                  <input
                    className="input"
                    id="ff-find-student"
                    placeholder="Search by name or number (optional)"
                    value={f2fFindStudent}
                    onChange={(e) => setF2fFindStudent(e.target.value)}
                  />
                </div>
                <div className="grid2">
                  <div className="field">
                    <label htmlFor="ff-name">Student name <span className="f2f-req">*</span></label>
                    {f2fErrors.name && <span className="f2f-inline-error">Student name is required.</span>}
                    <input
                      className="input"
                      id="ff-name"
                      maxLength={80}
                      value={f2fName}
                      placeholder="Full name"
                      required
                      aria-required="true"
                      onChange={(e) => setF2fName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="ff-sid">Student number <span className="f2f-req">*</span></label>
                    {f2fErrors.sid && <span className="f2f-inline-error">Student number is required.</span>}
                    <input
                      className="input"
                      id="ff-sid"
                      maxLength={20}
                      value={f2fSid}
                      placeholder="e.g. 2024-123456"
                      required
                      aria-required="true"
                      onChange={(e) => setF2fSid(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="ff-email">RTU email (optional)</label>
                  <input
                    className="input"
                    id="ff-email"
                    type="email"
                    maxLength={80}
                    value={f2fEmail}
                    placeholder="2024-123456@rtu.edu.ph"
                    onChange={(e) => setF2fEmail(e.target.value)}
                  />
                  <span className="tiny muted">Links the entry to their account.</span>
                </div>
              </div>

              {/* Right column - Items card */}
              <div className="card stack">
                <b className="f2f-card-heading">Items</b>

                {/* Picker row - moved to top */}
                <div className="f2f-item-row">
                  <div className="field f2f-item-field">
                    <label htmlFor="ff-pid">Item</label>
                    <SelectDropdown
                      id="ff-pid"
                      value={f2fPid}
                      options={[
                        { value: '', label: 'Choose an item' },
                        ...saleItems.map((x) => ({
                          value: x.id,
                          label: `${x.name} (${peso(x.price)})`,
                        })),
                      ]}
                      onChange={(v) => {
                        setF2fPid(v)
                        setF2fVid('')
                      }}
                      aria-label="Face to face item"
                      portal
                    />
                  </div>

                  {f2fHasVars && selectedF2fProd?.vars && (
                    <div className="field f2f-vid-field">
                      <label htmlFor="ff-vid">{selectedF2fProd.vars.attrs[0].name}</label>
                      <SelectDropdown
                        id="ff-vid"
                        value={f2fVid}
                        options={[
                          { value: '', label: 'Choose' },
                          ...selectedF2fProd.vars.rows.map((r) => ({
                            value: r.id,
                            label: `${varLabel(selectedF2fProd, r)} (${Math.max(0, r.qty - f2fTaken(selectedF2fProd.id, r.id))} available)`,
                          })),
                        ]}
                        onChange={(v) => setF2fVid(v)}
                        aria-label="Face to face variation"
                      />
                    </div>
                  )}

                  <div className="field f2f-qty-field">
                    <label htmlFor="ff-qty">Qty</label>
                    <div className="f2f-stepper-pill">
                      <button
                        type="button"
                        className="f2f-step-btn"
                        onClick={() =>
                          setF2fQty(String(Math.max(1, parseInt(f2fQty, 10) - 1)))
                        }
                      >
                        −
                      </button>
                      <input
                        className="input tnum"
                        id="ff-qty"
                        type="number"
                        min="1"
                        step="1"
                        value={f2fQty}
                        onChange={(e) => setF2fQty(e.target.value)}
                      />
                      <button
                        type="button"
                        className="f2f-step-btn"
                        onClick={() => setF2fQty(String(parseInt(f2fQty, 10) + 1))}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <button type="button" className="f2f-add-btn" onClick={handleF2fAddLine}>
                    Add
                  </button>
                </div>
                {selectedF2fProd && (
                  <span className="tiny muted">
                    {f2fHasVars && f2fVid ? (
                      <>
                        {Math.max(0, stockOf(selectedF2fProd, f2fVid) - f2fTaken(selectedF2fProd.id, f2fVid))} available
                      </>
                    ) : !f2fHasVars ? (
                      <>
                        {Math.max(0, selectedF2fProd.left - f2fTaken(selectedF2fProd.id, ''))} available.
                      </>
                    ) : (
                      <span>Choose a variation to see availability.</span>
                    )}
                  </span>
                )}

                {/* Subtle divider before items list */}
                <div className="f2f-divider" />

                {f2fLines.length ? (
                  f2fLines.map((l, i) => {
                    const p = byId(l.pid)
                    const lineTitle = p ? vLineName(p, l.vid) : 'Removed item'
                    const linePrice = p ? unitPrice(p, l.vid) * l.qty : 0
                    return (
                      <div
                        key={`${l.pid}-${l.vid}-${i}`}
                        className="row between small"
                        style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}
                      >
                        <span style={{ overflowWrap: 'anywhere' }}>
                          {lineTitle} × {l.qty}
                        </span>
                        <span className="row" style={{ gap: 10 }}>
                          <b className="tnum">{peso(linePrice)}</b>
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() =>
                              setF2fLines((prev) => prev.filter((_, idx) => idx !== i))
                            }
                          >
                            ×
                          </button>
                        </span>
                      </div>
                    )
                  })
                ) : (
                  <p className="small muted">No items yet. Choose an item and press Add.</p>
                )}
              </div>
              </div>

              <div className="f2f-summary card stack">
                <b className="f2f-summary-heading">Summary</b>
                <div className="f2f-summary-row">
                  <span className="f2f-summary-label">Student</span>
                  <span className="f2f-summary-value">{f2fName || '-'}</span>
                </div>
                <div className="f2f-summary-row">
                  <span className="f2f-summary-label">Items</span>
                  <span className="f2f-summary-value tnum">{f2fTotalQty}</span>
                </div>
                <div className="field">
                  <label htmlFor="ff-date">Date</label>
                  <DatePicker
                    id="ff-date"
                    value={f2fDate}
                    onChange={(v) => setF2fDate(v)}
                    max={todayIso()}
                    aria-label="Date"
                  />
                </div>
                <div className="field">
                  <label htmlFor="ff-notes">Notes (optional)</label>
                  <textarea
                    className="input"
                    id="ff-notes"
                    rows={3}
                    maxLength={200}
                    value={f2fNotes}
                    onChange={(e) => setF2fNotes(e.target.value)}
                  />
                </div>
                <div className="f2f-divider" />
                <div className="f2f-total">
                  <span className="f2f-total-label">Total</span>
                  <span className="f2f-total-value">{peso(f2fTotal)}</span>
                </div>
                <button
                  type="submit"
                  className="btn"
                  disabled={!f2fName.trim() || !f2fSid.trim() || !f2fLines.length}
                >
                  Save face to face entry
                </button>
                <span className="f2f-entered-by">
                  Entered by {currentAccount?.name || 'Staff'}
                </span>
              </div>
            </div>
          </form>
        </>
      )}

      {/* TAB 4: COMPILED ONLINE ORDER SHEET */}
      {baoTab === 'sheet' && (
        <>
          <div className="note blue no-print">
            <Icon name="info" size="sm" />
            <span className="small">
              Open <b>online</b> requests added up by item and size, for the BAU to prepare.
              Claimed and cancelled tickets are not included. Face to face entries are not
              included.
            </span>
          </div>

          <div className="card bao-sheet-filters no-print">
            <div className="field">
              <label htmlFor="sh-item">Item</label>
              <SelectDropdown
                id="sh-item"
                value={shItem}
                options={[
                  { value: '', label: 'All' },
                  ...db.official.map((p) => ({ value: p.id, label: p.name })),
                ]}
                onChange={(v) => setShItem(v)}
                aria-label="Order sheet item filter"
              />
            </div>
            <div className="field">
              <label htmlFor="sh-status">Ticket status</label>
              <SelectDropdown
                id="sh-status"
                value={shStatus}
                options={[
                  { value: '', label: 'All open' },
                  ...BAO_OPEN.map((s) => ({ value: s, label: s })),
                ]}
                onChange={(v) => setShStatus(v)}
                aria-label="Order sheet status filter"
              />
            </div>
            <div className="field">
              <label htmlFor="sh-from">Requested from</label>
              <DatePicker
                id="sh-from"
                value={shFrom}
                onChange={(v) => setShFrom(v)}
                aria-label="Requested from"
              />
            </div>
            <div className="field">
              <label htmlFor="sh-to">Requested to</label>
              <DatePicker
                id="sh-to"
                value={shTo}
                onChange={(v) => setShTo(v)}
                aria-label="Requested to"
              />
            </div>
          </div>

          {(() => {
            const shorts = sheetRows.filter((r) => r.short > 0)
            const totalUnits = sheetRows.reduce((a, r) => a + r.requested, 0)
            return (
              <>
                {shorts.length > 0 && (
                  <div className="note" role="status" data-sheet-short>
                    <Icon name="clock" />
                    <span>
                      <b>
                        {shorts.length} shortage{shorts.length === 1 ? '' : 's'}.
                      </b>{' '}
                      {shorts
                        .map(
                          (r) =>
                            `${r.name}${r.label ? ' (' + r.label + ')' : ''} is short by ${
                              r.short
                            }`,
                        )
                        .join(', ')}
                      .
                    </span>
                  </div>
                )}

                <div className="row between wrap">
                  <span className="small muted tnum">
                    {sheetRows.length} line{sheetRows.length === 1 ? '' : 's'} · {totalUnits} unit
                    {totalUnits === 1 ? '' : 's'} requested
                  </span>
                  <span className="row wrap no-print" style={{ gap: 8 }}>
                    {(shItem || shStatus || shFrom || shTo) && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          setShItem('')
                          setShStatus('')
                          setShFrom('')
                          setShTo('')
                        }}
                      >
                        Clear filters
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => {
                        if (!sheetRows.length) {
                          toast('No open online requests match.')
                          return
                        }
                        baoDownloadCsv(
                          `rtu-order-sheet-${new Date().toISOString().slice(0, 10)}.csv`,
                          [
                            [
                              'Item',
                              'Size',
                              'Requested',
                              'On hand',
                              'Reserved',
                              'Available',
                              'Shortage',
                              'Tickets',
                            ],
                            ...sheetRows.map((r) => [
                              r.name,
                              r.label,
                              r.requested,
                              r.onHand,
                              r.reserved,
                              r.available,
                              r.short,
                              r.refs.join(' '),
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

                {sheetRows.length ? (
                  <div className="card" style={{ padding: 0 }}>
                    <div className="scroll-x">
                      <table className="tbl" style={{ minWidth: 860 }} id="sheet-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th>Size</th>
                            <th>Requested</th>
                            <th>On hand</th>
                            <th>Reserved</th>
                            <th>Available</th>
                            <th>Shortage</th>
                            <th>Tickets</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sheetRows.map((r) => (
                            <tr key={`${r.pid}|${r.vid}`}>
                              <td>
                                <b>{r.name}</b>
                              </td>
                              <td>
                                {r.label ? r.label : <span className="muted">No sizes</span>}
                              </td>
                              <td className="tnum">
                                <b>{r.requested}</b>
                              </td>
                              <td className="tnum">{r.onHand}</td>
                              <td className="tnum">{r.reserved}</td>
                              <td className="tnum">{r.available}</td>
                              <td className="tnum">
                                {r.short ? (
                                  <span className="pill red">{r.short}</span>
                                ) : (
                                  <span className="muted">None</span>
                                )}
                              </td>
                              <td
                                className="tiny"
                                style={{ maxWidth: 260, overflowWrap: 'anywhere' }}
                              >
                                {r.refs.map((id) => id.replace(/^api:/, '')).join(', ')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="card" style={{ textAlign: 'center', padding: 36 }}>
                    <b>No open online requests</b>
                    <p className="small muted">Nothing to prepare right now.</p>
                  </div>
                )}
              </>
            )
          })()}
        </>
      )}

    </>
  )
}
