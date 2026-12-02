import { createPortal } from 'react-dom'
import { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react'
import { Icon } from '@/common/components/Icon'

interface CalendarPopoverProps {
  isOpen: boolean
  onClose: () => void
  customFrom: string
  customTo: string
  onRangeChange: (from: string, to: string) => void
  triggerRef: React.RefObject<HTMLDivElement | null>
}

const PILL_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

function fmtPillDate(dateStr: string): string {
  const d = new Date(dateStr)
  return `${PILL_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
}

export function CalendarPopover({
  isOpen,
  onClose,
  customFrom,
  customTo,
  onRangeChange,
  triggerRef,
}: CalendarPopoverProps) {
  const [picking, setPicking] = useState<'start' | 'end'>('start')
  const [pickerMode, setPickerMode] = useState<'days' | 'wheels'>('days')
  const [viewYear, setViewYear] = useState(new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(new Date().getMonth())
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const [isMobile, setIsMobile] = useState(false)
  const isSyncingRef = useRef(false)
  const monthWheelRef = useRef<HTMLDivElement>(null)

  // Detect mobile viewport
  useEffect(() => {
    const update = () => setIsMobile(window.innerWidth <= 768)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  // Lock body + page scroll while mobile sheet is open
  useEffect(() => {
    if (!isOpen || !isMobile) return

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

    // Lock any inner scrollable container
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
  }, [isOpen, isMobile])
  const yearWheelRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const DEFAULT_POP_W = 316
  const DEFAULT_POP_H = 420

  /* ---------- dynamic positioning ---------- */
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
    const popW = popRect.width || DEFAULT_POP_W
    const popH = popRect.height || DEFAULT_POP_H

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

    // Clamp vertical within safe zone
    const minTop = topSafe
    const maxTop = Math.max(topSafe, bottomSafe - popH)
    top = Math.max(minTop, Math.min(top, maxTop))

    // Horizontal: right-aligned to trigger by default, clamped to screen edges
    let left = triggerRect.right - popW
    left = Math.max(12, Math.min(left, window.innerWidth - popW - 12))

    setPosition({ top, left })
  }, [triggerRef])

  // Recompute on open, resize, and scroll (desktop only)
  useLayoutEffect(() => {
    if (!isOpen || isMobile) return
    computePosition()
    return () => {
      setPosition(null)
    }
  }, [isOpen, computePosition, isMobile])

  const handleResizeScroll = useCallback(() => {
    if (isOpen && !isMobile) computePosition()
  }, [isOpen, computePosition, isMobile])

  useEffect(() => {
    if (!isOpen || isMobile) return
    window.addEventListener('resize', handleResizeScroll)
    window.addEventListener('scroll', handleResizeScroll)
    return () => {
      window.removeEventListener('resize', handleResizeScroll)
      window.removeEventListener('scroll', handleResizeScroll)
    }
  }, [isOpen, handleResizeScroll, isMobile])

  /* ---------- outside click / Escape ---------- */
  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        onClose()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose, triggerRef, popoverRef])

  /* ---------- calendar date logic ---------- */
  const today = new Date()
  today.setHours(0, 0, 0, 0)

  const parseDay = (y: number, m: number, d: number) =>
    new Date(y, m, d, 12, 0, 0, 0)

  const monthNames = PILL_MONTHS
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

  const handleNow = () => {
    const t = new Date()
    setViewYear(t.getFullYear())
    setViewMonth(t.getMonth())
    setPickerMode('days')
    scrollWheelToIndexSync(monthWheelRef, t.getMonth())
    scrollWheelToIndexSync(yearWheelRef, t.getFullYear() - YEAR_MIN)
  }

  const daySelected = (d: number) => {
    const clicked = parseDay(viewYear, viewMonth, d)
    const clickedDay = new Date(clicked.getFullYear(), clicked.getMonth(), clicked.getDate())
    const clickedStr = `${clicked.getFullYear()}-${String(clicked.getMonth() + 1).padStart(2, '0')}-${String(clicked.getDate()).padStart(2, '0')}`

    if (picking === 'start') {
      onRangeChange(clickedStr, '')
      if (customTo) {
        const endDay = new Date(customTo)
        endDay.setHours(0, 0, 0, 0)
        if (clickedDay < endDay) {
          onRangeChange(clickedStr, '')
        }
      }
      setPicking('end')
    } else {
      if (!customFrom) {
        onRangeChange(clickedStr, '')
      } else {
        const fromDay = new Date(customFrom)
        fromDay.setHours(0, 0, 0, 0)
        if (clickedDay < fromDay) {
          onRangeChange(
            clickedStr,
            `${fromDay.getFullYear()}-${String(fromDay.getMonth() + 1).padStart(2, '0')}-${String(fromDay.getDate()).padStart(2, '0')}`,
          )
        } else {
          onRangeChange(customFrom, clickedStr)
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
    onRangeChange('', '')
  }

  const doneRange = () => {
    if (pickerMode === 'wheels') {
      setPickerMode('days')
    } else {
      onClose()
    }
  }

  const viewMonthLabel = monthNames[viewMonth]
  const weekdayRow = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

  const calDate = new Date(viewYear, viewMonth, 1)
  const firstDay = calDate.getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()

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

  if (!isOpen) return null

  const popoverStyle: React.CSSProperties = isMobile
    ? {}
    : position
      ? { position: 'fixed', zIndex: 1100, top: position.top, left: position.left, visibility: 'visible' }
      : { position: 'fixed', zIndex: 1100, top: -9999, left: -9999, visibility: 'hidden', pointerEvents: 'none' }

  return createPortal(
    <>
      {isMobile && (
        <div
          className="date-range-backdrop"
          onPointerDown={onClose}
          onClick={(e) => e.stopPropagation()}
        />
      )}
      <div
        ref={popoverRef}
        className="sales-cal-popover"
        style={popoverStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Pick date range"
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
      <div className="sales-cal-range-strip">
        <button
          type="button"
          className={`sales-cal-range-pill ${picking === 'start' ? 'is-active' : ''} ${!customFrom ? 'waiting-start' : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            jumpToStart()
            setPicking('start')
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
            jumpToEnd()
            setPicking('end')
          }}
        >
          <span className="sales-cal-range-label">END</span>
          <span className="sales-cal-range-date">
            {customTo ? fmtPillDate(customTo) : 'Pick end'}
          </span>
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
        <button type="button" className="sales-cal-btn sales-cal-btn-now" onClick={handleNow}>
          Now
        </button>
        <button type="button" className="sales-cal-btn sales-cal-btn-done" onClick={doneRange}>
          Done
        </button>
      </div>
      </div>
    </>,
    document.body,
  )
}
