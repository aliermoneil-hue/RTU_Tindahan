import { Suspense, useEffect } from 'react'
import { navigate, useRoute } from '@/common/router/router'
import { clearAfterLogin, peekAfterLogin, setAfterLogin } from '@/common/utils/afterLogin'
import { useAuth } from '@/features/authentication'
import { useTindahan } from '../marketplace/context/TindahanContext'
import {
  BrowsePage,
  CartPage,
  ConfirmPage,
  CreateListingPage,
  FavoritesPage,
  ForumPage,
  ForumPostPage,
  AppealPage,
  MessageReportsPage,
  CategoriesPage,
  OutboxPage,
  PrivacyPage,
  ReportPage,
  ScreeningRulesPage,
  AppealsPage,
  ForumReportsPage,
  ForgotPasswordPage,
  GuestOfficialStorePage,
  GuestStudentSellersPage,
  HelpCenterPage,
  LandingPage,
  LoginPage,
  MarketplacePage,
  MessagesPage,
  ModerationPage,
  MyShopPage,
  NotFoundPage,
  OfficialStorePage,
  OrdersPage,
  ProductPage,
  ProfilePage,
  StaffToolsPage,
  StoreInventoryPage,
  StoreOrdersPage,
  StudentSellersPage,
  TransactionsPage,
  UsersAuditPage,
  VerifyPage,
} from './lazyPages'

import { AppLayout } from './layouts/AppLayout'
import { PublicLayout } from './layouts/PublicLayout'
import { BrandLoader } from '@/common/components/BrandLoader/BrandLoader'
import { useAppReady } from '@/common/components/BrandLoader/useAppReady'

/**
 * ROUTES: decides which page to show.
 *  - Visitors (not signed in): landing page, login, register/verify, books, merch.
 *  - Signed-in users: all student, seller, community, and admin pages inside AppLayout.
 *  - Wrong combination: redirect (visitor opens a member page -> login).
 */

/** Import page icons from src/assets/icons/ so they are version-controlled and processed by Vite. */
import buyMarketplaceIco from '@/assets/icons/buy-marketplace.ico'
import buyBrowseIco from '@/assets/icons/buy-browse.ico'
import buyProductIco from '@/assets/icons/buy-product.ico'
import buyOrdersIco from '@/assets/icons/buy-orders.ico'
import buyStudentSellersIco from '@/assets/icons/buy-student-sellers.ico'
import buyStoreIco from '@/assets/icons/buy-store.ico'
import sellCreateIco from '@/assets/icons/sell-create.ico'
import sellShopIco from '@/assets/icons/sell-shop.ico'
import communityForumIco from '@/assets/icons/community-forum.ico'
import communityHelpIco from '@/assets/icons/community-help.ico'
import adminModerationIco from '@/assets/icons/admin-moderation.ico'
import adminUsersIco from '@/assets/icons/admin-users.ico'
import adminBaoOrdersIco from '@/assets/icons/admin-baoorders.ico'
import adminBaoStockIco from '@/assets/icons/admin-baostock.ico'
import adminTransactionsIco from '@/assets/icons/admin-transactions.ico'
import adminForumReportsIco from '@/assets/icons/admin-forum-reports.ico'
import adminStaffIco from '@/assets/icons/admin-staff.ico'
import adminAppealsIco from '@/assets/icons/admin-appeals.ico'
import adminMessageReportsIco from '@/assets/icons/admin-message-reports.ico'
import adminOutboxIco from '@/assets/icons/admin-outbox.ico'
import adminCategoriesIco from '@/assets/icons/admin-categories.ico'
import adminScreeningRulesIco from '@/assets/icons/admin-screening-rules.ico'
import topbarMessagesIco from '@/assets/icons/topbar-messages.ico'
import topbarCartIco from '@/assets/icons/topbar-cart.ico'
import topbarFavoritesIco from '@/assets/icons/topbar-favorites.ico'
import topbarProfileIco from '@/assets/icons/topbar-profile.ico'
import signInIco from '@/assets/icons/sign-in.ico'
import signUpIco from '@/assets/icons/sign-up.ico'
import communityPrivacyIco from '@/assets/icons/community-privacy.ico'
import communityAppealIco from '@/assets/icons/community-appeal.ico'
import communityReportIco from '@/assets/icons/community-report.ico'

/** Maps each signed-in route path to its .ico favicon. */
const PAGE_FAVICONS: Record<string, string> = {
  marketplace: buyMarketplaceIco,
  browse: buyBrowseIco,
  product: buyProductIco,
  orders: buyOrdersIco,
  'student-sellers': buyStudentSellersIco,
  store: buyStoreIco,
  create: sellCreateIco,
  shop: sellShopIco,
  forum: communityForumIco,
  help: communityHelpIco,
  moderation: adminModerationIco,
  users: adminUsersIco,
  baoorders: adminBaoOrdersIco,
  baostock: adminBaoStockIco,
  transactions: adminTransactionsIco,
  'forum-reports': adminForumReportsIco,
  appeals: adminAppealsIco,
  'message-reports': adminMessageReportsIco,
  outbox: adminOutboxIco,
  categories: adminCategoriesIco,
  'screening-rules': adminScreeningRulesIco,
  staff: adminStaffIco,
  messages: topbarMessagesIco,
  cart: topbarCartIco,
  favorites: topbarFavoritesIco,
  profile: topbarProfileIco,
  login: signInIco,
  register: signUpIco,
  'forgot-password': signInIco,
  privacy: communityPrivacyIco,
  appeal: communityAppealIco,
  report: communityReportIco,
}

/** Held only while a page's chunk downloads; the layout above is already up. */
function PageLoading() {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <span className="page-loading-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="sr-only">Loading</span>
    </div>
  )
}

/** Routes that use the icon of another page (sub pages and alias paths). */
const FAVICON_ALIASES: Record<string, string> = {
  post: 'forum',
  market: 'marketplace',
  official: 'store',
  sellers: 'student-sellers',
  list: 'create',
  seller: 'shop',
  forumreports: 'forum-reports',
  'store-orders': 'baoorders',
  'store-inventory': 'baostock',
  confirm: 'orders',
  'help-center': 'help',
  verify: 'register',
  'msgreports': 'message-reports',
}

/**
 * Routes a Moderator may not open: everything that sells, orders, or runs the
 * Official Store / system administration. Landing on one redirects to the
 * moderation queue — the Moderator's only lane.
 */
const MODERATOR_BLOCKED_PATHS = new Set([
  'baoorders',
  'store-orders',
  'baostock',
  'store-inventory',
  'transactions',
  'users',
])

function renderActiveRoute(path: string, user: { email: string; role: string } | null) {
  const active = path === '' || path === 'landing' ? 'marketplace' : path

  // ----- signed-in -----
  if (user) {
    switch (active) {
      case 'marketplace':
      case 'market':
        return <MarketplacePage />
      case 'browse':
        return <BrowsePage />
      case 'product':
        return <ProductPage />
      case 'store':
      case 'official':
        return <OfficialStorePage />
      case 'student-sellers':
      case 'sellers':
        return <StudentSellersPage />
      case 'cart':
        return <CartPage />
      case 'confirm':
        return <ConfirmPage />
      case 'orders':
        return <OrdersPage />
      case 'create':
      case 'list':
        return <CreateListingPage />
      case 'shop':
      case 'seller':
        return <MyShopPage />
      case 'forum':
        return <ForumPage />
      case 'help':
      case 'help-center':
        return <HelpCenterPage />
      case 'privacy':
        return <PrivacyPage />
      case 'post':
        return <ForumPostPage />
      case 'messages':
        return <MessagesPage />
      case 'favorites':
        return <FavoritesPage />
      case 'profile':
        return <ProfilePage />
      case 'moderation':
        return <ModerationPage />
      case 'users':
        return <UsersAuditPage />
      case 'baoorders':
      case 'store-orders':
        return <StoreOrdersPage />
      case 'baostock':
      case 'store-inventory':
        return <StoreInventoryPage />
      case 'transactions':
        return <TransactionsPage />
      case 'forum-reports':
      case 'forumreports':
        return <ForumReportsPage />
      case 'appeals':
        return <AppealsPage />
      case 'message-reports':
      case 'msgreports':
        return <MessageReportsPage />
      case 'outbox':
        return <OutboxPage />
      case 'categories':
        return <CategoriesPage />
      case 'screening-rules':
        return <ScreeningRulesPage />
      case 'appeal':
        return <AppealPage />
      case 'report':
        return <ReportPage />
      case 'staff':
        return <StaffToolsPage />
      default:
        return <NotFoundPage />
    }
  }

  // ----- visitor -----
  if (path === 'login') {
    return <LoginPage />
  }
  if (path === 'register' || path === 'verify') {
    return <VerifyPage />
  }
  if (path === 'forgot-password') {
    return <ForgotPasswordPage />
  }
  if (path === 'student-sellers') {
    return <GuestStudentSellersPage />
  }
  if (path === 'store') {
    return <GuestOfficialStorePage />
  }
  if (path === 'help' || path === 'help-center') {
    return (
      <div className="g-wrap" style={{ padding: '24px 16px' }}>
        <HelpCenterPage />
      </div>
    )
  }
  if (path === 'privacy') {
    return (
      <div className="g-wrap" style={{ padding: '24px 16px' }}>
        <PrivacyPage />
      </div>
    )
  }
  if (path === 'appeal') {
    return <AppealPage />
  }
  // Lian's guest product view: a visitor may open a listing read-only, and the
  // API answers the detail call without a token for a published row.
  if (path === 'product') {
    return <ProductPage />
  }
  return <LandingPage />
}

export function AppRoutes() {
  const { path, params } = useRoute()
  const { user, isLoading: authLoading, isTransitioning, clearTransitioning } = useAuth()
  const { hasSettledInitialFetch } = useTindahan()

  /** Canonical page key used for both rendering and favicon selection. */
  const activePage = path === '' || path === 'landing' ? 'marketplace' : path

  const isPublicPath =
    path === '' ||
    path === 'landing' ||
    path === 'login' ||
    path === 'register' ||
    path === 'verify' ||
    path === 'forgot-password' ||
    path === 'student-sellers' ||
    path === 'store' ||
    path === 'product' ||            // guests may view a listing's detail page (read-only)
    path === 'help' ||
    path === 'help-center' ||
    // PR-01: the privacy notice must be readable before anyone signs up, and
    // an appeal for a suspended account is read by someone who cannot sign in.
    path === 'privacy' ||
    path === 'appeal'

  // Selling and ordering routes a Moderator may not open. `shop` / `seller`
  // (Admin | RTU Shop) are deliberately NOT here: the Moderator triages the
  // Official Store's incoming requests on that page.
  const TRADE_PATHS = new Set(['create', 'list', 'orders', 'confirm', 'cart'])

  const redirectTo =
    !authLoading &&
    (user
      ? path === 'login' || path === 'register' || path === 'verify' || path === 'forgot-password'
        ? peekAfterLogin() ?? 'marketplace'
        : // Moderators cannot buy, sell, or run the store/system screens: send
          // them to the moderation queue if they land on any of those routes.
          // `shop` (Admin | RTU Shop) is deliberately reachable: that is where
          // the Moderator triages the store's incoming requests.
          user.role === 'moderator' &&
          (TRADE_PATHS.has(activePage) ||
            MODERATOR_BLOCKED_PATHS.has(activePage))
          ? 'moderation'
          : // Administrators never place orders: their My Orders route falls
            // back to the marketplace (they can still browse everything).
            user.role === 'administrator' && activePage === 'orders'
          ? 'marketplace'
          : null
      : !isPublicPath
        ? 'login'
        : null)

  const appReady = useAppReady({
    authLoading,
    isAuthenticated: !!user,
    listingsSettled: hasSettledInitialFetch,
  })

  const showOverlay = !appReady || Boolean(redirectTo) || Boolean(isTransitioning)

  /** Swap the page favicon to match the current route. */
  useEffect(() => {
    const key = FAVICON_ALIASES[activePage] || activePage
    const href = PAGE_FAVICONS[key] || '/favicon.svg'
    const link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null
    if (!link) return
    // index.html declares the icon as svg+xml, but the page icons are .ico files
    link.type = href === '/favicon.svg' ? 'image/svg+xml' : 'image/x-icon'
    link.href = href
  }, [activePage])

  useEffect(() => {
    if (redirectTo) navigate(redirectTo, { replace: true })
  }, [redirectTo])

  // Keep BrandLoader visible for a minimum duration after a successful login
  // so its entrance animation can play before the transition completes.
  useEffect(() => {
    if (!isTransitioning || path === 'login') return
    const timer = window.setTimeout(() => {
      clearTransitioning()
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [isTransitioning, path, clearTransitioning])

  // When the user lands on the page they were redirected to after login, clear the saved target.
  useEffect(() => {
    if (!user) return
    const target = peekAfterLogin()
    if (!target) return
    const targetPath = target.split('?')[0]
    if (path === targetPath || path === '' && targetPath === 'marketplace') {
      clearAfterLogin()
    }
  }, [user, path])

  // When a visitor opens a member page directly, save the current path so it can be restored after login.
  useEffect(() => {
    if (redirectTo === 'login' && !user) {
      const withQuery = params.toString() ? `${path}?${params.toString()}` : path
      setAfterLogin(withQuery)
    }
  }, [redirectTo, user, path, params])

  // Scroll to top of window, document, and .page container on every route change
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior })
      document.documentElement.scrollTop = 0
      document.body.scrollTop = 0
      document.querySelector('.page')?.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [path])

  return (
    <>
      <BrandLoader
        isLoading={showOverlay}
        variant="auto"
        immediate={Boolean(isTransitioning)}
        onExited={() => {}}
      />
      {!authLoading && !redirectTo && (
        <>
          {/* Signed-in pages use AppLayout; login/verify pages have their own layout */}
          {user ? (
            <AppLayout user={user} activePath={activePage}>
              <Suspense fallback={<PageLoading />}>{renderActiveRoute(path, user)}</Suspense>
            </AppLayout>
          ) : path === 'login' || path === 'register' || path === 'verify' || path === 'forgot-password' || path === 'appeal' ? (
            <Suspense fallback={<PageLoading />}>{renderActiveRoute(path, user)}</Suspense>
          ) : (
            <PublicLayout>
              <Suspense fallback={<PageLoading />}>{renderActiveRoute(path, user)}</Suspense>
            </PublicLayout>
          )}
        </>
      )}
    </>
  )
}
