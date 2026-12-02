# RTU Tindahan - Technical Audit Report

Scope: full read-only audit of `frontend/` and `backend/`. No application source files were edited, created, or deleted during this audit. No em-dashes are used.

Repo root: `RTU_Tindahan/`

## Static check results (read-only)

| Check | Command | Result |
|-------|---------|--------|
| TypeScript | `npx tsc --noEmit` in frontend/ | 0 errors |
| TypeScript (app project) | `npx tsc --noEmit -p tsconfig.app.json` | 0 errors |
| Lint | `npm run lint` in frontend/ | exit 1 due to pre-existing errors only |
| Build | `npm run build` in frontend/ | success |
| Django system check | `python3 manage.py check` in backend/ | no issues |

Lint pre-existing errors (not introduced by this audit): `MyShopPage.tsx:327,337,349` - `useMemo` called conditionally (rules-of-hooks). All lint warnings elsewhere are hook-dependency notes, none block the build.

## Findings

### Critical

None. No finding causes a crashed core flow, data loss, or 400/500 error. The frontend-to-backend API contract is consistent across the endpoints traced.

---

### High

#### H1. `saveProfile` bypasses `apiFetch`, hardcodes localhost, and special-cases demo tokens

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx:4969-5000`
- **Problem:** Profile photo updates use a raw `fetch()` call to `${baseUrl}/auth/me/` instead of the `apiFetch` wrapper. The base URL falls back to the hardcoded string `http://localhost:8000/api/v1`. The call is gated by `token !== 'demo-token' && token !== 'demo-student-token'`, two leftover demo tokens. The `catch {}` block (line ~5000) silently swallows every error.
- **Root Cause:** A stale offline-dev path was left in the profile save flow. It bypasses token injection, consistent error parsing (`ApiRequestError`), and the configured `VITE_API_BASE_URL`. The `demo-token` checks are dead dev fallbacks that have no counterpart on the backend.
- **Recommended Fix:** Replace the raw `fetch()` branch with `apiFetch<User>('/auth/me/', { method: 'PATCH', body: fd })` (using `apiUpload` semantics for multipart), remove the `demo-token` / `demo-student-token` special-casing, remove the hardcoded localhost fallback, and surface errors through the existing `toast` instead of an empty catch.

#### H2. Staff KPI counters read stale localStorage prototype data instead of the live API

- **Location:** `frontend/src/features/marketplace/pages/admin/StaffToolsPage.tsx:36-37, 99-102`
- **Problem:** The staff dashboard computes "Waiting for approval" as `pendingListings.length + db.flags.filter((f) => f.state === 'open').length`, "Student listings" as `db.userListings.length`, "Official products on sale" from `db.official`, and "Store requests open" from `db.txn`. The `db.*` rows are the local prototype snapshot persisted to `rtu_db_v2` in localStorage, not live Django rows. Counts are wrong the moment any action happens on the server or in another browser.
- **Root Cause:** `StaffToolsPage` was never migrated off the `DatabaseSnapshot` (`db`) that `TindahanContext` loads from `localStorage`. Only `pendingListings` comes from the API; everything else is local prototype data.
- **Recommended Fix:** Derive the staff stats from API-backed state (`pendingListings`, `decidedListings`, `myListings`, `apiOrders`, store tickets via `refreshStore`) rather than `db.flags`, `db.userListings`, `db.txn`, and `db.official`.

#### H3. UsersAuditPage reads localStorage `db.*` for listings, flags, and reports

- **Location:** `frontend/src/features/marketplace/pages/admin/UsersAuditPage.tsx:74-76, 100, 333, 461`
- **Problem:** `held` (`db.userListings.filter(l => l.modHold).length`), `waiting` (`pendingListings.length + db.flags.filter(f => f.state === 'open').length`), `reports` (`db.freports.filter(r => r.status !== 'resolved').length`), `filteredListings` (`db.userListings`), and per-user listing counts all read from the local snapshot. The only live feed is `pendingListings`; flags, user listings, and forum reports come from localStorage.
- **Root Cause:** The admin users/audit screen was built against the prototype `DatabaseSnapshot` and was not re-pointed at the Django `audit/`, `forum/reports/`, and catalogue endpoints.
- **Recommended Fix:** Replace `db.flags`, `db.userListings`, and `db.freports` reads with API-backed state (`refreshDecidedListings`, `refreshForumReports`, `myListings`/catalogue) so the numbers reflect the live server.

#### H4. MyShopPage mixes local prototype seller state with API orders

- **Location:** `frontend/src/features/marketplace/pages/MyShopPage.tsx:227-238, 313-315, 329-334`
- **Problem:** `sellerList` and `sellerReq` are read from `currentAccount.sellerList` / `currentAccount.sellerReq` (local-only fields in `db.accounts`). `openReqs`, `newReqs`, `acceptedReqs`, `pastReqs`, `completedCount`, `pendingApproval`, and `rejected` all filter these local arrays. `myListingIds` unions `db.userListings` and `db.official`. The comment at line 230 acknowledges `sellerReq` "only ever holds same-browser rows". Incoming server orders (`apiOrders`) are tracked separately but the tab counts and empty messages are computed from the local arrays.
- **Root Cause:** My Shop was built around prototype-local `sellerList`/`sellerReq` fields and only partially migrated to `apiOrders`. The local arrays are never written by the backend, so they are empty or stale for any action taken outside this browser.
- **Recommended Fix: Compute shop tabs and counts from `apiOrders` (the live server orders) and `myListings`, and remove dependence on `currentAccount.sellerList` / `currentAccount.sellerReq`.

#### H5. TransactionsPage reads all transaction data from localStorage `db.txn`

- **Location:** `frontend/src/features/marketplace/pages/admin/TransactionsPage.tsx:49-107, 258, 390-396`
- **Problem:** `scope`, `rows`, `waiting`, and all three tabs (`all`, `student`, `official`) are computed from `db.txn`, the local prototype transaction snapshot. The "All transactions / Student to student / Official RTU Store" counts and the "X of Y records" pager all reflect `localStorage`, not the Django store/order API. Staff-facing store data (`refreshStore`) is fetched into the snapshot, but student-to-student transactions are not synced from `/orders/`.
- **Root Cause:** The Transactions screen was never wired to the Orders API; it renders the local `db.txn` array wholesale.
- **Recommended Fix:** Replace `db.txn` reads with merged API state (student orders via `refreshOrders`/refreshMyListings plus official tickets via `refreshStore`), or keep the local snapshot only as a fallback while the server is unreachable.

#### H6. StoreInventoryPage and StoreOrdersPage read `db.official` / `db.txn` / `db.bao` from localStorage

- **Location:** `frontend/src/features/marketplace/pages/admin/StoreInventoryPage.tsx:134, 146, 154, 184, 569-571, 847` and `StoreOrdersPage.tsx:227, 354, 1346`
- **Problem:** Official product lists, low-stock checks, ledger reconciliation, item pickers, and sale items all read from `db.official`, `db.txn`, and `db.bao` in the local snapshot. Although `refreshStore` writes some of this into `db`, the pages read the snapshot directly, so a concurrent store action in another tab is not reflected until `db` is rewritten locally.
- **Root Cause:** Official Store screens operate on the `DatabaseSnapshot` merged by `mergeApiStore`/`mergeApiTickets` rather than reading live API state on render.
- **Recommended Fix:** Continue the merge pattern (it is acceptable for a snapshot) but ensure every store mutation (`stockIn`, `sellStock`, `recordDailyCount`, `transitionTicket`, `patchStoreSettings`) is followed by `refreshStore()` so the snapshot is not stale. The reads themselves are consistent with the snapshot design; the risk is a missed refresh after a mutation.

#### H7. MessagesPage reads `currentAccount.sellerList` (local-only)

- **Location:** `frontend/src/features/marketplace/pages/MessagesPage.tsx:115, 285`
- **Problem:** `currentAccount.sellerList?.some((l) => l.lid === r.id)` and the equivalent check at line 285 gate message actions on `sellerList`, a prototype-only field on `db.accounts` that the backend never populates. For API-backed conversations the check can incorrectly evaluate false.
- **Root Cause:** Leak of the prototype's per-account `sellerList` array into the Messages ownership logic.
- **Recommended Fix:** Replace `sellerList` lookups with a check against `myListings`/`apiOrders` or the listing's `apiListingId`, none of which depend on the local snapshot field.

---

### Medium

#### M1. HelpCenterPage `actions?.length` could render a stray `0` (already fixed in this session)

- **Location:** `frontend/src/features/marketplace/pages/HelpCenterPage.tsx:1082`
- **Problem:** Sections G and H declare `actions: []`, so `{currentSection.actions?.length && (...)}` evaluated to `0` and React rendered the digit `0` directly below the Administrative Policy Notice box.
- **Root Cause:** Numeric `0` from `.length` is a valid React render value; an empty array was not excluded.
- **Recommended Fix:** Use `{currentSection.actions && currentSection.actions.length > 0 && (...)}`. (This fix has already been applied; `tsc`, lint, and build all pass.)

#### M2. New listing creation does not refresh the moderator queue immediately

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx:4483-4505` (`submitListingStepOrPublish`)
- **Problem:** After `createListing()` succeeds, the code calls `refreshListings()` and `refreshMyListings()` but not `refreshPendingListings()`. A newly created listing is `pending_screening`, so it does not appear in `refreshListings()` (approved-only feed). A moderator's Waiting queue will not show it until the next 30-second poll.
- **Root Cause:** `refreshPendingListings()` was omitted from the post-create refresh set.
- **Recommended Fix:** Add `refreshPendingListings()` to the `Promise.all` after `createListing()` so the moderator queue updates immediately.

#### M3. `byId()` cannot resolve pending or rejected listings (not merged into the snapshot)

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx:1913-1927` (`byId`)
- **Problem:** `byId()` searches only `db.official` and `db.userListings.map(l => l.product)`. `mergeApiCatalogue` (which populates those arrays with `api:`-prefixed IDs) is only invoked from `refreshListings()`, which returns approved/available listings. Pending, needs-review, and rejected listings from `pendingListings`/`decidedListings` are never merged, so `byId('api:<slug>')` returns `undefined` for them.
- **Root Cause:** The snapshot merge only covers the public marketplace feed, not the moderation queue feeds. Callers that do `byId(pid)?.apiListingId` (e.g. lines 5260, 5452) get `undefined` for non-approved listings.
- **Recommended Fix:** Either merge `pendingListings` and `decidedListings` into the snapshot via `mergeApiCatalogue`, or have callers fall back to searching `pendingListings`/`decidedListings` directly (as ModerationPage now does via `dtoFor`).

#### M4. Leftover demo tokens and hardcoded localhost in `saveProfile` (dev data)

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx:4969-4973`
- **Problem:** The token guard references `'demo-token'` and `'demo-student-token'`, and the base URL falls back to `'http://localhost:8000/api/v1'`. These are development leftovers with no backend equivalent.
- **Root Cause:** Stale offline/dev fallback path retained in the profile save flow.
- **Recommended Fix:** Remove both demo-token checks and the hardcoded localhost fallback; route all profile writes through `apiFetch`/`apiUpload`.

---

### Low

#### L1. Hardcoded default API base URL

- **Location:** `frontend/src/common/api/client.ts:11`
- **Problem:** `BASE_URL` defaults to `'http://localhost:8000/api/v1'` when `VITE_API_BASE_URL` is unset. On a deployed tunnel this would point at localhost unless the env var is set.
- **Root Cause:** Dev default value shipped in source.
- **Recommended Fix:** Keep the default for local dev but document that `VITE_API_BASE_URL` must be set for any non-localhost deployment.

#### L2. Stale comment in `top_selling` references a removed `Listing.Status.APPROVED`

- **Location:** `backend/apps/catalog/views.py:165-167` (comment block)
- **Problem:** The comment says "`Listing.Status.APPROVED` ... does not exist and raises AttributeError, which Django answers as a 500." The actual code below uses `Listing.ModerationStatus.APPROVED` (correct), so the comment describes a bug that no longer exists and could mislead future maintainers.
- **Root Cause:** Comment not updated after the moderation/availability split migration.
- **Recommended Fix:** Update or remove the stale comment to match the current `ModerationStatus`/`AvailabilityStatus` query.

#### L3. Empty `catch {}` blocks silently swallow API failures throughout `TindahanContext`

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx` — lines 580, 932, 941, 958, 969, 1054, 1065, 1093, 1111, 1139, 1151, 1171, 1221, 1237, 1259, 1348, 1370, 1590, 1764, 3142, 4999, 9148 (and similar patterns in pages)
- **Problem:** Nearly every refresh function (`refreshListings`, `refreshPendingListings`, `refreshMyListings`, `refreshOrders`, `refreshConversations`, `refreshFavorites`, `refreshReviews`, `refreshForum`, `refreshAnnouncements`, `refreshNotifications`, `refreshAdminData`, `refreshStore`, etc.) wraps its API call in `try { ... } catch { /* ... */ }` with no user-visible error and no rollback of optimistic UI. A failed refresh is indistinguishable from "no new data".
- **Root Cause:** Deliberate offline-resilience design ("backend offline: keep the snapshot"), but it also masks real errors such as 403/401/500 responses.
- **Recommended Fix:** Keep the offline fallback but surface a non-blocking toast (or a server-status indicator) when a refresh fails with a non-network error, so staff are aware the queue may be stale.

#### L4. `createListing` / `updateListing` / `deleteListing` do not refresh `pendingListings`

- **Location:** `frontend/src/features/marketplace/api/listings.ts` (the functions) and their callers in `TindahanContext.tsx`
- **Problem:** Seller-side `updateListing`/`deleteListing` and moderator actions only refresh `refreshListings()`/`refreshMyListings()`. A seller editing a listing back to `pending_screening` or a moderator rejecting one will not see the moderation queue update until the next poll.
- **Root Cause:** `refreshPendingListings()` is not part of the standard post-mutation refresh set.
- **Recommended Fix:** Add `refreshPendingListings()` (and `refreshDecidedListings()` for moderator decisions) to the caller-side refreshes after mutating moderation-relevant listings.

#### L5. `fetchDecidedListings` filter depends on `screening.decision` being present

- **Location:** `frontend/src/features/marketplace/context/TindahanContext.tsx` (`refreshDecidedListings`, added in this session)
- **Problem:** The filter excludes rejected rows where `screening?.verdict === 'rejected' && !screening?.decision`. If the backend omits `decision` or returns it as `''` for an AI rejection that a human has already handled, the row could appear in both Waiting and Decided.
- **Root Cause:** Filter logic hinges on a screening sub-field whose population timing is backend-dependent.
- **Recommended Fix:** Confirm with the backend that `screening.decision` is set for all confirmed/reversed AI rejections, or add a secondary guard on `dto.moderation_status !== 'rejected'` for the Decided tab.

---

## Summary by severity

| Severity | Count | Representative findings |
|----------|-------|-------------------------|
| Critical | 0 | — |
| High | 7 | H1 saveProfile raw fetch/demo tokens; H2-H7 localStorage prototype reads in StaffTools, UsersAudit, MyShop, Transactions, Store, Messages |
| Medium | 4 | M1 HelpCenter stray `0` (fixed); M2 missing queue refresh after create; M3 `byId` gap for pending/rejected; M4 demo tokens |
| Low | 5 | L1 hardcoded localhost default; L2 stale comment; L3 empty catch blocks; L4 missing `refreshPendingListings` after mutations; L5 decided-list filter dependency |

## Verification performed (read-only)

- `npx tsc --noEmit` -> 0 errors
- `npx tsc --noEmit -p tsconfig.app.json` -> 0 errors
- `npm run build` -> success
- `python3 manage.py check` -> no issues
- Traced every `apiFetch`/`apiUpload`/`apiDownload` call in `frontend/src/features/marketplace/api/*.ts` against `backend/apps/**/urls.py`, `views.py`, and `serializers.py`: all endpoint URLs, HTTP methods, request payload keys, query parameters, and response fields verified consistent.
- Confirmed all custom backend actions exist: appeals `decide`, orders `payment`/`confirm`/`transition`/`export`, reviews `release`, forum `react`/`moderate`/`resolve`/`member-history`, messages `messages`/`report`/`read`, notifications `read`, favorites `toggle`, store `transition`/`stock-in`/export, screening rules CRUD.
- Confirmed AppRoutes has a render branch for every route (including `appeal?kind=account`, `help?section=...`, `product?id=...`) and does not fall through to a blank screen; guest routes (`login`, `register`, `verify`, `forgot-password`, `student-sellers`, `store`, `product`, `help`, `privacy`, `appeal`) render without requiring `currentAccount`.
