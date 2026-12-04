import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/common/components/Icon'
import type { IconName } from '@/common/components/icons'
import { navigate } from '@/common/router/router'
import { catOf, peso, subOf } from '../../constants'
import { API_ID_PREFIX, type ApiListing, toPrototypeProduct } from '../../api/listings'
import { useTindahan } from '../../context/TindahanContext'
import { IMG_RULES, imgsOf, imgSrc, imgSrcAt } from '../../imageStore'
import './ModerationPage.css'

export function ModerationPage() {
  const {
    db,
    canModerate,
    pendingListings,
    decidedListings,
    moderateListing,
    modTab,
    setModTab,
    selectedFlagId,
    setSelectedFlagId,
    decideFlag,
    reopenFlag,
    adminPauseListing,
    adminResumeListing,
    adminRemoveListing,
    openModal,
  } = useTindahan()

  const [modNote, setModNote] = useState('')
  const [activeImgIdx, setActiveImgIdx] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const detailRef = useRef<HTMLDivElement>(null)
  const sheetBodyRef = useRef<HTMLDivElement>(null)

  const [isMobile, setIsMobile] = useState(false)
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false)
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('Unclear photos')

  const REJECT_REASONS = ['Unclear photos', 'Prohibited item', 'Wrong category', 'Price issue', 'Other']

  // Status filter within the Decided tab: all | approved | rejected
  const [modStatus, setModStatus] = useState<'all' | 'approved' | 'rejected'>('all')

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia('(max-width: 1000px)')
    const handler = (e: MediaQueryListEvent) => {
      setIsMobile(e.matches)
    }
    setIsMobile(media.matches)
    media.addEventListener('change', handler)
    return () => media.removeEventListener('change', handler)
  }, [])

  // The real queue comes from Django. Each row is shaped like a flag so the
  // detail panel below can render it unchanged; `apiSlug` marks the ones whose
  // decision must go to the server rather than to the local prototype state.
  const apiRows = pendingListings.map(
    (dto) =>
      ({
        id: `api-flag:${dto.slug}`,
        lid: `${API_ID_PREFIX}${dto.slug}`,
        state: 'open',
        // AI-11: a row the screening rejected says so, because the moderator's
        // decision is the opposite one: confirm it, or publish over it.
        pri:
          dto.screening?.verdict === 'rejected'
            ? 'Screening rejected - confirm or reverse'
            : 'Waiting for approval',
        // The panel below reads these three straight off the row, so carry the
        // listing's own values instead of leaving them blank.
        title: dto.title,
        price: Number(dto.price),
        seller: dto.seller_name,
        // The screening card is red when the screening said no, green when it
        // merely passed the item along.
        risky: dto.screening ? dto.screening.verdict !== 'clean' : false,
      }) as (typeof db.flags)[number],
  )
  // Decided listings straight from Django: approved or rejected student
  // submissions, shaped like a flag so they render in the Decided tab.
  const doneApiRows = decidedListings.map(
    (dto) =>
      ({
        id: `api-flag:${dto.slug}`,
        lid: `${API_ID_PREFIX}${dto.slug}`,
        state: dto.moderation_status === 'approved' ? 'approved' : 'removed',
        title: dto.title,
        price: Number(dto.price),
        seller: dto.seller_name,
        risky: dto.screening ? dto.screening.verdict !== 'clean' : false,
        note: dto.rejection_reason || '',
        decidedAt: dto.screening?.at || dto.published_at || dto.created_at,
      }) as (typeof db.flags)[number],
  )
  const openFlags = [...apiRows, ...db.flags.filter((x) => x.state === 'open')]
  const doneFlags = [
    ...doneApiRows,
    ...db.flags.filter(
      (x) =>
        x.state !== 'open' &&
        !doneApiRows.some((a) => a.title === x.title && a.seller === x.seller),
    ),
  ]
  const doneByStatus =
    modStatus === 'all'
      ? doneFlags
      : doneFlags.filter((x) => (modStatus === 'approved' ? x.state === 'approved' : x.state === 'removed'))
  const list = modTab === 'open' ? openFlags : doneByStatus

  // Switch tab/status like the tab buttons do, then select the first listing
  // of the target list so the review panel has something to show.
  const goTo = (tab: 'open' | 'done', status: 'all' | 'approved' | 'rejected' = 'all') => {
    setModTab(tab)
    setModStatus(status)
    const targetList =
      tab === 'open'
        ? openFlags
        : doneFlags.filter((x) =>
            status === 'all' ? true : status === 'approved' ? x.state === 'approved' : x.state === 'removed',
          )
    setSelectedFlagId(targetList[0]?.id || null)
    setModNote('')
    setMobileSheetOpen(false)
  }

  const f = list.find((x) => x.id === selectedFlagId) || list[0]
  const apiSlug =
    f && String(f.id).startsWith('api-flag:') ? String(f.id).slice('api-flag:'.length) : ''
  const idx = f ? list.findIndex((x) => x.id === f.id) : -1
  const nextFlag = list.length > 1 && idx !== -1 ? list[(idx + 1) % list.length] : null
  // Find the backend DTO for an api-flag row, waiting or decided, so photos and
  // details display even before a local snapshot entry exists.
  const dtoFor = (lid: string): ApiListing | undefined => {
    const slug = lid.replace(API_ID_PREFIX, '')
    return (
      pendingListings.find((d) => d.slug === slug) ??
      decidedListings.find((d) => d.slug === slug)
    )
  }
  const lst = f ? db.userListings.find((l) => l.lid === f.lid) : undefined
  const dto = f ? dtoFor(f.lid) : undefined
  const p = lst?.product ?? (dto ? toPrototypeProduct(dto) : undefined)
  const screeningNow = dto?.screening ?? null
  const screeningRejected = screeningNow?.verdict === 'rejected'

  // Reset image index when switching selected flag
  useEffect(() => {
    setActiveImgIdx(0)
    setLightboxOpen(false)
    setRejectOpen(false)
    setRejectReason('Unclear photos')
    setModNote('')
    setMobileSheetOpen(false)
  }, [f?.id])

  const submittedImgIds = p ? imgsOf(p) : []
  let submittedUrls = submittedImgIds.map((id) => imgSrc(id)).filter(Boolean)
  if (submittedUrls.length === 0 && dto) {
    submittedUrls = dto.photos.map((photo) => photo.url)
  }
  const safeIdx =
    submittedUrls.length > 0 ? Math.min(activeImgIdx, submittedUrls.length - 1) : 0
  const currentImgUrl = submittedUrls[safeIdx] || ''

  // Review card content - shared between desktop inline and mobile bottom sheet
  const reviewBody = f ? (
    <div className="mod-review-body">
        <div className="mod-review-photos">
          {p && submittedUrls.length > 0 ? (
            <>
              <div className="mod-stage">
                <img
                  className="mod-stage-img"
                  onClick={() => setLightboxOpen(true)}
                  src={currentImgUrl}
                  alt={`${f.title} - photo ${safeIdx + 1}`}
                />
                <span className="mod-stage-badge">
                  {safeIdx === 0 ? 'Cover' : `#${safeIdx + 1}`}
                </span>
                {submittedUrls.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="mod-stage-nav prev"
                      aria-label="Previous submitted image"
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveImgIdx(
                          (idx) =>
                            (idx - 1 + submittedUrls.length) % submittedUrls.length,
                        )
                      }}
                    >
                      <Icon name="triL" size="sm" />
                    </button>
                    <button
                      type="button"
                      className="mod-stage-nav next"
                      aria-label="Next submitted image"
                      onClick={(e) => {
                        e.stopPropagation()
                        setActiveImgIdx((idx) => (idx + 1) % submittedUrls.length)
                      }}
                    >
                      <Icon name="triR" size="sm" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="mod-enlarge-btn"
                  onClick={() => setLightboxOpen(true)}
                >
                  <Icon name="eye" size="sm" />
                </button>
              </div>

              <div className="mod-thumb-bar">
                <div className="mod-thumbs">
                  {submittedUrls.map((url, idx) => (
                    <button
                      key={`thumb-${idx}`}
                      type="button"
                      className={`mod-thumb ${idx === safeIdx ? 'on' : ''}`.trim()}
                      onClick={() => setActiveImgIdx(idx)}
                    >
                      <img src={url} alt={`Thumbnail ${idx + 1}`} />
                    </button>
                  ))}
                </div>
                <span className="tiny muted" style={{ flex: 'none', whiteSpace: 'nowrap' }}>
                  {safeIdx + 1} of {submittedUrls.length}
                  {submittedUrls.length === 1 ? ' photo' : ' photos'}
                </span>
              </div>
            </>
          ) : (
            <div
              className="card flat row"
              style={{
                background: 'var(--card)',
                padding: 16,
                justifyContent: 'center',
              }}
            >
              <Icon name="img" size="sm" />
              <span className="small muted">No photos were uploaded for this submission.</span>
            </div>
          )}
        </div>

        <div className="mod-review-info">
          {p && (
            <>
              <div className="mod-kv-list">
                <div className="mod-kv-row">
                  <span className="mod-kv-label">Category</span>
                  <span className="mod-kv-val">
                    {catOf(p)}{subOf(p) ? ' · ' + subOf(p) : ''}
                  </span>
                </div>
                <div className="mod-kv-row">
                  <span className="mod-kv-label">Available</span>
                  <span className="mod-kv-val tnum">{p.left}</span>
                </div>
                <div className="mod-kv-row">
                  <span className="mod-kv-label">Pickup</span>
                  <span className="mod-kv-val">{p.when}</span>
                </div>
                <div className="mod-kv-row">
                  <span className="mod-kv-label">Fulfillment</span>
                  <span className="mod-kv-val">
                    {p.fulfillment === 'both'
                      ? 'Pickup & Delivery'
                      : p.fulfillment === 'delivery'
                        ? 'Delivery only'
                        : 'Pickup only'}
                  </span>
                </div>
              </div>
              <div className="mod-desc-block">
                <span className="mod-kv-label">Description</span>
                <p className="mod-desc-text">{p.desc}</p>
              </div>
            </>
          )}
          <div className="mod-screening-row">
            <span className={f.risky ? 'mod-screening-icon red' : 'mod-screening-icon green'} style={{ flex: 'none', marginTop: 2 }}>
              {f.risky ? <Icon name="info" size="sm" /> : <Icon name="check" size="sm" />}
            </span>
            <div>
              <b>
                {f.risky ? 'Automatic screening flagged' : 'Automatic screening passed'}
              </b>
              <p className="tiny muted">
                {f.reason} <button type="button" className="mod-policy-link" onClick={() => navigate('help?section=guidelines')}>Prohibited items policy</button>
              </p>
            </div>
          </div>
        </div>
    </div>
  ) : null

  const reviewFooter = f && f.state === 'open' ? (
    <div className="mod-review-footer">
      <span className="tiny muted">
        {nextFlag ? `Next in queue: ${nextFlag.id}` : 'Last item in queue'}
      </span>
      <div className="mod-review-footer-actions">
        <button
          type="button"
          className="mod-reject-trigger"
          onClick={() => {
            const willOpen = !rejectOpen
            setRejectOpen(willOpen)
            if (isMobile && willOpen) {
              setTimeout(() => {
                sheetBodyRef.current?.scrollTo({
                  top: sheetBodyRef.current.scrollHeight,
                  behavior: 'smooth',
                })
              }, 40)
            }
          }}
        >
          Reject…
        </button>
        <button
          type="button"
          className="mod-approve-btn"
          onClick={() => {
            if (apiSlug) void moderateListing(apiSlug, 'approve')
            else decideFlag('approved', modNote)
            setModNote('')
          }}
        >
          <Icon name="check" size="sm" />
          {screeningRejected ? 'Reverse the rejection and publish' : 'Approve and publish'}
        </button>
      </div>
    </div>
  ) : null

  const rejectPanel = f && f.state === 'open' && rejectOpen ? (
    <div className="mod-reject-panel stack">
      <b>Why is this being rejected?</b>
      <div className="mod-reject-chips">
        {REJECT_REASONS.map((reason) => (
          <button
            key={reason}
            type="button"
            className={`mod-chip ${rejectReason === reason ? 'active' : ''}`.trim()}
            onClick={() => setRejectReason(reason)}
          >
            {reason}
          </button>
        ))}
      </div>
      <textarea
        className="input mod-note-textarea"
        placeholder="Tell the seller what to fix so they can resubmit."
        value={modNote}
        onChange={(e) => setModNote(e.target.value)}
      />
      <span className="tiny muted">
        Sent as a notification and opens a conversation in Messages.
      </span>
      <div className="mod-reject-actions row wrap">
        <button
          type="button"
          className="mod-reject-cancel"
          onClick={() => setRejectOpen(false)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="mod-reject-submit"
          onClick={() => {
            const note = modNote.trim()
              ? `${rejectReason}: ${modNote.trim()}`
              : rejectReason
            if (apiSlug) void moderateListing(apiSlug, 'reject', note)
            else decideFlag('removed', note)
            setRejectOpen(false)
            setRejectReason('Unclear photos')
            setModNote('')
          }}
        >
          Reject and message seller
        </button>
      </div>
    </div>
  ) : null

  const decidedBlock = f && f.state !== 'open' ? (
    <div className="stack" style={{ gap: 10 }}>
      {/* API-backed decided listing: show the decision note only. No local Reopen or pause/delete controls - those belong to prototype-only rows. */}
      {apiSlug ? (
        <>
          <div className="note green">
            <Icon name="check" />
            <span className="grow">
              Decision:{' '}
              <b>{f.state === 'approved' ? 'Approved and published' : 'Rejected'}</b>
              {f.note ? `. Note: ${f.note}` : ''}
            </span>
          </div>
          {f.state === 'approved' && (
            <button type="button" className="btn" onClick={() => navigate(`product?id=${f.lid}`)}>
              View live listing
            </button>
          )}
        </>
      ) : (
        <>
          <div className="note green">
            <Icon name="check" />
            <span className="grow">
              Decision:{' '}
              <b>
                {lst?.modHold
                  ? 'Removed by staff (sent to student Inbox)'
                  : lst?.paused
                    ? 'Paused by staff (sent to student Inbox)'
                    : f.state === 'approved'
                      ? 'Approved and published'
                      : f.state === 'removed'
                        ? 'Rejected (sent to student Inbox)'
                        : 'Needs review'}
              </b>
              {f.note ? `. Note: ${f.note}` : ''}
            </span>
            <button type="button" className="link" onClick={() => reopenFlag()}>
              Reopen
            </button>
          </div>

          {lst && f.state === 'approved' && !lst.modHold && (
            <div className="card flat stack" style={{ background: 'var(--bg)', gap: 8 }}>
              <b className="small">Manage approved campus seller listing</b>
              <span className="tiny muted">
                Pause or delete this published campus seller listing. The campus seller will be
                notified and receive your reason in their Messages Inbox.
              </span>
              <input
                className="input mod-reason-input"
                placeholder="Reason to send to the campus seller (at least 5 characters for delete)..."
                value={modNote}
                onChange={(e) => setModNote(e.target.value)}
              />
              <div className="row wrap" style={{ gap: 8 }}>
                {lst.paused ? (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => adminResumeListing(lst.lid)}
                  >
                    Resume listing
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn yellow sm"
                    onClick={() => {
                      if (
                        adminPauseListing(
                          lst.lid,
                          modNote.trim() ||
                            'Temporarily paused by administrator for review.',
                        )
                      ) {
                        setModNote('')
                      }
                    }}
                  >
                    Pause listing &amp; notify student
                  </button>
                )}
                <button
                  type="button"
                  className="btn danger sm"
                  onClick={() => {
                    if (modNote.trim().length < 5) {
                      openModal({ kind: 'admin-remove-listing', lid: lst.lid })
                      return
                    }
                    if (adminRemoveListing(lst.lid, modNote.trim())) {
                      setModNote('')
                    }
                  }}
                >
                  Delete listing &amp; notify student
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  ) : null

  const reviewContent = f ? (
    <>
      {!isMobile && (
        <div className="mod-review-head row between wrap">
          <div className="mod-head-left">
            <h2>{f.title} <span className="mod-head-price">· {peso(f.price)}</span></h2>
            <div className="mod-head-seller">{f.seller}</div>
          </div>
          <div className="mod-head-right">
            <span className="mod-head-id">{f.id}</span>
            <span className={f.risky ? 'pill red' : 'pill green'}>
              <Icon name="shield" size="sm" /> {f.risky ? 'Flagged' : 'Clean'}
            </span>
          </div>
        </div>
      )}
      {reviewBody}
      {reviewFooter}
      {rejectPanel}
      {decidedBlock}
    </>
  ) : null

  // Lightbox keyboard nav + background scroll lock
  useEffect(() => {
    if (!lightboxOpen && !(isMobile && mobileSheetOpen)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxOpen) {
          setLightboxOpen(false)
        } else if (isMobile && mobileSheetOpen) {
          setMobileSheetOpen(false)
        }
      } else if (submittedUrls.length > 1 && e.key === 'ArrowLeft') {
        e.preventDefault()
        setActiveImgIdx((idx) => (idx - 1 + submittedUrls.length) % submittedUrls.length)
      } else if (submittedUrls.length > 1 && e.key === 'ArrowRight') {
        e.preventDefault()
        setActiveImgIdx((idx) => (idx + 1) % submittedUrls.length)
      }
    }
    window.addEventListener('keydown', onKeyDown)

    // Lock background scroll
    const targets: HTMLElement[] = []
    const rootEl = document.documentElement
    const bodyEl = document.body
    const mainEl = document.querySelector('main, .app-main, .shell-main') as HTMLElement | null
    if (rootEl) targets.push(rootEl)
    if (bodyEl) targets.push(bodyEl)
    if (mainEl) targets.push(mainEl)

    const saved: string[] = targets.map((el) => el.style.overflow)
    targets.forEach((el) => {
      el.style.overflow = 'hidden'
    })

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      targets.forEach((el, idx) => {
        el.style.overflow = saved[idx] ?? ''
      })
    }
  }, [lightboxOpen, mobileSheetOpen, isMobile, submittedUrls.length])

  if (!canModerate) {
    return (
      <div className="card stack">
        <b>Only a moderator or an administrator can approve listings.</b>
        <span className="tiny muted">
          Office Staff run the Official Store instead - see Store orders and Store inventory.
        </span>
      </div>
    )
  }

  const labelFor = (x: (typeof db.flags)[number]) =>
    x.state === 'open'
      ? x.pri
      : x.state === 'approved'
        ? 'Approved'
        : x.state === 'removed'
          ? 'Rejected'
          : 'Needs review'

  return (
    <>
      <div className="row between wrap">
        <div>
          <span className="eyebrow">STAFF · LISTING APPROVAL</span>
          <h1>Approve campus seller listings</h1>
          <p className="muted small">
            Every new listing waits here. Inspect the submitted photos and details before approving
            or rejecting.
          </p>
        </div>
        <span className="row">
          <button
            type="button"
            className="btn ghost"
            onClick={() => navigate('help?section=reporting-appeals')}
          >
            Approval guide
          </button>
        </span>
      </div>

      <div className="mod-stats">
        {[
          {
            label: 'Waiting for approval',
            count: openFlags.length,
            on: modTab === 'open',
            onClick: () => goTo('open'),
          },
          {
            label: 'Approved',
            count: doneFlags.filter((x) => x.state === 'approved').length,
            on: modTab === 'done' && modStatus === 'approved',
            onClick: () => goTo('done', 'approved'),
          },
          {
            label: 'Rejected',
            count: doneFlags.filter((x) => x.state === 'removed').length,
            on: modTab === 'done' && modStatus === 'rejected',
            onClick: () => goTo('done', 'rejected'),
          },
          {
            label: 'Members',
            count: db.accounts.filter((a) => a.role !== 'moderator').length,
            on: false,
            onClick: () => navigate('users'),
          },
        ].map((s) => (
          <button
            key={s.label}
            type="button"
            className={`card flat stack mod-stat ${s.on ? 'on' : ''}`.trim()}
            style={{ gap: 2 }}
            onClick={s.onClick}
          >
            <span className="small muted">{s.label}</span>
            <b className="tnum" style={{ fontSize: 24 }}>
              {s.count}
            </b>
          </button>
        ))}
      </div>

      <div className="tabs" role="tablist">
        {(
          [
            ['open', 'Waiting', openFlags.length],
            ['done', 'Decided', doneFlags.length],
          ] as const
        ).map((t) => (
          <button
            key={t[0]}
            type="button"
            className={`tab ${modTab === t[0] ? 'on' : ''}`.trim()}
            role="tab"
            aria-selected={modTab === t[0]}
            onClick={() => {
              setModTab(t[0])
              const targetList = t[0] === 'open' ? openFlags : doneFlags
              setSelectedFlagId(targetList[0]?.id || null)
              setModNote('')
              setMobileSheetOpen(false)
            }}
          >
            {t[1]} <span className="tnum">({t[2]})</span>
          </button>
        ))}
      </div>

      {!list.length ? (
        <div
          className="card stack"
          style={{ alignItems: 'center', textAlign: 'center', padding: 40 }}
        >
          <span style={{ color: 'var(--green)' }}>
            <Icon name="shield" />
          </span>
          <b>{modTab === 'open' ? 'Nothing is waiting' : 'No decisions yet'}</b>
          <p className="small muted" style={{ maxWidth: '48ch' }}>
            {modTab === 'open'
              ? 'When a campus seller submits a listing, it shows up here for you to approve or reject.'
              : 'Approved and rejected listings are kept here.'}
          </p>
        </div>
      ) : (
        <div className="mod-two two">
          <div className="mod-queue-col stack" style={{ gap: 8 }}>
            {list.map((x) => {
              const rowListing = db.userListings.find((l) => l.lid === x.lid)?.product
              const rowDto = String(x.id).startsWith('api-flag:') ? dtoFor(x.lid) : undefined
              const rowImgs = rowListing ? imgsOf(rowListing) : []
              const rowThumb = rowImgs.length
                ? imgSrc(rowImgs[0])
                : rowDto?.photos?.[0]?.url || ''
              return (
                <button
                  key={x.id}
                  type="button"
                  className={`mod-queue-item card flat stack${f && f.id === x.id ? ' active' : ''}`.trim()}
                  onClick={() => {
                    setSelectedFlagId(x.id)
                    setModNote('')
                    if (isMobile) {
                      setMobileSheetOpen(true)
                    }
                  }}
                >
                  <div className="row between">
                    <span className="tiny muted">
                      {String(x.id).startsWith('api-flag:') ? 'New submission' : x.id}
                    </span>
                    <span
                      className={`pill ${
                        x.state === 'approved'
                          ? 'green'
                          : x.state === 'removed'
                            ? 'red'
                            : x.risky
                              ? 'red'
                              : 'yellow'
                      }`}
                    >
                      {labelFor(x)}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 10 }}>
                    <div
                      className={`photo ${rowListing?.tone || 't-study'} ${
                        rowThumb ? 'has-img' : 'nophoto-tile'
                      }`.trim()}
                      style={{ width: 46, height: 46, aspectRatio: '1', flex: 'none' }}
                    >
                      {rowThumb ? <img className="pimg" src={rowThumb} alt={x.title} /> : null}
                      <Icon name={((rowListing?.icon || 'tag') as IconName)} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <b className="small" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                        {x.title}
                      </b>
                      <span className="tiny muted">
                        {peso(x.price)} · {x.seller} · {rowImgs.length}/{IMG_RULES.listing} photos
                      </span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Desktop: inline review card */}
          {!isMobile && f && (
            <div ref={detailRef} className="card stack">
              {reviewContent}
            </div>
          )}
          {/* Mobile: bottom sheet */}
          {isMobile && mobileSheetOpen && f && (
            createPortal(
              <div className="mod-sheet-backdrop" onClick={() => setMobileSheetOpen(false)}>
                <div className="mod-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
                  <div className="mod-sheet-header">
                    <div className="mod-sheet-handle" />
                    {isMobile && f && (
                      <div className="mod-review-head">
                        <div className="mod-review-head-main">
                          <h2>{f.title} <span className="mod-head-price">· {peso(f.price)}</span></h2>
                          <div className="mod-head-seller">{f.seller}</div>
                          <div className="mod-review-head-meta">
                            <span className="mod-head-id">{f.id}</span>
                            <span className={f.risky ? 'pill red' : 'pill green'}>
                              <Icon name="shield" size="sm" /> {f.risky ? 'Flagged' : 'Clean'}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="mod-sheet-close"
                          aria-label="Close review"
                          onClick={() => setMobileSheetOpen(false)}
                        >
                          <Icon name="x" size="sm" />
                        </button>
                      </div>
                    )}
                  </div>
                  <div ref={sheetBodyRef} className="mod-sheet-body">
                    {reviewBody}
                    {reviewFooter}
                    {f.state === 'open' ? rejectPanel : decidedBlock}
                  </div>
                </div>
              </div>,
              document.body
            )
          )}
        </div>
      )}
            {/* Enlarged Image Inspection Lightbox Modal (Product Page style) */}
                  {lightboxOpen && submittedUrls.length > 0 && f
                    ? createPortal(
                        <div
                          className="mod-lightbox-overlay"
                          onClick={() => setLightboxOpen(false)}
                          role="dialog"
                          aria-modal="true"
                          aria-label="Image lightbox"
                        >
                          <div
                            className="mod-lightbox"
                            role="dialog"
                            aria-modal="true"
                            aria-label="Inspect submitted image"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {/* Mobile header: title + single close button */}
                            <div className="mod-lightbox-header">
                              <div className="mod-lightbox-header-main">
                                <div className="mod-lightbox-title">
                                  {f.title}
                                </div>
                                {f.seller && (
                                  <span className="mod-lightbox-subtitle">
                                    {f.seller}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                className="mod-lightbox-close"
                                aria-label="Close lightbox"
                                onClick={() => setLightboxOpen(false)}
                              >
                                ×
                              </button>
                            </div>

                            {/* Main image stage */}
                            <div className="mod-lightbox-stage">
                              {submittedUrls.length > 1 && (
                                <button
                                  type="button"
                                  className="mod-lightbox-nav mod-lightbox-nav-prev"
                                  aria-label="Previous photo"
                                  disabled={safeIdx === 0}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setActiveImgIdx((i) =>
                                      i > 0 ? i - 1 : submittedUrls.length - 1,
                                    )
                                  }}
                                >
                                  <Icon name="triL" />
                                </button>
                              )}
                              <img
                                className="mod-lightbox-img"
                                src={currentImgUrl}
                                alt={`${f.title} enlarged photo ${safeIdx + 1}`}
                              />
                              {submittedUrls.length > 1 && (
                                <button
                                  type="button"
                                  className="mod-lightbox-nav mod-lightbox-nav-next"
                                  aria-label="Next photo"
                                  disabled={safeIdx === submittedUrls.length - 1}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setActiveImgIdx((i) =>
                                      i < submittedUrls.length - 1 ? i + 1 : 0,
                                    )
                                  }}
                                >
                                  <Icon name="triR" />
                                </button>
                              )}
                              <span className="mod-lightbox-counter">
                                {safeIdx + 1} / {submittedUrls.length}
                              </span>
                            </div>

                            {/* Thumbnail strip (shown when total > 1) */}
                            {submittedUrls.length > 1 && (
                              <div className="mod-lightbox-thumbs">
                                {submittedUrls.map((url, idx) => (
                                  <button
                                    key={`lb-${idx}`}
                                    type="button"
                                    className={`mod-lightbox-thumb ${
                                      idx === safeIdx ? 'on' : ''
                                    }`.trim()}
                                    aria-label={`Show photo ${idx + 1}`}
                                    aria-pressed={idx === safeIdx}
                                    onClick={() => setActiveImgIdx(idx)}
                                  >
                                    <img src={imgSrcAt(url, 768)} alt={`Photo ${idx + 1}`} loading="lazy" decoding="async" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>,
                        document.body,
                      )
                    : null}
                    </>
  )
}