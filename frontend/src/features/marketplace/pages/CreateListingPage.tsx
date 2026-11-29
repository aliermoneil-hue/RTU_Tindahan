import { useState, useEffect, useRef } from 'react'
import { ScreeningNotice } from '@/common/components/ScreeningNotice'
import { createPortal } from 'react-dom'
import { Icon } from '@/common/components/Icon'
import { navigate } from '@/common/router/router'
import type { IconName } from '@/common/components/icons'
import {
  CATEGORIES,
  CAT_META,
  CONDITIONS,
  DAYS,
  PLACES,
  SUBCATS,
  SVC_TYPES,
  SVC_UNITS,
  VAR_LIMITS,
  cleanDays,
  timeError,
  toMin,
  vSyncRows,
  winText,
} from '../constants'
import { useTindahan } from '../context/TindahanContext'
import { IMG_RULES } from '../imageStore'
import type { FulfillmentMethod } from '../types'
import { PhotoUploader } from '../components/PhotoUploader'
import { ProductCard } from '../components/ProductCard'
import './CreateListingPage.css'

const FULFILLMENT_OPTIONS: {
  id: FulfillmentMethod
  label: string
  desc: string
  icon: IconName
}[] = [
  {
    id: 'pickup',
    label: 'Pickup only',
    desc: 'Buyer meets you at your chosen campus pickup spot and time window.',
    icon: 'pin',
  },
  {
    id: 'delivery',
    label: 'Delivery only',
    desc: 'You deliver the item or service to the buyer’s agreed campus room or spot.',
    icon: 'bag',
  },
  {
    id: 'both',
    label: 'Both pickup and delivery',
    desc: 'Buyer can choose either campus pickup or campus delivery when ordering.',
    icon: 'check',
  },
]

// 30-minute time slots from 7:00 AM to 7:00 PM for the window picker
const TIME_SLOTS: { value: string; label: string }[] = (() => {
  const slots: { value: string; label: string }[] = []
  for (let h = 7; h <= 19; h++) {
    for (const m of [0, 30]) {
      if (h === 19 && m > 0) break
      const v = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
      const l12 = h % 12 || 12
      slots.push({ value: v, label: l12 + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM') })
    }
  }
  return slots
})()

// Reusable custom dropdown matching BrowsePage .browse-sort-trigger / .browse-sort-menu design
const SellSelect = ({
  value,
  options,
  onChange,
}: {
  value: string
  options: (string | { value: string; label: string })[]
  onChange: (val: string) => void
}) => {
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const optLabel = (o: string | { value: string; label: string }) =>
    typeof o === 'string' ? o : o.label
  const optValue = (o: string | { value: string; label: string }) =>
    typeof o === 'string' ? o : o.value

  // Close on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  // Close on Escape
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [])

  return (
    <div className="sell-select-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`sell-select-trigger ${open ? 'open' : ''}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="sell-select-value">{optLabel(options.find((o) => optValue(o) === value) || value)}</span>
        <Icon name="chev" size="sm" className={`sell-select-chev ${open ? 'open' : ''}`.trim()} />
      </button>
      <div
        ref={menuRef}
        className={`sell-select-menu ${open ? 'open' : ''}`.trim()}
        role="listbox"
      >
        {options.map((opt) => {
          const ov = optValue(opt)
          const ol = optLabel(opt)
          return (
            <button
              key={ov}
              type="button"
              role="option"
              aria-selected={ov === value}
              className={`sell-select-opt ${ov === value ? 'on' : ''}`.trim()}
              onClick={() => {
                onChange(ov)
                setOpen(false)
              }}
            >
              <span>{ol}</span>
              {ov === value && <Icon name="check" size="sm" className="sell-select-check" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function CreateListingPage() {
  const {
    currentAccount,
    isStaffUser,
    draft,
    setDraft,
    listStep,
    setListStep,
    draftErrs,
    setDraftErrs,
    cancelEditListing,
    saveListingDraftToAccount,
    validateCurrentListingForSubmit,
    submitListingStepOrPublish,
    openModal,
    toast,
  } = useTindahan()

  // Local input state for the per-attribute option chip inputs (+ Add)
  const [optInputs, setOptInputs] = useState<[string, string, string]>(['', '', ''])
  // Confirmation modal before final submission (Requirement #4)
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
  // Mobile slide-up Live Preview sheet
  const [previewOpen, setPreviewOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.matchMedia('(max-width: 960px)').matches,
  )

  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)')
    const handleChange = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [])

  // Lock body scroll while mobile preview sheet is open
  useEffect(() => {
    const handleKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewOpen(false)
    }
    const shouldLock = previewOpen && isMobile
    document.documentElement.classList.toggle('sell-preview-open', shouldLock)
    document.body.classList.toggle('sell-preview-open', shouldLock)
    const pageEl = document.querySelector('.page')
    if (shouldLock) {
      pageEl?.classList.add('sell-preview-open')
      window.addEventListener('keydown', handleKeydown)
    } else {
      pageEl?.classList.remove('sell-preview-open')
      window.removeEventListener('keydown', handleKeydown)
    }
    return () => {
      document.documentElement.classList.remove('sell-preview-open')
      document.body.classList.remove('sell-preview-open')
      document.querySelector('.page')?.classList.remove('sell-preview-open')
      window.removeEventListener('keydown', handleKeydown)
    }
  }, [previewOpen, isMobile])
  const presetPlaces = PLACES.filter((p) => p !== 'Others')
  const [othersPlaceMode, setOthersPlaceMode] = useState(
    () => Boolean(draft.place && !presetPlaces.includes(draft.place)),
  )

  // Track whether default selling windows have been applied to this draft.
  const appliedDefaultDaysRef = useRef(false)

  // Apply default selling windows from Profile when the form opens on a fresh draft.
  useEffect(() => {
    if (appliedDefaultDaysRef.current) return
    const untouched = !draft.editLid && !draft.title.trim() && !draft.desc.trim() && draft.images.length === 0
    if (untouched && currentAccount?.windows.length) {
      setDraft((prev) => ({ ...prev, days: cleanDays(currentAccount.windows) }))
    }
    appliedDefaultDaysRef.current = true
  }, [draft, currentAccount, setDraft])

  if (!currentAccount) return null

  const svc = draft.type === 'service'
  const editing = !!draft.editLid
  const m = svc ? SVC_TYPES[draft.svcType] || ['t-print', 'print'] : CAT_META[draft.cat] || ['t-study', 'book', 'Study']
  const subs = !svc && SUBCATS[draft.cat] ? SUBCATS[draft.cat] : []
  const syncedRows = draft.vOn ? vSyncRows(draft) : []
  const varStock = draft.vOn
    ? syncedRows.reduce((a, r) => a + (parseInt(r.qty, 10) || 0), 0)
    : Number(draft.qty) || 1
  const sMin = toMin(draft.tStart)
  const eMin = toMin(draft.tEnd)
  const timeErrNow = timeError(draft)
  const validWin = !timeErrNow && sMin !== null && eMin !== null ? winText(sMin, eMin) : draft.window
  const activeFulfillment: FulfillmentMethod =
    draft.fulfillment === 'pickup' || draft.fulfillment === 'delivery' || draft.fulfillment === 'both'
      ? draft.fulfillment
      : 'pickup'

  // Format draft.days for the "Shown to buyers as:" summary line
  const formatDays = (days: string[]): string => {
    const d = cleanDays(days)
    if (d.length === 0) return 'No days picked'
    if (d.length === 7) return 'Every day'
    if (d.join(',') === 'Mon,Tue,Wed,Thu,Fri') return 'Mon to Fri'
    if (d.join(',') === 'Sat,Sun') return 'Sat & Sun'
    // Consecutive ranges of 3+ days
    if (d.length >= 3) {
      const idxs = d.map((x) => DAYS.indexOf(x as (typeof DAYS)[number]))
      const isConsecutive = idxs.every((v, i) => i === 0 || v === idxs[i - 1] + 1)
      if (isConsecutive) return `${d[0]} to ${d[d.length - 1]}`
    }
    return d.join(', ')
  }

  const isWeekdays = () => cleanDays(draft.days).join(',') === 'Mon,Tue,Wed,Thu,Fri'
  const isWeekends = () => cleanDays(draft.days).join(',') === 'Sat,Sun'
  const isEveryday = () => cleanDays(draft.days).length === 7

  const setDaysPreset = (next: string[]) => {
    setDraft((prev) => ({ ...prev, days: cleanDays(next) }))
    setDraftErrs((prev) => ({ ...prev, days: '' }))
  }

  const toggleDay = (day: string) => {
    setDraft((prev) => {
      const has = prev.days.includes(day)
      const nextDays = cleanDays(
        has ? prev.days.filter((x) => x !== day) : [...prev.days, day],
      )
      return { ...prev, days: nextDays }
    })
    setDraftErrs((prev) => ({ ...prev, days: '' }))
  }

  const addVarOption = (idx: 0 | 1 | 2) => {
    const val = (optInputs[idx] || '').trim().slice(0, VAR_LIMITS.optName)
    if (!val) return
    const curOpts = draft.vAttrs[idx]?.opts || []
    if (curOpts.length >= VAR_LIMITS.opts) {
      toast(`Up to ${VAR_LIMITS.opts} options per attribute.`)
      return
    }
    if (curOpts.some((x) => x.toLowerCase() === val.toLowerCase())) {
      toast('That option is already in the list.')
      return
    }
    setDraft((prev) => {
      const nextAttrs = prev.vAttrs.map((a, i) =>
        i === idx ? { ...a, opts: [...a.opts, val] } : { ...a, opts: [...a.opts] },
      )
      const nextDraft = { ...prev, vAttrs: nextAttrs }
      nextDraft.vRows = vSyncRows(nextDraft)
      return nextDraft
    })
    setOptInputs((prev) => {
      const next: [string, string, string] = [...prev]
      next[idx] = ''
      return next
    })
    setDraftErrs((prev) => ({ ...prev, vars: '' }))
  }

  const removeVarOption = (idx: 0 | 1 | 2, optIdx: number) => {
    setDraft((prev) => {
      const nextAttrs = prev.vAttrs.map((a, i) =>
        i === idx
          ? { ...a, opts: a.opts.filter((_, j) => j !== optIdx) }
          : { ...a, opts: [...a.opts] },
      )
      const nextDraft = { ...prev, vAttrs: nextAttrs }
      nextDraft.vRows = vSyncRows(nextDraft)
      return nextDraft
    })
  }

  const previewProduct = {
    id: 'preview',
    name: draft.title || (svc ? 'Your service name' : 'Your listing title'),
    price: draft.price ? Number(draft.price) : 0,
    cat: isStaffUser ? 'Official' : (draft.cat || 'Study'),
    sub: draft.sub || '',
    tone: m[0],
    icon: m[1],
    tag: svc ? 'Service' : (draft.sub || m[2] || ''),
    seller: currentAccount?.name || 'Seller',
    owner: currentAccount?.email,
    left: varStock,
    unit: draft.unit,
    when: draft.window || '',
    avail: formatDays(draft.days),
    cond: draft.cond,
    desc: draft.desc || '',
    imgs: draft.images,
    svcType: draft.svcType,
    fulfillment: activeFulfillment,
    kind: svc ? 'service' : undefined,
  } as const

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    // On Step 1 or Step 2, advance normally
    if (listStep < 3) {
      submitListingStepOrPublish()
      return
    }
    // On Step 3, validate first; for new submissions, show the confirmation modal before final submission
    if (!validateCurrentListingForSubmit()) {
      return
    }
    if (!editing && !isStaffUser) {
      setShowSubmitConfirm(true)
      return
    }
    submitListingStepOrPublish()
  }

  const previewCard = (
    <ProductCard
      product={previewProduct}
      showFav={false}
      preview
    />
  )

  return (
    <>
      <div className="row between wrap">
        <div>
          <span className="eyebrow">
            {editing ? 'EDIT YOUR LISTING' : isStaffUser ? 'ADMIN | SELL AN ITEM' : 'SELL ON CAMPUS'}
          </span>
          <h1>
            {editing
              ? svc
                ? 'Edit service'
                : 'Edit listing'
              : isStaffUser
                ? svc
                  ? 'Admin | Offer a Service'
                  : 'Admin | Sell an Item'
                : svc
                  ? 'Offer a service'
                  : 'Sell an item'}
          </h1>
          <p className="muted small">
            {editing
              ? 'Update your details below. Saving on the last step updates your listing.'
              : isStaffUser
                ? 'As RTU staff, what you post goes live right away.'
                : 'Every student listing and service is checked by RTU staff before buyers can see it.'}
          </p>
        </div>
        {editing && (
          <button
            type="button"
            className="btn ghost sm"
            onClick={cancelEditListing}
          >
            Cancel editing
          </button>
        )}
      </div>

      {/* Type cards: Sell a product vs Offer a service */}
      <div className="lt-row" role="radiogroup" aria-label="What are you posting?">
        {(
          [
            [
              'product',
              'tag',
              'Sell a product',
              'Books, uniforms, calculators, food and other physical items.',
            ],
            [
              'service',
              'print',
              'Offer a service',
              'Printing, tutoring, ID photos, repairs, rentals and commission work.',
            ],
          ] as const
        ).map((t) => (
          <button
            key={t[0]}
            type="button"
            role="radio"
            aria-checked={draft.type === t[0]}
            className={`lt-card ${draft.type === t[0] ? 'on' : ''}`.trim()}
            disabled={editing}
            onClick={() => {
              if (editing) return
              setDraft((prev) => ({ ...prev, type: t[0] }))
              setDraftErrs({})
            }}
          >
            <span className="lt-ic">
              <Icon name={t[1] as IconName} />
            </span>
            <span>
              <span className="lt-label-mobile">
                {t[2] === 'Sell a product' ? 'Product' : 'Service'}
              </span>
              <span className="lt-label-desktop">{t[2]}</span>
              <span className="lt-card-desc small muted">{t[3]}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="lt-mobile-desc small muted">
        {draft.type === 'product'
          ? 'Books, uniforms, calculators, food and other physical items.'
          : 'Printing, tutoring, ID photos, repairs, rentals and commission work.'}
      </p>

      {/* Circular stepper */}
      <ol className="sell-bstep" aria-label="Listing progress">
        {(
          [
            svc ? 'Service details' : 'Item details',
            'Meetup & schedule',
            editing ? 'Review & save' : 'Review & submit',
          ] as const
        ).map((label, i) => {
          const isDone = listStep > i + 1
          const isCurrent = listStep === i + 1
          return (
            <li
              key={label}
              className={isDone ? 'done' : isCurrent ? 'cur' : 'todo'}
              onClick={() => isDone && setListStep((i + 1) as 1 | 2 | 3)}
            >
              <span className="dot">
                {isDone ? <Icon name="check" size="sm" /> : String(i + 1)}
              </span>
              <span className="lbl">{label}</span>
            </li>
          )
        })}
      </ol>

      <div className="create-two two">
        <form
          className="card stack"
          noValidate
          onSubmit={handleFormSubmit}
        >
          {listStep === 1 &&
            (svc ? (
              <>
                <div className="field">
                  <label htmlFor="lt">Service name</label>
                  <input
                    className="input"
                    id="lt"
                    value={draft.title}
                    maxLength={80}
                    placeholder="What service are you offering?"
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, title: e.target.value }))
                      setDraftErrs((prev) => ({ ...prev, title: '' }))
                    }}
                  />
                  {draftErrs.title && (
                    <span className="err" role="alert">
                      {draftErrs.title}
                    </span>
                  )}
                </div>

                <div className="grid2">
                  <div className="field">
                    <label htmlFor="lst">Type of service</label>
                    <SellSelect
                      value={draft.svcType}
                      options={Object.keys(SVC_TYPES)}
                      onChange={(val) => setDraft((prev) => ({ ...prev, svcType: val }))}
                    />
                    {draftErrs.svcType && (
                      <span className="err" role="alert">
                        {draftErrs.svcType}
                      </span>
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="lu">Charged</label>
                    <SellSelect
                      value={draft.unit}
                      options={SVC_UNITS}
                      onChange={(val) => setDraft((prev) => ({ ...prev, unit: val }))}
                    />
                    {draftErrs.unit && (
                      <span className="err" role="alert">
                        {draftErrs.unit}
                      </span>
                    )}
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="ld">What is included</label>
                  <textarea
                    className="input"
                    id="ld"
                    maxLength={400}
                    placeholder="Describe paper size, turnaround time, software or what the student should bring"
                    value={draft.desc}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, desc: e.target.value }))
                      setDraftErrs((prev) => ({ ...prev, desc: '' }))
                    }}
                  />
                  <div className="row between">
                    {draftErrs.desc ? (
                      <span className="err" role="alert">
                        {draftErrs.desc}
                      </span>
                    ) : (
                      <span />
                    )}
                    <span className="tiny muted tnum">{draft.desc.length}/400</span>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="lp">Rate (₱)</label>
                  <input
                    className="input tnum"
                    id="lp"
                    type="number"
                    min="0.01"
                    step="any"
                    inputMode="numeric"
                    value={draft.price}
                    placeholder="0"
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, price: e.target.value }))
                      setDraftErrs((prev) => ({ ...prev, price: '' }))
                    }}
                  />
                  {draftErrs.price && (
                    <span className="err" role="alert">
                      {draftErrs.price}
                    </span>
                  )}
                </div>

                <PhotoUploader
                  ids={draft.images}
                  max={IMG_RULES.listing}
                  label="Sample photos (optional, up to 10)"
                  errorMsg={draftErrs.photos}
                  onChange={(nextIds) => {
                    setDraft((prev) => ({ ...prev, images: nextIds }))
                    setDraftErrs((prev) => ({ ...prev, photos: '' }))
                  }}
                />
              </>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="lt">Listing title</label>
                  <input
                    className="input"
                    id="lt"
                    value={draft.title}
                    maxLength={80}
                    placeholder="Name of your item"
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, title: e.target.value }))
                      setDraftErrs((prev) => ({ ...prev, title: '' }))
                    }}
                  />
                  {draftErrs.title && (
                    <span className="err" role="alert">
                      {draftErrs.title}
                    </span>
                  )}
                </div>

                <div className="grid2">
                  <div className="field">
                    <label htmlFor="lc">Category</label>
                    <SellSelect
                      value={draft.cat}
                      options={[...CATEGORIES]}
                      onChange={(val) => {
                        setDraft((prev) => ({
                          ...prev,
                          cat: val,
                          sub: (SUBCATS[val] || []).includes(prev.sub) ? prev.sub : '',
                        }))
                        setDraftErrs((prev) => ({ ...prev, cat: '' }))
                      }}
                    />
                    {draftErrs.cat && (
                      <span className="err" role="alert">
                        {draftErrs.cat}
                      </span>
                    )}
                  </div>

                  <div className="field">
                    <label htmlFor="lco">Condition</label>
                    <SellSelect
                      value={draft.cond}
                      options={CONDITIONS}
                      onChange={(val) => setDraft((prev) => ({ ...prev, cond: val }))}
                    />
                    {draftErrs.cond && (
                      <span className="err" role="alert">
                        {draftErrs.cond}
                      </span>
                    )}
                  </div>
                </div>

                {subs.length > 0 && (
                  <div className="field">
                    <label htmlFor="lsub">Subcategory (optional)</label>
                    <SellSelect
                      value={draft.sub}
                      options={['None', ...subs]}
                      onChange={(val) => setDraft((prev) => ({ ...prev, sub: val === 'None' ? '' : val }))}
                    />
                  </div>
                )}

                <div className="field">
                  <label htmlFor="ld">Description</label>
                  <textarea
                    className="input"
                    id="ld"
                    maxLength={400}
                    placeholder="Condition, edition, size, what is included (at least 20 characters)..."
                    value={draft.desc}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, desc: e.target.value }))
                      setDraftErrs((prev) => ({ ...prev, desc: '' }))
                    }}
                  />
                  <div className="row between">
                    {draftErrs.desc ? (
                      <span className="err" role="alert">
                        {draftErrs.desc}
                      </span>
                    ) : (
                      <span />
                    )}
                    <span className="tiny muted tnum">{draft.desc.length}/400</span>
                  </div>
                </div>

                <div className="grid2">
                  <div className="field">
                    <label htmlFor="lp">Price (₱)</label>
                    <input
                      className="input tnum"
                      id="lp"
                      type="number"
                      min="0.01"
                      step="any"
                      inputMode="numeric"
                      value={draft.price}
                      placeholder="0"
                      onChange={(e) => {
                        setDraft((prev) => ({ ...prev, price: e.target.value }))
                        setDraftErrs((prev) => ({ ...prev, price: '' }))
                      }}
                    />
                    {draftErrs.price && (
                      <span className="err" role="alert">
                        {draftErrs.price}
                      </span>
                    )}
                  </div>

                  {!draft.vOn ? (
                    <div className="field">
                      <label htmlFor="lq">Quantity available</label>
                      <input
                        className="input tnum"
                        id="lq"
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        value={draft.qty}
                        onChange={(e) => {
                          setDraft((prev) => ({ ...prev, qty: e.target.value }))
                          setDraftErrs((prev) => ({ ...prev, qty: '' }))
                        }}
                      />
                      {draftErrs.qty && (
                        <span className="err" role="alert">
                          {draftErrs.qty}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="field">
                      <label>Total stock across variations</label>
                      <div className="input tnum" style={{ background: 'var(--bg)' }}>
                        {varStock}
                      </div>
                    </div>
                  )}
                </div>

                <PhotoUploader
                  ids={draft.images}
                  max={IMG_RULES.listing}
                  label="Photos (required, at least 1, up to 10)"
                  errorMsg={draftErrs.photos}
                  onChange={(nextIds) => {
                    setDraft((prev) => ({ ...prev, images: nextIds }))
                    setDraftErrs((prev) => ({ ...prev, photos: '' }))
                  }}
                />

                {/* Variation editor (varEditorHtml in js/9d-listings.js) */}
                <div className="card flat stack" style={{ background: 'var(--bg)', gap: 10 }}>
                  <label className="check sell-check">
                    <input
                      type="checkbox"
                      className="sell-check-input"
                      checked={draft.vOn}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setDraft((prev) => {
                          const next = { ...prev, vOn: checked }
                          if (checked) next.vRows = vSyncRows(next)
                          return next
                        })
                        setDraftErrs((prev) => ({ ...prev, vars: '', qty: '' }))
                      }}
                    />
                    <span>
                      <b>This item has variations</b> (such as color, size or edition, each with
                      its own stock)
                    </span>
                  </label>

                  {draft.vOn && (
                    <>
                      <p className="tiny muted">
                        Add up to 3 option types (for example Color, Size, and Style) and up to{' '}
                        {VAR_LIMITS.opts} choices in each (e.g., 2XS to 5XL). Then set the stock
                        for each combination.
                      </p>

                      {([0, 1, 2] as const).map((i) => {
                        const defaultName = i === 0 ? 'Color' : i === 1 ? 'Size' : 'Style'
                        const a = draft.vAttrs[i] || {
                          name: defaultName,
                          opts: [],
                        }
                        return (
                          <div
                            key={i}
                            className="stack"
                            style={{
                              gap: 6,
                              borderTop: '1px solid var(--line)',
                              paddingTop: 8,
                            }}
                          >
                            <div className="grid2">
                              <div className="field">
                                <label htmlFor={`va-n-${i}`}>
                                  Option {i + 1} name {i > 0 ? '(optional)' : ''}
                                </label>
                                <input
                                  className="input"
                                  id={`va-n-${i}`}
                                  maxLength={VAR_LIMITS.attrName}
                                  value={a.name}
                                  placeholder={defaultName}
                                  onChange={(e) => {
                                    const val = e.target.value
                                    setDraft((prev) => {
                                      const nextAttrs = prev.vAttrs.map((attr, idx) =>
                                        idx === i ? { ...attr, name: val } : attr,
                                      )
                                      const nextDraft = { ...prev, vAttrs: nextAttrs }
                                      nextDraft.vRows = vSyncRows(nextDraft)
                                      return nextDraft
                                    })
                                  }}
                                />
                              </div>

                              <div className="field">
                                <label htmlFor={`va-add-${i}`}>
                                  Add a {(a.name || 'option').toLowerCase()}
                                </label>
                                <div className="row" style={{ gap: 6 }}>
                                  <input
                                    className="input"
                                    id={`va-add-${i}`}
                                    maxLength={VAR_LIMITS.optName}
                                    placeholder={
                                      i === 0
                                        ? 'Add a color, then press Add'
                                        : i === 1
                                          ? 'Add a size (e.g. 2XS to 5XL), then press Add'
                                          : 'Add a style or option, then press Add'
                                    }
                                    value={optInputs[i]}
                                    onChange={(e) => {
                                      const v = e.target.value
                                      setOptInputs((prev) => {
                                        const next: [string, string, string] = [...prev]
                                        next[i] = v
                                        return next
                                      })
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault()
                                        addVarOption(i)
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="btn ghost sm"
                                    onClick={() => addVarOption(i)}
                                  >
                                    Add
                                  </button>
                                </div>
                              </div>
                            </div>

                            <div className="row wrap" style={{ gap: 6 }}>
                              {a.opts.length ? (
                                a.opts.map((opt, j) => (
                                  <span key={`${opt}-${j}`} className="chip">
                                    {opt}{' '}
                                    <button
                                      type="button"
                                      aria-label={`Remove ${opt}`}
                                      onClick={() => removeVarOption(i, j)}
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))
                              ) : (
                                <span className="tiny muted">No choices added yet.</span>
                              )}
                            </div>
                          </div>
                        )
                      })}

                      {syncedRows.length ? (
                        <div className="scroll-x">
                          <table className="tbl">
                            <thead>
                              <tr>
                                <th>Variation</th>
                                <th>Stock *</th>
                                <th>Price (₱, optional)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {syncedRows.map((r, i) => (
                                <tr key={r.key}>
                                  <td>
                                    <b>{Object.values(r.opts).join(' / ')}</b>
                                  </td>
                                  <td>
                                    <input
                                      className="input tnum"
                                      type="number"
                                      min="0"
                                      step="1"
                                      inputMode="numeric"
                                      value={r.qty}
                                      style={{ maxWidth: 110 }}
                                      aria-label={`Stock for ${Object.values(r.opts).join(' ')}`}
                                      onChange={(e) => {
                                        const val = e.target.value
                                        setDraft((prev) => {
                                          const baseRows = vSyncRows(prev)
                                          if (baseRows[i]) baseRows[i].qty = val
                                          return { ...prev, vRows: baseRows }
                                        })
                                        setDraftErrs((prev) => ({ ...prev, vars: '' }))
                                      }}
                                    />
                                  </td>
                                  <td>
                                    <input
                                      className="input tnum"
                                      type="number"
                                      min="0.01"
                                      step="any"
                                      inputMode="numeric"
                                      value={r.price}
                                      placeholder={draft.price || 'Same'}
                                      style={{ maxWidth: 130 }}
                                      aria-label={`Price for ${Object.values(r.opts).join(' ')}`}
                                      onChange={(e) => {
                                        const val = e.target.value
                                        setDraft((prev) => {
                                          const baseRows = vSyncRows(prev)
                                          if (baseRows[i]) baseRows[i].price = val
                                          return { ...prev, vRows: baseRows }
                                        })
                                        setDraftErrs((prev) => ({ ...prev, vars: '' }))
                                      }}
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="tiny muted">
                          Add at least one choice above to set stock for each variation.
                        </p>
                      )}
                      {draftErrs.vars && (
                        <span className="err" role="alert">
                          {draftErrs.vars}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </>
            ))}

          {listStep === 2 && (
            <>
              {/* Requirement #1: Seller configures available fulfillment method(s) */}
              <div className="field">
                <label>Fulfillment methods available to buyers</label>
                <div
                  className="stack"
                  role="radiogroup"
                  aria-label="Fulfillment methods"
                  style={{ gap: 8 }}
                >
                  {FULFILLMENT_OPTIONS.map((opt) => {
                    const on = activeFulfillment === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={`lt-card ${on ? 'on' : ''}`.trim()}
                        style={{ padding: '10px 12px' }}
                        onClick={() => {
                          setDraft((prev) => ({ ...prev, fulfillment: opt.id }))
                          setDraftErrs((prev) => ({ ...prev, fulfillment: '' }))
                        }}
                      >
                        <span className="lt-ic">
                          <Icon name={opt.icon} />
                        </span>
                        <span>
                          <b style={{ display: 'block' }}>{opt.label}</b>
                          <span className="small muted">{opt.desc}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                {draftErrs.fulfillment && (
                  <span className="err" role="alert">
                    {draftErrs.fulfillment}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="lpl">
                  {activeFulfillment === 'delivery'
                    ? 'Base campus location / delivery hub'
                    : 'Preferred campus meetup spot'}
                </label>
                <SellSelect
                  value={
                    othersPlaceMode || !presetPlaces.includes(draft.place)
                      ? 'Others'
                      : draft.place
                  }
                  options={PLACES}
                  onChange={(val) => {
                    if (val === 'Others') {
                      setOthersPlaceMode(true)
                      if (presetPlaces.includes(draft.place)) {
                        setDraft((prev) => ({ ...prev, place: '' }))
                      }
                    } else {
                      setOthersPlaceMode(false)
                      setDraft((prev) => ({ ...prev, place: val }))
                    }
                    setDraftErrs((prev) => ({ ...prev, place: '' }))
                  }}
                />
                {(othersPlaceMode || !presetPlaces.includes(draft.place)) && (
                  <div style={{ marginTop: 8 }}>
                    <input
                      className="input"
                      id="lpl-custom"
                      placeholder="Write your specific campus spot (e.g. Gate 2 bench, Room 402, Gymnasium lobby)..."
                      maxLength={80}
                      value={presetPlaces.includes(draft.place) ? '' : draft.place}
                      onChange={(e) => {
                        setDraft((prev) => ({ ...prev, place: e.target.value }))
                        setDraftErrs((prev) => ({ ...prev, place: '' }))
                      }}
                    />
                  </div>
                )}
                {draftErrs.place && (
                  <span className="err" role="alert">
                    {draftErrs.place}
                  </span>
                )}
              </div>

              <div className="field">
                <label htmlFor="lts">
                  Preferred {svc ? 'hours' : 'pickup / delivery window'} (7:00 AM to 7:00 PM)
                </label>
                <div className="timepair">
                  <div className="tp">
                    <span className="tiny muted">Start</span>
                    <SellSelect
                      value={draft.tStart}
                      options={[
                        ...TIME_SLOTS,
                        ...(draft.tStart && !TIME_SLOTS.some((s) => s.value === draft.tStart)
                          ? [{ value: draft.tStart, label: draft.tStart }]
                          : []),
                      ]}
                      onChange={(val) => {
                        setDraft((prev) => ({ ...prev, tStart: val }))
                        setDraftErrs((prev) => ({ ...prev, window: '' }))
                      }}
                    />
                  </div>
                  <span className="muted tp-to">to</span>
                  <div className="tp">
                    <span className="tiny muted">End</span>
                    <SellSelect
                      value={draft.tEnd}
                      options={[
                        ...TIME_SLOTS,
                        ...(draft.tEnd && !TIME_SLOTS.some((s) => s.value === draft.tEnd)
                          ? [{ value: draft.tEnd, label: draft.tEnd }]
                          : []),
                      ]}
                      onChange={(val) => {
                        setDraft((prev) => ({ ...prev, tEnd: val }))
                        setDraftErrs((prev) => ({ ...prev, window: '' }))
                      }}
                    />
                  </div>
                </div>
                <span className="tiny muted">
                  Shown to buyers as: <b>{validWin}</b>
                </span>
                {(draftErrs.window || timeErrNow) && (
                  <span className="err" role="alert">
                    {draftErrs.window || timeErrNow}
                  </span>
                )}
              </div>

              <div className="field">
                <label>{svc ? 'Days you are available' : 'Selling days'}</label>
                <div className="daypresets">
                  <button
                    type="button"
                    className={`daypill ${isWeekdays() ? 'on' : ''}`.trim()}
                    onClick={() => setDaysPreset(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])}
                  >
                    Weekdays
                  </button>
                  <button
                    type="button"
                    className={`daypill ${isWeekends() ? 'on' : ''}`.trim()}
                    onClick={() => setDaysPreset(['Sat', 'Sun'])}
                  >
                    Weekends
                  </button>
                  <button
                    type="button"
                    className={`daypill ${isEveryday() ? 'on' : ''}`.trim()}
                    onClick={() => setDaysPreset([...DAYS])}
                  >
                    Every day
                  </button>
                </div>
                <div
                  className="daygrid"
                  role="group"
                  aria-label={svc ? 'Days you are available' : 'Selling days'}
                >
                  {DAYS.map((day) => {
                    const on = draft.days.includes(day)
                    return (
                      <button
                        key={day}
                        type="button"
                        className={`daybtn ${on ? 'on' : ''}`.trim()}
                        aria-pressed={on}
                        onClick={() => toggleDay(day)}
                      >
                        {day}
                      </button>
                    )
                  })}
                </div>
                <div className="daysummary small muted">
                  Shown to buyers as: <b>{formatDays(draft.days)}</b>
                </div>
                {currentAccount?.windows.length > 0 && (
                  <p className="tiny muted">
                    Pre-filled from your default selling windows.{' '}
                    <button type="button" className="link" onClick={() => navigate('profile')}>
                      Change in Profile
                    </button>
                  </p>
                )}
                {draftErrs.days && (
                  <span className="err" role="alert">
                    {draftErrs.days}
                  </span>
                )}
              </div>

              <div className="note blue">
                <Icon name="shield" />
                <span>
                  Choose well-lit, busy areas on campus. Never share personal bank details in public
                  listings.
                </span>
              </div>
            </>
          )}

          {listStep === 3 && (
            <>
              <div className="note green">
                <Icon name="check" />
                <span>
                  {editing
                    ? 'Review your changes below, then save.'
                    : isStaffUser
                      ? `Ready to publish. As staff, this ${
                          svc ? 'service' : 'listing'
                        } goes live right away.`
                      : `Almost ready. When you submit, this ${
                          svc ? 'service' : 'listing'
                        } is sent to RTU staff for approval before buyers can see it.`}
                </span>
              </div>

              <div className="card flat stack" style={{ background: 'var(--bg)', gap: 6 }}>
                <b className="small">Summary before submitting</b>
                <div className="row between small">
                  <span className="muted">Fulfillment offered</span>
                  <b>
                    {activeFulfillment === 'both'
                      ? 'Pickup & Delivery'
                      : activeFulfillment === 'delivery'
                        ? 'Delivery only'
                        : 'Pickup only'}
                  </b>
                </div>
                <div className="row between small">
                  <span className="muted">Photos uploaded</span>
                  <b className="tnum">
                    {draft.images.length}/{IMG_RULES.listing} Photos
                  </b>
                </div>
                <div className="row between small">
                  <span className="muted">Schedule</span>
                  <b>
                    {draft.place} · {validWin}
                  </b>
                </div>
              </div>

              <label className="check sell-check">
                <input
                  type="checkbox"
                  className="sell-check-input"
                  id="lagree"
                  checked={draft.agree}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, agree: e.target.checked }))
                    setDraftErrs((prev) => ({ ...prev, agree: '' }))
                  }}
                />
                <span>
                  I confirm that this {svc ? 'service' : 'item'} follows the RTU Tindahan guidelines
                  and is not on the prohibited list (medicines, vaping products, exam materials,
                  resale tickets).
                </span>
              </label>
              {draftErrs.agree && (
                <span className="err" role="alert">
                  {draftErrs.agree}
                </span>
              )}

              <button
                type="button"
                className="link"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => openModal({ kind: 'rules' })}
              >
                Read prohibited items guide
              </button>
            </>
          )}

          <div className="row between wrap">
            {listStep > 1 ? (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setListStep((listStep - 1) as 1 | 2)}
              >
                Back
              </button>
            ) : (
              <span />
            )}

            <ScreeningNotice />

            <div className="row">
              {!editing && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={saveListingDraftToAccount}
                >
                  Save draft
                </button>
              )}
              {isMobile && (
                <button
                  type="button"
                  className="btn ghost sell-preview-trigger"
                  onClick={() => setPreviewOpen(true)}
                >
                  <Icon name="eye" size="sm" /> Preview
                </button>
              )}
              <button
                type="submit"
                className={`btn ${listStep === 3 ? 'yellow' : ''}`.trim()}
              >
                {listStep < 3
                  ? 'Continue'
                  : editing
                    ? 'Save changes'
                    : isStaffUser
                      ? 'Publish'
                      : 'Submit for approval'}
              </button>
            </div>
          </div>
        </form>

        {/* Right live preview card (desktop only) */}
        {!isMobile && (
          <div className="sell-preview-desktop">{previewCard}</div>
        )}
      </div>

      {/* Requirement #4: Seller Confirmation Popup Modal Before Submitting for Approval */}
      {showSubmitConfirm && (
        <>
          <div
            className="modal-scrim cfm-scrim show"
            onClick={() => setShowSubmitConfirm(false)}
          />
          <div
            className="card dlg"
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-approval-modal-title"
            style={{ zIndex: 112, width: 'min(500px, calc(100vw - 32px))' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <div className="row" style={{ gap: 8 }}>
                <span
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: 'var(--soft)',
                    color: 'var(--blue)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Icon name="shield" size="sm" />
                </span>
                <h2 id="submit-approval-modal-title" style={{ fontSize: 18 }}>
                  Submit for Approval?
                </h2>
              </div>
              <button
                type="button"
                className="iconbtn"
                aria-label="Close"
                onClick={() => setShowSubmitConfirm(false)}
              >
                <Icon name="x" />
              </button>
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <p className="small">
                Before submitting your listing, please make sure that all information and uploaded
                images are accurate and that your product or service follows the RTU Tindahan rules
                and regulations.
              </p>
              <p className="small">
                Your submission will be reviewed by the administrator before it becomes available on
                the marketplace.
              </p>
              <div className="note blue">
                <Icon name="clock" size="sm" />
                <span className="small">
                  The review process may take approximately <b>3–5 working days</b> (estimated
                  review period).
                </span>
              </div>
              <p className="small">
                <b>Are you sure you want to submit this listing for approval?</b>
              </p>
            </div>

            <div className="row between wrap" style={{ marginTop: 6, gap: 8 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setShowSubmitConfirm(false)}
              >
                Go Back / Review Listing
              </button>
              <button
                type="button"
                className="btn yellow"
                onClick={() => {
                  setShowSubmitConfirm(false)
                  submitListingStepOrPublish()
                }}
              >
                <Icon name="check" size="sm" />
                Confirm Submission
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mobile slide-up Live Preview bottom sheet */}
      {isMobile && previewOpen && (
        <>
          {createPortal(
            <div
              className={`sell-preview-backdrop${previewOpen ? ' is-open' : ''}`}
              onClick={() => setPreviewOpen(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setPreviewOpen(false)
              }}
              aria-hidden={!previewOpen}
            />,
            document.body
          )}
          {createPortal(
            <div
              className={`sell-preview-sheet${previewOpen ? ' is-open' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-label="Live preview"
              aria-hidden={!previewOpen}
            >
              <div className="sell-preview-header">
                <h2>Live preview</h2>
                <button
                  type="button"
                  className="sell-preview-close"
                  aria-label="Close preview"
                  onClick={() => setPreviewOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="sell-preview-body stack">{previewCard}</div>
              <div className="sell-preview-footer">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setPreviewOpen(false)}
                >
                  Back to edit
                </button>
              </div>
            </div>,
            document.body
          )}
        </>
      )}
    </>
  )
}
