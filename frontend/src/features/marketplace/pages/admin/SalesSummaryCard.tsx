import { useState, useMemo, useCallback, useRef, useEffect } from 'react'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { Icon } from '@/common/components/Icon'
import { peso } from '../../constants'
import type { SellerRequestItem } from '../../types'
import { CalendarPopover } from './CalendarPopover'
import './SalesSummaryCard.css'
import './CalendarPopover.css'

type Period = 'month' | '30d' | 'year' | 'all' | 'custom'

interface SalesSummaryCardProps {
  sellerReq: SellerRequestItem[]
}

const PERIOD_LABELS: Record<Period, string> = {
  month: 'This month',
  '30d': 'Last 30 days',
  year: 'This year',
  all: 'All time',
  custom: 'Custom range',
}

export function SalesSummaryCard({ sellerReq }: SalesSummaryCardProps) {
  const [period, setPeriod] = useState<Period>('month')
  const [customFrom, setCustomFrom] = useState<string>('')
  const [customTo, setCustomTo] = useState<string>('')

  const [calOpen, setCalOpen] = useState(false)
  const calTriggerRef = useRef<HTMLDivElement>(null)

  const filteredOrders = useMemo(() => {
    const now = new Date()
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const today = startOfDay(now)
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
    const thirtyDaysAgo = startOfDay(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))
    const startOfYear = new Date(now.getFullYear(), 0, 1)

    let from: Date | null = null
    let to: Date | null = null

    if (period === 'custom' && customFrom && customTo) {
      from = startOfDay(new Date(customFrom))
      to = new Date(customTo)
      to.setHours(23, 59, 59, 999)
    } else if (period === 'month') {
      // Calendar-month boundary in local time: include every order whose date
      // falls in the current month, not just up to today.
      from = startOfMonth
      to = new Date(now.getFullYear(), now.getMonth() + 1, 0)
      to.setHours(23, 59, 59, 999)
    } else if (period === '30d') {
      from = thirtyDaysAgo
      to = today
      to.setHours(23, 59, 59, 999)
    } else if (period === 'year') {
      from = startOfYear
      to = today
      to.setHours(23, 59, 59, 999)
    }

    return sellerReq.filter((r) => {
      const ts = new Date(r.when)
      if (from && ts < from) return false
      if (to && ts > to) return false
      return true
    })
  }, [sellerReq, period, customFrom, customTo])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { done: 0, accepted: 0, new: 0, declined: 0 }
    for (const r of filteredOrders) {
      const s = r.state as keyof typeof counts
      if (s in counts) counts[s]++
    }
    return counts
  }, [filteredOrders])

  const completedCount = statusCounts.done
  const acceptedCount = statusCounts.accepted
  const requestedCount = statusCounts.new
  const declinedCount = statusCounts.declined
  const allRequestsCount = filteredOrders.length

  const salesAmount = useMemo(() => {
    let total = 0
    for (const r of filteredOrders) {
      if (r.state === 'done') total += r.amt
    }
    return total
  }, [filteredOrders])

  const periodLabel = useMemo(() => {
    if (period === 'custom' && customFrom && customTo) {
      return `${new Date(customFrom).toLocaleDateString('en-PH')} – ${new Date(customTo).toLocaleDateString('en-PH')}`
    }
    return PERIOD_LABELS[period]
  }, [period, customFrom, customTo])

  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(max-width: 768px)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(max-width: 768px)')
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  const togglePeriod = useCallback((next: Period) => {
    setPeriod(next)
    if (next !== 'custom') {
      setCustomFrom('')
      setCustomTo('')
      setCalOpen(false)
    }
  }, [])

  const periodPills = (['month', '30d', 'year', 'all', 'custom'] as Period[]).map(function (p) {
    const active = period === p
    const label =
      p === 'month'
        ? 'This month'
        : p === '30d'
          ? '30 days'
          : p === 'year'
            ? 'This year'
            : p === 'all'
              ? 'All time'
              : 'Custom...'
    return (
      <button
        key={p}
        type="button"
        className={`sales-period-btn ${active ? 'is-active' : ''}`.trim()}
        aria-pressed={active}
        onClick={() => togglePeriod(p)}
      >
        {label}
      </button>
    )
  })

  /* ---------- hasData ---------- */
  const hasData = allRequestsCount > 0

  /* ---------- desktop (>768px): 3-col grid header ---------- */
  const header = (
    <div className="sales-header" role="row">
      <div className="sales-title-wrap">
        <b className="sales-title">Sales</b>
        <span className="sales-period muted small">· {periodLabel}</span>
      </div>
      <div className="sales-pills-col">
        <div className="sales-period-track">{periodPills}</div>
      </div>
      <div className="sales-cal-trigger-col">
        {period === 'custom' && (
          <>
            <div className="sales-cal-wrap" ref={calTriggerRef}>
              <button
                type="button"
                className="sales-cal-trigger"
                aria-expanded={calOpen}
                aria-haspopup="grid"
                aria-label="Custom date range"
                onClick={(e) => {
                  e.stopPropagation()
                  setCalOpen((p) => !p)
                }}
              >
                <Icon name="cal" size="sm" className="sales-cal-icon" />
                <span className="sales-cal-text">
                  {customFrom && customTo ? `${customFrom} – ${customTo}` : <span className="placeholder">Select dates</span>}
                </span>
              </button>
            </div>
            <CalendarPopover
              isOpen={calOpen}
              onClose={() => setCalOpen(false)}
              customFrom={customFrom}
              customTo={customTo}
              onRangeChange={(from, to) => {
                setCustomFrom(from)
                setCustomTo(to)
              }}
              triggerRef={calTriggerRef}
            />
          </>
        )}
      </div>
    </div>
  )

  /* ---------- mobile: compact header + shared dropdown + custom trigger below ---------- */
  const mobileHeader = (
    <div className="sales-mobile-header">
      <div className="sales-mobile-title">
        <b className="sales-title">Sales</b>
      </div>
      <div className="sales-mobile-period">
        <SelectDropdown
          id="sales-period-dropdown"
          value={period}
          options={[
            { label: 'This month', value: 'month' },
            { label: 'Last 30 days', value: '30d' },
            { label: 'This year', value: 'year' },
            { label: 'All time', value: 'all' },
            { label: 'Custom', value: 'custom' },
          ]}
          onChange={(val) => {
            const p = val as Period
            setPeriod(p)
            if (p !== 'custom') {
              setCustomFrom('')
              setCustomTo('')
              setCalOpen(false)
            } else {
              setCalOpen(true)
            }
          }}
          aria-label="Sales period filter"
        />
      </div>
    </div>
  )

  const mobileCustomTrigger = (
    period === 'custom' && (
      <div className="custom-date-range" style={{ marginTop: 8, width: '100%' }}>
        <div className="sales-cal-wrap" ref={calTriggerRef}>
          <button
            type="button"
            className="sales-cal-trigger"
            aria-expanded={calOpen}
            aria-haspopup="grid"
            aria-label="Custom date range"
            onClick={(e) => {
              e.stopPropagation()
              setCalOpen((p) => !p)
            }}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            <Icon name="cal" size="sm" className="sales-cal-icon" />
            <span className="sales-cal-text">
              {customFrom && customTo ? `${customFrom} – ${customTo}` : <span className="placeholder">Select dates</span>}
            </span>
          </button>
        </div>
        <CalendarPopover
          isOpen={calOpen}
          onClose={() => setCalOpen(false)}
          customFrom={customFrom}
          customTo={customTo}
          onRangeChange={(from, to) => {
            setCustomFrom(from)
            setCustomTo(to)
          }}
          triggerRef={calTriggerRef}
        />
      </div>
    )
  )

  return (
    <div className="card stack sales-summary-card" style={{ gap: 10 }}>
      {/* Header */}
      {!isMobile ? header : mobileHeader}

      {/* Mobile custom trigger below header row */}
      {isMobile && mobileCustomTrigger}

      {!hasData ? (
        <div className="sales-empty" style={{ background: 'var(--soft)', borderRadius: '12px', padding: '28px 16px', textAlign: 'center' }}>
          <b>No orders {period === 'all' ? 'yet' : periodLabel.toLowerCase()}</b>
          <p className="small muted" style={{ marginTop: 4 }}>
            Nothing has been requested or completed yet. Try a wider period.
          </p>
          <div className="row wrap" style={{ gap: 8, marginTop: 10, justifyContent: 'center' }}>
            {period !== '30d' && (
              <button type="button" className="btn ghost sm" onClick={() => togglePeriod('30d')}>
                Last 30 days
              </button>
            )}
            {period !== 'all' && (
              <button type="button" className="btn ghost sm" onClick={() => togglePeriod('all')}>
                All time
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* KPI row */}
          <div className="sales-kpis">
            {/* Row 1 on mobile: Sales amount (hero, full-width) */}
            <div className="sales-kpi sales-kpi-sales-amount">
              <div className="row wrap" style={{ gap: 4, alignItems: 'center' }}>
                <b className="sales-kpi-label">Sales amount</b>
                <span className="sales-info-icon" title="Total from completed campus pickups">ⓘ</span>
              </div>
              <b className="sales-kpi-value">{peso(salesAmount)}</b>
            </div>
            {/* Row 2 on mobile: Completed sales | All requests */}
            <div className="sales-kpi sales-kpi-completed">
              <span className="sales-kpi-label">Completed sales</span>
              <b className="sales-kpi-value" style={{ color: 'var(--green)' }}>{completedCount}</b>
            </div>
            <div className="sales-kpi sales-kpi-requests">
              <span className="sales-kpi-label">All requests</span>
              <b className="sales-kpi-value">{allRequestsCount}</b>
            </div>
          </div>

          {/* Segmented progress bar */}
          <div className="sales-bar-wrap">
            <div
              className="sales-segmented-bar"
              role="progressbar"
              aria-valuenow={allRequestsCount}
              aria-valuemin={0}
              aria-valuemax={allRequestsCount}
            >
              {completedCount > 0 && (
                <div
                  className="sales-segment sales-segment-green"
                  style={{ flex: String(completedCount) }}
                  title={`Completed: ${completedCount}`}
                />
              )}
              {acceptedCount > 0 && (
                <div
                  className="sales-segment sales-segment-blue"
                  style={{ flex: String(acceptedCount) }}
                  title={`Accepted: ${acceptedCount}`}
                />
              )}
              {requestedCount > 0 && (
                <div
                  className="sales-segment sales-segment-yellow"
                  style={{ flex: String(requestedCount) }}
                  title={`Requested: ${requestedCount}`}
                />
              )}
              {declinedCount > 0 && (
                <div
                  className="sales-segment sales-segment-red"
                  style={{ flex: String(declinedCount) }}
                  title={`Declined: ${declinedCount}`}
                />
              )}
            </div>
          </div>

          {/* Legend */}
          <div className="sales-legend" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginTop: 8 }}>
            {!isMobile || completedCount > 0 ? (
              <span className="sales-legend-item" style={{ color: 'var(--green)' }}>
                <span className="sales-legend-dot" style={{ background: 'var(--green)' }} />{' '}
                Completed {completedCount}
              </span>
            ) : null}
            {!isMobile || acceptedCount > 0 ? (
              <span className="sales-legend-item" style={{ color: 'var(--blue)' }}>
                <span className="sales-legend-dot" style={{ background: 'var(--blue)' }} />{' '}
                Accepted {acceptedCount}
              </span>
            ) : null}
            {!isMobile || requestedCount > 0 ? (
              <span className="sales-legend-item" style={{ color: 'var(--yellow)' }}>
                <span className="sales-legend-dot" style={{ background: 'var(--yellow)' }} />{' '}
                Requested {requestedCount}
              </span>
            ) : null}
            {!isMobile || declinedCount > 0 ? (
              <span className="sales-legend-item" style={{ color: 'var(--red)' }}>
                <span className="sales-legend-dot" style={{ background: 'var(--red)' }} />{' '}
                Declined {declinedCount}
              </span>
            ) : null}
          </div>
        </>
      )}
    </div>
  )
}
