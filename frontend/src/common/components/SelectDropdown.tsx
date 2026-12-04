import { createPortal } from 'react-dom'
import { useState, useRef, useLayoutEffect, useEffect, useCallback } from 'react'
import { Icon } from './Icon'
import './SelectDropdown.css'

interface SelectDropdownProps {
  id?: string
  value: string
  options: { label: string; value: string }[]
  onChange: (value: string) => void
  className?: string
  disabled?: boolean
  'aria-label'?: string
  portal?: boolean
  /** When true, an "__other__" option reveals a free-text input below the trigger. */
  otherMode?: boolean
  /** Controlled free-text value (used when otherMode and "__other__" is selected). */
  otherValue?: string
  /** Callback when the free-text value changes. */
  onOtherChange?: (value: string) => void
  /** Placeholder for the free-text input. */
  otherPlaceholder?: string
}

export function SelectDropdown({
  id,
  value,
  options,
  onChange,
  className = '',
  disabled = false,
  'aria-label': ariaLabel,
  portal = false,
  otherMode = false,
  otherValue = '',
  onOtherChange,
  otherPlaceholder,
}: SelectDropdownProps) {
  const [open, setOpen] = useState(false)
  const [highlightIdx, setHighlightIdx] = useState(-1)
  const [otherOpen, setOtherOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [menuPos, setMenuPos] = useState<{
    left: number
    width: number
    top: string
    bottom: string
    maxHeight: number
  } | null>(null)
  const selectedIdx = options.findIndex((o) => o.value === value)
  const isOther = value === '__other__'

  const closeMenu = useCallback(() => {
    setOpen(false)
    setHighlightIdx(-1)
    setMenuPos(null)
  }, [])

  const closeAll = useCallback(() => {
    closeMenu()
    setOtherOpen(false)
  }, [])

  // Position the portaled menu from the trigger's bounding rect, flipping up
  // when there isn't enough viewport space below.
  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const flipUp = spaceBelow < 220 && rect.top > spaceBelow
    setMenuPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
      width: rect.width,
      top: flipUp ? 'auto' : `${rect.bottom + 6}px`,
      bottom: flipUp ? `${window.innerHeight - rect.top + 6}px` : 'auto',
      maxHeight: 260,
    })
  }, [])

  // Close on outside click, Escape, resize, or scroll (outside the menu).
  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        !wrapRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        closeAll()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAll()
      } else if (e.key === 'ArrowDown' && open) {
        e.preventDefault()
        setHighlightIdx((prev) => (prev >= options.length - 1 ? 0 : prev + 1))
      } else if (e.key === 'ArrowUp' && open) {
        e.preventDefault()
        setHighlightIdx((prev) => (prev <= 0 ? options.length - 1 : prev - 1))
      } else if (e.key === 'Enter' && open && highlightIdx >= 0) {
        e.preventDefault()
        const opt = options[highlightIdx]
        if (opt && opt.value !== value) {
          onChange(opt.value)
        }
        closeAll()
      }
    }
    const handleResize = () => {
      if (portal) {
        positionMenu()
      } else {
        closeAll()
      }
    }
    const handleScroll = (e: Event) => {
      if (portal) {
        if (menuRef.current && menuRef.current.contains(e.target as Node)) {
          return
        }
        closeAll()
      } else {
        closeAll()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [open, options, value, onChange, closeMenu, closeAll, highlightIdx, portal, positionMenu])

  // Position portaled menu synchronously before first paint (no (0,0) flash).
  useLayoutEffect(() => {
    if (!open || !portal) return
    positionMenu()
    return () => {
      setMenuPos(null)
    }
  }, [open, portal, positionMenu])

  const handleTriggerClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (disabled) return
    if (isOther && otherMode) {
      setOtherOpen((prev) => !prev)
      return
    }
    if (portal) positionMenu()
    setOpen((prev) => {
      const next = !prev
      if (next) setHighlightIdx(selectedIdx)
      return next
    })
  }

  const handleOptionClick = (opt: { label: string; value: string }) => {
    if (opt.value !== value) {
      onChange(opt.value)
      if (otherMode && opt.value === '__other__') {
        closeMenu()
        setOtherOpen(true)
        return
      }
    }
    closeAll()
  }

  const currentLabel = isOther
    ? otherValue
    : options.find((o) => o.value === value)?.label || value

  const menu = (
    <div
      ref={menuRef}
      className={`select-dropdown-menu ${portal ? 'select-dropdown-menu--portal' : ''} ${open ? 'open' : ''}`.trim()}
      role="listbox"
      aria-label={ariaLabel}
      aria-hidden={false}
      style={
        portal
          ? menuPos
            ? {
                position: 'fixed',
                zIndex: 1200,
                right: 'auto',
                left: menuPos.left,
                width: menuPos.width,
                minWidth: 0,
                maxWidth: menuPos.width,
                boxSizing: 'border-box',
                top: menuPos.top,
                bottom: menuPos.bottom,
                maxHeight: menuPos.maxHeight,
                overflowY: 'auto',
                visibility: 'visible',
              }
            : {
                position: 'fixed',
                zIndex: 1200,
                right: 'auto',
                left: -9999,
                top: -9999,
                visibility: 'hidden',
                pointerEvents: 'none',
              }
          : undefined
      }
    >
      {options.map((opt, idx) => (
        <button
          key={opt.value}
          type="button"
          role="option"
          aria-selected={selectedIdx === idx}
          className={`select-dropdown-opt ${
            idx === highlightIdx ? 'highlight' : ''
          }${selectedIdx === idx ? ' on' : ''}`.trim()}
          onClick={() => handleOptionClick(opt)}
        >
          <span>{opt.label}</span>
          {selectedIdx === idx && (
            <Icon name="check" size="sm" className="select-dropdown-check" />
          )}
        </button>
      ))}
    </div>
  )

  return (
    <div
      ref={wrapRef}
      className={`select-dropdown-wrap ${className}`}
      style={{ position: 'relative', minWidth: 0 }}
    >
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className={`select-dropdown-trigger ${open ? 'open' : ''}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={handleTriggerClick}
        disabled={disabled}
      >
        <span className="select-dropdown-value">{currentLabel}</span>
        <Icon
          name="chev"
          size="sm"
          className={`select-dropdown-chev ${open ? 'open' : ''}`.trim()}
        />
      </button>

      {open && (portal ? createPortal(menu, document.body) : menu)}
      {isOther && otherMode && otherOpen && (
        <div className="select-dropdown-other-wrap">
          <input
            className="input"
            value={otherValue}
            onChange={(e) => onOtherChange?.(e.target.value)}
            placeholder={otherPlaceholder || 'Type the reason…'}
            autoFocus
          />
        </div>
      )}
    </div>
  )
}
