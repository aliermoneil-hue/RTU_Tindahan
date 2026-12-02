import { createPortal } from 'react-dom'
import { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react'
import { Icon } from './Icon'
import './DatePicker.css'
import '@/features/marketplace/pages/admin/CalendarPopover.css'

interface DatePickerProps {
  id?: string
  value: string
  onChange: (value: string) => void
  showTime?: boolean
  placeholder?: string
  min?: string
  max?: string
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

const PILL_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/** Parse YYYY-MM-DD in local time (no UTC off-by-one). */
function parseDateStr(str: string): Date | null {
  if (!str) return null
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

/** Format as Dec 1, 2026 (or with time when showTime). */
function fmtPill(dateStr: string, showTime: boolean): string {
  const d = parseDateStr(dateStr)
  if (!d) return ''
  const month = PILL_MONTHS[d.getMonth()]
  const day = d.getDate()
  const year = d.getFullYear()
  if (showTime) {
    const hours = d.getHours()
    const minutes = d.getMinutes()
    const ampm = hours >= 12 ? 'PM' : 'AM'
    const h12 = hours % 12 || 12
    return `${month} ${day}, ${year} · ${h12}:${String(minutes).padStart(2, '0')} ${ampm}`
  }
  return `${month} ${day}, ${year}`
}

/** Convert 24-hour "00"–"23" to 12-hour display { display: "12"–"11", ampm: "AM"|"PM" }. */
function hour24To12(hour24: string): { display: string; ampm: 'AM' | 'PM' } {
  const h = parseInt(hour24, 10) || 0
  if (h === 0) return { display: '12', ampm: 'AM' }
  if (h < 12) return { display: String(h), ampm: 'AM' }
  if (h === 12) return { display: '12', ampm: 'PM' }
  return { display: String(h - 12), ampm: 'PM' }
}

/** Convert 12-hour display + ampm back to 2-digit 24-hour "00"–"23". */
function hour12To24(displayHour: string, ampmVal: 'AM' | 'PM'): string {
  const h = parseInt(displayHour, 10) || 12
  if (ampmVal === 'AM') {
    return h === 12 ? '00' : String(h).padStart(2, '0')
  }
  return h === 12 ? '12' : String(h + 12).padStart(2, '0')
}

/** Check if a calendar day (y,m,d) is within [min, max] bounds. */
function dayInBounds(y: number, m: number, d: number, min?: string, max?: string): boolean {
  const day = new Date(y, m, d, 12, 0, 0, 0)
  if (min) {
    const minD = parseDateStr(min)
    if (minD && day < minD) return false
  }
  if (max) {
    const maxD = parseDateStr(max)
    if (maxD && day > maxD) return false
  }
  return true
}

export function DatePicker({
  id,
  value,
  onChange,
  showTime = false,
  placeholder,
  min,
  max,
  disabled = false,
  className = '',
  'aria-label': ariaLabel,
}: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(() => {
    const d = value ? parseDateStr(value) : null
    return d ? d.getFullYear() : new Date().getFullYear()
  })
  const [viewMonth, setViewMonth] = useState(() => {
    const d = value ? parseDateStr(value) : null
    return d ? d.getMonth() : new Date().getMonth()
  })
  const [isMobile, setIsMobile] = useState(false)
  const [timeHour, setTimeHour] = useState<string>('12')
  const [timeMinute, setTimeMinute] = useState<string>('00')
  const [ampm, setAmPm] = useState<'AM' | 'PM'>('AM')
  const [hourMenuOpen, setHourMenuOpen] = useState(false)
  const [minuteMenuOpen, setMinuteMenuOpen] = useState(false)
  const [hourMenuPos, setHourMenuPos] = useState<{ top: number; left: number } | null>(null)
  const [minuteMenuPos, setMinuteMenuPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const hourMenuRef = useRef<HTMLButtonElement>(null)
  const minuteMenuRef = useRef<HTMLButtonElement>(null)
  const hourMenuElRef = useRef<HTMLDivElement>(null)
  const minuteMenuElRef = useRef<HTMLDivElement>(null)

  const [pickerMode, setPickerMode] = useState<'days' | 'wheels'>('days')
  const monthWheelRef = useRef<HTMLDivElement>(null)
  const yearWheelRef = useRef<HTMLDivElement>(null)
  const isSyncingRef = useRef(false)

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const YEAR_MIN = 1900
  const YEAR_MAX = 2150

  // Detect mobile viewport
  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth <= 768)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  // Lock body + page scroll while mobile sheet is open
  useEffect(() => {
    if (!open || !isMobile) return

    const scrollY = window.scrollY
    const html = document.documentElement
    const body = document.body

    const prevHtmlOverflow = html.style.overflow
    const prevBodyOverflow = body.style.overflow
    const prevBodyPosition = body.style.position
    const prevBodyTop = body.style.top
    const prevBodyLeft = body.style.left
    const prevBodyRight = body.style.right
    const prevBodyWidth = body.style.width

    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'

    const inner = document.querySelector('main, .app-shell, .page-content') as HTMLElement | null
    const prevInnerOverflow = inner?.style.overflow
    if (inner) inner.style.overflow = 'hidden'

    return () => {
      html.style.overflow = prevHtmlOverflow
      body.style.overflow = prevBodyOverflow
      body.style.position = prevBodyPosition
      body.style.top = prevBodyTop
      body.style.left = prevBodyLeft
      body.style.right = prevBodyRight
      body.style.width = prevBodyWidth
      if (inner) inner.style.overflow = prevInnerOverflow ?? ''
      window.scrollTo(0, scrollY)
    }
  }, [open, isMobile])

  // Dynamic positioning (desktop)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)

  const computePosition = useCallback(() => {
    if (isMobile) return
    const trigger = triggerRef.current
    const popover = popoverRef.current
    if (!trigger || !popover) {
      setPosition(null)
      return
    }

    const triggerRect = trigger.getBoundingClientRect()
    const popRect = popover.getBoundingClientRect()
    const popW = popRect.width || 316
    const popH = popRect.height || (showTime ? 460 : 420)

    const headerEl = document.querySelector('header, .topbar')
    const topSafe = (headerEl?.getBoundingClientRect().bottom ?? 64) + 8
    const bottomSafe = window.innerHeight - 12

    const spaceBelow = bottomSafe - triggerRect.bottom - 8
    const spaceAbove = triggerRect.top - topSafe - 8

    let top: number
    if (spaceBelow >= popH || spaceBelow >= spaceAbove) {
      top = triggerRect.bottom + 8
    } else {
      top = triggerRect.top - popH - 8
    }

    const minTop = topSafe
    const maxTop = Math.max(topSafe, bottomSafe - popH)
    top = Math.max(minTop, Math.min(top, maxTop))

    let left = triggerRect.right - popW
    left = Math.max(12, Math.min(left, window.innerWidth - popW - 12))

    setPosition({ top, left })
  }, [isMobile])

  useLayoutEffect(() => {
    if (!open || isMobile) return
    computePosition()
    return () => {
      setPosition(null)
    }
  }, [open, computePosition, isMobile])

  const handleResizeScroll = useCallback(() => {
    if (open && !isMobile) computePosition()
  }, [open, computePosition, isMobile])

  useEffect(() => {
    if (!open || isMobile) return
    window.addEventListener('resize', handleResizeScroll)
    window.addEventListener('scroll', handleResizeScroll)
    return () => {
      window.removeEventListener('resize', handleResizeScroll)
      window.removeEventListener('scroll', handleResizeScroll)
    }
  }, [open, handleResizeScroll, isMobile])

  // Outside click / Escape - stopPropagation so parent popovers/modals stay open
  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        !wrapRef.current?.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        !hourMenuElRef.current?.contains(target) &&
        !minuteMenuElRef.current?.contains(target)
      ) {
        setOpen(false)
        setHourMenuOpen(false)
        setMinuteMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        setHourMenuOpen(false)
        setMinuteMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  // Wheel sync
  const scrollWheelToIndexSync = (
    ref: React.RefObject<HTMLDivElement | null>,
    index: number,
    itemHeight = 36,
  ) => {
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

  useEffect(() => {
    if (pickerMode !== 'wheels') return
    scrollWheelToIndexSync(monthWheelRef, viewMonth)
    scrollWheelToIndexSync(yearWheelRef, viewYear - YEAR_MIN)
  }, [pickerMode, viewYear, viewMonth])

  // Auto-scroll hour menu to center selected option when opened
  useLayoutEffect(() => {
    if (!hourMenuOpen || !hourMenuElRef.current) return
    const el = hourMenuElRef.current
    const selected = el.querySelector('.sales-cal-time-menu-item.is-active')
    if (selected) {
      const itemHeight = 34
      const index = Array.from(el.children).indexOf(selected as Element)
      el.scrollTop = index * itemHeight - el.clientHeight / 2 + itemHeight / 2
    }
  }, [hourMenuOpen])

  // Auto-scroll minute menu to center selected option when opened
  useLayoutEffect(() => {
    if (!minuteMenuOpen || !minuteMenuElRef.current) return
    const el = minuteMenuElRef.current
    const selected = el.querySelector('.sales-cal-time-menu-item.is-active')
    if (selected) {
      const itemHeight = 34
      const index = Array.from(el.children).indexOf(selected as Element)
      el.scrollTop = index * itemHeight - el.clientHeight / 2 + itemHeight / 2
    }
  }, [minuteMenuOpen])

  // Time parsing from value when showTime - convert 24-hour to 12-hour display
  useEffect(() => {
    if (showTime && value) {
      const tMatch = value.match(/T(\d{2}):(\d{2})/)
      if (tMatch) {
        const { display, ampm: a } = hour24To12(tMatch[1])
        setTimeHour(display)
        setAmPm(a)
        setTimeMinute(tMatch[2])
      } else {
        setTimeHour('12')
        setTimeMinute('00')
        setAmPm('AM')
      }
    } else if (!showTime) {
      setTimeHour('12')
      setTimeMinute('00')
      setAmPm('AM')
    }
  }, [value, showTime])

  const handleDayClick = (d: number, e: React.MouseEvent) => {
    e.stopPropagation()
    const clicked = new Date(viewYear, viewMonth, d, 12, 0, 0, 0)
    const dateStr = `${clicked.getFullYear()}-${String(clicked.getMonth() + 1).padStart(2, '0')}-${String(clicked.getDate()).padStart(2, '0')}`

    if (showTime) {
      // Build full datetime string - convert 12-hour display back to 24-hour
      const hour24 = hour12To24(timeHour || '12', ampm)
      const minute = timeMinute || '00'
      onChange(`${dateStr}T${hour24}:${minute}`)
    } else {
      onChange(dateStr)
    }
    setOpen(false)
  }

  const isDaySelected = (d: number) => {
    const dStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    if (!showTime) return dStr === value.split('T')[0]
    return dStr === value.split('T')[0]
  }

  const isToday = (d: number) => {
    const dayStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const tStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    return dayStr === tStr
  }

  const isDayDisabled = (d: number) => {
    return !dayInBounds(viewYear, viewMonth, d, min, max)
  }

  const clearDate = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange('')
    setOpen(false)
  }

  const handleNow = () => {
    const t = new Date()
    setViewYear(t.getFullYear())
    setViewMonth(t.getMonth())
    setPickerMode('days')
    if (showTime) {
      const { display, ampm: a } = hour24To12(String(t.getHours()).padStart(2, '0'))
      setTimeHour(display)
      setAmPm(a)
      setTimeMinute(String(t.getMinutes()).padStart(2, '0'))
    }
  }

  const doneDate = () => {
    if (pickerMode === 'wheels') {
      setPickerMode('days')
    } else {
      setOpen(false)
    }
  }

  const viewMonthLabel = PILL_MONTHS[viewMonth]
  const weekdayRow = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

  const calDate = new Date(viewYear, viewMonth, 1)
  const firstDay = calDate.getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()

  const days: React.ReactElement[] = []
  for (let i = 0; i < firstDay; i++) {
    days.push(<div key={'e' + i} className="sales-cal-day empty" />)
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const selected = isDaySelected(d)
    const todayFlag = isToday(d)
    const disabledDay = isDayDisabled(d)
    days.push(
      <button
        key={d}
        type="button"
        className={`sales-cal-day ${selected ? 'is-selected' : ''} ${todayFlag ? 'is-today' : ''} ${disabledDay ? 'is-disabled' : ''}`.trim()}
        onClick={disabledDay ? (e) => e.stopPropagation() : (e) => handleDayClick(d, e)}
      >
        {d}
      </button>,
    )
  }

  const popoverStyle: React.CSSProperties = isMobile
    ? {}
    : position
      ? { position: 'fixed', zIndex: 1300, top: position.top, left: position.left, visibility: 'visible' }
      : { position: 'fixed', zIndex: 1300, top: -9999, left: -9999, visibility: 'hidden', pointerEvents: 'none' }

  const formattedPlaceholder = placeholder || (showTime ? 'Select date & time' : 'Select date')

  return (
    <>
      {/* Trigger button - ALWAYS rendered, whether the popover is open or closed. */}
      <div ref={wrapRef} className={`date-picker-wrap sales-cal-wrap ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          className="sales-cal-trigger"
          aria-haspopup="grid"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation()
            if (disabled) return
            setOpen((prev) => !prev)
          }}
        >
          <Icon name="cal" size="sm" className="sales-cal-icon" />
          <span className={`sales-cal-text ${value ? '' : 'placeholder'}`}>
            {value ? fmtPill(value, showTime) : formattedPlaceholder}
          </span>
        </button>
      </div>

      {/* Portaled calendar popup - gated on `open` only, never the trigger button. */}
      {open && (
        createPortal(
          <>
            {isMobile && (
              <div
                className="date-range-backdrop"
                onPointerDown={() => setOpen(false)}
                onClick={(e) => e.stopPropagation()}
              />
            )}
            <div
              ref={popoverRef}
              className="sales-cal-popover"
              style={popoverStyle}
              role="dialog"
              aria-modal="true"
              aria-label="Pick date"
              onMouseDown={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {isMobile && <div className="date-sheet-handle" />}
              <div className="sales-cal-month-head">
                <button
                  type="button"
                  className="sales-cal-nav"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPickerMode('days')
                    setViewMonth((m) => (m === 0 ? 11 : m - 1))
                    setViewYear((y) => (viewMonth === 0 ? y - 1 : y))
                  }}
                  aria-label="Previous month"
                >
                  <Icon name="triL" size="sm" />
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
                  <span className="sales-cal-wheel-chev">{pickerMode === 'wheels' ? '^' : 'v'}</span>
                </div>
                <button
                  type="button"
                  className="sales-cal-nav"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPickerMode('days')
                    setViewMonth((m) => (m === 11 ? 0 : m + 1))
                    setViewYear((y) => (viewMonth === 11 ? y + 1 : y))
                  }}
                  aria-label="Next month"
                >
                  <Icon name="triR" size="sm" />
                </button>
              </div>

              <div className="sales-cal-weekdays">
                {weekdayRow.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
              <div className="cal-body">
                {pickerMode === 'wheels' ? (
                  <div className="sales-cal-wheels">
                    <div className="cal-wheel-highlight" />
                    <div className="cal-wheel-col" ref={monthWheelRef} onScroll={handleMonthWheelScroll}>
                      <div style={{ height: `calc(50% - 18px)` }} />
                      {PILL_MONTHS.map((m, i) => (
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
                    <div className="cal-wheel-col" ref={yearWheelRef} onScroll={handleYearWheelScroll}>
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
              {showTime && (
                <div className="sales-cal-time-row">
                  <span className="sales-cal-time-label">Time</span>
                  <div className="sales-cal-time-controls">
                    <div className="sales-cal-time-picker-wrap">
                      <button
                        ref={hourMenuRef}
                        type="button"
                        className="sales-cal-time-picker-btn"
                        aria-label="Hour"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (disabled) return
                          const btn = hourMenuRef.current
                          if (!btn) return
                          const rect = btn.getBoundingClientRect()
                          setHourMenuPos({ top: rect.bottom + 6, left: rect.left })
                          setHourMenuOpen(true)
                          setMinuteMenuOpen(false)
                        }}
                        disabled={disabled}
                      >
                        {timeHour || '12'}
                      </button>
                      {hourMenuOpen && hourMenuPos && (
                        createPortal(
                          <div
                            ref={hourMenuElRef}
                            className="sales-cal-time-menu"
                            style={{
                              position: 'fixed',
                              zIndex: 1400,
                              top: hourMenuPos.top,
                              left: hourMenuPos.left,
                              width: '68px',
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                              <button
                                key={h}
                                type="button"
                                className={`sales-cal-time-menu-item ${
                                  String(h) === timeHour ? 'is-active' : ''
                                }`}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setTimeHour(String(h))
                                  setHourMenuOpen(false)
                                }}
                              >
                                {h}
                              </button>
                            ))}
                          </div>,
                          document.body,
                        )
                      )}
                    </div>
                    <span className="sales-cal-time-colon">:</span>
                    <div className="sales-cal-time-picker-wrap">
                      <button
                        ref={minuteMenuRef}
                        type="button"
                        className="sales-cal-time-picker-btn"
                        aria-label="Minute"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (disabled) return
                          const btn = minuteMenuRef.current
                          if (!btn) return
                          const rect = btn.getBoundingClientRect()
                          setMinuteMenuPos({ top: rect.bottom + 6, left: rect.left })
                          setMinuteMenuOpen(true)
                          setHourMenuOpen(false)
                        }}
                        disabled={disabled}
                      >
                        {timeMinute || '00'}
                      </button>
                      {minuteMenuOpen && minuteMenuPos && (
                        createPortal(
                          <div
                            ref={minuteMenuElRef}
                            className="sales-cal-time-menu"
                            style={{
                              position: 'fixed',
                              zIndex: 1400,
                              top: minuteMenuPos.top,
                              left: minuteMenuPos.left,
                              width: '68px',
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                          >
                            {[...Array(60)].map((_, m) => {
                              const mm = String(m).padStart(2, '0')
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  className={`sales-cal-time-menu-item ${
                                    mm === timeMinute ? 'is-active' : ''
                                  }`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setTimeMinute(mm)
                                    setMinuteMenuOpen(false)
                                  }}
                                >
                                  {mm}
                                </button>
                              )
                            })}
                          </div>,
                          document.body,
                        )
                      )}
                    </div>
                    <div className="sales-cal-ampm-toggle">
                      <button
                        type="button"
                        className={`sales-cal-ampm-btn ${ampm === 'AM' ? 'is-active' : ''}`}
                        aria-label="AM"
                        onClick={(e) => {
                          e.stopPropagation()
                          setAmPm('AM')
                          setHourMenuOpen(false)
                          setMinuteMenuOpen(false)
                        }}
                        disabled={disabled}
                      >
                        AM
                      </button>
                      <button
                        type="button"
                        className={`sales-cal-ampm-btn ${ampm === 'PM' ? 'is-active' : ''}`}
                        aria-label="PM"
                        onClick={(e) => {
                          e.stopPropagation()
                          setAmPm('PM')
                          setHourMenuOpen(false)
                          setMinuteMenuOpen(false)
                        }}
                        disabled={disabled}
                      >
                        PM
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div className="sales-cal-footer">
                <button
                  type="button"
                  className="sales-cal-btn sales-cal-btn-clear"
                  onClick={clearDate}
                  disabled={disabled}
                >
                  Clear
                </button>
                <button type="button" className="sales-cal-btn sales-cal-btn-now" onClick={handleNow}>
                  {showTime ? 'Now' : 'Today'}
                </button>
                <button type="button" className="sales-cal-btn sales-cal-btn-done" onClick={doneDate}>
                  Done
                </button>
              </div>
            </div>
          </>,
          document.body,
        )
      )}
    </>
  )
}
