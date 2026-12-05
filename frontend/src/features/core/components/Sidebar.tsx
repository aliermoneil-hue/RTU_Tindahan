import { useState, useEffect, useRef } from 'react'
import { Icon } from '@/common/components/Icon'
import { Link } from '@/common/router/router'
import type { Role } from '@/common/types'
import { baoActiveTicketCount, baoIsOfficialTxn, baoLowUnits, baoStatusOf } from '@/features/marketplace/baoHelpers'
import { fetchAppeals } from '@/features/marketplace/api/appeals'
import { fetchMessageReports } from '@/features/marketplace/api/messages'
import { useTindahan } from '@/features/marketplace/context/TindahanContext'
import { APP_PAGES, NAV_SECTIONS, canSeeAdmin } from '../routes'
import './Sidebar.css'

interface SidebarProps {
  /** path of the page being shown, e.g. "browse" */
  activePath: string
  role: Role
  /** phone/tablet: is the slide-out drawer open? */
  open: boolean
  /** desktop: is the sidebar expanded? */
  isOpen: boolean
  onClose: () => void
  onToggle: () => void
}

const PATH_ALIASES: Record<string, string> = {
  market: 'marketplace',
  official: 'store',
  sellers: 'student-sellers',
  list: 'create',
  seller: 'shop',
  forumreports: 'forum-reports',
  'store-orders': 'baoorders',
  'store-inventory': 'baostock',
  post: 'forum',
  confirm: 'orders',
  'msgreports': 'message-reports',
}

/**
 * NAVY SIDEBAR for signed-in pages. Menu items come from APP_PAGES (routes.ts).
 * On small screens it becomes a drawer opened by the hamburger button.
 * Sections are collapsible accordions; the yellow scrollbar appears on hover.
 */
export function Sidebar({ activePath, role, open, isOpen, onClose, onToggle }: SidebarProps) {
  const { db, currentAccount, isStaffUser, isAdminUser, canModerate, canTrade, clearBrowseFilters, pendingListings, apiOrders } = useTindahan()

  const normalizedActive = PATH_ALIASES[activePath] || activePath
  const showAdmin = isStaffUser || canSeeAdmin(role)

  /** Tracks whether the user explicitly closed the sidebar via the toggle button.
   * When true, hover-to-expand is disabled until the button reopens it. */
  const [userClosed, setUserClosed] = useState(false)
  /** Tracks hover-to-open state. Triggered only by hovering the sidebar rail,
   * NOT the toggle button or its surrounding buffer. */
  const [isHoverOpen, setIsHoverOpen] = useState(false)
  /** Live badge counts for moderator queues (fetched on demand). */
  const [pendingAppealsCount, setPendingAppealsCount] = useState<number | null>(null)
  const [openMessageReportsCount, setOpenMessageReportsCount] = useState<number | null>(null)
  /** Debounce timer for hover-to-open so quick passes don't flash the sidebar open. */
  const hoverTimerRef = useRef<number | null>(null)

  // Reset user-closed and hover-open flags when the button reopens the sidebar
  useEffect(() => {
    if (isOpen) {
      setUserClosed(false)
      setIsHoverOpen(false)
    }
  }, [isOpen])

  /** Fetch live badge counts for moderator queues when the user can moderate.
   * Re-fetches on mount and when navigating to/from appeals or message-reports
   * so resolving an item updates the badge without a full page reload. */
  useEffect(() => {
    if (!canModerate) return
    let alive = true

    async function fetchCounts() {
      try {
        const appeals = await fetchAppeals('pending').catch(() => [] as never[])
        if (alive) setPendingAppealsCount(appeals.length)
      } catch {
        // silent: offline/dev sessions never throw
      }
      try {
        const reports = await fetchMessageReports('received').catch(() => [] as never[])
        if (alive) setOpenMessageReportsCount(reports.length)
      } catch {
        // silent
      }
    }

    void fetchCounts()
    return () => {
      alive = false
    }
  }, [canModerate, normalizedActive])

  const handleToggle = () => {
    setUserClosed(!isOpen)
    setIsHoverOpen(false)
    onToggle()
  }

  /** Hover-to-open: only the sidebar rail triggers this. The toggle button wrapper
   * has its own handlers that cancel any pending open timer. */
  const handleSidebarMouseEnter = () => {
    if (userClosed) return
    hoverTimerRef.current = window.setTimeout(() => setIsHoverOpen(true), 100)
  }

  const handleSidebarMouseLeave = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setIsHoverOpen(false)
  }

  /** Toggle button buffer: hovering here must NOT open the sidebar.
   * Cancels any pending hover-open timer so the sidebar stays closed. */
  const handleToggleBufferMouseEnter = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setIsHoverOpen(false)
  }

  const handleToggleBufferMouseLeave = () => {
    // Intentionally empty: the toggle button is click-only, never hover-open.
  }

  const buyerEmail = currentAccount?.email
  // The My Orders badge counts only in-progress BUYER orders: awaiting the
  // seller or set for pickup/meet-up. Counting by status (not by the tab
  // field) keeps stale snapshot rows that predate a tab fix from inflating
  // the badge — Completed, Claimed (legacy), Cancelled and Declined never
  // count, and the pill disappears entirely at 0.
  const ACTIVE_ORDER_STATUSES = new Set([
    'Awaiting seller',
    'Meetup set',
    'Ready for meet-up',
    'Pending',
    'Requesting',
    'For Pickup',
    'Ready for Pickup',
    'Confirmed',
  ])
  const activeOrders = (currentAccount?.orders || []).filter(
    (o) =>
      o.buyerEmail === buyerEmail &&
      ACTIVE_ORDER_STATUSES.has(String(o.status))
  ).length
  // The seller's active/pending incoming orders count. Mirrors My Shop's
  // Incoming orders tab badge (openApi + open local requests not already in
  // the API order list) so the sidebar badge and the tab badge never drift
  // apart — a new order request bumps it, accepting/declining the last one
  // clears it.
  const pendingIncomingOrdersCount = currentAccount
    ? apiOrders.filter(
        (o) => o.seller_email === currentAccount.email && o.is_open,
      ).length +
      (currentAccount.sellerReq || []).filter(
        (r) =>
          (r.state === 'new' || r.state === 'accepted') &&
          !apiOrders.some((a) => a.reference === r.orderId),
      ).length
    : 0
  const openFlags = pendingListings.length + db.flags.filter((f) => f.state === 'open').length
  // Everything awaiting a decision on the Forum Reports page: reports still
  // Received or Under Review, plus the screening-held posts and comments that
  // are triaged on that page's Under Review tab (AI-03). FR_STATUS is a LABEL
  // map (FR_STATUS.received === 'Received'), while the data carries the
  // lowercase key the backend sends ('received'), so comparing against the
  // labels never matched and the badge stayed at 0. Match on the normalized
  // lowercase key — the exact logic ForumReportsPage.tsx counts with.
  const openForumReports =
    db.freports.filter((r) => {
      const status = String(r.status || '').toLowerCase()
      return status === 'received' || status === 'under_review'
    }).length +
    db.feed.filter((f) => f.held).length +
    db.feed.reduce(
      (n, f) => n + (f.comments || []).filter((c) => c.held && !c.deleted).length,
      0,
    )
  const baoWaitingCount = db.txn
    .filter(baoIsOfficialTxn)
    .filter((t) => baoStatusOf(t) === 'Request Received').length
  // The link that opens Admin | RTU Shop speaks for its Incoming orders tab,
  // so it counts every status that tab still shows, not only "To accept".
  const baoActiveCount = baoActiveTicketCount(db.txn)
  const baoLowCount = baoLowUnits(db.official).length

  const badgeFor = (path: string): number => {
    if (path === 'orders') return activeOrders
    if (path === 'shop') return isStaffUser ? baoActiveCount : pendingIncomingOrdersCount
    if (path === 'moderation') return openFlags
    if (path === 'baoorders') return baoWaitingCount
    if (path === 'baostock') return baoLowCount
    if (path === 'forum-reports') return openForumReports
    if (path === 'appeals') return pendingAppealsCount ?? 0
    if (path === 'message-reports') return openMessageReportsCount ?? 0
    return 0
  }

  /** Track which sections are collapsed (accordion state). */
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set())

  const isSectionCollapsed = (section: string) => collapsedSections.has(section)
  const toggleSection = (section: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev)
      if (next.has(section)) next.delete(section)
      else next.add(section)
      return next
    })
  }

  return (
    <>
      <div
        className={`scrim ${open ? 'show' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      >
        {open && (
          <span className="sr-only" aria-live="polite">
            Navigation drawer open. Press Escape or click outside to close.
          </span>
        )}
      </div>
      <aside
        className={`side ${isOpen ? '' : 'collapsed'} ${!isOpen && userClosed ? 'user-closed' : ''} ${isHoverOpen ? 'hover-open' : ''} ${open ? 'open' : ''}`}
        aria-label="Main"
        onMouseEnter={handleSidebarMouseEnter}
        onMouseLeave={handleSidebarMouseLeave}
      >
        {/* Toggle button + surrounding buffer zone.
           Rendered as a sibling of .sidebar-inner (NOT inside the hover target)
           so hovering the button never triggers hover-to-open. */}
        <div
          className="toggle-wrapper"
          onMouseEnter={handleToggleBufferMouseEnter}
          onMouseLeave={handleToggleBufferMouseLeave}
        >
          <button
            type="button"
            className="sidebar-toggle"
            aria-expanded={isOpen}
            aria-label="Toggle navigation sidebar"
            title={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            onClick={handleToggle}
          >
            <span className={`toggle-arrow ${(isOpen || isHoverOpen) ? '' : 'rotate'}`} aria-hidden="true" />
          </button>
        </div>

        <div className="sidebar-inner">
          {/* .sidebar-scroll gives the yellow/gold scrollbar on hover */}
          <div className="sidebar-scroll">
            {NAV_SECTIONS.filter((s) => {
              if (s === 'ADMIN') return showAdmin
              // Moderators do not sell, but they triage the Official RTU
              // Store's incoming requests from Admin | RTU Shop, so the SELL
              // section stays — with only that one link (see the filter
              // below). My Orders is removed from BUY for administrators.
              if (s === 'SELL') return canTrade || role === 'moderator'
              return true
            }).map((section, i, arr) => (
              <div key={section} className="side-group">
                <button
                  type="button"
                  className={`sect ${isSectionCollapsed(section) ? 'collapsed' : ''}`}
                  aria-expanded={!isSectionCollapsed(section)}
                  aria-controls={`section-${section}`}
                  onClick={() => toggleSection(section)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      toggleSection(section)
                    }
                  }}
                >
                  {section}
                  <Icon name="chev" size="sm" className="sect-chev" aria-hidden="true" />
                </button>
                <div
                  id={`section-${section}`}
                  className={`section-content ${isSectionCollapsed(section) ? 'collapsed-section' : ''}`}
                >
                  {APP_PAGES.filter((p) => {
                  if (p.section !== section) return false
                  if (section !== 'ADMIN') {
                    // The System Administrator never places orders: no My
                    // Orders entry in BUY for them.
                    if (section === 'BUY' && p.path === 'orders')
                      return canTrade && !isAdminUser
                    // Moderators may not sell: under SELL they see only
                    // Admin | RTU Shop (the incoming-request queue), never
                    // Sell an Item.
                    if (section === 'SELL' && p.path === 'create')
                      return role !== 'moderator'
                    return true
                  }
                  // Role-based visibility for ADMIN links:
                  // administrators always see all 12 links.
                  const modOnly = ['moderation', 'forum-reports', 'message-reports', 'appeals']
                  const adminOnly = ['categories', 'screening-rules']
                  const officeOrAdmin = ['outbox']
                  const allStaff = ['baoorders', 'baostock', 'transactions', 'users']
                  if (modOnly.includes(p.path)) return canModerate
                  if (adminOnly.includes(p.path)) return isAdminUser
                  if (officeOrAdmin.includes(p.path)) return isAdminUser || role === 'office_staff'
                  // Store and system-administration screens stay Office Staff /
                  // Administrator only: a Moderator's lane is moderation alone.
                  if (allStaff.includes(p.path)) return showAdmin && role !== 'moderator'
                  return false
                }).map((p) => {
                    const badge = badgeFor(p.path)
                    const isOn = normalizedActive === p.path
                    return (
                      <Link
                        key={p.path}
                        to={p.path}
                        className={`nav ${isOn ? 'on' : ''}`}
                        aria-current={isOn ? 'page' : undefined}
                        aria-label={p.title}
                        onClick={() => {
                          if (p.path === 'browse') {
                            clearBrowseFilters()
                          }
                          onClose()
                        }}
                      >
                        <Icon name={p.icon} aria-hidden="true" />
                        <span className="nav-label">{showAdmin && p.path === 'create' ? 'Admin | Sell an Item' : showAdmin && p.path === 'shop' ? 'Admin | RTU Shop' : p.title}</span>
                        {badge > 0 && (
                          <span className="badge" aria-label={`${badge} notifications`} title={String(badge)}>
                            {badge > 99 ? '99+' : badge}
                          </span>
                        )}
                      </Link>
                    )
                  })}
                </div>
                {i < arr.length - 1 && <hr className="nav-divider" aria-hidden="true" />}
              </div>
            ))}

            <div className="campus">
              <b>Pasig Campus only</b>
              <span>Meetups happen on campus. RTU Tindahan does not provide delivery or logistics.</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  )
}
