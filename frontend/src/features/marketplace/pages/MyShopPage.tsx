import { useMemo, useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ExpiryNote } from '../components/ExpiryNote'
import { ItemTitleWithVariant } from '@/common/components/ItemTitleWithVariant'
import { Icon } from '@/common/components/Icon'
import { apiDownload } from '@/common/api/client'
import { navigate } from '@/common/router/router'
import { baoItemType, baoReserved, baoUnits } from '../baoHelpers'
import { isSvc, peso } from '../constants'
import { useTindahan } from '../context/TindahanContext'
import { imgAdd, imgSrc } from '../imageStore'
import { API_ID_PREFIX, type ApiListing } from '../api/listings'
import type { ApiOrder } from '../api/orders'
import { AvatarBadge } from '../components/AvatarBadge'
import { RatingText, StarsDisplay } from '../components/StarRating'
import { SalesSummaryCard } from './admin/SalesSummaryCard'
import './MyShopPage.css'

/** How one of the member's own listings reads on screen. */
function myListingState(listing: ApiListing): {
  label: string
  tone: string
} {
  if (listing.moderation_status === 'pending_screening')
    return { label: 'Waiting for approval', tone: 'yellow' }
  if (listing.moderation_status === 'needs_review')
    return { label: 'Needs review', tone: 'yellow' }
  if (listing.moderation_status === 'rejected')
    return { label: 'Rejected', tone: 'red' }
  if (listing.moderation_status === 'draft') return { label: 'Draft', tone: 'navy' }
  if (listing.availability_status === 'sold') return { label: 'Sold', tone: 'navy' }
  if (listing.availability_status !== 'available')
    return { label: 'Unavailable', tone: 'navy' }
  return { label: 'Live', tone: 'green' }
}

export function MyShopPage() {
  const {
    db,
    currentAccount,
    isStaffUser,
    shopTab,
    setShopTab,
    byId,
    acctByEmail,
    ratingOf,
    salesIndex,
    startEditListing,
    toggleSellerListingPause,
    deleteSellerListing,
    toggleHideOfficialProduct,
    deleteOfficialProduct,
    respondSellerRequest,
    openSellerRequestChat,
    toggleChecklist,
    continueSellerSetup,
    confirmDeleteReview,
    openModal,
    setDraft,
    setListStep,
    myListings,
    refreshMyListings,
    apiOrders,
    setOrderPaymentMethod,
    refreshOrders,
    actOnOrder,
    openThreadWith,
    toast,
  } = useTindahan()

  const [proofPhotos, setProofPhotos] = useState<Record<string, string[]>>({})
const [proofMeta, setProofMeta] = useState<Record<string, { name: string; sizeBytes: number }>>({})

  const [shopTabDropdownOpen, setShopTabDropdownOpen] = useState(false)
  const shopTabDropdownRef = useRef<HTMLDivElement>(null)

  // Close shop tab dropdown on click outside or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        shopTabDropdownOpen &&
        shopTabDropdownRef.current &&
        !shopTabDropdownRef.current.contains(e.target as Node)
      ) {
        setShopTabDropdownOpen(false)
      }
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && shopTabDropdownOpen) {
        setShopTabDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [shopTabDropdownOpen])

// Incoming orders: new / accepted / past filter + overflow menu state
const [reqFilter, setReqFilter] = useState<'new' | 'accepted' | 'past'>('new')
const [openMenuId, setOpenMenuId] = useState<string | null>(null)

// Close overflow menu on click outside or Escape
useEffect(() => {
  const handleClickOutside = (e: MouseEvent) => {
    if (openMenuId) {
      const t = e.target as Element
      if (!t.closest('.shop-req-menu') && !t.closest('.shop-req-more')) {
        setOpenMenuId(null)
      }
    }
  }
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && openMenuId) {
      setOpenMenuId(null)
    }
  }
  document.addEventListener('mousedown', handleClickOutside)
  document.addEventListener('keydown', handleEscape)
  return () => {
    document.removeEventListener('mousedown', handleClickOutside)
    document.removeEventListener('keydown', handleEscape)
  }
}, [openMenuId])

// Product overflow menu state + close handler
const [openProdMenuId, setOpenProdMenuId] = useState<string | null>(null)
const [openBottomSheetId, setOpenBottomSheetId] = useState<string | null>(null)
const [openReqSheetId, setOpenReqSheetId] = useState<string | null>(null)
const [prodFilter, setProdFilter] = useState<'all' | 'active' | 'hidden'>('all')

// Close product overflow menu / bottom sheet on click outside or Escape
useEffect(() => {
  const handleClickOutside = (e: MouseEvent) => {
    if (openProdMenuId) {
      const t = e.target as Element
      if (!t.closest('.shop-prod-menu') && !t.closest('.shop-prod-more')) {
        setOpenProdMenuId(null)
      }
    }
  }
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && openProdMenuId) {
      setOpenProdMenuId(null)
    }
  }
  document.addEventListener('mousedown', handleClickOutside)
  document.addEventListener('keydown', handleEscape)
  return () => {
    document.removeEventListener('mousedown', handleClickOutside)
    document.removeEventListener('keydown', handleEscape)
  }
}, [openProdMenuId])

// Lock body scroll while mobile bottom sheet is open + close on Escape
useEffect(() => {
  const isSheetOpen = openBottomSheetId !== null || openReqSheetId !== null
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isSheetOpen) {
      setOpenBottomSheetId(null)
      setOpenReqSheetId(null)
    }
  }

  const prevOverflows = new Map<HTMLElement, string>()
  const lockEls: HTMLElement[] = [document.body, document.documentElement]
  const main =
    document.querySelector('main, .app-main, .shell-main') as HTMLElement | null
  if (main) lockEls.push(main)

  if (isSheetOpen) {
    lockEls.forEach((el) => {
      prevOverflows.set(el, el.style.overflow)
      el.style.overflow = 'hidden'
    })
  }

  document.addEventListener('keydown', handleEscape)
  return () => {
    lockEls.forEach((el) => {
      el.style.overflow = prevOverflows.get(el) ?? ''
    })
    document.removeEventListener('keydown', handleEscape)
  }
}, [openBottomSheetId, openReqSheetId])

  if (!currentAccount) return null

  const sellerList = currentAccount.sellerList || []
  const sellerReq = currentAccount.sellerReq || []
  // Requests that reached the server. These are what the seller actually
  // receives; the prototype's sellerReq only ever holds same-browser rows.
  const incomingApi = apiOrders.filter(
    (o) => o.seller_email === currentAccount.email,
  )
  const openApi = incomingApi.filter((o) => o.is_open)

  const views = sellerList.reduce((a, l) => a + l.views, 0)
  const reqs = sellerList.reduce((a, l) => a + l.req, 0)
  const rate = views ? Math.round((reqs / views) * 100) + '%' : '0%'
  const openReqs = sellerReq.filter(
    (r) => r.state === 'new' || r.state === 'accepted',
  )
  const newReqs = sellerReq.filter((r) => r.state === 'new')
  const acceptedReqs = sellerReq.filter((r) => r.state === 'accepted')
  const pastReqs = sellerReq.filter(
    (r) => r.state === 'done' || r.state === 'declined',
  )
  const activeReqs =
    reqFilter === 'new'
      ? newReqs
      : reqFilter === 'accepted'
        ? acceptedReqs
        : pastReqs
  const emptyMsg =
    reqFilter === 'new'
      ? 'No new requests waiting to be accepted.'
      : reqFilter === 'accepted'
        ? 'No orders currently awaiting pickup or delivery.'
        : 'Completed and declined requests are kept here.'
  const completedCount = sellerReq.filter((r) => r.state === 'done').length
  const pendingApproval = sellerList.filter((l) => l.status === 'Pending approval')
  const rejected = sellerList.filter((l) => l.status === 'Rejected')
  const maxViews = Math.max(1, ...sellerList.map((l) => l.views))

  const sellerKey = isStaffUser ? 'official' : currentAccount.email
  const sellerRating = ratingOf('seller', sellerKey)
  const myListingIds = useMemo(
    () =>
      new Set([
        ...db.userListings
          .filter((l) => l.ownerEmail === currentAccount.email)
          .map((l) => l.lid),
        ...(isStaffUser ? db.official.map((p) => p.id) : []),
      ]),
    [db.userListings, db.official, currentAccount.email, isStaffUser],
  )

  const shopReviews = useMemo(
    () =>
      db.reviews
        .filter(
          (r) =>
            (r.kind === 'seller' && r.sellerKey === sellerKey) ||
            (r.kind === 'item' && r.pid && myListingIds.has(r.pid)),
        )
        .sort((a, b) => b.ts - a.ts),
    [db.reviews, sellerKey, myListingIds],
  )

  const sellerDirectReviews = useMemo(
    () => db.reviews.filter((r) => r.kind === 'seller' && r.sellerKey === sellerKey),
    [db.reviews, sellerKey],
  )

  const totalListingsCount = isStaffUser
    ? db.official.length + sellerList.filter((l) => !db.official.some((o) => o.id === l.lid)).length
    : sellerList.length
  const studentListings = isStaffUser
    ? sellerList.filter((l) => !db.official.some((o) => o.id === l.lid))
    : sellerList

  const renderReqRow = (r: (typeof sellerReq)[number]) => {
  const menuOpen = openMenuId === r.id

  return (
    <div
      key={r.id}
      className={`shop-req-row ${r.state}`}
      style={
        menuOpen
          ? { position: 'relative', zIndex: 50 }
          : { position: 'relative', zIndex: 'auto' }
      }
    >
      <div className="col buyer">{r.who}</div>
      <div className="col item">{r.what}</div>
      <div className="col meetup" title={r.when}>
        {r.when}
      </div>
      <div className="col total"><b className="tnum">{peso(r.amt)}</b></div>
      <div className="col shop-req-actions">
        <div className="row wrap" style={{ gap: 6 }}>
          {r.state === 'new' ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setOpenMenuId(null)
                respondSellerRequest(r.id, 'accept')
              }}
            >
              Accept
            </button>
          ) : r.state === 'accepted' ? (
            <span className="pill yellow">
              {r.fulfillment === 'delivery' ? 'Awaiting delivery' : 'Awaiting pickup'}
            </span>
          ) : r.state === 'done' ? (
            <span className="pill green">
              {r.fulfillment === 'delivery' ? 'Delivered' : 'Picked up'}
            </span>
          ) : (
            <span className="pill red">Declined</span>
          )}
          <div className="shop-req-more-wrap">
            <button
              type="button"
              className="shop-req-more"
              aria-label="More actions"
              onClick={(e) => {
                e.stopPropagation()
                if (
                  typeof window !== 'undefined' &&
                  window.matchMedia('(max-width: 768px)').matches
                ) {
                  setOpenMenuId(null)
                  setOpenReqSheetId(r.id)
                } else {
                  setOpenMenuId(menuOpen ? null : r.id)
                }
              }}
            >
              •••
            </button>
            {menuOpen &&
              typeof window !== 'undefined' &&
              !window.matchMedia('(max-width: 768px)').matches && (
              <div className="shop-req-menu">
                <button
                  type="button"
                  className="shop-req-menu-item"
                  onClick={() => {
                    setOpenMenuId(null)
                    openSellerRequestChat(r.id)
                  }}
                >
                  <Icon name="msg" size="sm" />
                  <span className="menu-item-label">Message</span>
                </button>
                <button
                  type="button"
                  className="shop-req-menu-item"
                  onClick={() => {
                    setOpenMenuId(null)
                    openModal({
                      kind: 'order-report',
                      orderId: r.orderId,
                      role: 'seller',
                      targetEmail: r.buyerEmail,
                      targetName: r.who,
                      itemTitle: r.what,
                    })
                  }}
                >
                  <Icon name="flag" size="sm" />
                  <span className="menu-item-label">Report buyer</span>
                </button>
                {r.state === 'new' && (
                  <button
                    type="button"
                    className="shop-req-menu-item shop-req-menu-item-danger"
                    onClick={() => {
                      setOpenMenuId(null)
                      respondSellerRequest(r.id, 'decline')
                    }}
                  >
                    <Icon name="x" size="sm" />
                    <span className="menu-item-label">Decline</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {r.state === 'accepted' && (
        <div className="shop-proof-panel">
          <div className="shop-proof-header">
            <b>
              {r.fulfillment === 'delivery' ? 'Delivery proof' : 'Pickup proof'}
            </b>
            <p className="tiny muted">
              Add one photo of the handover to mark this order as{' '}
              {r.fulfillment === 'delivery' ? 'delivered' : 'picked up'}.
            </p>
          </div>
          <div className="shop-proof-bar">
            {proofPhotos[r.id]?.length ? (
              <div className="shop-proof-file">
                <img src={imgSrc(proofPhotos[r.id][0])} alt="Proof" />
                <div className="shop-proof-file-info">
                  <span className="shop-proof-file-name">
                    {proofMeta[r.id]?.name || 'handover photo'}
                  </span>
                  <span className="shop-proof-file-size">
                    {(proofMeta[r.id]?.sizeBytes ?? 0) / 1048576 > 1
                      ? ((proofMeta[r.id]?.sizeBytes ?? 0) / 1048576).toFixed(1) + ' MB'
                      : ((proofMeta[r.id]?.sizeBytes ?? 0) / 1024).toFixed(0) + ' KB'}
                  </span>
                </div>
                <button
                  type="button"
                  className="shop-proof-remove"
                  aria-label="Remove photo"
                  onClick={() => {
                    setOpenMenuId(null)
                    setProofPhotos((prev) => {
                      const next = { ...prev }
                      delete next[r.id]
                      return next
                    })
                    setProofMeta((prev) => {
                      const next = { ...prev }
                      delete next[r.id]
                      return next
                    })
                  }}
                >
                  ×
                </button>
              </div>
            ) : (
              <label className="shop-proof-drop">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  id={`handover-photo-${r.id}`}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    void imgAdd(file).then(({ id, err }) => {
                      if (err) {
                        toast(err)
                        return
                      }
                      if (!id) return
                      setProofPhotos((prev) => ({ ...prev, [r.id]: [id] }))
                      setProofMeta((prev) => ({
                        ...prev,
                        [r.id]: { name: file.name, sizeBytes: file.size },
                      }))
                    })
                  }}
                />
                <Icon name="img" size="sm" style={{ flex: 'none', color: 'var(--muted)' }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <b>Add handover photo</b>
                  <span className="tiny muted">
                    JPEG, PNG or WebP · up to 5 MB
                  </span>
                </div>
              </label>
            )}
            <button
              type="button"
              className={`shop-proof-submit ${
                !proofPhotos[r.id]?.length ? 'disabled' : ''
              }`.trim()}
              disabled={!proofPhotos[r.id]?.length}
              onClick={() => {
                setOpenMenuId(null)
                respondSellerRequest(r.id, 'done', proofPhotos[r.id]?.[0] || null)
              }}
            >
              {r.fulfillment === 'delivery'
                ? 'Mark as delivered'
                : 'Mark as picked up'}
            </button>
          </div>
        </div>
      )}
      {openReqSheetId === r.id && (
        <ShopReqBottomSheet
          onClose={() => setOpenReqSheetId(null)}
          onMessage={() => openSellerRequestChat(r.id)}
          onReport={() =>
            openModal({
              kind: 'order-report',
              orderId: r.orderId,
              role: 'seller',
              targetEmail: r.buyerEmail,
              targetName: r.who,
              itemTitle: r.what,
            })
          }
          onDecline={() => respondSellerRequest(r.id, 'decline')}
          buyerName={r.who}
          itemTitle={r.what}
          canDecline={r.state === 'new'}
        />
      )}
    </div>
  )
}

  const shopTabs = [
    ['overview', 'Overview', ''],
    [
      'orders',
      'Incoming orders',
      newReqs.length ? `${newReqs.length} new` : String(openApi.length || openReqs.length),
    ],
    [
      'listings',
      isStaffUser ? 'Official store products' : 'Listings',
      String(totalListingsCount),
    ],
    ['reviews', 'Shop ratings', String(shopReviews.length)],
  ] as const
  const activeShopTab = shopTabs.find((t) => t[0] === shopTab) || shopTabs[0]

  return (
    <>
      <div className="row between wrap">
        <div>
          <span className="eyebrow">{isStaffUser ? 'ADMIN | RTU SHOP' : 'MY SHOP'}</span>
          <h1>{isStaffUser ? 'Admin | RTU Shop' : 'Seller dashboard'}</h1>
          <p className="muted small">
            {isStaffUser
              ? 'Manage Official RTU Store products, publish new official items via Admin | Sell an Item, and review incoming requests.'
              : 'Track your listings, answer incoming meetup requests and see how your shop is doing.'}
          </p>
          <div className="small" style={{ marginTop: 4 }}>
            {isStaffUser ? 'Official RTU Store rating: ' : 'Your seller rating: '}
            <RatingText kind="seller" targetKey={sellerKey} />
          </div>
        </div>
      </div>

      {/* Shop tabs */}
      <div className="shop-tabs-desktop">
        <div className="tabs" role="tablist" aria-label="My shop sections">
          {shopTabs.map((t) => (
            <button
              key={t[0]}
              type="button"
              className={`tab ${shopTab === t[0] ? 'on' : ''}`.trim()}
              role="tab"
              aria-selected={shopTab === t[0]}
              onClick={() => setShopTab(t[0])}
            >
              {t[0] === 'orders' && openReqs.length > 0 && (
                <span className="tab-alert-dot" aria-hidden="true" />
              )}
              {t[1]}{' '}
              {t[2] !== '' && (
                <span className="tnum muted">
                  ({t[2]})
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="shop-tabs-mobile orders-tab-dropdown" ref={shopTabDropdownRef}>
        <button
          type="button"
          className="orders-tab-trigger"
          aria-haspopup="listbox"
          aria-expanded={shopTabDropdownOpen}
          onClick={(e) => {
            e.stopPropagation()
            setShopTabDropdownOpen((prev) => !prev)
          }}
        >
          <span className="orders-tab-label">
            {activeShopTab[1]}
            {activeShopTab[2] !== '' && (
              <span className="orders-tab-count">{activeShopTab[2]}</span>
            )}
          </span>
          <Icon name="chev" size="sm" className="orders-tab-chevron" />
        </button>
        {shopTabDropdownOpen && (
          <div
            className="orders-tab-menu"
            role="listbox"
            onClick={(e) => e.stopPropagation()}
          >
            {shopTabs.map((t) => (
              <button
                key={t[0]}
                type="button"
                className={`orders-tab-option ${shopTab === t[0] ? 'active' : ''}`.trim()}
                role="option"
                aria-selected={shopTab === t[0]}
                onClick={() => {
                  setShopTab(t[0])
                  setShopTabDropdownOpen(false)
                }}
              >
                <span className="orders-tab-option-label">{t[1]}</span>
                {t[2] !== '' && (
                  <span className="orders-tab-option-count">({t[2]})</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Overview tab */}
      {shopTab === 'overview' && (
        <>
          {pendingApproval.length > 0 && (
            <div className="note" role="status">
              <Icon name="clock" />
              <span>
                <b>
                  {pendingApproval.length} listing
                  {pendingApproval.length === 1 ? ' is' : 's are'} waiting for staff approval:
                </b>{' '}
                {pendingApproval.map((l) => l.name).join(', ')}. Buyers will see{' '}
                {pendingApproval.length === 1 ? 'it' : 'them'} once a moderator approves{' '}
                {pendingApproval.length === 1 ? 'it' : 'them'}.
              </span>
            </div>
          )}

          {rejected.length > 0 && (
            <div
              className="note"
              role="status"
              style={{ background: 'var(--red-bg)', borderColor: 'transparent' }}
            >
              <Icon name="info" />
              <span>
                <b>
                  {rejected.length} listing{rejected.length === 1 ? ' was' : 's were'} not approved:
                </b>{' '}
                {rejected.map((l) => l.name).join(', ')}. Check your Messages inbox or notifications to read the administrator’s review and reply.
              </span>
            </div>
          )}

          <SalesSummaryCard sellerReq={sellerReq} />

          {/* 4 KPI cards matching prototype SCREENS.seller */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
              gap: 12,
            }}
          >
            {(
              isStaffUser
                ? ([
                    [
                      'Official products on sale',
                      `${db.official.filter((p) => !p.hidden).length} of ${db.official.length}`,
                      'Live in the Official RTU Store',
                    ],
                    [
                      'Listing views',
                      String(views),
                      views ? 'From students who opened items' : 'Tracked across store items',
                    ],
                    [
                      'Open store requests',
                      String(
                        db.txn.filter(
                          (t) =>
                            t.type === 'official' &&
                            !t.sellerEmail &&
                            (t.status === 'Pending' || t.status === 'Confirmed'),
                        ).length,
                      ),
                      'Managed in Store orders',
                    ],
                    ['Completed pickups', String(completedCount), 'Confirmed on campus'],
                  ] as const)
                : ([
                    [
                      'Listing views',
                      String(views),
                      views ? 'From students who opened your items' : 'Views appear once approved',
                    ],
                    [
                      'Request rate',
                      rate,
                      reqs ? `${reqs} request${reqs === 1 ? '' : 's'} received` : 'No requests yet',
                    ],
                    [
                      'Open orders',
                      String(openReqs.length),
                      openReqs.length ? 'Waiting in Incoming orders' : 'Nothing waiting',
                    ],
                    ['Completed pickups', String(completedCount), 'Confirmed on campus'],
                  ] as const)
            ).map((k) => (
              <div key={k[0]} className="card stack" style={{ gap: 4 }}>
                <span className="small muted">{k[0]}</span>
                <b className="tnum" style={{ fontSize: 24 }}>
                  {k[1]}
                </b>
                <span className="tiny" style={{ color: 'var(--green)' }}>
                  {k[2]}
                </span>
              </div>
            ))}
          </div>

          {/* Requests from other students. These live on the server, which is
              what makes them appear here at all — they used to be written into
              the buyer's own browser and never arrived. */}
          {(() => {
            const incoming = apiOrders.filter(
              (o) => o.seller_email === currentAccount.email,
            )
            if (!incoming.length) return null
            return (
              <div className="card stack">
                <div className="row between">
                  <b>Incoming requests</b>
                  <span className="tiny muted">{incoming.length} total</span>
                </div>
                <div className="stack" style={{ gap: 10 }}>
                  {incoming.map((order) => (
                    <div
                      key={order.reference}
                      className="row between wrap small"
                      style={{ gap: 8 }}
                    >
                      <span style={{ overflowWrap: 'anywhere', flex: 1 }}>
                        <b>{order.reference}</b> · {order.buyer_name} ·{' '}
                        {order.lines
                          .map((l) => `${l.quantity} × ${l.title}`)
                          .join(', ')}{' '}
                        · {peso(Number(order.total_amount))}{' '}
                        <span className="tiny muted">
                          {order.meetup_place || 'Pickup'}
                        </span>
                      </span>
                      <span
                        className={`pill ${
                          order.status === 'requested'
                            ? 'yellow'
                            : order.status === 'accepted'
                              ? 'green'
                              : order.status === 'completed'
                                ? 'navy'
                                : 'red'
                        }`}
                      >
                        {order.status_display}
                      </span>
                      {order.status === 'requested' && (
                        <>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => void actOnOrder(order.reference, 'accepted')}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="btn ghost sm"
                            onClick={() => void actOnOrder(order.reference, 'declined')}
                          >
                            Decline
                          </button>
                        </>
                      )}
                      {order.status === 'accepted' && (
                        <button
                          type="button"
                          className={`btn sm ${order.awaiting_confirmation === 'seller' ? '' : 'ghost'}`.trim()}
                          onClick={() => void actOnOrder(order.reference, 'completed')}
                        >
                          {order.awaiting_confirmation === 'seller'
                            ? 'The buyer confirmed — confirm the handover'
                            : 'I handed the item over'}
                        </button>
                      )}
                      {order.status === 'accepted' && order.awaiting_confirmation === 'buyer' && (
                        <span className="pill">Waiting for the buyer to confirm</span>
                      )}
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => void refreshOrders()}
                >
                  Refresh
                </button>
              </div>
            )
          })()}

          {/* The marketplace only shows published rows, so a listing that is
              still waiting for approval would otherwise disappear from the
              seller's view the moment they posted it. */}
          <div className="card stack">
            <div className="row between">
              <b>My listings</b>
              <span className="tiny muted">
                {myListings.length
                  ? `${myListings.length} total`
                  : 'Nothing posted yet'}
              </span>
            </div>
            {myListings.length ? (
              <>
                <div className="stack" style={{ gap: 10 }}>
                  {myListings.map((listing) => {
                    const state = myListingState(listing)
                    return (
                      <div
                        key={listing.slug}
                        className="row between small"
                        style={{ gap: 10 }}
                      >
                        <span style={{ overflowWrap: 'anywhere', flex: 1 }}>
                          {listing.title}
                          <span className="tiny muted">
                            {' '}
                            · {peso(Number(listing.price))}
                          </span>
                        </span>
                        <span className={`pill ${state.tone}`}>{state.label}</span>
                        {listing.moderation_status === 'rejected' && (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => navigate(`appeal?kind=listing&id=${listing.id}`)}
                          >
                            Appeal
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() => {
                            navigate(`product?id=${API_ID_PREFIX}${listing.slug}`)
                          }}
                        >
                          Open
                        </button>
                      </div>
                    )
                  })}
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => void refreshMyListings()}
                >
                  Refresh
                </button>
              </>
            ) : (
              <p className="small muted">
                A listing appears here the moment you post it, and stays while it
                waits for approval.
              </p>
            )}
          </div>

          {/* Requirement #1: Removed ADMIN | RTU Shop Guide for staff; keep First-time seller guide for students */}
          {isStaffUser ? (
            <div className="card stack">
              <div className="row between">
                <b>Views by listing</b>
                <span className="tiny muted">Since you posted each item</span>
              </div>
              {sellerList.length ? (
                <div className="stack" style={{ gap: 10 }}>
                  {sellerList.map((l, i) => (
                    <div key={`${l.lid || l.name}-${i}`} className="stack" style={{ gap: 4 }}>
                      <div className="row between small">
                        <span style={{ overflowWrap: 'anywhere' }}>
  <ItemTitleWithVariant title={l.name} />
</span>
                        <span className="tnum muted">
                          {l.views} view{l.views === 1 ? '' : 's'} · {l.req} req
                        </span>
                      </div>
                      <div style={{ height: 8, background: 'var(--soft)', borderRadius: 6 }}>
                        <div
                          style={{
                            width: `${Math.round((l.views / maxViews) * 100)}%`,
                            height: 8,
                            background: 'var(--blue)',
                            borderRadius: 6,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="small muted">
                  Post a listing to see how many students view and request it.
                </p>
              )}
            </div>
          ) : (
            <div className="seller-overview-two two">
              <div
                className="card stack"
                style={{ background: 'var(--navy)', color: '#fff', border: 0 }}
              >
                <span className="pill yellow" style={{ alignSelf: 'flex-start' }}>
                  First-time seller guide
                </span>
                <h3>Build trust from your first listing</h3>
                <p className="small" style={{ opacity: 0.85 }}>
                  Finish these three quick steps so buyers know who they are meeting.
                </p>
                {(
                  [
                    ['profile', 'Profile verified (RTU email & student ID)'],
                    ['pickup', 'Pickup location added'],
                    ['rules', 'Read prohibited items guide'],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="check" style={{ color: '#fff' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(currentAccount.checklist[k])}
                      onChange={(e) => toggleChecklist(k, e.target.checked)}
                    />
                    {label}
                  </label>
                ))}
                <button
                  type="button"
                  className="btn yellow block"
                  onClick={continueSellerSetup}
                >
                  Continue setup
                </button>
              </div>

              <div className="card stack">
                <div className="row between">
                  <b>Views by listing</b>
                  <span className="tiny muted">Since you posted each item</span>
                </div>
                {sellerList.length ? (
                  <div className="stack" style={{ gap: 10 }}>
                    {sellerList.map((l, i) => (
                      <div key={`${l.lid || l.name}-${i}`} className="stack" style={{ gap: 4 }}>
                        <div className="row between small">
                          <span style={{ overflowWrap: 'anywhere' }}>
  <ItemTitleWithVariant title={l.name} />
</span>
                          <span className="tnum muted">
                            {l.views} view{l.views === 1 ? '' : 's'} · {l.req} req
                          </span>
                        </div>
                        <div style={{ height: 8, background: 'var(--soft)', borderRadius: 6 }}>
                          <div
                            style={{
                              width: `${Math.round((l.views / maxViews) * 100)}%`,
                              height: 8,
                              background: 'var(--blue)',
                              borderRadius: 6,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted">
                    Post a listing to see how many students view and request it.
                  </p>
                )}
              </div>
            </div>
          )}

          {openApi.length > 0 && (
            <div className="card stack">
              <div className="row between wrap">
                <b>Incoming orders waiting for you ({openApi.length})</b>
                <button
                  type="button"
                  className="link"
                  onClick={() => setShopTab('orders')}
                >
                  Open Incoming orders
                </button>
              </div>
              {openApi.slice(0, 3).map((order) => (
                <div key={order.reference} className="row between wrap small" style={{ gap: 8 }}>
                  <span style={{ overflowWrap: 'anywhere', flex: 1 }}>
                    <b>{order.reference}</b> · {order.buyer_name} ·{' '}
                    {order.lines.map((l) => `${l.quantity} × ${l.title}`).join(', ')}
                  </span>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => void actOnOrder(order.reference, 'accepted')}
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => void actOnOrder(order.reference, 'declined')}
                  >
                    Decline
                  </button>
                  {order.is_open && <ExpiryNote expiresAt={order.expires_at} />}
                  {order.is_open ? (
                    <select
                      className="input"
                      aria-label="Payment method"
                      value={order.payment_method}
                      onChange={(e) =>
                        void setOrderPaymentMethod(
                          order.reference,
                          e.target.value as 'cash' | 'p2p',
                        )
                      }
                    >
                      <option value="cash">Cash at meet-up</option>
                      <option value="p2p">Transfer to buyer</option>
                    </select>
                  ) : (
                    <span className="tiny muted">{order.payment_method_display}</span>
                  )}
                  {order.buyer_contact ? (
                    <a
                      className="pill green"
                      href={`tel:${order.buyer_contact}`}
                      title="Shared while the order is accepted"
                    >
                      {order.buyer_contact}
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() =>
                      void openThreadWith({
                        buyerEmail: order.buyer_email,
                        listingSlug: order.lines[0]?.listing_slug || null,
                      })
                    }
                  >
                    Message
                  </button>
                </div>
              ))}
            </div>
          )}

          {openReqs.length > 0 && (
            <div className="card stack">
              <div className="row between wrap">
                <b>Incoming orders waiting for you ({openReqs.length})</b>
                <button
                  type="button"
                  className="link"
                  onClick={() => setShopTab('orders')}
                >
                  Open Incoming orders
                </button>
              </div>
              {openReqs.slice(0, 3).map(renderReqRow)}
            </div>
          )}
        </>
      )}

      {/* Incoming orders tab */}
      {shopTab === 'orders' && (
        <>
          <SalesHistoryCard
            orders={apiOrders}
            sellerEmail={currentAccount.email}
          />
          <div className="card stack">
            <div className="row between wrap">
              <div>
                <b>Open orders and meetup requests</b>
                <p className="small muted">
                  Accept to confirm the campus meetup, or message the buyer to agree on a time.
                </p>
              </div>
              <span className="pill">{openApi.length || openReqs.length} open</span>
            </div>
            {incomingApi.length ? (
              <div className="stack" style={{ gap: 10 }}>
                {incomingApi.map((order) => (
                  <div
                    key={order.reference}
                    className="row between wrap small"
                    style={{ gap: 8 }}
                  >
                    <span style={{ overflowWrap: 'anywhere', flex: 1 }}>
                      <b>{order.reference}</b> · {order.buyer_name} ·{' '}
                      {order.lines
                        .map((l) => `${l.quantity} × ${l.title}`)
                        .join(', ')}{' '}
                      · {peso(Number(order.total_amount))}{' '}
                      <span className="tiny muted">
                        {order.meetup_place || 'Pickup'}
                      </span>
                    </span>
                    <span
                      className={`pill ${
                        order.status === 'requested'
                          ? 'yellow'
                          : order.status === 'accepted'
                            ? 'green'
                            : order.status === 'completed'
                              ? 'navy'
                              : 'red'
                      }`}
                    >
                      {order.status_display}
                    </span>
                    {order.status === 'requested' && (
                      <>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => void actOnOrder(order.reference, 'accepted')}
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          className="btn ghost sm"
                          onClick={() => void actOnOrder(order.reference, 'declined')}
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {order.status === 'accepted' && (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => void actOnOrder(order.reference, 'completed')}
                      >
                        Mark completed
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() =>
                        void openThreadWith({
                          buyerEmail: order.buyer_email,
                          listingSlug: order.lines[0]?.listing_slug || null,
                        })
                      }
                    >
                      Message
                    </button>
                  </div>
                ))}
              </div>
            ) : openReqs.length ? (
              openReqs.map(renderReqRow)
            ) : (
              <p className="small muted">
                No open requests right now. When a student reserves one of your items or services,
                it appears here.
              </p>
            )}
          </div>

          <div className="card shop-req-card">
          <div className="shop-req-bar">
            <div className="shop-req-title">
              <b>Incoming orders</b>
              <p className="small muted">
                Accept to confirm the campus meetup, or message the buyer to agree on a time.
              </p>
            </div>
            <div className="shop-req-seg" role="segmentgroup" aria-label="Request filter">
              <button
                type="button"
                className={`shop-req-seg-btn ${reqFilter === 'new' ? 'active' : ''}`.trim()}
                aria-pressed={reqFilter === 'new'}
                onClick={() => {
                  setOpenMenuId(null)
                  setReqFilter('new')
                }}
              >
                To accept · {newReqs.length}
              </button>
              <button
                type="button"
                className={`shop-req-seg-btn ${reqFilter === 'accepted' ? 'active' : ''}`.trim()}
                aria-pressed={reqFilter === 'accepted'}
                onClick={() => {
                  setOpenMenuId(null)
                  setReqFilter('accepted')
                }}
              >
                Awaiting pickup · {acceptedReqs.length}
              </button>
              <button
                type="button"
                className={`shop-req-seg-btn ${reqFilter === 'past' ? 'active' : ''}`.trim()}
                aria-pressed={reqFilter === 'past'}
                onClick={() => {
                  setOpenMenuId(null)
                  setReqFilter('past')
                }}
              >
                Past · {pastReqs.length}
              </button>
            </div>
          </div>

          <div className="shop-req-list">
            <div className="shop-req-head">
              <div className="col buyer">Buyer</div>
              <div className="col item">Item</div>
              <div className="col meetup">Meetup</div>
              <div className="col total">Total</div>
              <div className="col actions">Actions</div>
            </div>

            {activeReqs.length > 0 ? (
              activeReqs.map(renderReqRow)
            ) : (
              <p className="small muted">{emptyMsg}</p>
            )}
          </div>
        </div>
        </>
      )}

      {/* Listings tab */}
      {shopTab === 'listings' && (
        <div className="stack">
          {/* Requirement #2: Official RTU Store products rendered in the clean table UI matching Your listings */}
          {isStaffUser && (
            <>
              <div className="card stack shop-prod-card">
                <div className="shop-prod-bar">
                  <div className="shop-prod-title">
                    <b>Official RTU Store products</b>
                    <p className="small muted">
                      Edit, hide, or remove the products you've posted.
                    </p>
                  </div>
                  <div className="shop-req-seg" role="group" aria-label="Product filter">
                    <button
                      type="button"
                      className={`shop-req-seg-btn ${prodFilter === 'all' ? 'active' : ''}`.trim()}
                      aria-pressed={prodFilter === 'all'}
                      onClick={() => setProdFilter('all')}
                    >
                      All · {db.official.length}
                    </button>
                    <button
                      type="button"
                      className={`shop-req-seg-btn ${prodFilter === 'active' ? 'active' : ''}`.trim()}
                      aria-pressed={prodFilter === 'active'}
                      onClick={() => setProdFilter('active')}
                    >
                      On sale · {db.official.filter((p) => !p.hidden).length}
                    </button>
                    <button
                      type="button"
                      className={`shop-req-seg-btn ${prodFilter === 'hidden' ? 'active' : ''}`.trim()}
                      aria-pressed={prodFilter === 'hidden'}
                      onClick={() => setProdFilter('hidden')}
                    >
                      Hidden · {db.official.filter((p) => p.hidden).length}
                    </button>
                  </div>
                </div>

                {db.official.length ? (
                  <div className="shop-prod-list">
                    <div className="shop-prod-head">
                      <div className="col item">Item</div>
                      <div className="col status">Status</div>
                      <div className="col available">Available</div>
                      <div className="col sold">Sold</div>
                      <div className="col price">Price</div>
                      <div className="col shop-prod-actions">Actions</div>
                    </div>
                    {db.official
                      .filter((p) => {
                        if (prodFilter === 'active') return !p.hidden
                        if (prodFilter === 'hidden') return p.hidden
                        return true
                      })
                      .map((p) => {
                      const it = baoItemType(db.bao, p)
                      const typeName = it ? it.name : p.tag || 'Official'
                      const sl = sellerList.find((l) => l.lid === p.id)
                      const itemViews = sl ? sl.views : 0
                      const units = baoUnits(p)
                      const available = units.reduce((a, u) => a + u.available, 0)
                      const reserved = units.reduce((a, u) => a + baoReserved(u), 0)
                      const sold = salesIndex.get(p.id)?.units || 0
                      const menuOpen = openProdMenuId === p.id
                      const firstImg = p.imgs?.[0]
                      return (
                        <div
                          key={p.id}
                          className={`shop-prod-row ${menuOpen ? 'menu-open' : ''}`}
                          style={
                            menuOpen
                              ? { position: 'relative', zIndex: 50 }
                              : { position: 'relative', zIndex: 'auto' }
                          }
                        >
                          <div className="col item">
                            <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
                              <div className="shop-prod-thumb">
                                {firstImg ? (
                                  <img src={imgSrc(firstImg)} alt="Item" />
                                ) : (
                                  <div className="shop-prod-thumb-empty">
                                    <Icon name={typeName === 'Uniform' ? 'shirt' : 'tag'} />
                                  </div>
                                )}
                              </div>
                              <div className="shop-prod-item-info">
                                <b style={{ overflowWrap: 'anywhere' }}>{p.name}</b>
                                <span className="tiny muted shop-prod-subline shop-prod-hide-mobile">
                                  {typeName} · {itemViews} views
                                </span>
                                <div className="shop-prod-price-status shop-prod-hide-desktop">
                                  <b className="tnum shop-prod-price">{peso(p.price)}</b>
                                  <span
                                    className={`shop-status-dot ${
                                      p.hidden ? 'hidden' : 'active'
                                    }`}
                                  >
                                    <span className="shop-status-indicator" style={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block' }} />
                                    {p.hidden ? 'Hidden' : 'On sale'}
                                  </span>
                                </div>
                                <span className="shop-prod-meta shop-prod-hide-desktop">
                                  {available} available
                                  {reserved > 0 && (
                                    <>
                                      · <span className="shop-reserved-inline">{reserved} reserved</span>
                                    </>
                                  )}
                                  · {sold} sold
                                </span>
                              </div>
                            </div>
                          </div>
                          <div className="col status shop-prod-hide-mobile">
                            <span
                              className={`shop-status-dot ${
                                p.hidden ? 'hidden' : 'active'
                              }`}
                            >
                              <span className="shop-status-indicator" style={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block' }} />
                              {p.hidden ? 'Hidden' : 'On sale'}
                            </span>
                          </div>
                          <div className="col available shop-prod-hide-mobile">
                            <span className="shop-prod-stat-label">Available</span>
                            <div>
                              <b className="tnum">{available.toLocaleString()}</b>
                              {reserved > 0 && (
                                <span className="shop-reserved-note">
                                  {reserved} reserved
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="col sold shop-prod-hide-mobile">
                            <span className="shop-prod-stat-label">Sold</span>
                            <span className="tnum">{sold}</span>
                          </div>
                          <div className="col price shop-prod-hide-mobile">
                            <span className="shop-prod-stat-label">Price</span>
                            <b className="tnum">{peso(p.price)}</b>
                          </div>
                          <div className="col shop-prod-actions">
                            <div className="shop-prod-more-wrap">
                              <button
                                type="button"
                                className="shop-prod-more"
                                aria-label="More actions"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches) {
                                    setOpenProdMenuId(null)
                                    setOpenBottomSheetId(p.id)
                                  } else {
                                    setOpenProdMenuId(menuOpen ? null : p.id)
                                  }
                                }}
                              >
                                •••
                              </button>
                              {menuOpen && typeof window !== 'undefined' && window.matchMedia('(min-width: 769px)').matches && (
                                <div className="shop-prod-menu">
                                <button
                                  type="button"
                                  className="shop-prod-menu-item"
                                  onClick={() => {
                                    setOpenProdMenuId(null)
                                    navigate(`product?id=${p.id}`)
                                  }}
                                >
                                  <Icon name="external" size="sm" />
                                  <span className="menu-item-label">View</span>
                                </button>
                                <button
                                  type="button"
                                  className="shop-prod-menu-item"
                                  onClick={() => {
                                    setOpenProdMenuId(null)
                                    startEditListing(p.id)
                                  }}
                                >
                                  <Icon name="edit" size="sm" />
                                  <span className="menu-item-label">Edit</span>
                                </button>
                                <button
                                  type="button"
                                  className="shop-prod-menu-item"
                                  onClick={() => {
                                    setOpenProdMenuId(null)
                                    toggleHideOfficialProduct(p.id)
                                  }}
                                >
                                  <Icon name={p.hidden ? 'eye' : 'eyeoff'} size="sm" />
                                  <span className="menu-item-label">
                                    {p.hidden ? 'Publish' : 'Hide'}
                                  </span>
                                </button>
                                <hr className="shop-prod-menu-hr" />
                                <button
                                  type="button"
                                  className="shop-prod-menu-item shop-prod-menu-item-danger"
                                  onClick={() => {
                                    setOpenProdMenuId(null)
                                    deleteOfficialProduct(p.id)
                                  }}
                                >
                                  <Icon name="trash" size="sm" />
                                  <span className="menu-item-label">Remove</span>
                                </button>
                              </div>
                            )}
                            </div>
                            {openBottomSheetId === p.id ? (
                              <ShopProdBottomSheet
                                onClose={() => setOpenBottomSheetId(null)}
                                onEdit={() => {
                                  setOpenBottomSheetId(null)
                                  startEditListing(p.id)
                                }}
                                onView={() => {
                                  setOpenBottomSheetId(null)
                                  navigate(`product?id=${p.id}`)
                                }}
                                onToggleHide={() => {
                                  setOpenBottomSheetId(null)
                                  toggleHideOfficialProduct(p.id)
                                }}
                                onRemove={() => {
                                  setOpenBottomSheetId(null)
                                  deleteOfficialProduct(p.id)
                                }}
                                itemName={p.name}
                                isHidden={!!p.hidden}
                              />
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="small muted">
                    No official products yet. Use “Admin | Sell an Item” to post an official
                    product.
                  </p>
                )}
                <button
                  type="button"
                  className="btn shop-prod-bottom-cta shop-prod-hide-desktop"
                  onClick={() => {
                    setDraft((prev) => (prev.editLid ? prev : { ...prev, type: 'product' }))
                    setListStep(1)
                    navigate('create')
                  }}
                >
                  <Icon name="plus" size="sm" />
                  Add product
                </button>
              </div>
            </>
          )}

          {/* Standard Listings table (for students, or any additional services posted by staff) */}
          {(!isStaffUser ||
            sellerList.some((l) => !db.official.some((o) => o.id === l.lid))) && (
            <div className="card stack shop-prod-card">
              <div className="shop-prod-bar">
                <div className="shop-prod-title">
                  <b>{isStaffUser ? 'Your services & other listings' : 'Your listings'}</b>
                  <p className="small muted">
                    Products and services you have posted. Edit details, pause or remove an item at
                    any time.
                  </p>
                </div>
                <div className="shop-req-seg" role="group" aria-label="Listing filter">
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'all' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'all'}
                    onClick={() => setProdFilter('all')}
                  >
                    All · {studentListings.length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'active' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'active'}
                    onClick={() => setProdFilter('active')}
                  >
                    Active · {studentListings.filter((l) => l.status === 'Active').length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'hidden' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'hidden'}
                    onClick={() => setProdFilter('hidden')}
                  >
                    Paused · {studentListings.filter((l) => l.status !== 'Active').length}
                  </button>
                </div>
              </div>

              {sellerList.filter((l) => !isStaffUser || !db.official.some((o) => o.id === l.lid))
                .length ? (
                <div className="shop-prod-list">
                  <div className="shop-prod-head">
                    <div className="col item">Item</div>
                    <div className="col status">Status</div>
                    <div className="col available">Available</div>
                    <div className="col sold">Sold</div>
                    <div className="col price">Price</div>
                    <div className="col shop-prod-actions">Actions</div>
                  </div>
                  {sellerList
                    .filter((l) => {
                      if (isStaffUser && db.official.some((o) => o.id === l.lid)) return false
                      if (prodFilter === 'active') return l.status === 'Active'
                      if (prodFilter === 'hidden') return l.status !== 'Active'
                      return true
                    })
                    .map((l, i) => {
                    const p = l.lid ? byId(l.lid) : undefined
                    const sv = p && isSvc(p)
                    const available = sv ? null : p ? p.left : 0
                    const reserved = l.lid
                      ? db.txn
                          .filter(
                            (t) =>
                              t.status === 'Pending' || t.status === 'Confirmed',
                          )
                          .reduce(
                            (acc, t) =>
                              acc +
                              (t.lines || [])
                                .filter((ln) => ln.pid === l.lid)
                                .reduce((s, ln) => s + ln.qty, 0),
                            0,
                          )
                      : 0
                    const sold = l.lid ? salesIndex.get(l.lid)?.units || 0 : 0
                    const menuOpen = openProdMenuId === `${l.lid || l.name}-${i}`
                    const firstImg = p?.imgs?.[0]
                    return (
                      <div
                        key={`${l.lid || l.name}-${i}`}
                        className={`shop-prod-row ${menuOpen ? 'menu-open' : ''}`}
                        style={
                          menuOpen
                            ? { position: 'relative', zIndex: 50 }
                            : { position: 'relative', zIndex: 'auto' }
                        }
                      >
                        <div className="col item">
                          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
                            <div className="shop-prod-thumb">
                              {firstImg ? (
                                <img src={imgSrc(firstImg)} alt="Item" />
                              ) : (
                                <div className="shop-prod-thumb-empty">
                                  <Icon name={sv ? 'print' : 'tag'} />
                                </div>
                              )}
                            </div>
                            <div className="shop-prod-item-info">
                              <b style={{ overflowWrap: 'anywhere' }}>{l.name}</b>
                              <span className="tiny muted shop-prod-subline shop-prod-hide-mobile">
                                {sv ? 'Service' : 'Product'} · {l.views} views
                              </span>
                              <div className="shop-prod-price-status shop-prod-hide-desktop">
                                <b className="tnum shop-prod-price">{peso(l.price)}</b>
                                <span
                                  className={`shop-status-dot ${
                                    l.status === 'Active' ? 'active' : 'inactive'
                                  }`}
                                >
                                  <span className="shop-status-indicator" style={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block' }} />
                                  {l.status}
                                </span>
                              </div>
                              <span className="shop-prod-meta shop-prod-hide-desktop">
                                {sv ? (
                                  <>By schedule · {sold} sold</>
                                ) : (
                                  <>
                                    {available?.toLocaleString()} available
                                    {reserved > 0 && (
                                      <>
                                        · <span className="shop-reserved-inline">{reserved} reserved</span>
                                      </>
                                    )}
                                    · {sold} sold
                                  </>
                                )}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="col status shop-prod-hide-mobile">
                          <span
                            className={`shop-status-dot ${
                              l.status === 'Active' ? 'active' : 'inactive'
                            }`}
                          >
                            <span className="shop-status-indicator" style={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block' }} />
                            {l.status}
                          </span>
                        </div>
                        <div className="col available shop-prod-hide-mobile">
                          <span className="shop-prod-stat-label">Available</span>
                          <div>
                            {sv ? (
                              <span className="tiny muted">By schedule</span>
                            ) : (
                              <>
                                <b className="tnum">{available?.toLocaleString()}</b>
                                {reserved > 0 && (
                                  <span className="shop-reserved-note">
                                    {reserved} reserved
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                        <div className="col sold shop-prod-hide-mobile">
                          <span className="shop-prod-stat-label">Sold</span>
                          <span className="tnum">{sold}</span>
                        </div>
                        <div className="col price shop-prod-hide-mobile">
                          <span className="shop-prod-stat-label">Price</span>
                          <b className="tnum">{peso(l.price)}</b>
                        </div>
                        <div className="col shop-prod-actions">
                          <div className="shop-prod-more-wrap">
                            <button
                              type="button"
                              className="shop-prod-more"
                              aria-label="More actions"
                              onClick={(e) => {
                                e.stopPropagation()
                                if (typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches) {
                                  setOpenProdMenuId(null)
                                  setOpenBottomSheetId(`${l.lid || l.name}-${i}`)
                                } else {
                                  setOpenProdMenuId(
                                    menuOpen ? null : `${l.lid || l.name}-${i}`,
                                  )
                                }
                              }}
                            >
                              •••
                            </button>
                          {menuOpen && typeof window !== 'undefined' && window.matchMedia('(min-width: 769px)').matches && (
                            <div className="shop-prod-menu">
                              {l.lid && (
                                <>
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item"
                                    onClick={() => {
                                      setOpenProdMenuId(null)
                                      navigate(`product?id=${l.lid}`)
                                    }}
                                  >
                                    <Icon name="external" size="sm" />
                                    <span className="menu-item-label">View</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item"
                                    onClick={() => {
                                      setOpenProdMenuId(null)
                                      startEditListing(l.lid!)
                                    }}
                                  >
                                    <Icon name="edit" size="sm" />
                                    <span className="menu-item-label">Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item"
                                    onClick={() => {
                                      setOpenProdMenuId(null)
                                      toggleSellerListingPause(i)
                                    }}
                                  >
                                    <Icon name="x" size="sm" />
                                    <span className="menu-item-label">
                                      {l.status === 'Active' ? 'Pause' : 'Resume'}
                                    </span>
                                  </button>
                                  <hr className="shop-prod-menu-hr" />
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item shop-prod-menu-item-danger"
                                    onClick={() => {
                                      setOpenProdMenuId(null)
                                      deleteSellerListing(i)
                                    }}
                                  >
                                    <Icon name="trash" size="sm" />
                                    <span className="menu-item-label">Remove</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          </div>
                          {openBottomSheetId === `${l.lid || l.name}-${i}` ? (
                            <ShopProdBottomSheet
                              onClose={() => setOpenBottomSheetId(null)}
                              onEdit={() => {
                                setOpenBottomSheetId(null)
                                startEditListing(l.lid!)
                              }}
                              onView={() => {
                                setOpenBottomSheetId(null)
                                navigate(`product?id=${l.lid}`)
                              }}
                              onToggleHide={() => {
                                setOpenBottomSheetId(null)
                                toggleSellerListingPause(i)
                              }}
                              onRemove={() => {
                                setOpenBottomSheetId(null)
                                deleteSellerListing(i)
                              }}
                              itemName={l.name}
                              isHidden={l.status !== 'Active'}
                              isStudentListing
                            />
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
                ) : (
                  <p className="small muted">
                    You have no listings yet. Use “Sell an item” to post your first product or
                    service.
                  </p>
                )}
                <button
                  type="button"
                  className="btn shop-prod-bottom-cta shop-prod-hide-desktop"
                  onClick={() => {
                    setDraft((prev) => (prev.editLid ? prev : { ...prev, type: 'product' }))
                    setListStep(1)
                    navigate('create')
                  }}
                >
                  <Icon name="plus" size="sm" />
                  {isStaffUser ? 'Admin | Sell an Item' : 'Add listing'}
                </button>
              </div>
              )}
            </div>
          )}

      {/* Shop ratings tab */}
      {shopTab === 'reviews' && (
        <div className="card stack">
          <div className="row between wrap">
            <div>
              <b>Shop ratings and reviews</b>
              <p className="small muted">
                Ratings from buyers who completed a pickup with you, for your shop and for your
                items.
              </p>
            </div>
            <div>
              <RatingText kind="seller" targetKey={sellerKey} />
            </div>
          </div>

          {sellerDirectReviews.length > 0 && (
            <div className="shop-rate-grid">
              <div className="row" style={{ gap: 10 }}>
                <b className="tnum" style={{ fontSize: 30 }}>
                  {sellerRating.avg.toFixed(1)}
                </b>
                <div>
                  <StarsDisplay avg={sellerRating.avg} />
                  <div className="tiny muted tnum">
                    {sellerRating.n} seller {sellerRating.n === 1 ? 'rating' : 'ratings'}
                  </div>
                </div>
              </div>
              <div className="stack" style={{ gap: 4 }}>
                {[5, 4, 3, 2, 1].map((s) => {
                  const c = sellerDirectReviews.filter((r) => r.stars === s).length
                  return (
                    <div key={s} className="row tiny" style={{ gap: 6 }}>
                      <span className="tnum" style={{ width: 28 }}>
                        {s} ★
                      </span>
                      <div className="bar">
                        <div
                          style={{
                            width: `${Math.round((c / sellerRating.n) * 100)}%`,
                          }}
                        />
                      </div>
                      <span
                        className="tnum muted"
                        style={{ width: 24, textAlign: 'right' }}
                      >
                        {c}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {shopReviews.length ? (
            <div className="stack" style={{ gap: 10 }}>
              {shopReviews.map((x) => {
                const p = x.kind === 'item' && x.pid ? byId(x.pid) : undefined
                const reviewerAcct = acctByEmail(x.buyerEmail)
                return (
                  <div
                    key={x.id}
                    className="card flat stack"
                    style={{ gap: 6, background: 'var(--bg)' }}
                  >
                    <div className="row between wrap">
                      <span className="row wrap" style={{ gap: 8 }}>
                        <AvatarBadge
                          account={reviewerAcct}
                          name={x.buyerName}
                          size="sm"
                        />
                        <b>{x.buyerName}</b>
                        <span className="pill green">Verified pickup</span>
                        <span className="pill">
                          {x.kind === 'seller'
                            ? 'Seller rating'
                            : `Item: ${p ? p.name : 'Listing'}`}
                        </span>
                        <StarsDisplay avg={x.stars} />
                      </span>
                      <span className="row" style={{ gap: 8 }}>
                        <span className="tiny muted">
                          {new Date(x.ts).toLocaleDateString('en-PH', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                          {rDateSuffix(x.edited)}
                        </span>
                        {isStaffUser && (
                          <button
                            type="button"
                            className="link"
                            style={{ color: 'var(--red)' }}
                            onClick={() => confirmDeleteReview(x.id)}
                          >
                            Remove
                          </button>
                        )}
                      </span>
                    </div>
                    {x.text ? (
                      <p className="small" style={{ overflowWrap: 'anywhere' }}>
                        {x.text}
                      </p>
                    ) : (
                      <p className="tiny muted">Rated with stars only.</p>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <p className="small muted">
              No ratings yet. After a buyer completes a pickup, they can rate you and the item from
              My Orders.
            </p>
          )}
        </div>
      )}
    </>
  )
}

function rDateSuffix(edited?: number | null): string {
  return edited ? ' · edited' : ''
}

/**
 * SD-03 and SD-04: a seller's own history, narrowed and taken away.
 *
 * The filters run over the rows the server already returned for this seller, and
 * the download asks the server for the same window rather than rebuilding the
 * file in the browser — so the CSV and the screen can never disagree about what
 * counts as a sale.
 */
function SalesHistoryCard({
  orders,
  sellerEmail,
}: {
  orders: ApiOrder[]
  sellerEmail: string
}) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [status, setStatus] = useState<'all' | 'requested' | 'accepted' | 'completed' | 'cancelled' | 'declined'>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mine = useMemo(
    () => orders.filter((o) => o.seller_email === sellerEmail),
    [orders, sellerEmail],
  )

  const rows = useMemo(() => {
    return mine.filter((o) => {
      if (status !== 'all' && o.status !== status) return false
      const day = (o.created_at || '').slice(0, 10)
      if (from && day < from) return false
      if (to && day > to) return false
      return true
    })
  }, [mine, status, from, to])

  const query = () => {
    const params = new URLSearchParams({ role: 'seller' })
    if (status !== 'all') params.set('status', status)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return params.toString()
  }

  async function download() {
    setBusy(true)
    setError(null)
    try {
      const { blob, filename } = await apiDownload(`/orders/export/?${query()}`)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename || 'sales.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That download could not be prepared.')
    } finally {
      setBusy(false)
    }
  }

  const total = rows.reduce((sum, o) => sum + Number(o.total_amount || 0), 0)

  return (
    <div className="card stack">
      <div className="row between wrap">
        <div>
          <b>Sales history</b>
          <p className="small muted">
            Every order a buyer has sent you. Narrow it by day or status, then take it away as a
            spreadsheet.
          </p>
        </div>
        <button type="button" className="btn sm" disabled={busy} onClick={() => void download()}>
          <Icon name="dl" size="sm" /> {busy ? 'Preparing…' : 'Download CSV'}
        </button>
      </div>

      <div className="row wrap" style={{ gap: 10 }}>
        <label className="small" style={{ gap: 4 }}>
          From
          <input
            className="input"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="small" style={{ gap: 4 }}>
          To
          <input
            className="input"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <label className="small" style={{ gap: 4 }}>
          Status
          <select
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="all">All</option>
            <option value="requested">Requested</option>
            <option value="accepted">Accepted</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
            <option value="declined">Declined</option>
          </select>
        </label>
        {(from || to || status !== 'all') && (
          <button
            type="button"
            className="link small"
            onClick={() => {
              setFrom('')
              setTo('')
              setStatus('all')
            }}
          >
            Clear
          </button>
        )}
      </div>

      {error && <p className="small" style={{ color: 'var(--danger, #b3261e)' }}>{error}</p>}

      <div className="row between small muted">
        <span>
          {rows.length} of {mine.length} order{mine.length === 1 ? '' : 's'}
        </span>
        <span className="tnum">{peso(total)} in this view</span>
      </div>

      {rows.length === 0 ? (
        <p className="small muted">No sales in this window. Widen the dates or clear the status.</p>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {rows.map((order) => (
            <div key={order.reference} className="row between wrap small" style={{ gap: 8 }}>
              <span style={{ overflowWrap: 'anywhere', flex: 1 }}>
                <b>{order.reference}</b> · {(order.created_at || '').slice(0, 10)} ·{' '}
                {order.buyer_name} ·{' '}
                {order.lines.map((l) => `${l.quantity} × ${l.title}`).join(', ')}
              </span>
              <span className="small muted">{order.status_display}</span>
              <span className="tnum">{peso(Number(order.total_amount))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ShopProdBottomSheet({
  onClose,
  onEdit,
  onView,
  onToggleHide,
  onRemove,
  itemName,
  isHidden,
  isStudentListing,
}: {
  onClose: () => void
  onEdit: () => void
  onView: () => void
  onToggleHide: () => void
  onRemove: () => void
  itemName: string
  isHidden: boolean
  isStudentListing?: boolean
}) {
  return createPortal(
    <div className="shop-prod-bottom-sheet">
      <div className="shop-prod-bottom-sheet-backdrop" onClick={onClose} />
      <div className="shop-prod-bottom-sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="shop-prod-bottom-sheet-handle" />
        <div className="shop-prod-bottom-sheet-title">{itemName}</div>
        <button
          type="button"
          className="shop-prod-bottom-sheet-item"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onEdit()
          }}
        >
          <Icon name="edit" size="sm" />
          <span>Edit</span>
        </button>
        <button
          type="button"
          className="shop-prod-bottom-sheet-item"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onView()
          }}
        >
          <Icon name="external" size="sm" />
          <span>View listing</span>
        </button>
        <button
          type="button"
          className="shop-prod-bottom-sheet-item"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onToggleHide()
          }}
        >
          <Icon name={isHidden ? 'eye' : 'eyeoff'} size="sm" />
          <span>{isStudentListing ? (isHidden ? 'Resume' : 'Pause') : (isHidden ? 'Publish' : 'Hide')}</span>
        </button>
        <hr className="shop-prod-bottom-sheet-divider" />
        <button
          type="button"
          className="shop-prod-bottom-sheet-item shop-prod-bottom-sheet-item-danger"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onRemove()
          }}
        >
          <Icon name="trash" size="sm" />
          <span>Remove</span>
        </button>
      </div>
    </div>,
    document.body
  )
}

function ShopReqBottomSheet({
  onClose,
  onMessage,
  onReport,
  onDecline,
  buyerName,
  itemTitle,
  canDecline,
}: {
  onClose: () => void
  onMessage: () => void
  onReport: () => void
  onDecline: () => void
  buyerName: string
  itemTitle: string
  canDecline: boolean
}) {
  return createPortal(
    <div className="shop-prod-bottom-sheet">
      <div className="shop-prod-bottom-sheet-backdrop" onClick={onClose} />
      <div className="shop-prod-bottom-sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="shop-prod-bottom-sheet-handle" />
        <div className="shop-prod-bottom-sheet-title">{buyerName}</div>
        <span className="tiny muted">{itemTitle}</span>
        <button
          type="button"
          className="shop-prod-bottom-sheet-item"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onMessage()
          }}
        >
          <Icon name="msg" size="sm" />
          <span>Message</span>
        </button>
        <button
          type="button"
          className="shop-prod-bottom-sheet-item"
          onClick={(e) => {
            e.stopPropagation()
            onClose()
            onReport()
          }}
        >
          <Icon name="flag" size="sm" />
          <span>Report buyer</span>
        </button>
        {canDecline && (
          <>
            <hr className="shop-prod-bottom-sheet-divider" />
            <button
              type="button"
              className="shop-prod-bottom-sheet-item shop-prod-bottom-sheet-item-danger"
              onClick={(e) => {
                e.stopPropagation()
                onClose()
                onDecline()
              }}
            >
              <Icon name="x" size="sm" />
              <span className="menu-item-label">Decline</span>
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}
