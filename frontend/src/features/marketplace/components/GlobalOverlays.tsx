import {
  BAO_PILL,
  baoIsOfficialTxn,
  baoItemType,
  baoReserved,
  baoStatusOf,
  baoUnit,
  baoUnitName,
} from '../baoHelpers'
import { ROLE_LABELS, hasVars, varLabel } from '../constants'
import { useEffect, useId, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { DatePicker } from '@/common/components/DatePicker'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { setAfterLogin } from '@/common/utils/afterLogin'
import { navigate } from '@/common/router/router'
import { useAuth } from '@/features/authentication'
import {
  FR_ACTIONS,
  FR_REASONS,
  ORDER_REPORT_REASONS_BUYER,
  ORDER_REPORT_REASONS_SELLER,
  PROGRAMS,
  REACTS,
  TX_PILL,
  initialsOf,
  peso,
  reactionEmoji,
  stamp,
} from '../constants'
import { useTindahan } from '../context/TindahanContext'
import { apiForumId, fetchPostReactors } from '../api/forum'
import { imgAdd, imgSrc, imgSrcAt, imgValidate } from '../imageStore'
import { API_ID_PREFIX } from '../api/listings'
import type { ApiOrder } from '../api/orders'
import type { ListingKind, TransactionLine, TransactionRecord, ConfirmDialogConfig, ReactionKey } from '../types'
import { AvatarBadge } from './AvatarBadge'
import { AvatarAdjustModal } from './PhotoUploader'
import { RatingText } from './StarRating'
import './GlobalOverlays.css'

/**
 * The shared "are you sure" dialog.
 *
 * A dialog that carries `reason` asks why before it runs: declining a ticket
 * needs one, and the server refuses Cancelled without it. The answer resets
 * because the caller mounts this with the dialog id as its key.
 */
export function ConfirmDialog({
  dialog,
  onClose,
}: {
  dialog: ConfirmDialogConfig
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const otherKey = '__other__'
  const cfg = dialog.reason
  const isOther = reason === otherKey
  const value = !cfg ? undefined : isOther ? other.trim() : reason
  const missing = Boolean(cfg && !value)

  return (
    <>
      <div className="modal-scrim cfm-scrim show" onClick={onClose} />
      <div
        className="card dlg dlg-cfm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cfm-title"
      >
        <div className="row between">
          <h3 id="cfm-title">{dialog.title || 'Are you sure?'}</h3>
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <p className="small" style={{ lineHeight: 1.55 }}>
          {dialog.msg || ''}
        </p>
        {cfg && (
          <div className="field">
            <label htmlFor="cfm-reason">{cfg.label}</label>
            <SelectDropdown
              id="cfm-reason"
              value={reason}
              options={[
                { label: 'Choose a reason…', value: '' },
                ...cfg.presets.map((p) => ({ label: p, value: p })),
                { label: cfg.otherLabel || 'Other', value: otherKey },
              ]}
              onChange={(val) => {
                setReason(val)
                setOther('')
              }}
              otherMode={true}
              otherValue={other}
              onOtherChange={(val) => setOther(val)}
              otherPlaceholder={cfg.placeholder || 'Type the reason'}
              aria-label={cfg.label}
            />
            {isOther && (
              <p className="tiny muted" role="status" style={{ margin: 0 }}>
                {other.trim() ? '' : 'Type the reason to continue.'}
              </p>
            )}
            {!isOther && missing && (
              <p className="tiny muted" role="status" style={{ margin: 0 }}>
                A reason is required to decline.
              </p>
            )}
          </div>
        )}
        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {dialog.no || 'Cancel'}
          </button>
          <button
            type="button"
            className={`btn ${dialog.danger ? 'danger' : ''}`.trim()}
            disabled={missing}
            onClick={() => {
              if (missing) return
              onClose()
              dialog.run(value)
            }}
          >
            {dialog.yes || 'Confirm'}
          </button>
        </div>
      </div>
    </>
  )
}

export function GlobalOverlays() {
  const {
    db,
    currentAccount,
    isStaffUser,
    toastMsg,
    toast,
    activeModal,
    openModal,
    closeModal,
    confirmDialog,
    closeConfirmDlg,
    confirmDlg,
    allOnSale,
    byId,
    acctByEmail,
    sellerKeyByName,
    toggleSellerFav,
    browseFor,
    saveProfile,
    startEditListing,
    toggleSellerListingPause,
    deleteSellerListing,
    editForumPost,
    submitForumReport,
    applyForumModerationAction,
    adminSetUserStatus,
    adminSetUserRole,
    isAdminUser,
    adminRemoveListing,
    adminActTransaction,
    resetEverything,
    bumpImgVersion,
    apiOrders,
  } = useTindahan()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDialog) {
          closeConfirmDlg()
        } else if (activeModal) {
          closeModal()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmDialog, activeModal, closeConfirmDlg, closeModal])

  useEffect(() => {
    const isOpen = Boolean(activeModal)
    const targets: HTMLElement[] = []
    const rootEl = document.documentElement
    const bodyEl = document.body
    const mainEl = document.querySelector('main, .app-main, .shell-main') as HTMLElement | null
    if (rootEl) targets.push(rootEl)
    if (bodyEl) targets.push(bodyEl)
    if (mainEl) targets.push(mainEl)

    const saved: string[] = []
    if (isOpen) {
      targets.forEach((el) => {
        saved.push(el.style.overflow)
        el.style.overflow = 'hidden'
      })
    }

    return () => {
      targets.forEach((el, idx) => {
        el.style.overflow = saved[idx] ?? ''
      })
    }
  }, [activeModal])

  const [proofPhotoPreview, setProofPhotoPreview] = useState<string | null>(null)

  return (
    <>
      <div id="toast-host" aria-live="polite" aria-atomic="true">
        {toastMsg && <div className="toast">{toastMsg}</div>}
      </div>

      {confirmDialog && (
        <ConfirmDialog
          key={confirmDialog.id}
          dialog={confirmDialog}
          onClose={closeConfirmDlg}
        />
      )}

      {activeModal && (
        <>
          <div
            className="modal-scrim show"
            onClick={closeModal}
          />
          <ModalContent
            activeModal={activeModal}
            db={db}
            currentAccount={currentAccount}
            isStaffUser={isStaffUser}
            toast={toast}
            openModal={openModal}
            closeModal={closeModal}
            allOnSale={allOnSale}
            byId={byId}
            acctByEmail={acctByEmail}
            sellerKeyByName={sellerKeyByName}
            toggleSellerFav={toggleSellerFav}
            browseFor={browseFor}
            saveProfile={saveProfile}
            startEditListing={startEditListing}
            toggleSellerListingPause={toggleSellerListingPause}
            deleteSellerListing={deleteSellerListing}
            editForumPost={editForumPost}
            submitForumReport={submitForumReport}
            applyForumModerationAction={applyForumModerationAction}
            adminSetUserStatus={adminSetUserStatus}
            adminSetUserRole={adminSetUserRole}
            isAdminUser={isAdminUser}
            adminRemoveListing={adminRemoveListing}
            confirmDlg={confirmDlg}
            adminActTransaction={adminActTransaction}
            apiOrders={apiOrders}
            resetEverything={resetEverything}
            bumpImgVersion={bumpImgVersion}
            setProofPhotoPreview={setProofPhotoPreview}
          />
        </>
      )}
      {proofPhotoPreview && (
        <>
          <div
            className="modal-scrim show"
            onClick={() => setProofPhotoPreview(null)}
          />
          <div
            className="card dlg dlg-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="proof-title"
          >
            <div className="row between">
              <h3 id="proof-title">Proof photo</h3>
              <button
                type="button"
                className="iconbtn"
                aria-label="Close"
                onClick={() => setProofPhotoPreview(null)}
              >
                <Icon name="x" />
              </button>
            </div>
            <img
              src={proofPhotoPreview}
              alt="Proof photo"
              className="proof-photo-big"
            />
            <div className="row dlg-actions">
              <button
                type="button"
                className="btn ghost"
                onClick={() => setProofPhotoPreview(null)}
              >
                Close
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}

interface ModalContentProps {
  activeModal: NonNullable<ReturnType<typeof useTindahan>['activeModal']>
  db: ReturnType<typeof useTindahan>['db']
  currentAccount: ReturnType<typeof useTindahan>['currentAccount']
  isStaffUser: boolean
  toast: (msg: string) => void
  openModal: ReturnType<typeof useTindahan>['openModal']
  closeModal: () => void
  allOnSale: ReturnType<typeof useTindahan>['allOnSale']
  byId: ReturnType<typeof useTindahan>['byId']
  acctByEmail: ReturnType<typeof useTindahan>['acctByEmail']
  sellerKeyByName: ReturnType<typeof useTindahan>['sellerKeyByName']
  toggleSellerFav: ReturnType<typeof useTindahan>['toggleSellerFav']
  browseFor: ReturnType<typeof useTindahan>['browseFor']
  saveProfile: ReturnType<typeof useTindahan>['saveProfile']
  startEditListing: ReturnType<typeof useTindahan>['startEditListing']
  toggleSellerListingPause: ReturnType<typeof useTindahan>['toggleSellerListingPause']
  deleteSellerListing: ReturnType<typeof useTindahan>['deleteSellerListing']
  editForumPost: ReturnType<typeof useTindahan>['editForumPost']
  submitForumReport: ReturnType<typeof useTindahan>['submitForumReport']
  applyForumModerationAction: ReturnType<typeof useTindahan>['applyForumModerationAction']
  adminSetUserStatus: ReturnType<typeof useTindahan>['adminSetUserStatus']
  adminSetUserRole: ReturnType<typeof useTindahan>['adminSetUserRole']
  isAdminUser: boolean
  adminRemoveListing: ReturnType<typeof useTindahan>['adminRemoveListing']
  confirmDlg: ReturnType<typeof useTindahan>['confirmDlg']
  adminActTransaction: ReturnType<typeof useTindahan>['adminActTransaction']
  resetEverything: ReturnType<typeof useTindahan>['resetEverything']
  bumpImgVersion: () => void
  setProofPhotoPreview: (src: string | null) => void
  apiOrders: ReturnType<typeof useTindahan>['apiOrders']
}

function DialogShell({
  title,
  wide,
  className,
  children,
  onClose,
}: {
  title: string
  wide?: boolean
  className?: string
  children: React.ReactNode
  onClose: () => void
}) {
  return (
    <div
      className={`card dlg ${wide ? 'dlg-wide' : ''} ${className || ''}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-title"
    >
      <div className="row between">
        <h3 id="dlg-title">{title}</h3>
        <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      {children}
    </div>
  )
}

function TxnDetailDialog({
  txnId,
  closeModal,
  setProofPhotoPreview,
  adminActTransaction,
  db,
  apiOrders,
  isBaoTicket = false,
  extraContent,
  extraFooterActions,
}: {
  txnId: string
  closeModal: () => void
  setProofPhotoPreview: (src: string | null) => void
  adminActTransaction: (
    id: string,
    action: 'Confirmed' | 'Completed' | 'Cancelled',
  ) => void
  db: ReturnType<typeof useTindahan>['db']
  apiOrders: ReturnType<typeof useTindahan>['apiOrders']
  isBaoTicket?: boolean
  extraContent?: React.ReactNode
  extraFooterActions?: React.ReactNode
}) {
  const dbTxn = db.txn.find((x) => x.id === txnId)
  let tx: ReturnType<typeof db.txn.find> | null = dbTxn
  if (!tx) {
    const apiOrder = apiOrders.find((o) => o.reference === txnId)
    if (!apiOrder) return null
    const statusMap: Record<ApiOrder['status'], TransactionRecord['status']> = {
      requested: 'Pending',
      accepted: 'Confirmed',
      completed: 'Completed',
      declined: 'Cancelled',
      cancelled: 'Cancelled',
    }
    const lines: TransactionLine[] = apiOrder.lines.map((line) => ({
      pid: API_ID_PREFIX + line.listing_slug,
      name: line.title,
      qty: line.quantity,
      price: Number(line.unit_price),
      kind: 'product' as ListingKind,
      categoryName: line.category_name,
      listingType: line.listing_type,
      sku: line.sku,
      productId: line.product_id,
      lineTotal: Number(line.line_total),
    }))
    let apiProofRole: 'buyer' | 'seller' | undefined
    if (apiOrder.proof_uploaded_by_name) {
      if (apiOrder.proof_uploaded_by_name === apiOrder.seller_name) apiProofRole = 'seller'
      else if (apiOrder.proof_uploaded_by_name === apiOrder.buyer_name) apiProofRole = 'buyer'
    }
    const qty = lines.reduce((a, l) => a + l.qty, 0)
    const first = lines[0]?.name ?? 'Order'
    const summary = lines.length > 1 ? `${first} + ${lines.length - 1} more` : first
    tx = {
      id: apiOrder.reference,
      orderId: apiOrder.reference,
      type: 'student',
      kind: 'product',
      lines,
      summary,
      qty,
      total: Number(apiOrder.total_amount),
      buyerEmail: apiOrder.buyer_email,
      buyerName: apiOrder.buyer_name,
      buyerSid: '',
      sellerEmail: apiOrder.seller_email,
      sellerName: apiOrder.seller_name,
      sellerSid: '',
      meetup: apiOrder.meetup_place || 'Campus meetup',
      created: apiOrder.created_at,
      updated: apiOrder.updated_at,
      status: statusMap[apiOrder.status],
      proofPhoto: apiOrder.proof_photo_url ?? null,
      proofBy: apiOrder.proof_uploaded_by_name ?? null,
      proofRole: apiProofRole,
      proofAt: apiOrder.proof_at ?? null,
      history: [
        {
          status: statusMap[apiOrder.status],
          ts: apiOrder.created_at,
          by: apiOrder.seller_name,
          note: 'Order created',
        },
      ],
    } as unknown as ReturnType<typeof db.txn.find>
  }
  const t = tx!
  const st = baoStatusOf(t)
  const isOfficial = baoIsOfficialTxn(t)
  const displayStatus = isBaoTicket ? st : t.status
  const statusPillClass = isBaoTicket
    ? BAO_PILL[st] || ''
    : TX_PILL[t.status] || ''

  // Fallback: look up proof data from sellerReq or order if txn doesn't have it yet
  let proofPhoto = t.proofPhoto || null
  let proofBy: string | null | undefined = t.proofBy || null
  let proofRole: 'buyer' | 'seller' | undefined = t.proofRole
  let proofAt: string | null | undefined = t.proofAt || null
  if (!proofPhoto) {
    // Try sellerReq first
    for (const acct of db.accounts) {
      const r = acct.sellerReq?.find((x) => x.orderId === t.orderId)
      if (r?.proofPhoto) {
        proofPhoto = r.proofPhoto
        proofBy = r.proofBy
        proofRole = r.proofRole as 'buyer' | 'seller' | undefined
        proofAt = r.proofAt
        break
      }
    }
    // Try buyer order
    if (!proofPhoto) {
      for (const acct of db.accounts) {
        const o = acct.orders?.find((x) => x.id === t.orderId)
        if (o?.proofPhoto) {
          proofPhoto = o.proofPhoto
          proofBy = o.proofBy
          proofRole = o.proofRole as 'buyer' | 'seller' | undefined
          proofAt = o.proofAt
          break
        }
      }
    }
  }

  const mine = !t.sellerEmail
  const acts: [string, string, string][] =
    t.status === 'Pending'
      ? [
          ['Confirmed', 'Confirm request', ''],
          ['Cancelled', 'Cancel request', 'danger'],
        ]
      : t.status === 'Confirmed'
        ? [
            ['Completed', 'Mark as completed', ''],
            ['Cancelled', 'Cancel request', 'danger'],
          ]
        : []

  const rows: [string, string][] = [
    ['Order', t.orderId],
    ['Queue', t.queue || '-'],
    ['Date', stamp(t.created)],
    ['Buyer', t.buyerName + (t.buyerSid ? ` (${t.buyerSid})` : '')],
    ['Buyer email', t.buyerEmail || '-'],
    ['Seller', t.sellerName + (t.sellerSid ? ` (${t.sellerSid})` : '')],
    ['Meetup/Pickup', t.meetup || t.pickup || '-'],
    ['Quantity', String(t.qty)],
    ['Total', peso(t.total)],
  ]

  const title = isBaoTicket
    ? `Ticket ${t.id.replace(/^api:/, '')}`
    : `Transaction ${t.id}`

  return (
    <DialogShell title={title} onClose={closeModal}>
      <div className="row wrap" style={{ gap: 6 }}>
        <span className={`pill ${statusPillClass}`.trim()}>{displayStatus}</span>
        <span className={`srcpill ${isOfficial ? 'school' : 'student'}`}>
          {isOfficial ? 'Official RTU Store' : 'Campus Seller'}
        </span>
        {t.kind !== 'product' && <span className="srcpill svc">Service</span>}
      </div>

      <div className="stack" style={{ gap: 6 }}>
        {rows.map((r) => (
          <div
            key={r[0]}
            className="row between small wrap"
            style={{ alignItems: 'flex-start' }}
          >
            <span className="muted">{r[0]}</span>
            <b style={{ textAlign: 'right', overflowWrap: 'anywhere', maxWidth: '70%' }}>
              {r[1]}
            </b>
          </div>
        ))}
      </div>

      <div className="card flat stack" style={{ gap: 6, background: 'var(--bg)' }}>
        <b className="small">Items (saved when the request was made)</b>
        {(t.lines || []).map((l, idx) => (
          <div
            key={`${l.pid || idx}-${idx}`}
            className="row between small wrap"
            style={{ alignItems: 'flex-start', gap: 8 }}
          >
            <div className="stack" style={{ gap: 2, minWidth: 0 }}>
              <b style={{ overflowWrap: 'anywhere' }}>{l.name}</b>
              <span className="tiny muted">
                {[l.categoryName, l.listingType || (l.kind === 'service' ? 'Service' : 'Product')]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="tiny muted">
                {l.qty} × {peso(l.price)}
              </span>
            </div>
            <b className="tnum">{peso(l.lineTotal ?? l.price * l.qty)}</b>
          </div>
        ))}
      </div>

      <div className="txn-history-grid">
        <div>
          <b className="small">Status history</b>
          <div className="tl" style={{ marginTop: 8 }}>
            {(isBaoTicket ? (t.bhist || []) : (t.history || [])).map((h, idx) => {
              const item = h as {
                status?: string
                from?: string | null
                to?: string
                ts: string
                by: string
                note?: string
              }
              return (
                <div key={idx}>
                  <b className="small">
                    {isBaoTicket && item.from ? `${item.from} to ` : ''}
                    {isBaoTicket ? item.to : item.status}
                  </b>{' '}
                  <span className="tiny muted">
                    {stamp(item.ts)} · {item.by}
                  </span>
                  {item.note && <div className="tiny muted">{item.note}</div>}
                </div>
              )
            })}
          </div>
        </div>
        {proofPhoto && imgSrc(proofPhoto) ? (
          <div className="txn-proof-card">
            <div className="txn-proof-header">
              <b>{isBaoTicket ? 'Claim proof' : 'Pickup proof'}</b>
              <span className={`pill ${proofRole === 'buyer' ? 'green' : 'blue'}`}>
                {proofRole === 'buyer' ? 'Buyer' : 'Seller'}
              </span>
            </div>
            <img
              src={imgSrc(proofPhoto)}
              alt={isBaoTicket ? 'Claim proof' : 'Pickup proof'}
              className="txn-proof-img"
              onClick={() => setProofPhotoPreview(imgSrc(proofPhoto))}
            />
            <div className="txn-proof-caption">
              <span className="tiny muted">
                Confirmed by {proofRole === 'buyer' ? 'Buyer' : 'Seller'} ·{' '}
                {proofBy || ''}
              </span>
              <span className="tiny muted">{proofAt ? stamp(proofAt) : ''}</span>
            </div>
          </div>
        ) : (
          <div className="note small" style={{ marginTop: 4 }}>
            <span className="tiny muted">
              No pickup proof uploaded
            </span>
          </div>
        )}
      </div>

      {extraContent}

      {!isBaoTicket && (acts.length > 0 && mine ? (
        <div className="row wrap dlg-actions">
          {acts.map((a) => (
            <button
              key={a[0]}
              type="button"
              className={`btn ${a[2]}`.trim()}
              onClick={() =>
                adminActTransaction(
                  t.id,
                  a[0] as 'Confirmed' | 'Completed' | 'Cancelled',
                )
              }
            >
              {a[1]}
            </button>
          ))}
        </div>
      ) : (
        <div className="note blue">
          <Icon name="info" size="sm" />
          <span className="small">
            {isOfficial
              ? 'This is an Official RTU Store / BAU ticket. The BAU will update its status.'
              : mine
                ? 'This record is closed.'
                : 'A campus seller handles this one. The status changes when the seller or buyer confirms it. Staff can review it here.'}
          </span>
        </div>
      ))}

      <div className="row dlg-actions">
        <button type="button" className="btn ghost" onClick={closeModal}>
          Close
        </button>
        {extraFooterActions}
      </div>
    </DialogShell>
  )
}

function ModalContent(props: ModalContentProps) {
  const { activeModal, closeModal, setProofPhotoPreview, apiOrders } = props

  switch (activeModal.kind) {
    case 'gate':
      return (
        <DialogShell title="Sign in to continue" onClose={closeModal}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
            <span
              className="avatar"
              style={{
                background: 'var(--soft)',
                color: 'var(--blue)',
                width: 44,
                height: 44,
                flex: 'none',
              }}
            >
              <Icon name="lock" />
            </span>
            <p className="small" style={{ lineHeight: 1.55 }}>
              You need a verified RTU account to {activeModal.why || 'use this feature'}. Sign in
              with your RTU email, or create an account if you are new. You can keep browsing the
              Books and Merchandise pages as a guest.
            </p>
          </div>
          <div className="row wrap dlg-actions">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Not now
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setAfterLogin(activeModal.after || activeModal.route)
                closeModal()
                navigate('register')
              }}
            >
              Create account
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAfterLogin(activeModal.after || activeModal.route)
                closeModal()
                navigate('login')
              }}
            >
              <Icon name="lock" size="sm" />
              Sign in
            </button>
          </div>
        </DialogShell>
      )

    case 'seller-profile': {
      const name = activeModal.sellerName
      const clean = name.replace(' (You)', '').split(' · ')[0]
      const items = props.allOnSale.filter(
        (p) =>
          p.seller === name ||
          p.seller.replace(' (You)', '').split(' · ')[0] === clean,
      )
      const isSchool = name === 'RTU Pasig Campus Store'
      const sellerAcct = isSchool
        ? null
        : props.db.accounts.find((a) => a.name === clean) || null
      const skey = props.sellerKeyByName(name)
      const sfav = Boolean(props.currentAccount?.sfavs?.includes(skey))
      const isSelf =
        !isSchool &&
        props.currentAccount &&
        (skey === props.currentAccount.email || clean === props.currentAccount.name)

      return (
        <DialogShell title={name} onClose={closeModal}>
          <div className="row">
            {sellerAcct ? (
              <AvatarBadge account={sellerAcct} size="lg" />
            ) : (
              <AvatarBadge
                name={isSchool ? 'RTU Pasig Campus Store' : clean}
                isStaff={isSchool}
                size="lg"
              />
            )}
            <div>
              <b>{name}</b> <Icon name="check" size="sm" />
              <div className="small muted">Verified RTU seller · Pasig Campus</div>
              <div className="small">
                <RatingText kind="seller" targetKey={skey || name} />
              </div>
            </div>
          </div>
          <div className="small">
            {items.length
              ? 'Meetups happen on campus only.'
              : 'This seller has nothing on sale right now.'}
          </div>
          <div className="row wrap dlg-actions">
            {!isSelf && skey && (
              <button
                type="button"
                className={`btn ghost sm sfav ${sfav ? 'on' : ''}`.trim()}
                aria-pressed={sfav}
                onClick={() => props.toggleSellerFav(skey)}
              >
                <Icon name="heart" size="sm" />
                {sfav ? 'Favorite seller' : 'Add seller to favorites'}
              </button>
            )}
            <button type="button" className="btn ghost" onClick={closeModal}>
              Close
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                closeModal()
                props.browseFor({ q: name })
              }}
            >
              See their listings
            </button>
          </div>
        </DialogShell>
      )
    }

    case 'edit-profile':
      return <EditProfileDialog {...props} />

    case 'verif-status': {
      const u = props.currentAccount
      if (!u) return null
      const rows: [string, string][] = [
        ['RTU email', u.email],
        ['Email check', 'Code sent to your RTU email'],
        ['Student number', u.sid],
        ['Status', u.role === 'moderator' ? 'RTU staff account' : 'Verified with an emailed code'],
      ]
      return (
        <DialogShell title="Account verification" onClose={closeModal}>
          <div className="stack" style={{ gap: 8 }}>
            {rows.map((r) => (
              <div key={r[0]} className="row between small wrap">
                <span className="muted">{r[0]}</span>
                <b style={{ overflowWrap: 'anywhere', textAlign: 'right' }}>{r[1]}</b>
              </div>
            ))}
          </div>
          <div className="row dlg-actions">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Close
            </button>
          </div>
        </DialogShell>
      )
    }

    case 'announcement': {
      const a = props.db.ann.find((x) => x.t === activeModal.title) || {
        t: activeModal.title,
        d: '',
        b: 'Please check the Student Affairs desk for details.',
      }
      return (
        <DialogShell title={a.t} onClose={closeModal}>
          <span className="tiny muted">Office of Student Affairs · {a.d}</span>
          <p className="small whitespace-pre-line break-words" style={{ lineHeight: 1.6 }}>
            {a.b}
          </p>
          <div className="row">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Close
            </button>
          </div>
        </DialogShell>
      )
    }

    case 'export-record': {
      const u = props.currentAccount
      if (!u) return null
      const rows = u.orders.filter((o) => o.tab === 'Completed')
      const txt = rows.length
        ? `RTU Tindahan transaction record for ${u.name} (${u.email})\n` +
          rows.map((o) => `${o.id} | ${o.title} | ${o.seller} | ${peso(o.total)}`).join('\n')
        : 'No completed pickups yet.'

      return (
        <DialogShell title="Transaction record" onClose={closeModal}>
          {rows.length ? (
            <>
              <div className="scroll-x">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Item</th>
                      <th>Seller</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((o) => (
                      <tr key={o.id}>
                        <td className="tnum">{o.id}</td>
                        <td>{o.title}</td>
                        <td>{o.seller}</td>
                        <td className="tnum">{peso(o.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <textarea
                className="input"
                id="exp-text"
                readOnly
                aria-label="Record as text"
                style={{ minHeight: 90 }}
                value={txt}
              />
              <div className="row dlg-actions">
                <button type="button" className="btn ghost" onClick={closeModal}>
                  Close
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    try {
                      navigator.clipboard.writeText(txt).then(
                        () => props.toast('Copied to your clipboard.'),
                        () =>
                          props.toast(
                            'Copy was blocked. Select the text and copy it yourself.',
                          ),
                      )
                    } catch {
                      props.toast('Copy was blocked. Select the text and copy it yourself.')
                    }
                  }}
                >
                  Copy record
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="small muted">{txt} Finish a pickup and it will be listed here.</p>
              <div className="row dlg-actions">
                <button type="button" className="btn ghost" onClick={closeModal}>
                  Close
                </button>
              </div>
            </>
          )}
        </DialogShell>
      )
    }

    case 'manage-listings': {
      const u = props.currentAccount
      if (!u) return null
      return (
        <DialogShell title="Manage your listings" onClose={closeModal}>
          {u.sellerList.length ? (
            <div className="stack" style={{ gap: 8 }}>
              {u.sellerList.map((l, i) => (
                <div
                  key={`${l.lid || l.name}-${i}`}
                  className="row between wrap"
                  style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}
                >
                  <div>
                    <b className="small">{l.name}</b>
                    <div className="tiny muted">
                      {l.status} · {peso(l.price)}
                    </div>
                  </div>
                  <span className="row">
                    {l.lid && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          closeModal()
                          props.startEditListing(l.lid)
                        }}
                      >
                        Edit
                      </button>
                    )}
                    {(l.status === 'Active' || l.status === 'Paused') && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => props.toggleSellerListingPause(i)}
                      >
                        {l.status === 'Active' ? 'Pause' : 'Resume'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn danger sm"
                      onClick={() =>
                        props.confirmDlg({
                          title: 'Remove this listing?',
                          msg: `“${l.name}” will be taken down for good. This cannot be undone.`,
                          yes: 'Remove listing',
                          no: 'Cancel',
                          danger: true,
                          run: () => props.deleteSellerListing(i),
                        })
                      }
                    >
                      Delete
                    </button>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="small muted">You have no listings yet.</p>
          )}
          <div className="row dlg-actions">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Close
            </button>
          </div>
        </DialogShell>
      )
    }

    case 'txn-view':
      return TxnDetailDialog({
        txnId: activeModal.txnId,
        closeModal,
        setProofPhotoPreview,
        adminActTransaction: props.adminActTransaction,
        db: props.db,
        apiOrders,
      })

    case 'bao-ticket':
      return BaoTicketDialog({
        ...props,
        txnId: activeModal.txnId,
      })

    case 'forum-photo': {
      const f = props.db.feed.find((x) => x.id === activeModal.postId)
      const id = f?.imgs?.[activeModal.index]
      const src = id ? imgSrc(id) : null
      if (!f || !src) return null
      return (
        <DialogShell title={f.title || 'Post photo'} wide onClose={closeModal}>
          <img className="fimg-big" src={imgSrcAt(src, 768)} alt={f.title || 'Post photo'} />
          <div className="row dlg-actions">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Close
            </button>
          </div>
        </DialogShell>
      )
    }

    case 'forum-edit-post':
      return <ForumEditPostDialog {...props} postId={activeModal.postId} />

    case 'forum-reactions':
      return <ForumReactionsDialog {...props} postId={activeModal.postId} />

    case 'forum-report':
      return (
        <ForumReportDialog
          {...props}
          postId={activeModal.postId}
          commentId={activeModal.commentId}
        />
      )

    case 'order-report':
      return (
        <OrderReportDialog
          {...props}
          orderId={activeModal.orderId}
          role={activeModal.role}
          targetEmail={activeModal.targetEmail}
          targetName={activeModal.targetName}
          itemTitle={activeModal.itemTitle}
        />
      )

    case 'forum-mod-action':
      return <ForumModActionDialog {...props} reportId={activeModal.reportId} />

    case 'admin-user':
      return <AdminUserDialog {...props} email={activeModal.email} />

    case 'admin-remove-listing':
      return <AdminRemoveListingDialog {...props} lid={activeModal.lid} />

    case 'reset-all':
      return <ResetAllDialog {...props} />

    case 'bao-move':
      return (
        <BaoMoveDialog
          {...props}
          pid={activeModal.pid}
          vid={activeModal.vid}
          moveType={activeModal.type}
        />
      )

    case 'bao-item':
      return <BaoItemSettingsDialog {...props} pid={activeModal.pid} />

    case 'bao-email-prev':
      return <BaoEmailPreviewDialog {...props} emailId={activeModal.emailId} />

    default:
      return null
  }
}

function EditProfileDialog(props: ModalContentProps) {
  const { user } = useAuth()
  const u = props.currentAccount
  const fileInputId = useId()
  const [name, setName] = useState(u?.name || '')
  const [prog, setProg] = useState(u?.prog || PROGRAMS[0])
  const [yearLevel, setYearLevel] = useState<string>(
    user?.year_level != null ? String(user.year_level) : '2',
  )
  const [newAvatarId, setNewAvatarId] = useState<string | null>(null)
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null)
  const [removeAvatar, setRemoveAvatar] = useState(false)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarErr, setAvatarErr] = useState('')
  const [nameErr, setNameErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [avatarAdjustOpen, setAvatarAdjustOpen] = useState(false)
  const [avatarAdjustSrc, setAvatarAdjustSrc] = useState<string | null>(null)

  if (!u) return null

  const isStudent = (user?.member_type || 'student') === 'student' && u.role !== 'moderator'
  const pendSrc = newAvatarId ? imgSrc(newAvatarId) : null
  const curSrc: string | null = removeAvatar
    ? null
    : (u.avatar ? imgSrc(u.avatar) : null) || user?.profile_photo || null
  const progs = PROGRAMS.includes(prog as (typeof PROGRAMS)[number])
    ? [...PROGRAMS]
    : [prog, ...PROGRAMS]

  const handleAvatarFile = async (file: File | undefined) => {
    if (!file) return
    setAvatarBusy(true)
    setAvatarErr('')
    // Revoke any previous object URL to avoid memory leaks
    if (avatarAdjustSrc && avatarAdjustSrc.startsWith('blob:')) {
      URL.revokeObjectURL(avatarAdjustSrc)
    }
    const bad = await imgValidate(file)
    if (bad) {
      setAvatarBusy(false)
      setAvatarErr(bad)
      return
    }
    const url = URL.createObjectURL(file)
    setAvatarAdjustSrc(url)
    setAvatarAdjustOpen(true)
    setAvatarBusy(false)
  }

  const dataUrlToFile = (dataUrl: string, filename: string): File => {
    const arr = dataUrl.split(',')
    const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/jpeg'
    const bstr = atob(arr[1])
    let n = bstr.length
    const u8arr = new Uint8Array(n)
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n)
    }
    return new File([u8arr], filename, { type: mime })
  }

  const handleAvatarAdjustSave = async (dataUrl: string) => {
    setAvatarBusy(true)
    setAvatarErr('')
    try {
      const file = dataUrlToFile(dataUrl, 'avatar.jpg')
      const res = await imgAdd(file, { minSide: 64, maxSide: 360, square: true })
      if (res.err || !res.id) {
        setAvatarBusy(false)
        setAvatarErr(res.err || 'Could not save adjusted photo.')
        return
      }
      setNewAvatarId(res.id)
      setProfilePhotoFile(file)
      setRemoveAvatar(false)
      setAvatarAdjustSrc(null)
      setAvatarAdjustOpen(false)
      props.bumpImgVersion()
    } catch {
      setAvatarBusy(false)
      setAvatarErr('Failed to save adjusted photo.')
    } finally {
      setAvatarBusy(false)
    }
  }

  return (
    <DialogShell title="Edit profile" onClose={props.closeModal}>
      <form
        className="stack"
        style={{ gap: 14 }}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault()
          if (name.trim().length < 2) {
            setNameErr('Enter your display name (at least 2 letters).')
            return
          }
          setSaving(true)
          const ok = await props.saveProfile(
            name,
            prog,
            newAvatarId,
            removeAvatar,
            isStudent ? Number(yearLevel) || 1 : null,
            profilePhotoFile,
          )
          setSaving(false)
          if (ok) props.closeModal()
        }}
      >
        <div className="stack" style={{ gap: 10 }}>
          <div className="row between wrap">
            <b className="small">Profile picture</b>
            <span className="tiny muted">JPEG, PNG or WebP, up to 5 MB</span>
          </div>
          <div className="row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className="av-prev" aria-label="Picture preview">
              {pendSrc ? (
                <span className="avw av-xl">
                  <span className="avatar">
                    <img
                      className="avimg"
                      src={pendSrc}
                      alt="Preview of your new picture"
                    />
                  </span>
                </span>
              ) : removeAvatar ? (
                <span className="avw av-xl">
                  <span className="avatar">{initialsOf(name || u.name)}</span>
                </span>
              ) : (
                <AvatarBadge
                  account={u}
                  photoUrl={curSrc}
                  size="xl"
                  noTip
                />
              )}
            </div>
            <div className="stack grow" style={{ gap: 8, minWidth: 0 }}>
              <p className="small muted">
                {pendSrc
                  ? 'New picture ready. It is saved when you press Save changes.'
                  : removeAvatar
                    ? 'Your picture will be removed when you press Save changes.'
                    : curSrc
                      ? 'Other students see this on your reviews, forum posts and shop.'
                      : 'You are using your initials. Add a photo so people can recognize you.'}
              </p>
              <div className="row wrap">
                <label
                  className={`btn sm ghost ${avatarBusy ? 'busy' : ''}`.trim()}
                  htmlFor={fileInputId}
                >
                  <Icon name="upload" size="sm" />
                  {avatarBusy
                    ? 'Preparing photo'
                    : pendSrc || curSrc
                      ? 'Replace picture'
                      : 'Upload picture'}
                </label>
                {(pendSrc || removeAvatar) && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setNewAvatarId(null)
                      setProfilePhotoFile(null)
                      setRemoveAvatar(false)
                      setAvatarErr('')
                    }}
                  >
                    Undo
                  </button>
                )}
                {!pendSrc && !removeAvatar && curSrc && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setRemoveAvatar(true)}
                  >
                    Remove picture
                  </button>
                )}
                {(pendSrc || curSrc) && !removeAvatar && !avatarAdjustOpen && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setAvatarAdjustSrc(pendSrc || curSrc || '')
                      setAvatarAdjustOpen(true)
                    }}
                  >
                    <Icon name="img" size="sm" />
                    Adjust
                  </button>
                )}
              </div>
              <input
                type="file"
                id={fileInputId}
                accept="image/jpeg,image/png,image/webp"
                hidden
                disabled={avatarBusy}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  void handleAvatarFile(file)
                }}
              />
              {avatarErr && (
                <span className="err" role="alert">
                  {avatarErr}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="pname">Display name</label>
          <input
            className="input"
            id="pname"
            value={name}
            maxLength={60}
            autoComplete="name"
            aria-invalid={Boolean(nameErr)}
            onChange={(e) => {
              setName(e.target.value)
              setNameErr('')
            }}
          />
          {nameErr && (
            <span className="err" id="pname-err" role="alert">
              {nameErr}
            </span>
          )}
        </div>

        <div className="field">
          <label htmlFor="pprog">Program</label>
          <select
            className="input"
            id="pprog"
            value={prog}
            onChange={(e) => setProg(e.target.value)}
          >
            {progs.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>

        {isStudent && (
          <div className="field">
            <label htmlFor="pyear">Year level</label>
            <select
              className="input"
              id="pyear"
              value={yearLevel}
              onChange={(e) => setYearLevel(e.target.value)}
            >
              {[1, 2, 3, 4, 5, 6].map((yr) => (
                <option key={yr} value={String(yr)}>
                  Year {yr}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={avatarBusy || saving}>
            {saving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </form>

      {avatarAdjustOpen && avatarAdjustSrc && (
        <AvatarAdjustModal
          src={avatarAdjustSrc}
          onClose={() => {
            setAvatarAdjustOpen(false)
            setAvatarAdjustSrc(null)
            // Revoke the object URL if it's a blob URL
            if (avatarAdjustSrc.startsWith('blob:')) {
              URL.revokeObjectURL(avatarAdjustSrc)
            }
          }}
          onSave={handleAvatarAdjustSave}
        />
      )}
    </DialogShell>
  )
}

function ForumReactionsDialog(props: ModalContentProps & { postId: string }) {
  const f = props.db.feed.find((x) => x.id === props.postId)
  const apiId = apiForumId(props.postId)
  type Row = {
    name: string
    email: string
    avatar: string | null
    reaction: ReactionKey
  }
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState<'all' | ReactionKey>('all')

  // The server knows who reacted; a feed payload only carries counts. Ask for
  // the names when the dialog opens, not on every page load.
  useEffect(() => {
    if (apiId === null) return
    let live = true
    fetchPostReactors(apiId)
      .then((list) => {
        if (!live) return
        setRows(
          list.map((row) => ({
            name: row.name,
            email: row.email,
            avatar: row.avatar,
            reaction: row.reaction,
          })),
        )
      })
      .catch(() => {
        if (live) setErr('Could not load who reacted. Try again in a moment.')
      })
    return () => {
      live = false
    }
  }, [apiId])

  const people: Row[] =
    apiId !== null
      ? rows ?? []
      : Object.entries(f?.reacts || {}).map(([email, key]) => {
          const acct = props.acctByEmail(email)
          return {
            name: acct?.name || email,
            email,
            avatar: acct?.avatar ? imgSrc(acct.avatar) : null,
            reaction: key as ReactionKey,
          }
        })

  const counts = people.reduce<Record<string, number>>((acc, row) => {
    acc[row.reaction] = (acc[row.reaction] ?? 0) + 1
    return acc
  }, {})
  const shown = filter === 'all' ? people : people.filter((row) => row.reaction === filter)

  if (!f) return null

  return (
    <DialogShell title="Reactions" onClose={props.closeModal}>
      {err && (
        <p className="small" role="alert" style={{ color: 'var(--danger, #b3261e)' }}>
          {err}
        </p>
      )}
      <div className="freact-tabs" role="tablist" aria-label="Filter reactions">
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`freact-tab ${filter === 'all' ? 'on' : ''}`.trim()}
          onClick={() => setFilter('all')}
        >
          All <span className="tnum">{people.length}</span>
        </button>
        {REACTS.map(([key, emoji, label]) => {
          const n = counts[key] ?? 0
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              aria-label={`${label} (${n})`}
              title={label}
              disabled={!n}
              className={`freact-tab ${filter === key ? 'on' : ''}`.trim()}
              onClick={() => setFilter(key)}
            >
              <span>{emoji}</span>
              <span className="tnum">{n}</span>
            </button>
          )
        })}
      </div>

      <div className="freact-people">
        {apiId !== null && rows === null && !err ? (
          <p className="small muted">Loading…</p>
        ) : shown.length ? (
          shown.map((row, index) => (
            <div className="freact-person" key={`${row.email}-${index}`}>
              <AvatarBadge name={row.name} photoUrl={row.avatar} size="sm" noTip />
              <span className="grow small">{row.name}</span>
              <span
                className="freact-person-emoji"
                title={reactionEmoji(row.reaction)}
                aria-label={reactionEmoji(row.reaction)}
              >
                {reactionEmoji(row.reaction)}
              </span>
            </div>
          ))
        ) : (
          <p className="small muted">
            {people.length ? 'Nobody chose that reaction.' : 'No reactions yet.'}
          </p>
        )}
      </div>

      <div className="row dlg-actions">
        <button type="button" className="btn ghost" onClick={props.closeModal}>
          Close
        </button>
      </div>
    </DialogShell>
  )
}

function ForumEditPostDialog(props: ModalContentProps & { postId: string }) {
  const f = props.db.feed.find((x) => x.id === props.postId)
  const [title, setTitle] = useState(f?.title || '')
  const [body, setBody] = useState(f?.body || '')
  const [err, setErr] = useState('')

  if (!f) return null

  return (
    <DialogShell title="Edit post" onClose={props.closeModal}>
      <form
        className="stack"
        style={{ gap: 12 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim() && !body.trim() && !(f.imgs || []).length) {
            setErr('Write some text or a title. A post with no photos cannot be empty.')
            return
          }
          const ok = props.editForumPost(f.id, title, body)
          if (ok) props.closeModal()
        }}
      >
        <div className="field">
          <label htmlFor="ep-t">Title (optional)</label>
          <input
            id="ep-t"
            className="input"
            maxLength={120}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              setErr('')
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="ep-b">Post text</label>
          <textarea
            id="ep-b"
            className="input"
            rows={4}
            maxLength={2000}
            value={body}
            onChange={(e) => {
              setBody(e.target.value)
              setErr('')
            }}
          />
          {err && (
            <span className="err" role="alert">
              {err}
            </span>
          )}
        </div>
        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          <button type="submit" className="btn">
            Save changes
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function OrderReportDialog(
  props: ModalContentProps & {
    orderId: string
    role: 'buyer' | 'seller'
    targetEmail: string | null
    targetName: string
    itemTitle: string
  },
) {
  const { submitOrderReport } = useTindahan()
  const reasons =
    props.role === 'seller' ? ORDER_REPORT_REASONS_SELLER : ORDER_REPORT_REASONS_BUYER
  const [reason, setReason] = useState<string>(reasons[0])
  const [details, setDetails] = useState('')
  const [err, setErr] = useState('')
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches,
  )
  const [reasonMenuOpen, setReasonMenuOpen] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia('(max-width: 768px)')
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    media.addEventListener('change', handler)
    return () => media.removeEventListener('change', handler)
  }, [])

  const selectedReason = reasons.find((r) => r === reason) || reasons[0]

  const handleClickOutside = (e: MouseEvent) => {
    if (reasonMenuOpen) {
      const t = e.target as Element
      if (!t.closest('.order-report-reason-wrap') && !t.closest('.order-report-reason-menu')) {
        setReasonMenuOpen(false)
      }
    }
  }
  const handleEscape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && reasonMenuOpen) {
      setReasonMenuOpen(false)
    }
  }
  useEffect(() => {
    if (reasonMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleEscape)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [reasonMenuOpen])

  return (
    <form
      className="stack"
      style={{ gap: 12 }}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (details.trim().length < 5) {
          setErr('Please describe what happened (at least 5 characters).')
          return
        }
        const ok = submitOrderReport(
          props.orderId,
          props.role,
          props.targetEmail,
          props.targetName,
          props.itemTitle,
          reason,
          details,
        )
        if (ok) props.closeModal()
      }}
    >
      <div
        className={`card dlg ${isMobile ? 'report-modal-sheet' : ''}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-report-title"
      >
        {isMobile && (
          <div className="report-sheet-handle" />
        )}
        <div className="row between" style={{ gap: 8 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h3 id="order-report-title" style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
            {props.role === 'seller'
              ? `Report buyer (${props.targetName})`
              : `Report seller (${props.targetName})`}
          </h3>
          <span className="tiny muted">
            Order {props.orderId} · {props.itemTitle}
          </span>
        </div>
        <button
          type="button"
          className="order-report-close iconbtn"
          aria-label="Close"
          onClick={props.closeModal}
        >
          ×
        </button>
      </div>

      <div className="report-sheet-body stack" style={{ gap: 10 }}>
        <p className="small muted">
          Report a transaction or meetup problem for <b>Order {props.orderId}</b>{' · '}
          {props.itemTitle}. RTU administrators will review this report and can warn, suspend, or ban
          the reported account if needed.
        </p>

        <div className="field">
          <label style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>
            Problem / Reason
          </label>
          <div className={`order-report-reason-wrap${reasonMenuOpen ? ' open' : ''}`}>
            <button
              type="button"
              className="order-report-reason-trigger"
              aria-expanded={reasonMenuOpen}
              onClick={(e) => {
                e.stopPropagation()
                setReasonMenuOpen(!reasonMenuOpen)
              }}
            >
              <span className="order-report-reason-label">
                {selectedReason}
              </span>
              <Icon name="chev" size="sm" className="order-report-reason-chev" />
            </button>
            {reasonMenuOpen && (
              <div className="order-report-reason-menu" role="listbox">
                {reasons.map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={`order-report-reason-option ${
                      reason === r ? 'on' : ''
                    }`.trim()}
                    role="option"
                    aria-selected={reason === r}
                    onClick={(e) => {
                      e.stopPropagation()
                      setReason(r)
                      setReasonMenuOpen(false)
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="field">
          <label style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink)', marginBottom: 6 }}>
            What happened? (Required)
          </label>
          <textarea
            id="orp-text"
            className="input"
            rows={3}
            maxLength={400}
            placeholder={
              props.role === 'seller'
                ? 'e.g. Waited 2 hours at the Main Lobby during our agreed time window and the buyer never showed up or replied...'
                : 'e.g. Waited at the meetup point and the seller never arrived, or the item had undisclosed issues...'
            }
            value={details}
            onChange={(e) => {
              setDetails(e.target.value)
              setErr('')
            }}
          />
          {err && (
            <span className="err" role="alert">
              {err}
            </span>
          )}
        </div>
      </div>

      <div className="report-sheet-footer">
        <button type="button" className="btn ghost" onClick={props.closeModal}>
          Cancel
        </button>
        <button
          type="submit"
          className="btn danger order-report-submit"
          disabled={details.trim().length < 5}
        >
          Submit report
        </button>
      </div>
    </div>
    </form>
  )
}

function ForumReportDialog(
  props: ModalContentProps & { postId: string; commentId: string | null },
) {
  const f = props.db.feed.find((x) => x.id === props.postId)
  const cm = props.commentId ? f?.comments?.find((x) => x.id === props.commentId) : null
  const [reason, setReason] = useState<string>(FR_REASONS[0])
  const [details, setDetails] = useState('')

  if (!f) return null

  return (
    <DialogShell
      title={`Report ${cm ? 'comment' : 'post'}`}
      onClose={props.closeModal}
    >
      <form
        className="stack"
        style={{ gap: 12 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const ok = props.submitForumReport(f.id, props.commentId, reason, details)
          if (ok) props.closeModal()
        }}
      >
        <p className="small muted">
          Tell RTU staff why this {cm ? 'comment' : 'post'} breaks the community guidelines.
        </p>
        <div className="field">
          <label htmlFor="rp-reason">Reason</label>
          <select
            id="rp-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            {FR_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="rp-text">Additional details (optional)</label>
          <textarea
            id="rp-text"
            className="input"
            rows={3}
            maxLength={300}
            placeholder="Anything else staff should know"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </div>
        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          <button type="submit" className="btn danger">
            Send report
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function ForumModActionDialog(props: ModalContentProps & { reportId: string }) {
  const r = props.db.freports.find((x) => x.id === props.reportId)
  // Only a post or a comment has words to hide, restore or delete. An order or
  // a member report can still warn the reported member — that is the one
  // moderation action those queues share.
  const contentReport = r ? r.type === 'post' || r.type === 'comment' : false
  const actions: Array<'hide' | 'restore' | 'delete' | 'warn'> = contentReport
    ? ['hide', 'restore', 'delete', 'warn']
    : ['warn']
  const [action, setAction] = useState<'hide' | 'restore' | 'delete' | 'warn'>(
    contentReport ? 'hide' : 'warn',
  )
  const [note, setNote] = useState('')

  if (!r) return null
  const needsNote = action !== 'restore'
  const canApply = !needsNote || note.trim().length > 0

  return (
    <DialogShell title="Take moderation action" onClose={props.closeModal}>
      <form
        className="stack"
        style={{ gap: 12 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!canApply) return
          const ok = props.applyForumModerationAction(r.id, action, note)
          if (ok) props.closeModal()
        }}
      >
        <p className="small">
          Reported {r.type} by <b>{r.targetName}</b> · Reason: <b>{r.reason}</b>
        </p>
        <div className="field">
          <label htmlFor="fma-act">Action</label>
          <select
            id="fma-act"
            className="input"
            value={action}
            onChange={(e) =>
              setAction(e.target.value as 'hide' | 'restore' | 'delete' | 'warn')
            }
          >
            {actions.map((a) => (
              <option key={a} value={a}>
                {FR_ACTIONS[a][0]}
              </option>
            ))}
          </select>
          {!contentReport && (
            <span className="tiny muted">
              An order report has no post to hide — the member is warned and the
              decision is logged.
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="fma-note">
            Note for the moderation log{needsNote ? '' : ' (optional)'}
          </label>
          <textarea
            id="fma-note"
            className="input"
            rows={2}
            maxLength={300}
            placeholder={
              needsNote
                ? 'Say what happened - the member receives this note'
                : 'Optional note'
            }
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {needsNote && !note.trim() && (
            <span className="tiny muted">
              Write the note the reported member will receive before applying.
            </span>
          )}
        </div>
        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={!canApply}>
            Apply action
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function AdminUserDialog(props: ModalContentProps & { email: string }) {
  const t = props.acctByEmail(props.email)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [suspendDuration, setSuspendDuration] = useState('7d')
  const [roleValue, setRoleValue] = useState<string>('')

  if (!t) {
    return (
      <DialogShell title="Manage account" onClose={props.closeModal}>
        <p className="small">That account no longer exists.</p>
        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Close
          </button>
        </div>
      </DialogShell>
    )
  }

  const cur = t.status || 'active'
  const isSelf = Boolean(props.currentAccount && t.email === props.currentAccount.email)
  const can = t.role !== 'moderator' && !isSelf
  const posts = props.db.feed.filter((f) => f.authorEmail === t.email).length
  const uListings = props.db.userListings.filter((l) => l.ownerEmail === t.email)
  const live = uListings.filter((l) => l.state === 'live' && !l.modHold).length
  const listingTotal = t.adminListingCount ?? uListings.length
  const orderTotal = t.adminOrderCount ?? t.orders.length
  const postTotal = t.adminPostCount ?? posts
  // The precise server role; the coarse local role only splits staff from
  // members. Accounts that never came from the admin API have no precise one.
  const apiRole: string = t.apiRole ?? (t.role === 'moderator' ? 'moderator' : 'user')
  // The System Administrator can switch a member's role here (they cannot
  // change their own). A Moderator handles moderation only: they cannot sell
  // or place orders, which is exactly what the switch is for.
  const canChangeRole = Boolean(props.isAdminUser && !isSelf && t.apiRole)
  const chosenRole = roleValue || apiRole

  const info: [string, string][] = [
    ['Email', t.email],
    ['Student number', t.sid || 'Not set'],
    ['Program', t.prog || 'Not set'],
    ['Role', ROLE_LABELS[apiRole as keyof typeof ROLE_LABELS] ?? apiRole],
    [
      'Joined',
      t.since
        ? new Date(t.since).toLocaleDateString('en-PH', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })
        : 'Not set',
    ],
    ['Listings', `${listingTotal}${live ? ` (${live} live)` : ''}`],
    ['Orders placed', String(orderTotal)],
    ['Forum posts', String(postTotal)],
  ]

  const handleSetStatus = (
    to: 'active' | 'suspended' | 'banned',
    duration?: string,
  ) => {
    if (to !== 'active' && reason.trim().length < 5) {
      setErr('Write a short reason (at least 5 characters).')
      return
    }
    const ok = props.adminSetUserStatus(t.email, to, reason.trim(), duration)
    if (ok) {
      if (to === 'suspended') setSuspendDuration('7d')
      props.closeModal()
    }
  }

  return (
    <DialogShell title="Manage account" onClose={props.closeModal} className="dlg-manage-acct">
      <div className="stack" style={{ gap: 12 }}>
        <div className="row between wrap">
          <b style={{ fontSize: 16 }}>{t.name}</b>
          <span
            className={`pill ${
              cur === 'banned' ? 'red' : cur === 'suspended' ? 'yellow' : 'green'
            }`}
          >
            {cur === 'banned' ? 'Banned' : cur === 'suspended' ? 'Suspended' : 'Active'}
          </span>
        </div>

        <dl className="adm-dl">
          {info.map((x) => (
            <div key={x[0]}>
              <dt>{x[0]}</dt>
              <dd>{x[1]}</dd>
            </div>
          ))}
        </dl>

        {(t.statusNote || (cur !== 'active' && t.statusAt)) && (
          <p className="small note-box">
            Last status change{t.statusAt ? ` on ${stamp(t.statusAt)}` : ''}
            {t.statusBy
              ? ` by ${props.acctByEmail(t.statusBy)?.name || t.statusBy}`
              : ''}
            . {t.statusNote ? `Reason: ${t.statusNote}` : ''}
          </p>
        )}

        {canChangeRole && (
          <div className="field">
            <label htmlFor="adm-role-change">Role</label>
            <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <SelectDropdown
                portal
                id="adm-role-change"
                value={chosenRole}
                options={[
                  { label: 'Member (can buy and sell)', value: 'user' },
                  { label: 'Moderator (moderation only)', value: 'moderator' },
                  { label: 'Office Staff (runs the Official Store)', value: 'office_staff' },
                  { label: 'Administrator (full access)', value: 'administrator' },
                ]}
                onChange={(val) => setRoleValue(String(val))}
                aria-label="Account role"
              />
              <button
                type="button"
                className="btn sm"
                disabled={chosenRole === apiRole}
                onClick={() => {
                  if (props.adminSetUserRole(t.email, chosenRole as Parameters<typeof props.adminSetUserRole>[1])) {
                    props.closeModal()
                  }
                }}
              >
                Save role
              </button>
            </div>
            <span className="tiny muted">
              Moderators review listings, reports and appeals. They cannot sell,
              manage the Official RTU Store, or place orders.
            </span>
          </div>
        )}

        {can ? (
          <>
            <div className="field">
              <label htmlFor="adm-suspend-duration">
                Suspension duration
              </label>
              <SelectDropdown
                portal
                id="adm-suspend-duration"
                value={suspendDuration}
                options={[
                  { label: '24 hours', value: '24h' },
                  { label: '3 days', value: '3d' },
                  { label: '7 days', value: '7d' },
                  { label: '14 days', value: '14d' },
                  { label: '30 days', value: '30d' },
                  { label: 'Until manually lifted', value: 'indefinite' },
                ]}
                onChange={setSuspendDuration}
                aria-label="Suspension duration"
              />
            </div>
            <div className="field">
              <label htmlFor="adm-reason">
                Reason{' '}
                {cur === 'active'
                  ? '(required to suspend or ban)'
                  : '(optional when restoring)'}
              </label>
              <textarea
                className="input"
                id="adm-reason"
                maxLength={200}
                rows={2}
                placeholder="For example: repeated no-shows, or a post that broke the guidelines"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                  setErr('')
                }}
              />
              {err && (
                <span className="err" id="adm-err" role="alert">
                  {err}
                </span>
              )}
            </div>
            <p className="small muted">
              Suspended and banned members cannot sign in and their listings are hidden. Their
              orders, messages and posts stay in the records. You can restore access at any time.
            </p>
          </>
        ) : (
          <p className="small muted">
            {t.role === 'moderator'
              ? 'Staff accounts cannot be suspended or banned here.'
              : 'You cannot change your own account here.'}{' '}
            {props.isAdminUser
              ? 'The Role selector above is how a member becomes a Moderator.'
              : 'Only the System Administrator can change roles.'}
          </p>
        )}

        <div className="row dlg-actions wrap">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Close
          </button>
          {can &&
            (cur === 'active' ? (
              <>
                <button
                  type="button"
                  className="btn yellow"
                  onClick={() => handleSetStatus('suspended')}
                >
                  Suspend
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => handleSetStatus('banned')}
                >
                  Ban
                </button>
              </>
            ) : cur === 'suspended' ? (
              <>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => handleSetStatus('banned')}
                >
                  Ban
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleSetStatus('active')}
                >
                  Restore access
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => handleSetStatus('active')}
              >
                Restore access
              </button>
            ))}
        </div>
      </div>
    </DialogShell>
  )
}

function AdminRemoveListingDialog(props: ModalContentProps & { lid: string }) {
  const { adminPauseListing } = useTindahan()
  const l = props.db.userListings.find((x) => x.lid === props.lid)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')

  if (!l || !l.product) return null

  const handleAction = (mode: 'pause' | 'remove') => {
    if (reason.trim().length < 5) {
      setErr('Write a short reason (at least 5 characters) so the campus seller knows what to fix.')
      return
    }
    const ok =
      mode === 'pause'
        ? adminPauseListing(l.lid, reason.trim())
        : props.adminRemoveListing(l.lid, reason.trim())
    if (ok) props.closeModal()
  }

  return (
    <DialogShell title="Pause or delete campus seller listing" onClose={props.closeModal}>
      <form
        className="stack"
        style={{ gap: 12 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          handleAction('remove')
        }}
      >
        <p className="small" style={{ lineHeight: 1.55 }}>
          Choose whether to <b>Pause</b> or <b>Delete / Remove</b> “{l.product.name}”. The student
          seller will receive a notification and a two-way message in their Inbox with your reason.
        </p>
        <div className="field">
          <label htmlFor="adm-lreason">Reason to send to the campus seller</label>
          <textarea
            className="input"
            id="adm-lreason"
            maxLength={200}
            rows={3}
            placeholder="Write the reason for pausing or removing this listing..."
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setErr('')
            }}
          />
          {err && (
            <span className="err" id="adm-lerr" role="alert">
              {err}
            </span>
          )}
        </div>
        <div className="row dlg-actions wrap" style={{ gap: 8 }}>
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          {!l.paused && (
            <button
              type="button"
              className="btn yellow"
              onClick={() => handleAction('pause')}
            >
              Pause listing
            </button>
          )}
          <button type="submit" className="btn danger">
            Delete / Remove listing
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function ResetAllDialog(props: ModalContentProps) {
  return (
    <DialogShell title="Reset everything?" onClose={props.closeModal}>
      <p className="small" style={{ lineHeight: 1.55 }}>
        This deletes every account, listing, order, request and announcement saved in this browser,
        then reloads the page as a clean slate. The staff account stays. This cannot be undone.
      </p>
      <div className="row dlg-actions">
        <button type="button" className="btn ghost" onClick={props.closeModal}>
          Cancel
        </button>
        <button
          type="button"
          className="btn danger"
          onClick={() => {
            props.closeModal()
            props.resetEverything()
          }}
        >
          Yes, reset it
        </button>
      </div>
    </DialogShell>
  )
}

function BaoTicketDialog(props: ModalContentProps & { txnId: string }) {
  const { db, closeModal, setProofPhotoPreview } = props

  const t = db.txn.find((x) => x.id === props.txnId)
  const isOfficial = t ? baoIsOfficialTxn(t) : false

  if (!t || !isOfficial) return null

  return (
    <TxnDetailDialog
      txnId={t.id}
      closeModal={closeModal}
      setProofPhotoPreview={setProofPhotoPreview}
      adminActTransaction={props.adminActTransaction}
      db={db}
      apiOrders={props.apiOrders}
      isBaoTicket={true}
    />
  )
}

function BaoMoveDialog(
  props: ModalContentProps & {
    pid: string
    vid: string
    moveType: 'Stock In' | 'Adjustment' | 'Sold'
  },
) {
  const { baoApplyStockMove } = useTindahan()
  const p = props.db.official.find((x) => x.id === props.pid)
  const u = p ? baoUnit(p, props.vid) : null

  const [dir, setDir] = useState<'1' | '-1'>('1')
  const [qty, setQty] = useState<string>('')
  const [reason, setReason] = useState<string>('')
  // FF-02: optional, and only meaningful for a sale.
  const [buyer, setBuyer] = useState<string>('')

  if (!p || !u) return null

  return (
    <DialogShell
      title={`${
        props.moveType === 'Stock In'
          ? 'Stock in: '
          : props.moveType === 'Sold'
            ? 'Record sale: '
            : 'Adjust stock: '
      }${baoUnitName(u)}`}
      onClose={props.closeModal}
    >
      <div className="note blue">
        <Icon name="info" />
        <span className="small">
          Now: {u.onHand} on hand, {baoReserved(u)} reserved, {u.available} available.
        </span>
      </div>

      {props.moveType === 'Sold' && (
        <p className="small muted" style={{ margin: 0 }}>
          A walk-in sale at the window: on hand and available both drop by the
          number sold, and the item's best-selling count moves. Naming the student
          is optional, with an address or student number the sale is theirs, and
          their limit is checked (the ordering window never applies at the counter).
        </p>
      )}

      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const q = parseInt(qty, 10)
          const sign = props.moveType === 'Adjustment' ? parseInt(dir, 10) || 1 : 1
          if (!(q >= 1)) {
            props.toast('Enter a whole number of units, 1 or more.')
            return
          }
          const r = baoApplyStockMove([
            {
              pid: props.pid,
              vid: props.vid,
              type: props.moveType,
              qty: q * sign,
              ...(props.moveType === 'Sold' && buyer.trim() ? { buyer: buyer.trim() } : {}),
              reason:
                reason.trim() ||
                (props.moveType === 'Stock In'
                  ? 'Stock in'
                  : props.moveType === 'Sold'
                    ? 'Walk-in sale'
                    : ''),
            },
          ])
          if (!r.ok) {
            props.toast(r.msg || 'Could not update stock.')
            return
          }
          props.closeModal()
          props.toast(
            props.moveType === 'Stock In'
              ? 'Stock added.'
              : props.moveType === 'Sold'
                ? 'Sale recorded.'
                : 'Stock adjusted.',
          )
        }}
      >
        {props.moveType === 'Sold' && (
          <div className="field">
            <label htmlFor="mv-buyer">Student (email or student number) - optional</label>
            <input
              id="mv-buyer"
              className="input"
              value={buyer}
              maxLength={120}
              placeholder="2024-200797 or 2024-200797@rtu.edu.ph"
              onChange={(e) => setBuyer(e.target.value)}
            />
            <span className="tiny muted">
              Leave it empty for a walk-in without an account.
            </span>
          </div>
        )}

        {props.moveType === 'Adjustment' && (
          <div className="field">
            <label htmlFor="mv-dir">Change</label>
            <select
              className="input"
              id="mv-dir"
              value={dir}
              onChange={(e) => setDir(e.target.value as '1' | '-1')}
            >
              <option value="1">Add to the count</option>
              <option value="-1">Remove from the count</option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="mv-q">Units</label>
          <input
            className="input tnum"
            id="mv-q"
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="mv-r">
            {props.moveType === 'Adjustment'
              ? 'Reason (required)'
              : props.moveType === 'Sold'
                ? 'Note (optional, for example cash sale)'
                : 'Reason (optional, for example what arrived)'}
          </label>
          <textarea
            className="input"
            id="mv-r"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        <div className="row dlg-actions">
          <button type="button" className="btn ghost" onClick={props.closeModal}>
            Cancel
          </button>
          <button type="submit" className="btn">
            {props.moveType === 'Sold' ? 'Record sale' : 'Save'}
          </button>
        </div>
      </form>
    </DialogShell>
  )
}

function BaoItemSettingsDialog(props: ModalContentProps & { pid: string }) {
  const {
    baoSaveItemSettings,
    baoStartItemSizes,
    baoAddItemSizeRow,
    baoRemoveItemSizeRow,
  } = useTindahan()

  const p = props.db.official.find((x) => x.id === props.pid)
  const curType = p ? baoItemType(props.db.bao, p) : null
  const inv = p?.inv || {
    type: curType?.id || 'ty-other',
    low: null,
    win: null,
    limit: 0,
    claimNote: '',
  }
  const win = inv.win || { enabled: false, start: '', end: '', message: '' }
  const vr = Boolean(p && hasVars(p) && p.vars)

  const [typeId, setTypeId] = useState<string>(curType?.id || 'ty-other')
  const [lowText, setLowText] = useState<string>(
    inv.low == null ? '' : String(inv.low),
  )
  const [winEnabled, setWinEnabled] = useState<boolean>(Boolean(win.enabled))
  const [winStart, setWinStart] = useState<string>(
    win.start ? String(win.start).slice(0, 16) : '',
  )
  const [winEnd, setWinEnd] = useState<string>(
    win.end ? String(win.end).slice(0, 16) : '',
  )
  const [winMsg, setWinMsg] = useState<string>(win.message || '')
  const [limitText, setLimitText] = useState<string>(String(inv.limit || 0))
  const [claimNote, setClaimNote] = useState<string>(inv.claimNote || '')
  const [varName, setVarName] = useState<string>(
    p && hasVars(p) && p.vars ? p.vars.attrs[0].name : 'Size',
  )
  const [rowLows, setRowLows] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {}
    if (p && hasVars(p) && p.vars) {
      p.vars.rows.forEach((r) => {
        map[r.id] = r.low == null ? '' : String(r.low)
      })
    }
    return map
  })
  const [newSizeLabel, setNewSizeLabel] = useState<string>('')
  const [newSizeQty, setNewSizeQty] = useState<string>('0')
  const [firstSizeLabel, setFirstSizeLabel] = useState<string>('')

  if (!p) return null

  const parseIntOrNull = (val: string): number | null => {
    const trimmed = String(val).trim()
    if (!trimmed) return null
    const parsed = parseInt(trimmed, 10)
    return Number.isNaN(parsed) ? null : Math.max(0, parsed)
  }

  return (
    <div className="bao-item-modal" role="dialog" aria-modal="true" aria-labelledby="bao-item-dlg-title">
      <header className="bao-item-header">
        <div className="bao-item-head-text">
          <div className="bao-item-eyebrow">Item settings</div>
          <div id="bao-item-dlg-title" className="bao-item-title">{p.name}</div>
        </div>
        <button
          type="button"
          className="bao-item-close"
          aria-label="Close"
          onClick={props.closeModal}
        >
          <Icon name="x" />
        </button>
      </header>
      <div className="bao-item-body">
        <form
          id="bao-item-settings-form"
          className="bao-item-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            const parsedRowLows: Record<string, number | null> = {}
            Object.entries(rowLows).forEach(([rid, val]) => {
              parsedRowLows[rid] = parseIntOrNull(val)
            })
            const ok = baoSaveItemSettings(p.id, {
              typeId,
              low: parseIntOrNull(lowText),
              limit: parseInt(limitText, 10) || 0,
              claimNote,
              win: {
                enabled: winEnabled,
                start: winStart,
                end: winEnd,
                message: winMsg,
              },
              varAttrName: varName,
              rowLows: parsedRowLows,
            })
            if (ok) props.closeModal()
          }}
        >
          <section className="bao-item-section">
            <div className="bao-item-section-label">GENERAL</div>
            <div className="bao-item-grid">
              <div className="bao-item-field">
                <label htmlFor="is-type">Item type</label>
                <SelectDropdown
                  id="is-type"
                  value={typeId}
                  options={
                    props.db.bao.types
                      .filter(
                        (x) => x.active || (curType && curType.id === x.id),
                      )
                      .map((x) => ({
                        label: x.name + (x.active ? '' : ' (off)'),
                        value: x.id,
                      }))
                  }
                  onChange={(v) => setTypeId(v)}
                  portal
                  className="bao-item-select-wrap"
                />
              </div>
              <div className="bao-item-field">
                <label htmlFor="is-low">Low stock alert at</label>
                <input
                  className="input tnum bao-item-input"
                  id="is-low"
                  type="number"
                  min="0"
                  placeholder="e.g. 10"
                  value={lowText}
                  onChange={(e) => setLowText(e.target.value)}
                />
                <span className="bao-item-helper">
                  Leave blank for no warning
                </span>
              </div>
              <div className="bao-item-field">
                <label htmlFor="is-lim">Limit per student</label>
                <input
                  className="input tnum bao-item-input"
                  id="is-lim"
                  type="number"
                  min="0"
                  value={limitText}
                  onChange={(e) => setLimitText(e.target.value)}
                />
                <span className="bao-item-helper">0 means no limit</span>
              </div>
              <div className="bao-item-field">
                <label htmlFor="is-vn">Variation name</label>
                <input
                  className="input bao-item-input"
                  id="is-vn"
                  maxLength={20}
                  value={varName}
                  onChange={(e) => setVarName(e.target.value)}
                />
                <span className="bao-item-helper">
                  What the options are called, e.g. Size
                </span>
              </div>
            </div>
          </section>

          <div className="bao-item-win-card">
            <div className="bao-item-win-header">
              <div>
                <div className="bao-item-win-title">Ordering window</div>
                <div className="bao-item-win-subtitle">
                  Only allow orders between two dates
                </div>
              </div>
              <button
                type="button"
                className={`bao-item-toggle ${winEnabled ? 'on' : ''}`}
                onClick={() => setWinEnabled(!winEnabled)}
                aria-pressed={winEnabled}
                aria-label="Use an ordering window"
              >
                <span className="thumb" />
              </button>
            </div>
            <div className="bao-item-win-cols">
              <div className="bao-item-win-field field">
                <label htmlFor="is-ws">Opens</label>
                <DatePicker
                  id="is-ws"
                  value={winStart}
                  onChange={(v) => setWinStart(v)}
                  showTime
                  aria-label="Ordering window opens"
                  disabled={!winEnabled}
                />
              </div>
              <div className="bao-item-win-field field">
                <label htmlFor="is-wd">Closes</label>
                <DatePicker
                  id="is-wd"
                  value={winEnd}
                  onChange={(v) => setWinEnd(v)}
                  showTime
                  aria-label="Ordering window closes"
                  disabled={!winEnabled}
                />
              </div>
            </div>
            <div className={`field ${!winEnabled ? 'bao-item-disabled' : ''}`}>
              <label htmlFor="is-wm">Message shown to students (optional)</label>
              <input
                className="input"
                id="is-wm"
                maxLength={140}
                value={winMsg}
                disabled={!winEnabled}
                onChange={(e) => setWinMsg(e.target.value)}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="is-cn">Claim notes</label>
            <textarea
              className={`input bao-item-claim-textarea`}
              id="is-cn"
              rows={3}
              maxLength={300}
              placeholder="Leave empty until the BAU gives the wording"
              value={claimNote}
              onChange={(e) => setClaimNote(e.target.value)}
            />
            <span className="bao-item-claim-helper">
              Shown on the product page and on tickets
            </span>
          </div>

          {vr ? (
            <div className="bao-item-variations-section">
              <div className="bao-item-variations-label">
                {(varName || 'Size').toUpperCase()}S
              </div>
              {p.vars!.rows.map((r) => {
                const u = baoUnit(p, r.id)
                return (
                  <div key={r.id} className="bao-item-variation-card">
                    <div className="bao-item-variation-top">
                      <div className="bao-item-variation-name">
                        {varLabel(p, r)}
                      </div>
                      <button
                        type="button"
                        className="bao-item-remove-btn"
                        onClick={() => baoRemoveItemSizeRow(p.id, r.id)}
                      >
                        Remove
                      </button>
                    </div>
                    <div className="bao-item-variation-bottom">
                      <div className="bao-item-stats">
                        <div className="bao-item-stat-tile">
                          <span className="bao-item-stat-label">On hand</span>
                          <span className="bao-item-stat-value">
                            {u ? u.onHand : 0}
                          </span>
                        </div>
                        <div className="bao-item-stat-tile">
                          <span className="bao-item-stat-label">Reserved</span>
                          <span className="bao-item-stat-value">
                            {u ? baoReserved(u) : 0}
                          </span>
                        </div>
                        <div className="bao-item-stat-tile">
                          <span className="bao-item-stat-label">Available</span>
                          <span className="bao-item-stat-value">
                            {u ? u.available : 0}
                          </span>
                        </div>
                      </div>
                      <div className="bao-item-low-row">
                        <label
                          className="bao-item-low-label"
                          htmlFor={`vl-${r.id}`}
                        >
                          Low stock at
                        </label>
                        <input
                          className={`input tnum bao-item-low-input`}
                          id={`vl-${r.id}`}
                          type="number"
                          min="0"
                          value={rowLows[r.id] ?? (r.low == null ? '' : String(r.low))}
                          aria-label={`Low stock for ${varLabel(p, r)}`}
                          onChange={(e) =>
                            setRowLows((prev) => ({
                              ...prev,
                              [r.id]: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                )
              })}

              <div className="bao-item-add-row">
                <div className="field">
                  <label htmlFor="nv-l">New {varName.toLowerCase()}</label>
                  <input
                    className="input"
                    id="nv-l"
                    maxLength={30}
                    value={newSizeLabel}
                    onChange={(e) => setNewSizeLabel(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="nv-q">Opening stock</label>
                  <input
                    className="input tnum"
                    id="nv-q"
                    type="number"
                    min="0"
                    value={newSizeQty}
                    onChange={(e) => setNewSizeQty(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn ghost bao-item-add-btn"
                  onClick={() => {
                    if (
                      baoAddItemSizeRow(
                        p.id,
                        newSizeLabel,
                        parseInt(newSizeQty, 10) || 0,
                      )
                    ) {
                      setNewSizeLabel('')
                      setNewSizeQty('0')
                    }
                  }}
                >
                  Add size
                </button>
              </div>
            </div>
          ) : (
            <div className="card flat stack" style={{ background: 'var(--bg)' }}>
              <b className="small">Track by size or variation</b>
              <p className="tiny muted">
                Move this item&rsquo;s stock into a first size. It needs nothing reserved by open
                tickets. The move is written to the ledger as two adjustments.
              </p>
              <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
                <div className="field">
                  <label htmlFor="nv-first">Name of the first size or variation</label>
                  <input
                    className="input"
                    id="nv-first"
                    maxLength={30}
                    value={firstSizeLabel}
                    onChange={(e) => setFirstSizeLabel(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    if (baoStartItemSizes(p.id, firstSizeLabel)) {
                      setFirstSizeLabel('')
                    }
                  }}
                >
                  Start tracking sizes
                </button>
              </div>
            </div>
          )}

        </form>
      </div>
      <footer className="bao-item-footer">
        <button type="button" className="btn ghost" onClick={props.closeModal}>
          Close
        </button>
        <button type="submit" form="bao-item-settings-form" className="btn">
          Save settings
        </button>
      </footer>
    </div>
  )
}

function BaoEmailPreviewDialog(props: ModalContentProps & { emailId: string }) {
  const e = props.db.bao.outbox.find((x) => x.id === props.emailId)
  if (!e) return null

  return (
    <DialogShell title={`Prepared message ${e.id}`} className="bao-dialog-sheet" onClose={props.closeModal}>
      <div className="bao-sheet-handle" aria-hidden="true" />
      <div className="bao-sheet-body">
        <div className="note">
          <Icon name="lock" />
          <span className="small">
            Not sent. This is only a preview of what would be sent.
          </span>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          <div className="small">
            <span className="muted">To:</span>{' '}
            {e.to.length ? e.to.join(', ') : 'No address'}
          </div>
          <div className="small">
            <span className="muted">Subject:</span> <b>{e.subject}</b>
          </div>
        </div>
        <pre
          className="card flat"
          style={{
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            fontFamily: 'inherit',
            fontSize: 13,
            background: 'var(--bg)',
            margin: 0,
          }}
        >
          {e.text}
        </pre>
      </div>
      <div className="bao-sheet-footer">
        <button type="button" className="btn ghost" onClick={props.closeModal}>
          Close
        </button>
      </div>
    </DialogShell>
  )
}
