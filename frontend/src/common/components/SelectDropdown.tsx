import { useState, useRef, useEffect, useCallback } from 'react'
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
}

export function SelectDropdown({
  id,
  value,
  options,
  onChange,
  className = '',
  disabled = false,
  'aria-label': ariaLabel,
}: SelectDropdownProps) {
  const [open, setOpen] = useState(false)
  const [highlightIdx, setHighlightIdx] = useState(-1)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const selectedIdx = options.findIndex((o) => o.value === value)

  const close = useCallback(() => {
    setOpen(false)
    setHighlightIdx(-1)
  }, [])

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        close()
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close()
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
        close()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, options, value, onChange, close, highlightIdx])

  const handleTriggerClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (disabled) return
    setOpen((prev) => {
      const next = !prev
      if (next) setHighlightIdx(selectedIdx)
      return next
    })
  }

  const handleOptionClick = (opt: { label: string; value: string }) => {
    if (opt.value !== value) {
      onChange(opt.value)
    }
    close()
  }

  const currentLabel = options.find((o) => o.value === value)?.label || value

  return (
    <div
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

      {open && (
        <div
          ref={menuRef}
          className="select-dropdown-menu open"
          role="listbox"
          aria-label={ariaLabel}
          aria-hidden={false}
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
      )}
    </div>
  )
}
