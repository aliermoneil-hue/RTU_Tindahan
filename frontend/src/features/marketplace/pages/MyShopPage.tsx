import { useCallback, useMemo, useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ItemTitleWithVariant } from '@/common/components/ItemTitleWithVariant'
import { Icon } from '@/common/components/Icon'
import { apiDownload } from '@/common/api/client'
import { navigate } from '@/common/router/router'
import { baoActiveTicketCount, baoItemType, baoReserved, baoUnits, BAO_PILL, baoIsOfficialTxn, baoStatusOf, baoDate } from '../baoHelpers'
import { peso, OFFICIAL_PICKUP_PLACE, OFFICIAL_PICKUP_WINDOW, PLACES, TIMES, TICKET_DECLINE_REASONS, normCat, varLabel, findVar } from '../constants'
import { useTindahan } from '../context/TindahanContext'
import { imgAdd, imgSrc, imgSrcAt } from '../imageStore'
import { API_ID_PREFIX, type ApiListing, deleteListing, updateListing } from '../api/listings'
import { rescheduleOrder, type ApiOrder } from '../api/orders'
import { rescheduleTicket } from '../api/store'
import type { SellerRequestItem, BaoStatus } from '../types'
import { AvatarBadge } from '../components/AvatarBadge'
import { RatingText, StarsDisplay } from '../components/StarRating'
import { SalesSummaryCard } from './admin/SalesSummaryCard'
import { CalendarPopover } from './admin/CalendarPopover'
import './MyShopPage.css'
import './admin/CalendarPopover.css'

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

/** Map an Official RTU Store (BAO) ticket status to the Sales card state. */
function baoToSalesState(st: BaoStatus): SellerRequestItem['state'] {
  switch (st) {
    case 'Claimed':
      return 'done'
    case 'Confirmed':
    case 'On Hold':
    case 'Ready for Pickup':
      return 'accepted'
    case 'Request Received':
      return 'new'
    case 'Cancelled':
      return 'declined'
    default:
      return 'new'
  }
}

export function MyShopPage() {
  const {
    db,
    currentAccount,
    isStaffUser,
    isStoreManager,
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
    confirmDeleteReview,
    openModal,
    setDraft,
    setListStep,
    myListings,
    refreshMyListings,
    apiOrders,
    actOnOrder,
    confirmHandover,
    openThreadWith,
    confirmDlg,
    toast,
    refreshOrders,
    refreshStore,
    baoTransitionTicket,
  } = useTindahan()

  const [proofPhotos, setProofPhotos] = useState<Record<string, string[]>>({})
  // Server-backed orders upload the real File (not a local image id).
  const [apiProof, setApiProof] = useState<Record<string, { file: File; url: string }>>({})
const [proofMeta, setProofMeta] = useState<Record<string, { name: string; sizeBytes: number }>>({})
const [claimProofPhotos, setClaimProofPhotos] = useState<Record<string, string[]>>({})
const [claimProofMeta, setClaimProofMeta] = useState<Record<string, { name: string; sizeBytes: number }>>({})
const [rescheduleOpen, setRescheduleOpen] = useState<string | null>(null)
// Staff (store triage) reschedule of an Official RTU Store ticket: the date
// the buyer should claim. The counter window and location are store settings.
const [staffRescheduleId, setStaffRescheduleId] = useState<string | null>(null)
const [staffRescheduleDate, setStaffRescheduleDate] = useState('')
const [rescheduleDate, setRescheduleDate] = useState('')
const [rescheduleNote, setRescheduleNote] = useState('')
const [reschedulePlace, setReschedulePlace] = useState('')
const [rescheduleTime, setRescheduleTime] = useState('')
// Manila's calendar day, so the date input never offers "yesterday" after 8 PM UTC.
const todayIso = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date())

const handleRescheduleSave = async () => {
  const order = incomingApi.find((o) => o.reference === rescheduleOpen)
  if (!order) {
    setRescheduleOpen(null)
    return
  }
  try {
    await rescheduleOrder(order.reference, {
      place: reschedulePlace || order.meetup_place || OFFICIAL_PICKUP_PLACE,
      date: rescheduleDate || null,
      time: rescheduleTime || order.meetup_time || OFFICIAL_PICKUP_WINDOW,
      note: rescheduleNote || undefined,
    })
    setRescheduleOpen(null)
    await refreshOrders()
    toast('Pickup date updated.')
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Could not reschedule pickup.')
  }
}

// Staff triage: move an Official RTU Store request's claim date. The request
// IS the ticket, so the pickup date is written on the ticket itself.
const handleStaffRescheduleSave = async () => {
  const t = db.txn.find((x) => x.id === staffRescheduleId)
  if (!t) {
    setStaffRescheduleId(null)
    return
  }
  try {
    await rescheduleTicket(t.id.replace(/^api:/, ''), staffRescheduleDate || null)
    setStaffRescheduleId(null)
    await refreshStore()
    toast('Pickup date updated.')
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Could not reschedule pickup.')
  }
}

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

// Incoming orders: reserved / new / accepted / ready / past filter + overflow
// menu state. Staff (Official RTU Store) default to "For reservation" — the
// first step of the chronological flow; regular sellers keep "To accept".
const [reqFilter, setReqFilter] = useState<'new' | 'reserved' | 'accepted' | 'ready' | 'past'>(isStaffUser ? 'reserved' : 'new')
const [openMenuId, setOpenMenuId] = useState<string | null>(null)

// Mobile: custom dropdown for the admin Incoming orders tab filter
const shopReqDropdownRef = useRef<HTMLDivElement>(null)
const [shopReqDropdownOpen, setShopReqDropdownOpen] = useState(false)

// Close admin Incoming orders dropdown on outside click / Escape
useEffect(() => {
  if (!shopReqDropdownOpen) return
  const onDocClick = (e: MouseEvent) => {
    if (
      shopReqDropdownRef.current &&
      !shopReqDropdownRef.current.contains(e.target as Node)
    ) {
      setShopReqDropdownOpen(false)
    }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') setShopReqDropdownOpen(false)
  }
  document.addEventListener('mousedown', onDocClick)
  document.addEventListener('keydown', onKey)
  return () => {
    document.removeEventListener('mousedown', onDocClick)
    document.removeEventListener('keydown', onKey)
  }
}, [shopReqDropdownOpen])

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
const [publishConfirmProduct, setPublishConfirmProduct] = useState<
  typeof db.official[number] | null
>(null)
const [previewListing, setPreviewListing] = useState<ApiListing | null>(null)

// Menu anchor + computed position for portaled dropdown (desktop)
const [prodMenuPos, setProdMenuPos] = useState<{
  top: string
  bottom: string
  right: string
} | null>(null)

// Close product overflow menu / bottom sheet on click outside or Escape
useEffect(() => {
  const handleClickOutside = (e: MouseEvent) => {
    if (openProdMenuId) {
      const t = e.target as Element
      if (!t.closest('.shop-prod-menu') && !t.closest('.shop-prod-more')) {
        setOpenProdMenuId(null)
        setProdMenuPos(null)
      }
    }
  }
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && openProdMenuId) {
      setOpenProdMenuId(null)
      setProdMenuPos(null)
    }
  }
  document.addEventListener('mousedown', handleClickOutside)
  document.addEventListener('keydown', handleEscape)
  return () => {
    document.removeEventListener('mousedown', handleClickOutside)
    document.removeEventListener('keydown', handleEscape)
  }
}, [openProdMenuId])

// Compute fixed-position menu coordinates from the clicked button's viewport rect.
const computeProdMenuPos = useCallback((rect: DOMRect) => {
  const right = Math.max(8, window.innerWidth - rect.right)
  const flipUp = window.innerHeight - rect.bottom < 110
  return {
    top: flipUp ? 'auto' : `${rect.bottom + 6}px`,
    bottom: flipUp ? `${window.innerHeight - rect.top + 6}px` : 'auto',
    right: `${right}px`,
  }
}, [])

// Confirm before re-publishing a hidden Official RTU Store product
useEffect(() => {
  const target = publishConfirmProduct
  if (!target) return
  confirmDlg({
    title: 'Publish this product again?',
    msg: `Are you sure you want to publish "${target.name}" back to the Official RTU Store? Students will immediately see it and be able to request orders.`,
    yes: 'Publish product',
    no: 'Cancel',
    run: () => {
      toggleHideOfficialProduct(target.id)
      toast(`${target.name} published.`)
    },
  })
  setPublishConfirmProduct(null)
}, [publishConfirmProduct])

// Lock body scroll while mobile bottom sheet is open + close on Escape
useEffect(() => {
  const isSheetOpen = openBottomSheetId !== null || openReqSheetId !== null || previewListing !== null
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (openBottomSheetId) {
        setOpenBottomSheetId(null)
      }
      if (openReqSheetId) {
        setOpenReqSheetId(null)
      }
      if (previewListing) {
        setPreviewListing(null)
      }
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
}, [openBottomSheetId, openReqSheetId, previewListing])

  const sellerKey = isStaffUser ? 'official' : currentAccount?.email ?? ''
  const myListingIds = useMemo(
    () =>
      new Set([
        ...db.userListings
          .filter((l) => l.ownerEmail === currentAccount?.email)
          .map((l) => l.lid),
        ...myListings.map((l) => `${API_ID_PREFIX}${l.slug}`),
        ...(isStaffUser ? db.official.map((p) => p.id) : []),
      ]),
    [db.userListings, myListings, currentAccount?.email, isStaffUser, db.official],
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

  if (!currentAccount) return null

  const sellerList = currentAccount.sellerList || []
  const sellerReq = currentAccount.sellerReq || []
  // Requests that reached the server. These are what the seller actually
  // receives; the prototype's sellerReq only ever holds same-browser rows.
  const incomingApi = apiOrders.filter(
    (o) => o.seller_email === currentAccount.email,
  )
  const openApi = incomingApi.filter((o) => o.is_open)

  // ── Staff: Official RTU Store tickets (BAO) as Incoming orders ──
  const staffTxns = isStaffUser
    ? db.txn
        .filter(baoIsOfficialTxn)
        .slice()
        .sort((a, b) => String(b.created).localeCompare(String(a.created)))
    : []
  const newStaffTxns = staffTxns.filter(
    (t) => baoStatusOf(t) === 'Request Received' && !t.isOutOfStockReservation,
  )
  const reservedStaffTxns = staffTxns.filter(
    (t) => baoStatusOf(t) === 'Request Received' && t.isOutOfStockReservation,
  )
  const acceptedStaffTxns = staffTxns.filter((t) => {
    const st = baoStatusOf(t)
    return st === 'Confirmed' || st === 'On Hold'
  })
  const readyStaffTxns = staffTxns.filter((t) => {
    const st = baoStatusOf(t)
    return st === 'Ready for Pickup'
  })
  const pastStaffTxns = staffTxns.filter((t) => {
    const st = baoStatusOf(t)
    return st === 'Claimed' || st === 'Cancelled'
  })
  // ── Staff: Official RTU Store sales shaped for the Sales summary card ──
  // BAO tickets never reach currentAccount.sellerReq (official groups have no
  // owner, so owner.sellerReq is never populated), so the Sales card renders
  // the official-store transactions directly using their `created` timestamp.
  const staffSales = useMemo(
    () =>
      staffTxns.map((t): SellerRequestItem => ({
        id: t.id,
        who: t.buyerName,
        what: t.summary,
        amt: t.total,
        state: baoToSalesState(baoStatusOf(t)),
        when: t.created,
        orderId: t.orderId,
        buyerEmail: t.buyerEmail,
      })),
    [staffTxns],
  )
  // Admin Incoming orders mobile tab dropdown items (label + count).
  const shopReqTabs: {
    key: 'new' | 'reserved' | 'accepted' | 'ready' | 'past'
    label: string
    count: number
  }[] = [
    { key: 'reserved', label: 'For reservation', count: reservedStaffTxns.length },
    { key: 'new', label: 'To accept', count: newStaffTxns.length },
    { key: 'accepted', label: 'Ready for Pickup', count: acceptedStaffTxns.length },
    { key: 'ready', label: 'Awaiting to be claimed', count: readyStaffTxns.length },
    { key: 'past', label: 'Past', count: pastStaffTxns.length },
  ]
  // The tab badge must agree with the three pills under it, so it is the sum
  // of exactly those lists — shared with the sidebar link, so both badges
  // always read the same number.
  const activeIncomingCount = baoActiveTicketCount(db.txn)
  // The pill the Incoming orders queue opens on: "For reservation" leads the
  // chronological workflow, falling back to the first pill that actually has
  // tickets so the queue never opens on an empty one.
  const landingFilter = () =>
    reservedStaffTxns.length > 0
      ? 'reserved'
      : newStaffTxns.length > 0
        ? 'new'
        : acceptedStaffTxns.length > 0
          ? 'accepted'
          : 'ready'
  // Opening the queue from the KPI should land on a pill that has something
  // in it, not on an empty "For reservation".
  const openIncomingOrders = () => {
    setShopTab('orders')
    setReqFilter(landingFilter())
  }
  // Every open of the Incoming orders tab (shop tab bar, mobile dropdown or
  // the dashboard KPI) re-applies that default for staff; re-renders while
  // already on the tab never clobber a manual pill pick.
  const prevShopTabRef = useRef<string | null>(null)
  useEffect(() => {
    const opened = shopTab === 'orders' && prevShopTabRef.current !== 'orders'
    prevShopTabRef.current = shopTab
    if (opened && isStaffUser) setReqFilter(landingFilter())
    // Land only on the open transition, not on ticket-count changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shopTab, isStaffUser])
  const activeStaffTxns =
    reqFilter === 'new'
      ? newStaffTxns
      : reqFilter === 'reserved'
        ? reservedStaffTxns
        : reqFilter === 'accepted'
          ? acceptedStaffTxns
          : reqFilter === 'ready'
            ? readyStaffTxns
            : pastStaffTxns

  const openReqs = sellerReq.filter(
    (r) => r.state === 'new' || r.state === 'accepted',
  )
  const newReqs = sellerReq.filter((r) => r.state === 'new')
  const newApiReqs = incomingApi.filter((o) => o.status === 'requested')
  const acceptedReqs = sellerReq.filter((r) => r.state === 'accepted')
  const acceptedApiReqs = incomingApi.filter((o) => o.status === 'accepted')
  const pastReqs = sellerReq.filter(
    (r) => r.state === 'done' || r.state === 'declined',
  )
  const pastApiReqs = incomingApi.filter(
    (o) =>
      o.status === 'completed' ||
      o.status === 'declined' ||
      o.status === 'cancelled',
  )
  const activeSellerReqs =
    reqFilter === 'new'
      ? newReqs
      : reqFilter === 'accepted'
        ? acceptedReqs
        : pastReqs
  const activeApiReqs =
    reqFilter === 'new'
      ? newApiReqs
      : reqFilter === 'accepted'
        ? acceptedApiReqs
        : pastApiReqs
  const emptyMsg =
    reqFilter === 'new'
      ? 'No new requests waiting to be accepted.'
      : reqFilter === 'reserved'
        ? 'No out-of-stock reservations waiting for restocking.'
        : reqFilter === 'accepted'
          ? 'No orders currently awaiting pickup or delivery.'
          : 'Completed and declined requests are kept here.'
  const openOrdersCount =
    openApi.length +
    openReqs.filter((r) => !incomingApi.some((a) => a.reference === r.orderId)).length
  const completedCount =
    incomingApi.filter((o) => o.status === 'completed').length +
    sellerReq.filter(
      (r) => r.state === 'done' && !incomingApi.some((a) => a.reference === r.orderId),
    ).length
  const pendingApproval = myListings.filter(
    (l) =>
      l.moderation_status === 'pending_screening' ||
      l.moderation_status === 'needs_review',
  )
  const rejected = myListings.filter((l) => l.moderation_status === 'rejected')
  // Listings still awaiting RTU staff review (screening / needs review).
  // Approved (Live) listings are excluded so they leave this card once approved.
  const pendingMyListings = myListings.filter(
    (listing) =>
      listing.moderation_status === 'pending_screening' ||
      listing.moderation_status === 'needs_review',
  )

  const sellerRating = ratingOf('seller', sellerKey)

  // Unified student listings: API-backed rows (myListings) take priority,
  // local-only sellerList rows are appended only when they don't duplicate
  // an API listing and actually resolve via byId().
  const apiStudentListings = myListings.filter((listing) => !listing.is_official)
  const apiListingNames = new Set(
    apiStudentListings.map((l) => l.title.toLowerCase().trim()),
  )

  const resolvedStudentListings: Array<{
    lid: string
    name: string
    price: number
    isService: boolean
    available: number | null
    sold: number
    views: number
    req: number
    thumb: string | undefined
    status:
      | 'Active'
      | 'Paused'
      | 'Pending approval'
      | 'Rejected'
      | 'Sold'
      | 'Draft'
    isApi: boolean
    listing?: ApiListing
    localIndex?: number
  }> = (() => {
    const resolved: Array<{
      lid: string
      name: string
      price: number
      isService: boolean
      available: number | null
      sold: number
      views: number
      req: number
      thumb: string | undefined
      status:
        | 'Active'
        | 'Paused'
        | 'Pending approval'
        | 'Rejected'
        | 'Sold'
        | 'Draft'
      isApi: boolean
      listing?: ApiListing
      localIndex?: number
    }> = []

    for (const listing of apiStudentListings) {
      const lid = `${API_ID_PREFIX}${listing.slug}`
      const variants = (listing.variants ?? []).filter((v) => v.is_active)
      const available = variants.length > 0
        ? variants.reduce((sum, v) => sum + v.available, 0)
        : listing.quantity
      const sold = listing.sold_count ?? salesIndex.get(lid)?.units ?? 0
      const views = listing.view_count ?? 0
      const thumb = listing.photos?.[0]?.url || byId(lid)?.imgs?.[0]

      let status: 'Active' | 'Paused' | 'Pending approval' | 'Rejected' | 'Sold' | 'Draft'
      if (listing.moderation_status === 'rejected') status = 'Rejected'
      else if (listing.moderation_status === 'pending_screening' || listing.moderation_status === 'needs_review')
        status = 'Pending approval'
      else if (listing.availability_status === 'sold') status = 'Sold'
      else if (listing.availability_status !== 'available') status = 'Paused'
      else if (listing.moderation_status === 'draft') status = 'Draft'
      else status = 'Active'

      resolved.push({
        lid,
        name: listing.title,
        price: Number(listing.price),
        isService: listing.listing_type === 'service',
        available,
        sold,
        views,
        req: 0,
        thumb,
        status,
        isApi: true,
        listing,
      })
    }

    for (const l of sellerList) {
      if (l.lid.startsWith(API_ID_PREFIX)) continue
      if (apiListingNames.has(l.name.toLowerCase().trim())) continue
      const p = byId(l.lid)
      if (!p) continue

      resolved.push({
        lid: l.lid,
        name: l.name,
        price: l.price,
        isService: false,
        available: p.left,
        sold: salesIndex.get(l.lid)?.units ?? 0,
        views: l.views,
        req: l.req,
        thumb: p.imgs?.[0],
        status: l.status as 'Active' | 'Paused',
        isApi: false,
        localIndex: sellerList.findIndex((x) => x.lid === l.lid),
      })
    }

    return resolved
  })()

  // The staff tab lists Official Store products only, so its badge counts
  // those; a student's tab counts their own listings.
  const totalListingsCount = isStaffUser
    ? db.official.length
    : resolvedStudentListings.length
  const views = resolvedStudentListings.reduce((a, l) => a + l.views, 0)
  const reqs = resolvedStudentListings.reduce((a, l) => a + l.req, 0)
  const rate = views ? Math.round((reqs / views) * 100) + '%' : '0%'
  const maxViews = Math.max(1, ...resolvedStudentListings.map((l) => l.views))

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
              Optional — a photo of the handover documents the meetup, but you can
              mark this order as{' '}
              {r.fulfillment === 'delivery' ? 'delivered' : 'picked up'} without one.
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
              className="shop-proof-submit"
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

  // Seller's half of the handover on a server order. The photo is optional;
  // it rides along as proof. The order completes when the buyer confirms too.
  const confirmApiHandover = async (reference: string) => {
    const picked = apiProof[reference]
    const ok = await confirmHandover(reference, picked?.file ?? null)
    if (!ok) return
    setApiProof((prev) => {
      const next = { ...prev }
      if (next[reference]) URL.revokeObjectURL(next[reference].url)
      delete next[reference]
      return next
    })
  }

  const renderApiReqRow = (order: (typeof incomingApi)[number]) => {
    const menuOpen = openMenuId === order.reference

    return (
      <div
        key={order.reference}
        className={`shop-req-row ${order.status}`}
        style={
          menuOpen
            ? { position: 'relative', zIndex: 50 }
            : { position: 'relative', zIndex: 'auto' }
        }
      >
        <div className="col buyer">{order.buyer_name}</div>
        <div className="col item bao-items">
          {order.lines.map((l, i) => (
            <div key={i} className="bao-item">
              <div className="bao-item-main">
                <span className="bao-qty">{l.quantity} ×</span>{' '}
                <b className="bao-title">{l.title}</b>
              </div>
            </div>
          ))}
        </div>
        <div className="col meetup" title={order.meetup_place || 'Pickup'}>
          {order.meetup_place || 'Pickup'}
        </div>
        <div className="col total">
          <b className="tnum">{peso(Number(order.total_amount))}</b>
        </div>
        <div className="col shop-req-actions">
          <div className="row wrap" style={{ gap: 6 }}>
            {order.status === 'requested' ? (
              <>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    setOpenMenuId(null)
                    void actOnOrder(order.reference, 'accepted')
                  }}
                >
                  Accept
                </button>
              </>
            ) : order.status === 'accepted' ? (
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="pill yellow">
                  {order.fulfillment === 'delivery' ? 'For delivery' : 'For pickup'}
                </span>
              </div>
            ) : (
              <span
                className={`pill ${
                  order.status === 'completed'
                    ? 'green'
                    : order.status === 'declined' || order.status === 'cancelled'
                      ? 'red'
                      : 'navy'
                }`}
              >
                {order.status_display}
              </span>
            )}
            <div className="shop-req-more-wrap">
              <button
                type="button"
                className="shop-req-more"
                aria-label="More actions"
                onClick={(e) => {
                  e.stopPropagation()
                  setOpenMenuId(menuOpen ? null : order.reference)
                }}
              >
                •••
              </button>
              {menuOpen && (
                <div className="shop-req-menu">
                  <button
                    type="button"
                    className="shop-req-menu-item"
                    onClick={() => {
                      setOpenMenuId(null)
                      void openThreadWith({
                        buyerEmail: order.buyer_email,
                        listingSlug: order.lines[0]?.listing_slug || null,
                      })
                    }}
                  >
                    <Icon name="msg" size="sm" />
                    <span className="menu-item-label">Message</span>
                  </button>
                  {(order.status === 'requested' || order.status === 'accepted') &&
                    rescheduleOpen !== order.reference && (
                      <button
                        type="button"
                        className="shop-req-menu-item"
                        onClick={() => {
                          setOpenMenuId(null)
                          setRescheduleOpen(order.reference)
                          setRescheduleDate(order.meetup_date || todayIso)
                          setReschedulePlace(order.meetup_place || '')
                          setRescheduleTime(order.meetup_time || TIMES[0] || '')
                          setRescheduleNote('')
                        }}
                      >
                        <Icon name="clock" size="sm" />
                        <span className="menu-item-label">Reschedule pickup</span>
                      </button>
                    )}
                  {order.status === 'requested' && (
                    <>
                      <hr className="shop-req-menu-hr" />
                      <button
                        type="button"
                        className="shop-req-menu-item shop-req-menu-item-danger"
                        onClick={() => {
                          setOpenMenuId(null)
                          void actOnOrder(order.reference, 'declined')
                        }}
                      >
                        <Icon name="x" size="sm" />
                        <span className="menu-item-label">Decline</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {order.status === 'accepted' && !order.seller_confirmed_at && (
          <div className="shop-proof-panel">
            <div className="shop-proof-header">
              <b>{order.fulfillment === 'delivery' ? 'Delivery photo' : 'Pickup photo'}</b>
              <p className="tiny muted">
                Required — upload a photo of the handover as proof before marking
                this order as handed over.
              </p>
            </div>
            <div className="shop-proof-bar">
              {apiProof[order.reference] ? (
                <div className="shop-proof-file">
                  <img src={apiProof[order.reference].url} alt="Handover proof" />
                  <div className="shop-proof-file-info">
                    <span className="shop-proof-file-name">
                      {apiProof[order.reference].file.name}
                    </span>
                    <span className="shop-proof-file-size">
                      {apiProof[order.reference].file.size / 1048576 > 1
                        ? (apiProof[order.reference].file.size / 1048576).toFixed(1) + ' MB'
                        : (apiProof[order.reference].file.size / 1024).toFixed(0) + ' KB'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="shop-proof-remove"
                    aria-label="Remove photo"
                    onClick={() => {
                      setApiProof((prev) => {
                        const next = { ...prev }
                        if (next[order.reference]) URL.revokeObjectURL(next[order.reference].url)
                        delete next[order.reference]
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
                    id={`api-handover-photo-${order.reference}`}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      if (file.size > 5 * 1024 * 1024) {
                        toast('That photo is over 5 MB. Choose a smaller one.')
                        return
                      }
                      setApiProof((prev) => {
                        const next = { ...prev }
                        if (next[order.reference]) URL.revokeObjectURL(next[order.reference].url)
                        next[order.reference] = { file, url: URL.createObjectURL(file) }
                        return next
                      })
                    }}
                  />
                  <Icon name="img" size="sm" style={{ flex: 'none', color: 'var(--muted)' }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                    <b>Add handover photo</b>
                    <span className="tiny muted">JPEG, PNG or WebP · up to 5 MB</span>
                  </div>
                </label>
              )}
              <button
                type="button"
                disabled={!apiProof[order.reference]}
                className={`shop-proof-submit ${
                  !apiProof[order.reference] ? 'disabled' : ''
                }`.trim()}
                onClick={() => {
                  setOpenMenuId(null)
                  confirmDlg({
                    title: 'Confirm item handover?',
                    msg:
                      'Are you sure you want to mark this order as handed over? Make sure you have met the buyer and attached clear handover proof.',
                    yes: 'Confirm handover',
                    no: 'Cancel',
                    run: () => void confirmApiHandover(order.reference),
                  })
                }}
              >
                {order.fulfillment === 'delivery' ? 'Mark as delivered' : 'Mark as handed over'}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const shopTabs = [
    ['overview', 'Dashboard', ''],
    [
      'orders',
      'Incoming orders',
      isStaffUser
        ? String(activeIncomingCount)
        : newApiReqs.length + newReqs.length > 0
          ? `${newApiReqs.length + newReqs.length} new`
          : String(openOrdersCount),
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
            {isStoreManager
              ? 'Manage Official RTU Store products, publish new official items via Admin | Sell an Item, and review incoming requests.'
              : isStaffUser
                ? 'Review and manage the Official RTU Store\u2019s incoming requests. Publishing store items stays with Office Staff.'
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
              {t[0] === 'orders' && (isStaffUser ? activeIncomingCount : openOrdersCount) > 0 && (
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
            setShopReqDropdownOpen(false)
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
                {pendingApproval.map((l) => l.title).join(', ')}. Buyers will see{' '}
                {pendingApproval.length === 1 ? 'it' : 'them'} once a moderator approves{' '}
                {pendingApproval.length === 1 ? 'it' : 'them'}.
              </span>
            </div>
          )}

          <SalesSummaryCard sellerReq={isStaffUser ? staffSales : sellerReq} />

          {/* 4 KPI cards matching prototype SCREENS.seller */}
          <div className="shop-overview-top">
            <div className="shop-kpi-grid">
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
                        String(activeIncomingCount),
                        'Waiting in Incoming orders',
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
                        String(openOrdersCount),
                        openOrdersCount > 0 ? 'Waiting in Incoming orders' : 'Nothing waiting',
                      ],
                      ['Completed pickups', String(completedCount), 'Confirmed on campus'],
                    ] as const)
              ).map((k) => {
                const opensIncomingOrders =
                  isStaffUser && k[0] === 'Open store requests'
                return (
                <div
                  key={k[0]}
                  className={`card stack${opensIncomingOrders ? ' kpi-link' : ''}`}
                  style={{ gap: 4 }}
                  {...(opensIncomingOrders
                    ? {
                        role: 'button',
                        tabIndex: 0,
                        'aria-label': 'Open Incoming orders',
                        onClick: openIncomingOrders,
                        onKeyDown: (e: React.KeyboardEvent) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openIncomingOrders()
                          }
                        },
                      }
                    : {})}
                >
                  <span className="small muted">{k[0]}</span>
                  <b className="tnum" style={{ fontSize: 24 }}>
                    {k[1]}
                  </b>
                  <span className="tiny" style={{ color: 'var(--green)' }}>
                    {k[2]}
                  </span>
                </div>
                )
              })}
            </div>
            {/* The marketplace only shows published rows, so a listing that is
                still waiting for approval would otherwise disappear from the
                seller's view the moment they posted it. */}
            <div className="card stack shop-my-listings-card">
              <div className="row between">
                <b>Waiting for approval</b>
                <span className="tiny muted">
                  Submitted items awaiting RTU staff review
                </span>
              </div>
              {pendingMyListings.length ? (
                <div className="shop-my-listings-list">
                  {pendingMyListings.map((listing) => {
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
                          onClick={() => setPreviewListing(listing)}
                        >
                          Open
                        </button>
                      </div>
                    )
                  })}
                </div>
              ) : null}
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
                    {rejected.map((l) => l.title).join(', ')}. Check your Messages inbox or notifications to read the administrator’s review and reply.
                  </span>
                </div>
              )}
              {pendingMyListings.length === 0 && rejected.length === 0 && (
                <p className="small muted">
                  No listings waiting for approval. Submitted items appear here
                  while RTU staff review them.
                </p>
              )}
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => void refreshMyListings()}
              >
                Refresh
              </button>
            </div>
          </div>

          {/* Order requests live only in the Incoming orders tab: a second
              seller list here duplicated those rows and its local actions
              were undone by the next poll. */}

          <div className="card stack">
            <div className="row between">
              <b>Views by listing</b>
              <span className="tiny muted">Since you posted each item</span>
            </div>
            {resolvedStudentListings.length ? (
              <div className="stack" style={{ gap: 10 }}>
                {resolvedStudentListings.map((l) => (
                  <div key={l.lid} className="stack" style={{ gap: 4 }}>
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

          <SalesHistoryCard
            orders={apiOrders}
            sellerEmail={currentAccount.email}
          />
        </>
      )}

      {/* Incoming orders tab */}
      {shopTab === 'orders' && (
        <>
          <div className="card shop-req-card">
          <div className="shop-req-bar">
            <div className="shop-req-title">
              <b>Incoming orders</b>
              <p className="small muted">
                {isStaffUser
                  ? 'Official RTU Store tickets. Confirm, advance, or open a ticket to manage it.'
                  : 'Accept to confirm the campus meetup, or message the buyer to agree on a time.'}
              </p>
            </div>
            <div className="shop-req-bar-actions">
              {/* Store orders (the counter view) stays Office Staff /
                  Administrator only; a Moderator works this tab. */}
              {isStoreManager && (
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    setOpenMenuId(null)
                    navigate('baoorders')
                  }}
                >
                  <Icon name="external" size="sm" />
                  Open Store orders
                </button>
              )}
            </div>
            <div className={`shop-req-seg${isStaffUser ? ' shop-req-seg-admin' : ''}`} role="segmentgroup" aria-label="Request filter">
              {isStaffUser ? (
                <>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${reqFilter === 'reserved' ? 'active' : ''}`.trim()}
                    aria-pressed={reqFilter === 'reserved'}
                    onClick={() => {
                      setOpenMenuId(null)
                      setReqFilter('reserved')
                    }}
                  >
                    For reservation · {reservedStaffTxns.length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${reqFilter === 'new' ? 'active' : ''}`.trim()}
                    aria-pressed={reqFilter === 'new'}
                    onClick={() => {
                      setOpenMenuId(null)
                      setReqFilter('new')
                    }}
                  >
                    To accept · {newStaffTxns.length}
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
                    Ready for Pickup · {acceptedStaffTxns.length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${reqFilter === 'ready' ? 'active' : ''}`.trim()}
                    aria-pressed={reqFilter === 'ready'}
                    onClick={() => {
                      setOpenMenuId(null)
                      setReqFilter('ready')
                    }}
                  >
                    Awaiting to be claimed · {readyStaffTxns.length}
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
                    Past · {pastStaffTxns.length}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${reqFilter === 'new' ? 'active' : ''}`.trim()}
                    aria-pressed={reqFilter === 'new'}
                    onClick={() => {
                      setOpenMenuId(null)
                      setReqFilter('new')
                    }}
                  >
                    To accept · {newReqs.length + newApiReqs.length}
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
                    Awaiting pickup · {acceptedReqs.length + acceptedApiReqs.length}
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
                    Past · {pastReqs.length + pastApiReqs.length}
                  </button>
                </>
              )}
            </div>
            {isStaffUser && (
              <div className="orders-tab-dropdown" ref={shopReqDropdownRef}>
                <button
                  type="button"
                  className="orders-tab-trigger"
                  aria-haspopup="listbox"
                  aria-expanded={shopReqDropdownOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    setOpenMenuId(null)
                    setShopTabDropdownOpen(false)
                    setShopReqDropdownOpen((prev) => !prev)
                  }}
                >
                  <span className="orders-tab-label">
                    {shopReqTabs.find((t) => t.key === reqFilter)?.label ??
                      'To accept'}
                    <span className="orders-tab-count">
                      {shopReqTabs.find((t) => t.key === reqFilter)?.count ?? 0}
                    </span>
                  </span>
                  <Icon name="chev" size="sm" className="orders-tab-chevron" />
                </button>
                {shopReqDropdownOpen && (
                  <div
                    className="orders-tab-menu"
                    role="listbox"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {shopReqTabs.map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        className={`orders-tab-option ${reqFilter === t.key ? 'active' : ''}`.trim()}
                        role="option"
                        aria-selected={reqFilter === t.key}
                        onClick={() => {
                          setOpenMenuId(null)
                          setShopReqDropdownOpen(false)
                          setReqFilter(t.key)
                        }}
                      >
                        <span className="orders-tab-option-label">{t.label}</span>
                        <span className="orders-tab-option-count">{t.count}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="shop-req-list">
            <div className="shop-req-head">
              <div className="col buyer">Buyer</div>
              <div className="col item">Item</div>
              <div className="col meetup">Meetup</div>
              <div className="col total">Total</div>
              <div className="col actions">Actions</div>
            </div>

            {isStaffUser ? (
              <>
                {activeStaffTxns.length > 0 ? (
                  activeStaffTxns.map((t) => {
                    const st = baoStatusOf(t)
                    const buyerName = t.buyerName || 'Member'
                    const buyerSid = t.buyerSid ? ` (${t.buyerSid})` : ''
                    const meetupLabel = (() => {
                      if (t.meetup) {
                        const m = t.meetup.startsWith('Pickup · ') ? t.meetup : `Pickup · ${t.meetup}`
                        return m
                      }
                      if (t.pickup) {
                        return `Pickup · Official RTU Store, ${baoDate(t.pickup)}`
                      }
                      return 'Pickup · Official RTU Store'
                    })()
                    const nextStep =
                      st === 'Request Received'
                        ? t.isOutOfStockReservation
                          ? 'Confirm when restocked'
                          : 'Accept'
                        : st === 'Confirmed'
                          ? 'Ready for Pickup'
                          : st === 'Ready for Pickup'
                            ? '▸ Claimed'
                            : null
                    const nextTarget =
                      st === 'Request Received'
                        ? 'Confirmed'
                        : st === 'Confirmed'
                          ? 'Ready for Pickup'
                          : st === 'Ready for Pickup'
                            ? 'Claimed'
                            : null
                    const menuOpen = openMenuId === t.id

                    // ITEM column - stacked multi-line block mapping over every line
                    // item: full qty × title, variation, and category per item.
                    // Zero truncation: no join(', '), no slice, no ellipsis.
                    const itemLines = (t.lines || []).map((l) => {
                      const p = l.pid ? byId(l.pid) : undefined
                      const title = p
                        ? p.name
                        : String(l.name).replace(/^\d+\s*[×x]\s*/i, '').trim()
                      const variation = p && l.vid ? varLabel(p, findVar(p, l.vid)) : ''
                      const category = p ? normCat(p) : ''
                      return { l, title, variation, category }
                    })

                    return (
                      <div
                        key={t.id}
                        className="shop-req-row staff-txn-row"
                        style={{ position: 'relative', zIndex: 'auto' }}
                      >
                        <div className="col buyer">
                          <b style={{ overflowWrap: 'anywhere' }}>{buyerName}</b>
                          <span className="tiny muted">{buyerSid}</span>
                        </div>
                        <div className="col item bao-items">
                          {itemLines.length > 0 ? (
                            itemLines.map(({ l, title, variation, category }, i) => (
                              <div key={i} className="bao-item">
                                <div className="bao-item-main">
                                  <span className="bao-qty">{l.qty} ×</span>{' '}
                                  <b className="bao-title">{title}</b>
                                  {variation && <span className="bao-var"> ({variation})</span>}
                                </div>
                                {category && <div className="bao-cat">{category}</div>}
                              </div>
                            ))
                          ) : (
                            <span className="bao-fallback">
                              {/^\d+\s*[×x]\s*/i.test(t.summary)
                                ? t.summary
                                : `${t.qty} × ${t.summary}`}
                            </span>
                          )}
                        </div>
                        <div className="col meetup" title={meetupLabel}>
                          {meetupLabel}
                        </div>
                        <div className="col total">
                          <b className="tnum">{peso(t.total)}</b>
                        </div>
                        <div className="col shop-req-actions">
                          <div className="row wrap" style={{ gap: 6 }}>
                            {nextStep && nextTarget && nextTarget !== 'Claimed' ? (
                              <button
                                type="button"
                                className="btn sm"
                                onClick={() => {
                                  setOpenMenuId(null)
                                  const isReserved = st === 'Request Received' && t.isOutOfStockReservation
                                  const isAccept = st === 'Request Received' && !t.isOutOfStockReservation
                                  confirmDlg({
                                    title: isReserved
                                      ? 'Confirm when restocked?'
                                      : isAccept
                                        ? 'Accept this order?'
                                        : 'Mark as ready for pickup?',
                                    msg: isReserved
                                      ? 'The item is currently out of stock. Confirming moves this reservation forward once BAU restocking arrives.'
                                      : isAccept
                                        ? 'The buyer and item will move to Ready for Pickup.'
                                        : 'The buyer will be notified to claim the order.',
                                    yes: isReserved
                                      ? 'Yes, confirm'
                                      : isAccept
                                        ? 'Yes, accept'
                                        : 'Yes, mark ready',
                                    no: 'Keep as is',
                                    run: () => {
                                      const res = baoTransitionTicket(t.id, nextTarget as any, {
                                        byStudent: false,
                                      })
                                      if (!res.ok && res.msg?.includes('reason')) {
                                        openModal({ kind: 'bao-ticket', txnId: t.id })
                                      }
                                    },
                                  })
                                }}
                              >
                                {nextStep}
                              </button>
                            ) : (
                              <span className={`pill ${BAO_PILL[st]}`}>{st}</span>
                            )}
                            <div className="shop-req-more-wrap">
                              <button
                                type="button"
                                className={`shop-req-more ${menuOpen ? 'active' : ''}`.trim()}
                                aria-label="More actions"
                                aria-expanded={menuOpen}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setOpenMenuId(menuOpen ? null : t.id)
                                }}
                              >
                                •••
                              </button>
                              {menuOpen && (
                                <div className="shop-req-menu">
                                  <button
                                    type="button"
                                    className="shop-req-menu-item"
                                    onClick={() => {
                                      setOpenMenuId(null)
                                      openModal({ kind: 'bao-ticket', txnId: t.id })
                                    }}
                                  >
                                    <Icon name="order" size="sm" />
                                    <span className="menu-item-label">Ticket</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="shop-req-menu-item"
                                    onClick={() => {
                                      setOpenMenuId(null)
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
                                  {(st === 'Request Received' ||
                                    st === 'Confirmed' ||
                                    st === 'Ready for Pickup') && (
                                    <button
                                      type="button"
                                      className="shop-req-menu-item"
                                      onClick={() => {
                                        setOpenMenuId(null)
                                        setStaffRescheduleId(t.id)
                                        setStaffRescheduleDate(todayIso)
                                      }}
                                    >
                                      <Icon name="clock" size="sm" />
                                      <span className="menu-item-label">Reschedule pickup</span>
                                    </button>
                                  )}
                                  {st === 'Request Received' && (
                                    <>
                                      <hr className="shop-req-menu-hr" />
                                      <button
                                        type="button"
                                        className="shop-req-menu-item shop-req-menu-item-danger"
                                        onClick={() => {
                                          setOpenMenuId(null)
                                          confirmDlg({
                                            title: 'Decline this ticket?',
                                            msg:
                                              'The student will be notified and the ticket will be cancelled.',
                                            yes: 'Yes, decline',
                                            no: 'Keep ticket',
                                            danger: true,
                                            reason: {
                                              label: 'Cancellation reason',
                                              presets: TICKET_DECLINE_REASONS,
                                              otherLabel: 'Other (type a reason)',
                                              placeholder:
                                                'Describe why this ticket is being declined',
                                            },
                                            run: (reason) => {
                                              const res = baoTransitionTicket(
                                                t.id,
                                                'Cancelled',
                                                { byStudent: false, note: reason },
                                              )
                                              if (!res.ok) {
                                                toast(
                                                  res.msg ||
                                                    'Could not decline ticket.',
                                                )
                                              }
                                            },
                                          })
                                        }}
                                      >
                                        <Icon name="x" size="sm" />
                                        <span className="menu-item-label">Decline</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {staffRescheduleId === t.id && (
                          <div className="shop-proof-panel">
                            <div className="shop-proof-header">
                              <b>Reschedule pickup</b>
                              <p className="tiny muted">
                                Keep the counter window; choose the day this buyer
                                should claim the request.
                              </p>
                            </div>
                            <div className="shop-proof-bar">
                              <input
                                type="date"
                                className="input"
                                style={{ maxWidth: 180 }}
                                min={todayIso}
                                value={staffRescheduleDate}
                                onChange={(e) => setStaffRescheduleDate(e.target.value)}
                                aria-label="Pickup date"
                              />
                              <button
                                type="button"
                                className="shop-proof-submit"
                                onClick={() => {
                                  void handleStaffRescheduleSave()
                                }}
                              >
                                Save pickup date
                              </button>
                            </div>
                          </div>
                        )}

                        {st === 'Ready for Pickup' && (
                          <div className="shop-proof-panel">
                            <div className="shop-proof-header">
                              <b>Claim proof</b>
                              <p className="tiny muted">
                                Optional — attach the OR or a photo of the handover if you
                                have one. You can mark this order as claimed without it.
                              </p>
                            </div>
                            <div className="shop-proof-bar">
                              {claimProofPhotos[t.id]?.length ? (
                                <div className="shop-proof-file">
                                  <img src={imgSrc(claimProofPhotos[t.id][0])} alt="Proof" />
                                  <div className="shop-proof-file-info">
                                    <span className="shop-proof-file-name">
                                      {claimProofMeta[t.id]?.name || 'claim receipt'}
                                    </span>
                                    <span className="shop-proof-file-size">
                                      {(claimProofMeta[t.id]?.sizeBytes ?? 0) / 1048576 > 1
                                        ? ((claimProofMeta[t.id]?.sizeBytes ?? 0) /
                                            1048576)
                                            .toFixed(1) + ' MB'
                                        : ((claimProofMeta[t.id]?.sizeBytes ?? 0) / 1024).toFixed(0) +
                                          ' KB'}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="shop-proof-remove"
                                    aria-label="Remove photo"
                                    onClick={() => {
                                      setOpenMenuId(null)
                                      setClaimProofPhotos((prev) => {
                                        const next = { ...prev }
                                        delete next[t.id]
                                        return next
                                      })
                                      setClaimProofMeta((prev) => {
                                        const next = { ...prev }
                                        delete next[t.id]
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
                                    id={`claim-photo-${t.id}`}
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
                                        setClaimProofPhotos((prev) => ({
                                          ...prev,
                                          [t.id]: [id],
                                        }))
                                        setClaimProofMeta((prev) => ({
                                          ...prev,
                                          [t.id]: { name: file.name, sizeBytes: file.size },
                                        }))
                                      })
                                    }}
                                  />
                                  <Icon
                                    name="img"
                                    size="sm"
                                    style={{ flex: 'none', color: 'var(--muted)' }}
                                  />
                                  <div
                                    style={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 2,
                                      minWidth: 0,
                                    }}
                                  >
                                    <b>Add handover photo</b>
                                    <span className="tiny muted">
                                      JPEG, PNG or WebP · up to 5 MB
                                    </span>
                                  </div>
                                </label>
                              )}
                              <button
                                type="button"
                                className="shop-proof-submit"
                                onClick={() => {
                                  setOpenMenuId(null)
                                  confirmDlg({
                                    title: 'Mark order as claimed?',
                                    msg:
                                      'The item has been handed over to the buyer, including any attached claim proof.',
                                    yes: 'Yes, mark claimed',
                                    no: 'Keep as is',
                                    run: () => {
                                      const res = baoTransitionTicket(t.id, 'Claimed', {
                                        byStudent: false,
                                        proofPhoto: claimProofPhotos[t.id]?.[0] || undefined,
                                      })
                                      if (!res.ok && res.msg?.includes('reason')) {
                                        openModal({ kind: 'bao-ticket', txnId: t.id })
                                      }
                                    },
                                  })
                                }}
                              >
                                Mark as claimed
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })
                ) : (
                  <p className="small muted">
                    {reqFilter === 'new'
                      ? 'No new Official RTU Store tickets waiting to be confirmed.'
                      : reqFilter === 'accepted'
                        ? 'No Official RTU Store tickets awaiting pickup.'
                        : reqFilter === 'ready'
                          ? 'No Official RTU Store tickets ready for pickup.'
                          : 'Completed and cancelled tickets are kept here.'}
                  </p>
                )}
              </>
            ) : (
              <>
                {rescheduleOpen && (
                  <div className="card stack shop-reschedule-panel">
                    <b className="small">Reschedule pickup</b>
                    <div className="grid2">
                      <div className="field">
                        <label htmlFor="rsd">Date</label>
                        <input
                          className="input"
                          id="rsd"
                          type="date"
                          min={todayIso}
                          value={rescheduleDate}
                          onChange={(e) => setRescheduleDate(e.target.value || todayIso)}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor="rst">Time window</label>
                        <select
                          className="input"
                          id="rst"
                          value={rescheduleTime}
                          onChange={(e) => setRescheduleTime(e.target.value)}
                        >
                          {TIMES.map((tm) => (
                            <option key={tm} value={tm}>
                              {tm}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="grid2">
                      <div className="field">
                        <label htmlFor="rsp">Location</label>
                        <select
                          className="input"
                          id="rsp"
                          value={reschedulePlace}
                          onChange={(e) => setReschedulePlace(e.target.value)}
                        >
                          {PLACES.map((pl) => (
                            <option key={pl} value={pl}>
                              {pl}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="rsn">Note / reason (optional)</label>
                      <textarea
                        className="input"
                        id="rsn"
                        value={rescheduleNote}
                        onChange={(e) => setRescheduleNote(e.target.value)}
                        placeholder="e.g. Item restocking, moved pickup to Dec 10"
                      />
                    </div>
                    <div className="row reschedule-actions">
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setRescheduleOpen(null)}
                      >
                        Cancel
                      </button>
                      <button type="button" className="btn sm" onClick={handleRescheduleSave}>
                        Save new schedule
                      </button>
                    </div>
                  </div>
                )}
                {activeSellerReqs.length > 0 || activeApiReqs.length > 0 ? (
                  <>
                    {activeSellerReqs.map(renderReqRow)}
                    {activeApiReqs.map(renderApiReqRow)}
                  </>
                ) : (
                  <p className="small muted">{emptyMsg}</p>
                )}
              </>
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
                      // A store product is permanent too: confirm before removing.
                      const handleRemoveProduct = () => {
                        setOpenProdMenuId(null)
                        setOpenBottomSheetId(null)
                        confirmDlg({
                          title: 'Remove this product?',
                          msg: `“${p.name}” will be removed from the Official RTU Store and from the on-sale and hidden counts. This cannot be undone. Existing orders keep their record.`,
                          yes: 'Remove listing',
                          no: 'Cancel',
                          danger: true,
                          run: () => deleteOfficialProduct(p.id),
                        })
                      }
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
                                  <img src={imgSrcAt(firstImg, 192)} alt="Item" loading="lazy" decoding="async" />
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
                                    const isSame =
                                      openProdMenuId === p.id
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    const pos = computeProdMenuPos(rect)
                                    setProdMenuPos(isSame ? null : pos)
                                    setOpenProdMenuId(isSame ? null : p.id)
                                  }
                                }}
                              >
                                •••
                              </button>
                              {menuOpen && typeof window !== 'undefined' && window.matchMedia('(min-width: 769px)').matches && prodMenuPos && (
                                createPortal(
                                  <div
                                    className="shop-prod-menu"
                                    style={{
                                      position: 'fixed',
                                      zIndex: 60,
                                      right: prodMenuPos.right,
                                      left: 'auto',
                                      top: prodMenuPos.top,
                                      bottom: prodMenuPos.bottom,
                                    }}
                                  >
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
                                      if (p.hidden) {
                                        setPublishConfirmProduct(p)
                                        return
                                      }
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
                                    onClick={handleRemoveProduct}
                                  >
                                    <Icon name="trash" size="sm" />
                                    <span className="menu-item-label">Remove</span>
                                  </button>
                                </div>,
                                document.body,
                              )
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
                                  handleRemoveProduct()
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
                    {isStoreManager
                      ? 'No official products yet. Use “Admin | Sell an Item” to post an official product.'
                      : 'No official products yet. Office Staff publish them via Admin | Sell an Item.'}
                  </p>
                )}
                {/* Publishing a new official item is a store-manager action:
                    Office Staff / Administrator only. A Moderator works the
                    incoming requests; the backend refuses their product
                    writes with the same rule. */}
                {isStoreManager && (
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
                )}
              </div>
            </>
          )}

          {/* Students manage their own listings here. Staff do not: this tab
              is the Official Store catalogue, and mounting the seller table
              under it duplicated rows (and made the badge disagree with it). */}
          {!isStaffUser && (
            <div className="card stack shop-prod-card">
              <div className="shop-prod-bar">
                <div className="shop-prod-title">
                  <b>Your listings</b>
                  <p className="small muted">
                    Products and services you have posted. Edit details, hide or
                    remove an item at any time.
                  </p>
                </div>
                <div className="shop-req-seg" role="group" aria-label="Listing filter">
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'all' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'all'}
                    onClick={() => setProdFilter('all')}
                  >
                    All · {resolvedStudentListings.length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'active' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'active'}
                    onClick={() => setProdFilter('active')}
                  >
                    On sale · {resolvedStudentListings.filter((l) => l.status === 'Active').length}
                  </button>
                  <button
                    type="button"
                    className={`shop-req-seg-btn ${prodFilter === 'hidden' ? 'active' : ''}`.trim()}
                    aria-pressed={prodFilter === 'hidden'}
                    onClick={() => setProdFilter('hidden')}
                  >
                    Hidden · {resolvedStudentListings.filter((l) => l.status !== 'Active').length}
                  </button>
                </div>
              </div>

              {resolvedStudentListings.length ? (
                <div className="shop-prod-list">
                  <div className="shop-prod-head">
                    <div className="col item">Item</div>
                    <div className="col status">Status</div>
                    <div className="col available">Available</div>
                    <div className="col sold">Sold</div>
                    <div className="col price">Price</div>
                    <div className="col shop-prod-actions">Actions</div>
                  </div>
                  {resolvedStudentListings
                    .filter((l) => {
                      if (prodFilter === 'active') return l.status === 'Active'
                      if (prodFilter === 'hidden') return l.status !== 'Active'
                      return true
                    })
                    .map((l) => {
                      const sv = l.isService
                      const available = sv ? null : l.available
                      const sold = l.sold
                      const menuOpen = openProdMenuId === l.lid
                      const firstImg = l.thumb
                      const isPausedOrHidden =
                        l.status === 'Paused' || l.status === 'Rejected' || l.status === 'Draft'

                      // Pause / resume an API-backed listing via the backend PATCH endpoint.
                      const handleTogglePause = async () => {
                        if (l.isApi && l.listing) {
                          try {
                            await updateListing(l.listing.slug, {
                              availability_status: l.status === 'Active' ? 'unavailable' : 'available',
                            })
                            await refreshMyListings()
                          } catch (err) {
                            toast(
                              err instanceof Error ? err.message : 'That listing could not be paused.',
                            )
                            return
                          }
                          setOpenProdMenuId(null)
                          setOpenBottomSheetId(null)
                          return
                        }
                        if (typeof l.localIndex === 'number') {
                          toggleSellerListingPause(l.localIndex)
                        }
                        setOpenProdMenuId(null)
                        setOpenBottomSheetId(null)
                      }

                      // Remove an API-backed listing via the backend DELETE endpoint.
                      const removeListingNow = async () => {
                        if (l.isApi && l.listing) {
                          try {
                            await deleteListing(l.listing.slug)
                            await refreshMyListings()
                            toast('Listing removed.')
                          } catch (err) {
                            toast(
                              err instanceof Error ? err.message : 'That listing could not be removed.',
                            )
                            return
                          }
                          setOpenProdMenuId(null)
                          setOpenBottomSheetId(null)
                          return
                        }
                        if (typeof l.localIndex === 'number') {
                          deleteSellerListing(l.localIndex)
                          toast('Listing removed.')
                        }
                        setOpenProdMenuId(null)
                        setOpenBottomSheetId(null)
                      }

                      // Deletion is permanent, so it is never one click away.
                      const handleRemove = () => {
                        setOpenProdMenuId(null)
                        setOpenBottomSheetId(null)
                        confirmDlg({
                          title: 'Remove this listing?',
                          msg: `“${l.name}” will be taken down for good and disappear from the marketplace${
                            l.status === 'Paused' ? '' : ' and the search results'
                          }. This cannot be undone. Pending requests keep their record, but agree with the buyer first if a meetup is already arranged.`,
                          yes: 'Remove listing',
                          no: 'Cancel',
                          danger: true,
                          run: () => {
                            void removeListingNow()
                          },
                        })
                      }

                      return (
                        <div
                          key={l.lid}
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
                                  <img src={imgSrcAt(firstImg, 192)} alt="Item" loading="lazy" decoding="async" />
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
                                      {sold > 0 && ` · ${sold} sold`}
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
                                    setOpenBottomSheetId(l.lid)
                                  } else {
                                    setOpenProdMenuId(menuOpen ? null : l.lid)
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
                                      if (l.isApi && (l.status === 'Pending approval' || l.status === 'Rejected') && l.listing) {
                                        setPreviewListing(l.listing)
                                      } else {
                                        navigate(`product?id=${l.lid}`)
                                      }
                                    }}
                                  >
                                    <Icon name="external" size="sm" />
                                    <span className="menu-item-label">View</span>
                                  </button>
                                  {l.isApi ? (
                                    <button
                                      type="button"
                                      className="shop-prod-menu-item"
                                      onClick={() => {
                                        setOpenProdMenuId(null)
                                        startEditListing(l.lid)
                                      }}
                                    >
                                      <Icon name="edit" size="sm" />
                                      <span className="menu-item-label">Edit</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="shop-prod-menu-item"
                                      onClick={() => {
                                        setOpenProdMenuId(null)
                                        if (typeof l.localIndex === 'number') {
                                          startEditListing(l.lid)
                                        }
                                      }}
                                    >
                                      <Icon name="edit" size="sm" />
                                      <span className="menu-item-label">Edit</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item"
                                    onClick={handleTogglePause}
                                  >
                                    <Icon name="x" size="sm" />
                                    <span className="menu-item-label">
                                      {l.status === 'Active' ? 'Hide' : 'Publish'}
                                    </span>
                                  </button>
                                  <hr className="shop-prod-menu-hr" />
                                  <button
                                    type="button"
                                    className="shop-prod-menu-item shop-prod-menu-item-danger"
                                    onClick={handleRemove}
                                  >
                                    <Icon name="trash" size="sm" />
                                    <span className="menu-item-label">Remove</span>
                                  </button>
                                </div>
                              )}
                              </div>
                              {openBottomSheetId === l.lid ? (
                                <ShopProdBottomSheet
                                  onClose={() => setOpenBottomSheetId(null)}
                                  onEdit={() => {
                                    setOpenBottomSheetId(null)
                                    startEditListing(l.lid)
                                  }}
                                  onView={() => {
                                    setOpenBottomSheetId(null)
                                    if (l.isApi && (l.status === 'Pending approval' || l.status === 'Rejected') && l.listing) {
                                      setPreviewListing(l.listing)
                                    } else {
                                      navigate(`product?id=${l.lid}`)
                                    }
                                  }}
                                  onToggleHide={() => {
                                    setOpenBottomSheetId(null)
                                    handleTogglePause()
                                  }}
                                  onRemove={() => {
                                    setOpenBottomSheetId(null)
                                    handleRemove()
                                  }}
                                  itemName={l.name}
                                  isHidden={isPausedOrHidden}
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

      {/* Preview pop-up modal */}
      {previewListing && createPortal(
        <div className="shop-preview-modal-backdrop" onClick={() => setPreviewListing(null)}>
          <div className="shop-preview-modal" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="shop-preview-modal-close"
              onClick={() => setPreviewListing(null)}
              aria-label="Close preview"
            >
              ×
            </button>
            <div className="shop-preview-modal-body">
              {previewListing.photos?.[0] ? (
                <div className="shop-preview-modal-photo">
                  <img src={imgSrcAt(previewListing.photos[0].url, 768)} alt={previewListing.title} />
                </div>
              ) : (
                <div className="shop-preview-modal-photo shop-preview-modal-photo-empty">
                  <Icon name="tag" size="md" />
                </div>
              )}
              <div className="shop-preview-modal-info">
                <h3 className="shop-preview-modal-title">{previewListing.title}</h3>
                <p className="shop-preview-modal-price">{peso(Number(previewListing.price))}</p>
                <span className={`shop-preview-modal-status pill ${myListingState(previewListing).tone}`}>
                  {myListingState(previewListing).label}
                </span>
                <div className="shop-preview-modal-details">
                  <p className="shop-preview-modal-desc">{previewListing.description}</p>
                  <p className="shop-preview-modal-meta">
                    {previewListing.category_name} · {previewListing.meetup_place}
                  </p>
                </div>
              </div>
              <div className="shop-preview-modal-footer">
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => setPreviewListing(null)}
                >
                  Close
                </button>
                {previewListing.moderation_status === 'rejected' && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      setPreviewListing(null)
                      navigate(`appeal?kind=listing&id=${previewListing.id}`)
                    }}
                  >
                    Appeal
                  </button>
                )}
                {previewListing.moderation_status === 'approved' && previewListing.availability_status === 'available' && (
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => {
                      setPreviewListing(null)
                      navigate(`product?id=${API_ID_PREFIX}${previewListing.slug}`)
                    }}
                  >
                    View live listing
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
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
 * file in the browser - so the CSV and the screen can never disagree about what
 * counts as a sale.
 */
function SalesHistoryCard({
  orders,
  sellerEmail,
}: {
  orders: ApiOrder[]
  sellerEmail: string
}) {
  const [status, setStatus] = useState<
    'all' | 'requested' | 'accepted' | 'completed' | 'cancelled' | 'declined'
  >('all')
  const [statusOpen, setStatusOpen] = useState(false)
  const statusRef = useRef<HTMLDivElement>(null)
  const statusMenuRef = useRef<HTMLDivElement>(null)
  const [statusMenuPosition, setStatusMenuPosition] = useState<{ top: number; left: number; minWidth: number }>({ top: 0, left: 0, minWidth: 168 })
  const [period, setPeriod] = useState<'month' | '30d' | 'year' | 'all' | 'custom'>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mine = useMemo(
    () => orders.filter((o) => (o.seller_email || '').toLowerCase() === sellerEmail.toLowerCase()),
    [orders, sellerEmail],
  )

  const displayMine = mine

  /* ---------- period + date-range state ---------- */
  const [customFrom, setCustomFrom] = useState<string>('')
  const [customTo, setCustomTo] = useState<string>('')
  const [calOpen, setCalOpen] = useState(false)
  const calTriggerRef = useRef<HTMLDivElement>(null)
  const [periodOpen, setPeriodOpen] = useState(false)
  const periodRef = useRef<HTMLDivElement>(null)
  const periodMenuRef = useRef<HTMLDivElement>(null)
  const [periodMenuPosition, setPeriodMenuPosition] = useState<{ top: number; left: number; minWidth: number }>({ top: 0, left: 0, minWidth: 168 })

  const togglePeriod = (next: 'month' | '30d' | 'year' | 'all' | 'custom') => {
    setPeriod(next)
    if (next !== 'custom') {
      setCustomFrom('')
      setCustomTo('')
      setCalOpen(false)
    }
  }

  // Auto-open calendar when Custom... is picked and no range is set yet
  useEffect(() => {
    if (period === 'custom' && !customFrom && !customTo) {
      setCalOpen(true)
    }
  }, [period, customFrom, customTo])

  // Close status dropdown on outside click or Escape
  useEffect(() => {
    if (!statusOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (
        statusRef.current &&
        !statusRef.current.contains(e.target as Node) &&
        statusMenuRef.current &&
        !statusMenuRef.current.contains(e.target as Node)
      ) {
        setStatusOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatusOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [statusOpen])

  // Position Status menu below trigger
  useEffect(() => {
    if (!statusOpen || !statusRef.current) return
    const trigger = statusRef.current
    const rect = trigger.getBoundingClientRect()
    setStatusMenuPosition({
      top: rect.bottom + 6,
      left: rect.left,
      minWidth: Math.max(rect.width, 168),
    })
    const handleScroll = () => setStatusOpen(false)
    const handleResize = () => {
      const r = trigger.getBoundingClientRect()
      setStatusMenuPosition({
        top: r.bottom + 6,
        left: r.left,
        minWidth: Math.max(r.width, 168),
      })
    }
    document.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  }, [statusOpen])

  // Close period dropdown on outside click or Escape
  useEffect(() => {
    if (!periodOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (
        periodRef.current &&
        !periodRef.current.contains(e.target as Node) &&
        periodMenuRef.current &&
        !periodMenuRef.current.contains(e.target as Node)
      ) {
        setPeriodOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPeriodOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [periodOpen])

  // Position Period menu below trigger
  useEffect(() => {
    if (!periodOpen || !periodRef.current) return
    const trigger = periodRef.current
    const rect = trigger.getBoundingClientRect()
    setPeriodMenuPosition({
      top: rect.bottom + 6,
      left: Math.max(12, rect.right - Math.max(rect.width, 168)),
      minWidth: Math.max(rect.width, 168),
    })
    const handleScroll = () => setPeriodOpen(false)
    const handleResize = () => {
      const r = trigger.getBoundingClientRect()
      setPeriodMenuPosition({
        top: r.bottom + 6,
        left: Math.max(12, r.right - Math.max(r.width, 168)),
        minWidth: Math.max(r.width, 168),
      })
    }
    document.addEventListener('scroll', handleScroll, true)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('resize', handleResize)
    }
  }, [periodOpen])

  /* ---------- computed fromDate / toDate ---------- */
  const { fromDate, toDate } = useMemo(() => {
    const now = new Date()
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
    const today = startOfDay(now)

    let from: Date | null = null
    let to: Date | null = null

    if (period === 'custom' && customFrom && customTo) {
      from = startOfDay(new Date(customFrom))
      to = new Date(customTo)
      to.setHours(23, 59, 59, 999)
    } else if (period === 'month') {
      from = new Date(now.getFullYear(), now.getMonth(), 1)
      to = today
      to.setHours(23, 59, 59, 999)
    } else if (period === '30d') {
      from = startOfDay(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000))
      to = today
      to.setHours(23, 59, 59, 999)
    } else if (period === 'year') {
      from = new Date(now.getFullYear(), 0, 1)
      to = today
      to.setHours(23, 59, 59, 999)
    }

    const fmt = (d: Date | null) => {
      if (!d) return ''
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }

    return { fromDate: fmt(from), toDate: fmt(to) }
  }, [period, customFrom, customTo])

  const rows = useMemo(() => {
    return displayMine.filter((o) => {
      if (status !== 'all' && o.status !== status) return false
      const day = (o.created_at || '').slice(0, 10)
      if (fromDate && day < fromDate) return false
      if (toDate && day > toDate) return false
      return true
    })
  }, [displayMine, status, fromDate, toDate])

  const query = () => {
    const params = new URLSearchParams({ role: 'seller' })
    if (status !== 'all') params.set('status', status)
    if (fromDate) params.set('from', fromDate)
    if (toDate) params.set('to', toDate)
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

  const total = rows.reduce(
    (sum, o) => {
      const st = o.status
      if (status === 'all' && (st === 'cancelled' || st === 'declined')) return sum
      return sum + Number(o.total_amount || 0)
    },
    0,
  )

  const statusTone = (st: string) => {
    switch (st) {
      case 'requested': return 'yellow'
      case 'accepted': return 'green'
      case 'completed': return 'navy'
      case 'cancelled':
      case 'declined': return 'red'
      default: return 'navy'
    }
  }

  const isEmpty = displayMine.length === 0
  const isFilteredEmpty = displayMine.length > 0 && rows.length === 0

  return (
    <div className="card stack sales-history-card">
      <div className="row between wrap sales-history-header">
        <div>
          <b>Sales history</b>
          <p className="small muted">
            Every order a buyer has sent you. Narrow it by day or status, then take it away as a
            spreadsheet.
          </p>
        </div>
        <button
          type="button"
          className="btn sm"
          disabled={busy || rows.length === 0}
          onClick={() => void download()}
        >
          <Icon name="dl" size="sm" /> {busy ? 'Preparing…' : 'Download CSV'}
        </button>
      </div>

      <div className="sales-history-filters">
        <div className="sales-history-status sales-status-dropdown" ref={statusRef}>
          <button
            type="button"
            className="sales-status-trigger"
            aria-haspopup="listbox"
            aria-expanded={statusOpen}
            onClick={(e) => {
              e.stopPropagation()
              setStatusOpen((p) => !p)
            }}
          >
            <span className="sales-status-label">
              {status === 'all' ? 'All' : status === 'requested' ? 'Requested' : status === 'accepted' ? 'Accepted' : status === 'completed' ? 'Completed' : status === 'cancelled' ? 'Cancelled' : 'Declined'}
            </span>
            <Icon name="chev" size="sm" className={`sales-status-chev ${statusOpen ? 'open' : ''}`.trim()} />
          </button>
          {statusOpen && createPortal(
            <div
              ref={statusMenuRef}
              className="sales-status-menu"
              role="listbox"
              style={{
                position: 'fixed',
                zIndex: 1100,
                top: statusMenuPosition.top,
                left: statusMenuPosition.left,
                minWidth: statusMenuPosition.minWidth,
              }}
            >
              {[
                { value: 'all', label: 'All' },
                { value: 'requested', label: 'Requested' },
                { value: 'accepted', label: 'Accepted' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
                { value: 'declined', label: 'Declined' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={status === opt.value}
                  className={`sales-status-option ${status === opt.value ? 'is-selected' : ''}`.trim()}
                  onClick={(e) => {
                    e.stopPropagation()
                    setStatus(opt.value as typeof status)
                    setStatusOpen(false)
                  }}
                >
                  <span>{opt.label}</span>
                  {status === opt.value && (
                    <Icon name="check" size="sm" className="sales-status-check" />
                  )}
                </button>
              ))}
            </div>,
            document.body,
          )}
        </div>
        <div className="period-track">
          {(['month', '30d', 'year', 'all', 'custom'] as const).map(function (p) {
            const active = period === p
            const label =
              p === 'month' ? 'This month'
              : p === '30d' ? '30 days'
              : p === 'year' ? 'This year'
              : p === 'all' ? 'All time'
              : 'Custom...'
            return (
              <button
                key={p}
                type="button"
                className={`period-btn ${active ? 'is-active' : ''}`.trim()}
                aria-pressed={active}
                onClick={() => togglePeriod(p)}
              >
                {label}
              </button>
            )
          })}
        </div>
        <div
          className="sales-history-period-dropdown" ref={periodRef}
        >
          <button
            type="button"
            className="sales-history-period-trigger sales-status-trigger"
            aria-haspopup="listbox"
            aria-expanded={periodOpen}
            onClick={(e) => {
              e.stopPropagation()
              setPeriodOpen((p) => !p)
            }}
          >
            <span className="sales-history-period-value">
              {period === 'month'
                ? 'This month'
                : period === '30d'
                  ? 'Last 30 days'
                  : period === 'year'
                    ? 'This year'
                    : period === 'all'
                      ? 'All time'
                      : 'Custom'}
            </span>
            <Icon
              name="chev"
              size="sm"
              className={`sales-status-chev ${periodOpen ? 'open' : ''}`.trim()}
            />
          </button>
          {periodOpen && createPortal(
            <div
              ref={periodMenuRef}
              className="sales-status-menu is-right"
              role="listbox"
              style={{
                position: 'fixed',
                zIndex: 1100,
                top: periodMenuPosition.top,
                left: periodMenuPosition.left,
                minWidth: periodMenuPosition.minWidth,
              }}
            >
              {[
                { value: 'month', label: 'This month' },
                { value: '30d', label: 'Last 30 days' },
                { value: 'year', label: 'This year' },
                { value: 'all', label: 'All time' },
                { value: 'custom', label: 'Custom' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={period === opt.value}
                  className={`sales-status-option ${
                    period === opt.value ? 'is-selected' : ''
                  }`.trim()}
                  onClick={(e) => {
                    e.stopPropagation()
                    setPeriod(opt.value as typeof period)
                    setPeriodOpen(false)
                    if (opt.value !== 'custom') {
                      setCustomFrom('')
                      setCustomTo('')
                      setCalOpen(false)
                    } else {
                      setCalOpen(true)
                    }
                  }}
                >
                  <span>{opt.label}</span>
                  {period === opt.value && (
                    <Icon name="check" size="sm" className="sales-status-check" />
                  )}
                </button>
              ))}
            </div>,
            document.body,
          )}
        </div>
        {period === 'custom' && (
          <>
            <div
              className={`sales-cal-wrap ${period === 'custom' ? 'sales-cal-mobile-full' : ''}`}
              ref={calTriggerRef}
            >
              <button
                type="button"
                className="sales-cal-trigger"
                aria-expanded={calOpen}
                aria-haspopup="grid"
                aria-label="Custom date range"
                style={{ width: '100%', justifyContent: 'center' }}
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

      {error && <p className="small" style={{ color: 'var(--danger, #b3261e)' }}>{error}</p>}

      <div className="row between small muted sales-history-summary">
        <span>
          {rows.length} of {displayMine.length} order{displayMine.length === 1 ? '' : 's'}
        </span>
        <span className="tnum">
          {peso(total)}
          {status === 'all' ? ' · completed & active' : ' · in this view'}
        </span>
      </div>

      {isEmpty ? (
        <p className="small muted sales-history-empty">
          No orders yet. Once a buyer submits a meetup request, your sales history will appear here.
        </p>
      ) : isFilteredEmpty ? (
        <p className="small muted sales-history-empty">
          No sales in this window. Widen the dates or clear the status.
        </p>
      ) : (
        <div className="sales-history-list">
          <div className="sales-history-head">
            <div className="col order">Order / Date</div>
            <div className="col buyer">Buyer</div>
            <div className="col items">Items</div>
            <div className="col status">Status</div>
            <div className="col total">Total</div>
          </div>
          {rows.map((order) => (
            <div key={order.reference} className="sales-history-row">
              <div className="col order">
                <b>{order.reference}</b>
                <span style={{ display: 'block' }} className="tiny muted">
                  {(order.created_at || '').slice(0, 10)}
                </span>
              </div>
              <div className="col buyer">{order.buyer_name}</div>
              <div className="col items">
                {order.lines.map((l) => `${l.quantity} × ${l.title}`).join(', ')}
              </div>
              <div className="col status">
                <span className={`pill ${statusTone(order.status)}`}>
                  {order.status_display}
                </span>
              </div>
              <div className="col total">
                <b className="tnum">{peso(Number(order.total_amount))}</b>
              </div>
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
          <span>{isStudentListing ? (isHidden ? 'Publish' : 'Hide') : (isHidden ? 'Publish' : 'Hide')}</span>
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
