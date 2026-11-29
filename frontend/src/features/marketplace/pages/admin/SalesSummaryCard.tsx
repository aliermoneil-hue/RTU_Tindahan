import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect } from 'react'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { Icon } from '@/common/components/Icon'
import { peso } from '../../constants'
import type { SellerRequestItem } from '../../types'
import './SalesSummaryCard.css'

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

const PILL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function fmtPillDate(dateStr: string): string {
  const d = new Date(dateStr)
  return `${PILL_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

function fmtTriggerLabel(from: string | null, to: string | null): string {
  if (!from && !to) return 'Select dates'
  if (from && !to) {
    return `${fmtPillDate(from)} – ...`
  }
  if (from && to) {
    const f = new Date(from)
    const t = new Date(to)
    const sameYear = f.getFullYear() === t.getFullYear()
    const fStr = sameYear ? `${PILL_MONTHS[f.getMonth()]} ${f.getDate()}` : fmtPillDate(from)
    const tStr = fmtPillDate(to)
    return `${fStr} – ${tStr}`
  }
  return 'Select dates'
}

export function SalesSummaryCard({ sellerReq }: SalesSummaryCardProps) {
  const [period, setPeriod] = useState<Period>('month')
  const [customFrom, setCustomFrom] = useState<string>('')
  const [customTo, setCustomTo] = useState<string>('')

  const [calOpen, setCalOpen] = useState(false)
  const [picking, setPicking] = useState<'start' | 'end'>('start')
  const [pickerMode, setPickerMode] = useState<'days' | 'wheels'>('days')
  const [viewYear, setViewYear] = useState(new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(new Date().getMonth())
  const isSyncingRef = useRef(false)
  const monthWheelRef = useRef<HTMLDivElement>(null)
  const yearWheelRef = useRef<HTMLDivElement>(null)
  const calRef = useRef<HTMLDivElement>(null)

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
      from = startOfMonth
      to = today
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

  // Auto-open calendar when Custom... is picked and no range is set yet
  useEffect(() => {
    if (period === 'custom' && !customFrom && !customTo) {
      setCalOpen(true)
    }
  }, [period, customFrom, customTo])

  // Close on outside click or Escape
  useEffect(() => {
    if (!calOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (calRef.current && !calRef.current.contains(e.target as Node)) {
        setCalOpen(false)
        setPickerMode('days')
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCalOpen(false)
        setPickerMode('days')
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [calOpen])

  const calendarRangeLabel = fmtTriggerLabel(customFrom || null, customTo || null)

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

  /* ---------- calendar date-range picker ---------- */

  const calDate = new Date(viewYear, viewMonth, 1)
  const firstDay = calDate.getDay() // 0=Sun ... 6=Sat
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()

  const prevMonth = () => {
    setViewMonth((m) => (m === 0 ? 11 : m - 1))
    setViewYear((y) => (viewMonth === 0 ? y - 1 : y))
  }
  const nextMonth = () => {
    setViewMonth((m) => (m === 11 ? 0 : m + 1))
    setViewYear((y) => (viewMonth === 11 ? y + 1 : y))
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const parseDay = (y: number, m: number, d: number) =>
    new Date(y, m, d, 12, 0, 0, 0) // noon to avoid TZ shifts

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  const YEAR_MIN = 1900
  const YEAR_MAX = 2150

  const jumpToStart = () => {
    if (customFrom) {
      const d = new Date(customFrom)
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
      setPickerMode('days')
    }
  }

  const jumpToEnd = () => {
    if (customTo) {
      const d = new Date(customTo)
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
      setPickerMode('days')
    }
  }

  const scrollWheelToIndexSync = (ref: React.RefObject<HTMLDivElement | null>, index: number, itemHeight = 36) => {
    const el = ref.current
    if (!el) return
    isSyncingRef.current = true
    el.scrollTop = index * itemHeight
    requestAnimationFrame(() => {
      isSyncingRef.current = false
    })
  }

  const handleMonthWheelScroll = () => {
    if (isSyncingRef.current) return
    const el = monthWheelRef.current
    if (!el) return
    const itemHeight = 36
    const idx = Math.max(0, Math.min(11, Math.round(el.scrollTop / itemHeight)))
    if (idx !== viewMonth) setViewMonth(idx)
  }

  const handleYearWheelScroll = () => {
    if (isSyncingRef.current) return
    const el = yearWheelRef.current
    if (!el) return
    const itemHeight = 36
    const len = YEAR_MAX - YEAR_MIN + 1
    const idx = Math.max(0, Math.min(len - 1, Math.round(el.scrollTop / itemHeight)))
    const snappedYear = YEAR_MIN + idx
    if (snappedYear !== viewYear) setViewYear(snappedYear)
  }

  // Sync scroll position when wheel view opens
  useLayoutEffect(() => {
    if (pickerMode !== 'wheels') return
    scrollWheelToIndexSync(monthWheelRef, viewMonth)
    scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
  }, [pickerMode, viewYear, viewMonth])

  const handleNow = () => {
    const today = new Date()
    setViewYear(today.getFullYear())
    setViewMonth(today.getMonth())
    setPickerMode('days')
    scrollWheelToIndexSync(monthWheelRef, today.getMonth())
    scrollWheelToIndexSync(yearWheelRef, today.getFullYear() - YEAR_MIN)
  }

  const daySelected = (d: number) => {
    const clicked = parseDay(viewYear, viewMonth, d)
    const clickedDay = new Date(clicked.getFullYear(), clicked.getMonth(), clicked.getDate())
    const clickedStr = `${clicked.getFullYear()}-${String(clicked.getMonth() + 1).padStart(2, '0')}-${String(clicked.getDate()).padStart(2, '0')}`

    if (picking === 'start') {
      setCustomFrom(clickedStr)
      if (customTo) {
        const endDay = new Date(customTo)
        endDay.setHours(0, 0, 0, 0)
        if (clickedDay < endDay) {
          setCustomTo('')
        }
      }
      setPicking('end')
    } else {
      // picking === 'end'
      if (!customFrom) {
        setCustomFrom(clickedStr)
      } else {
        const fromDay = new Date(customFrom)
        fromDay.setHours(0, 0, 0, 0)
        if (clickedDay < fromDay) {
          setCustomFrom(clickedStr)
          setCustomTo(
            `${fromDay.getFullYear()}-${String(fromDay.getMonth() + 1).padStart(2, '0')}-${String(fromDay.getDate()).padStart(2, '0')}`,
          )
        } else {
          setCustomTo(clickedStr)
        }
      }
      setPicking('start')
    }
    setPickerMode('days')
  }

  const isDayStart = (d: number) => {
    if (!customFrom) return false
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    return dayStr === customFrom
  }

  const isDayEnd = (d: number) => {
    if (!customTo) return false
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    return dayStr === customTo
  }

  const isDayInRange = (d: number) => {
    if (!customFrom || !customTo) return false
    const fromD = new Date(customFrom)
    const toD = new Date(customTo)
    const dayD = new Date(viewYear, viewMonth, d)
    return dayD > fromD && dayD < toD
  }

  const isToday = (d: number) => {
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const tStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    return dayStr === tStr
  }

  const isPickingStart = (d: number) => {
    if (!customFrom || picking !== 'start') return false
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    return dayStr === customFrom
  }

  const isPickingEnd = (d: number) => {
    if (!customTo || picking !== 'end') return false
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    return dayStr === customTo
  }

  const clearRange = () => {
    setCustomFrom('')
    setCustomTo('')
  }

  const doneRange = () => {
    if (pickerMode === 'wheels') {
      setPickerMode('days')
    } else {
      setCalOpen(false)
      setPickerMode('days')
    }
  }

  const viewMonthLabel = monthNames[viewMonth]

  const weekdayRow = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

  const days = []
  for (let i = 0; i < firstDay; i++) days.push(<div key={'e' + i} className="sales-cal-day empty" />)
  for (let d = 1; d <= daysInMonth; d++) {
    const isStart = isDayStart(d)
    const isEnd = isDayEnd(d)
    const inRange = isDayInRange(d)
    const todayFlag = isToday(d)
    const pickingStart = isPickingStart(d)
    const pickingEnd = isPickingEnd(d)
    days.push(
      <button
        key={d}
        type="button"
        className={`sales-cal-day ${isStart ? 'is-start' : ''} ${isEnd ? 'is-end' : ''} ${inRange ? 'is-in-range' : ''} ${todayFlag ? 'is-today' : ''} ${pickingStart ? 'is-picking-start' : ''} ${pickingEnd ? 'is-picking-end' : ''}`.trim()}
        onClick={(e) => {
          e.stopPropagation()
          daySelected(d)
        }}
      >
        {d}
      </button>,
    )
  }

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
          <div className="sales-cal-wrap" ref={calRef}>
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
                {customFrom && customTo ? calendarRangeLabel : <span className="placeholder">Select dates</span>}
              </span>
            </button>
            {calOpen && (
              <div className="sales-cal-popover" role="dialog" aria-modal="true" aria-label="Pick date range">
                <div className="sales-cal-month-head">
                  <button
                    type="button"
                    className="sales-cal-nav"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode('days')
                      prevMonth()
                    }}
                    aria-label="Previous month"
                  >
                    {'<'}
                  </button>
                  <div
                    className="sales-cal-header-center"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode(pickerMode === 'wheels' ? 'days' : 'wheels')
                      scrollWheelToIndexSync(monthWheelRef, viewMonth)
                      scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setPickerMode(pickerMode === 'wheels' ? 'days' : 'wheels')
                        scrollWheelToIndexSync(monthWheelRef, viewMonth)
                        scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
                      }
                    }}
                  >
                    <span className="sales-cal-month-label">{viewMonthLabel}</span>
                    <span className="sales-cal-year-label">{viewYear}</span>
                    <span className="sales-cal-wheel-chev">{pickerMode === 'wheels' ? '\u25B2' : '\u25BC'}</span>
                  </div>
                  <button
                    type="button"
                    className="sales-cal-nav"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode('days')
                      nextMonth()
                    }}
                    aria-label="Next month"
                  >
                    {'>'}
                  </button>
                </div>
                <div className="sales-cal-range-strip">
                  <button
                    type="button"
                    className={`sales-cal-range-pill ${picking === 'start' ? 'is-active' : ''} ${!customFrom ? 'waiting-start' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setPicking('start')
                      jumpToStart()
                    }}
                  >
                    <span className="sales-cal-range-label">START</span>
                    <span className="sales-cal-range-date">
                      {customFrom ? fmtPillDate(customFrom) : 'Pick start'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sales-cal-range-pill ${picking === 'end' ? 'is-active' : ''} ${customFrom && !customTo ? 'waiting-end' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setPicking('end')
                      jumpToEnd()
                    }}
                  >
                    <span className="sales-cal-range-label">END</span>
                    <span className="sales-cal-range-date">
                      {customTo ? fmtPillDate(customTo) : 'Pick end'}
                    </span>
                  </button>
                </div>
                {pickerMode === 'days' && (
                  <div className="sales-cal-weekdays">
                    {weekdayRow.map((w) => (
                      <div key={w}>{w}</div>
                    ))}
                  </div>
                )}
                <div className="cal-body">
                  {pickerMode === 'wheels' ? (
                    <div className="sales-cal-wheels">
                      <div className="cal-wheel-highlight" />
                      <div className="cal-wheel-col" ref={monthWheelRef}
                           onScroll={handleMonthWheelScroll}
                           
                           >
                        <div style={{ height: `calc(50% - 18px)` }} />
                        {monthNames.map((m, i) => (
                          <button
                            key={m}
                            type="button"
                            className={`sales-cal-wheel-item ${viewMonth === i ? 'is-selected' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setViewMonth(i)
                              scrollWheelToIndexSync(monthWheelRef, i)
                            }}
                          >
                            {m}
                          </button>
                        ))}
                        <div style={{ height: `calc(50% - 18px)` }} />
                      </div>
                      <div className="cal-wheel-col" ref={yearWheelRef}
                           onScroll={handleYearWheelScroll}
                           >
                        <div style={{ height: `calc(50% - 18px)` }} />
                        {[...Array(YEAR_MAX - YEAR_MIN + 1)].map((_, i) => {
                          const y = YEAR_MIN + i
                          return (
                            <button
                              key={y}
                              type="button"
                              className={`sales-cal-wheel-item ${viewYear === y ? 'is-selected' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setViewYear(y)
                                scrollWheelToIndexSync(yearWheelRef, i)
                              }}
                            >
                              {y}
                            </button>
                          )
                        })}
                        <div style={{ height: `calc(50% - 18px)` }} />
                      </div>
                    </div>
                  ) : (
                    <div className="sales-cal-grid">{days}</div>
                  )}
                </div>
                <div className="sales-cal-footer">
                  <button
                    type="button"
                    className="sales-cal-btn sales-cal-btn-clear"
                    onClick={(e) => {
                      e.stopPropagation()
                      clearRange()
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="sales-cal-btn sales-cal-btn-now"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleNow()
                    }}
                  >
                    Now
                  </button>
                  <button type="button" className="sales-cal-btn sales-cal-btn-done" onClick={doneRange}>
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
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
        <div className="sales-cal-wrap" ref={calRef}>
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
              {customFrom && customTo ? calendarRangeLabel : <span className="placeholder">Select dates</span>}
            </span>
          </button>
          {calOpen && (
            <>
              <div
                className="sales-cal-mobile-backdrop"
                onClick={() => setCalOpen(false)}
              />
              <div className="sales-cal-popover" role="dialog" aria-modal="true" aria-label="Pick date range">
                <div className="sales-cal-sheet-handle" />
                <div className="sales-cal-month-head">
                  <button
                    type="button"
                    className="sales-cal-nav"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode('days')
                      prevMonth()
                    }}
                    aria-label="Previous month"
                  >
                    {'<'}
                  </button>
                  <div
                    className="sales-cal-header-center"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode(pickerMode === 'wheels' ? 'days' : 'wheels')
                      scrollWheelToIndexSync(monthWheelRef, viewMonth)
                      scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setPickerMode(pickerMode === 'wheels' ? 'days' : 'wheels')
                        scrollWheelToIndexSync(monthWheelRef, viewMonth)
                        scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
                      }
                    }}
                  >
                    <span className="sales-cal-month-label">{viewMonthLabel}</span>
                    <span className="sales-cal-year-label">{viewYear}</span>
                    <span className="sales-cal-wheel-chev">{pickerMode === 'wheels' ? '\u25B2' : '\u25BC'}</span>
                  </div>
                  <button
                    type="button"
                    className="sales-cal-nav"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPickerMode('days')
                      nextMonth()
                    }}
                    aria-label="Next month"
                  >
                    {'>'}
                  </button>
                </div>
                <div className="sales-cal-range-strip">
                  <button
                    type="button"
                    className={`sales-cal-range-pill ${picking === 'start' ? 'is-active' : ''} ${!customFrom ? 'waiting-start' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setPicking('start')
                      jumpToStart()
                    }}
                  >
                    <span className="sales-cal-range-label">START</span>
                    <span className="sales-cal-range-date">
                      {customFrom ? fmtPillDate(customFrom) : 'Pick start'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sales-cal-range-pill ${picking === 'end' ? 'is-active' : ''} ${customFrom && !customTo ? 'waiting-end' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setPicking('end')
                      jumpToEnd()
                    }}
                  >
                    <span className="sales-cal-range-label">END</span>
                    <span className="sales-cal-range-date">
                      {customTo ? fmtPillDate(customTo) : 'Pick end'}
                    </span>
                  </button>
                </div>
                {pickerMode === 'days' && (
                  <div className="sales-cal-weekdays">
                    {weekdayRow.map((w) => (
                      <div key={w}>{w}</div>
                    ))}
                  </div>
                )}
                <div className="cal-body">
                  {pickerMode === 'wheels' ? (
                    <div className="sales-cal-wheels">
                      <div className="cal-wheel-highlight" />
                      <div className="cal-wheel-col" ref={monthWheelRef}
                           onScroll={handleMonthWheelScroll}
                           >
                        <div style={{ height: `calc(50% - 18px)` }} />
                        {monthNames.map((m, i) => (
                          <button
                            key={m}
                            type="button"
                            className={`sales-cal-wheel-item ${viewMonth === i ? 'is-selected' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setViewMonth(i)
                              scrollWheelToIndexSync(monthWheelRef, i)
                            }}
                          >
                            {m}
                          </button>
                        ))}
                        <div style={{ height: `calc(50% - 18px)` }} />
                      </div>
                      <div className="cal-wheel-col" ref={yearWheelRef}
                           onScroll={handleYearWheelScroll}
                           >
                        <div style={{ height: `calc(50% - 18px)` }} />
                        {[...Array(YEAR_MAX - YEAR_MIN + 1)].map((_, i) => {
                          const y = YEAR_MIN + i
                          return (
                            <button
                              key={y}
                              type="button"
                              className={`sales-cal-wheel-item ${viewYear === y ? 'is-selected' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setViewYear(y)
                                scrollWheelToIndexSync(yearWheelRef, i)
                              }}
                            >
                              {y}
                            </button>
                          )
                        })}
                        <div style={{ height: `calc(50% - 18px)` }} />
                      </div>
                    </div>
                  ) : (
                    <div className="sales-cal-grid">{days}</div>
                  )}
                </div>
                <div className="sales-cal-footer">
                  <button
                    type="button"
                    className="sales-cal-btn sales-cal-btn-clear"
                    onClick={(e) => {
                      e.stopPropagation()
                      clearRange()
                    }}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    className="sales-cal-btn sales-cal-btn-now"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleNow()
                    }}
                  >
                    Now
                  </button>
                  <button type="button" className="sales-cal-btn sales-cal-btn-done" onClick={doneRange}>
                    Done
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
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
