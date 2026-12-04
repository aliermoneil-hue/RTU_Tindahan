import { useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { navigate } from '@/common/router/router'
import { ROLE_LABELS, catOf, isSvc, peso, stamp } from '../../constants'
import { useTindahan } from '../../context/TindahanContext'
import { API_ID_PREFIX, toPrototypeProduct } from '../../api/listings'
import type { UserListingRecord } from '../../types'
import './UsersAuditPage.css'

const ADM_TABS = [
  ['users', 'Users'],
  ['listings', 'Listings'],
  ['audit', 'Audit log'],
] as const

export function UsersAuditPage() {
  const {
    db,
    isStaffUser,
    acctByEmail,
    openProduct,
    openModal,
    confirmDlg,
    adminRestoreListing,
    adminResumeListing,
    adminPauseListing,
    pendingListings,
    decidedListings,
    toast,
  } = useTindahan()

  const [tab, setTab] = useState<'users' | 'listings' | 'audit'>('users')

  // Users filters
  const [uq, setUq] = useState('')
  const [ust, setUst] = useState('all')
  const [urole, setUrole] = useState('all')

  // Listings filters
  const [lq, setLq] = useState('')
  const [lst, setLst] = useState('all')
  const [lkind, setLkind] = useState('all')
  const [lowner, setLowner] = useState('')

  // Audit filters
  const [aq, setAq] = useState('')
  const [aact, setAact] = useState('all')
  const [atype, setAtype] = useState('all')
  const [alimit, setAlimit] = useState(50)

  if (!isStaffUser) {
    return (
      <div className="card stack">
        <b>This page is for RTU staff accounts only.</b>
      </div>
    )
  }

  const admCount = (n: number, one: string, many?: string) =>
    `${n} ${n === 1 ? one : many || `${one}s`}`

  const admListState = (l: UserListingRecord): [string, string, string] => {
    const o = acctByEmail(l.ownerEmail)
    if (l.modHold) return ['Removed by staff', 'red', 'staff']
    if (o && o.status && o.status !== 'active')
      return [`Hidden, seller ${o.status}`, 'yellow', 'hidden']
    if (l.state === 'live')
      return l.paused ? ['Paused', 'yellow', 'paused'] : ['Live', 'green', 'live']
    if (l.state === 'review') return ['Pending review', 'yellow', 'review']
    if (l.state === 'removed') return ['Not approved', 'red', 'rejected']
    return [String(l.state), 'yellow', 'other']
  }

  const blocked = db.accounts.filter((a) => a.status && a.status !== 'active').length
  const held = db.userListings.filter((l) => l.modHold).length
  const reports = db.freports.filter((r) => r.status !== 'resolved').length
  const waiting = pendingListings.length

  // Unified listing list: Django pending + decided student listings (mapped via
  // toPrototypeProduct with their real moderation/availability state) plus any
  // non-API local userListings rows. Staff see real pending, approved, and
  // rejected student listings from Django here.
  const seenSlugs = new Set<string>()
  const apiStudentListings = [
    ...pendingListings.filter((l) => !l.is_official),
    ...decidedListings.filter((l) => !l.is_official),
  ].filter((l) => {
    if (seenSlugs.has(l.slug)) return false
    seenSlugs.add(l.slug)
    return true
  })
  const apiListingRows = apiStudentListings.map((dto) => {
    const lid = `${API_ID_PREFIX}${dto.slug}`
    const product = toPrototypeProduct(dto)
    let state: UserListingRecord['state'] = 'live'
    let paused = false
    if (
      dto.moderation_status === 'pending_screening' ||
      dto.moderation_status === 'needs_review'
    ) {
      state = 'review'
    } else if (dto.moderation_status === 'rejected') {
      state = 'removed'
    }
    if (dto.availability_status !== 'available') paused = true
    const l: UserListingRecord = { lid, ownerEmail: dto.seller_email, state, paused, product }
    const o = acctByEmail(dto.seller_email)
    return { l, st: admListState(l), o }
  })
  const localListingRows = db.userListings
    .filter((l) => !l.lid.startsWith(API_ID_PREFIX))
    .map((l) => ({ l, st: admListState(l), o: acctByEmail(l.ownerEmail) }))
  const allListingRows = [...apiListingRows, ...localListingRows]

  const filteredUsers = db.accounts
    .filter((a) => {
      const st = a.status || 'active'
      if (ust !== 'all') {
        if (ust === 'blocked') {
          if (st !== 'suspended' && st !== 'banned') return false
        } else if (st !== ust) return false
      }
      if (urole !== 'all' && (urole === 'staff') !== (a.role === 'moderator'))
        return false
      const q = uq.trim().toLowerCase()
      if (!q) return true
      return [a.name, a.email, a.sid].some((x) =>
        String(x || '').toLowerCase().includes(q),
      )
    })
    .sort(
      (x, y) =>
        Number(x.role === 'moderator') - Number(y.role === 'moderator') ||
        x.name.localeCompare(y.name),
    )

  const filteredListings = allListingRows.filter((r) => {
      const p = r.l.product
      if (lst !== 'all' && r.st[2] !== lst) return false
      if (lkind !== 'all' && (lkind === 'service') !== isSvc(p)) return false
      if (lowner && r.l.ownerEmail !== lowner) return false
      const q = lq.trim().toLowerCase()
      if (!q) return true
      return [p.name, r.o ? r.o.name : '', r.l.ownerEmail].some((x) =>
        String(x || '').toLowerCase().includes(q),
      )
    })

  const auditActs = Array.from(new Set(db.audit.map((a) => a.action))).sort()
  const auditTypes = Array.from(new Set(db.audit.map((a) => a.targetType))).sort()
  const allAudit = db.audit.slice().reverse()
  const filteredAudit = allAudit.filter((a) => {
    if (aact !== 'all' && a.action !== aact) return false
    if (atype !== 'all' && a.targetType !== atype) return false
    const q = aq.trim().toLowerCase()
    if (!q) return true
    return [a.byName, a.by, a.action, a.targetName, a.targetId, a.note].some((x) =>
      String(x || '').toLowerCase().includes(q),
    )
  })
  const shownAudit = filteredAudit.slice(0, alimit)
  const ownerAcct = lowner ? acctByEmail(lowner) : undefined

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <span className="eyebrow">STAFF · USERS AND AUDIT</span>
        <h1>Users and audit</h1>
        <p className="muted small" style={{ maxWidth: '68ch' }}>
          See every account, suspend or ban a member, restore access, remove or restore listings,
          and read the record of what staff did. Nothing here deletes an account or a transaction.
        </p>
      </div>

      <div className="adm-stats">
        {(
          [
            ['Accounts', db.accounts.length, 'users'],
            ['Suspended or banned', blocked, 'blocked'],
            ['Listings removed by staff', held, 'removed'],
            ['Open forum reports', reports, 'forum-reports'],
            ['Listings waiting for approval', waiting, 'moderation'],
          ] as const
        ).map((x) => (
          <button
            key={x[0]}
            type="button"
            className="card flat stack adm-stat"
            style={{ gap: 2, textAlign: 'left' }}
            onClick={() => {
              if (x[0] === 'Accounts') {
                setTab('users')
                setUq('')
                setUst('all')
                setUrole('all')
              } else if (x[0] === 'Suspended or banned') {
                setTab('users')
                setUq('')
                setUrole('all')
                setUst('blocked')
              } else if (x[0] === 'Listings removed by staff') {
                setTab('listings')
                setLq('')
                setLkind('all')
                setLowner('')
                setLst('staff')
              } else if (x[2] === 'forum-reports') {
                navigate('forum-reports')
              } else if (x[2] === 'moderation') {
                navigate('moderation')
              }
            }}
          >
            <span className="small muted">{x[0]}</span>
            <b className="tnum" style={{ fontSize: 22 }}>
              {x[1]}
            </b>
          </button>
        ))}
      </div>

      <div className="tabs adm-tabs" role="tablist" aria-label="Users and audit sections">
        {ADM_TABS.map((t) => (
          <button
            key={t[0]}
            type="button"
            className={`tab ${tab === t[0] ? 'on' : ''}`.trim()}
            role="tab"
            aria-selected={tab === t[0]}
            onClick={() => setTab(t[0])}
          >
            {t[1]}
            {t[0] === 'audit' && <span className="tnum"> ({db.audit.length})</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="stack" style={{ gap: 12 }}>
        {tab === 'users' && (
          <>
            <div className="card flat adm-filters">
              <div className="field">
                <label htmlFor="adm-q">Search</label>
                <input
                  className="input"
                  id="adm-q"
                  value={uq}
                  placeholder="Name, email or student number"
                  autoComplete="off"
                  onChange={(e) => setUq(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="adm-st">Status</label>
                <SelectDropdown
                  id="adm-st"
                  value={ust}
                  options={[
                    { label: 'All statuses', value: 'all' },
                    { label: 'Active', value: 'active' },
                    { label: 'Suspended', value: 'suspended' },
                    { label: 'Banned', value: 'banned' },
                    { label: 'Suspended or banned', value: 'blocked' },
                  ]}
                  onChange={(val) => setUst(String(val))}
                  aria-label="User status filter"
                />
              </div>
              <div className="field">
                <label htmlFor="adm-role">Role</label>
                <SelectDropdown
                  id="adm-role"
                  value={urole}
                  options={[
                    { label: 'Members and staff', value: 'all' },
                    { label: 'Members', value: 'student' },
                    { label: 'Staff', value: 'staff' },
                  ]}
                  onChange={(val) => setUrole(String(val))}
                  aria-label="User role filter"
                />
              </div>
            </div>

            <p className="small muted" role="status">
              {filteredUsers.length} of {admCount(db.accounts.length, 'account')}
              {(uq || ust !== 'all' || urole !== 'all') && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setUq('')
                      setUst('all')
                      setUrole('all')
                    }}
                  >
                    Clear filters
                  </button>
                </>
              )}
            </p>

            {filteredUsers.length ? (
              <div className="scroll-x">
                <table className="tbl adm-tbl">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Joined</th>
                      <th>Listings</th>
                      <th>Orders</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((a) => {
                      const st = a.status || 'active'
                      return (
                        <tr key={a.email}>
                          <td data-label="Name">
                            <b>{a.name}</b>
                            <div className="tiny muted">{a.sid || ''}</div>
                          </td>
                          <td data-label="Email" style={{ overflowWrap: 'anywhere' }}>
                            {a.email}
                          </td>
                          <td data-label="Role">
                            {
                              ROLE_LABELS[
                                (a.apiRole ?? (a.role === 'moderator' ? 'moderator' : 'user')) as keyof typeof ROLE_LABELS
                              ]
                            }
                          </td>
                          <td data-label="Status">
                            <span
                              className={`pill ${
                                st === 'banned'
                                  ? 'red'
                                  : st === 'suspended'
                                    ? 'yellow'
                                    : 'green'
                              }`}
                            >
                              {st === 'banned'
                                ? 'Banned'
                                : st === 'suspended'
                                  ? 'Suspended'
                                  : 'Active'}
                            </span>
                          </td>
                          <td data-label="Joined" className="tnum">
                            {a.since
                              ? new Date(a.since).toLocaleDateString('en-PH', {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                })
                              : ''}
                          </td>
                          <td data-label="Listings" className="tnum">
                            {
                              (() => {
                                const cnt =
                                  a.adminListingCount ??
                                  db.userListings.filter((l) => l.ownerEmail === a.email).length
                                return cnt > 0 ? (
                                  <button
                                    type="button"
                                    className="link tnum"
                                    onClick={() => {
                                      setTab('listings')
                                      setLowner(a.email)
                                      setLq('')
                                      setLst('all')
                                      setLkind('all')
                                    }}
                                  >
                                    {cnt}
                                  </button>
                                ) : cnt
                              })()
                            }
                          </td>
                          <td data-label="Orders" className="tnum">{a.adminOrderCount ?? a.orders.length}</td>
                          <td data-label="Actions" className="adm-td-actions">
                            <button
                              type="button"
                              className="btn ghost sm"
                              aria-label={`Manage ${a.name}`}
                              onClick={() =>
                                openModal({ kind: 'admin-user', email: a.email })
                              }
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                className="card stack"
                style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}
              >
                <b>No accounts match</b>
                <p className="small muted">
                  Try a different search or clear the filters.
                </p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setUq('')
                    setUst('all')
                    setUrole('all')
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
          </>
        )}

        {tab === 'listings' && (
          <>
            <div className="card flat adm-filters">
              <div className="field">
                <label htmlFor="adm-lq">Search</label>
                <input
                  className="input"
                  id="adm-lq"
                  value={lq}
                  placeholder="Listing or seller"
                  autoComplete="off"
                  onChange={(e) => setLq(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="adm-lst">Status</label>
                <SelectDropdown
                  id="adm-lst"
                  value={lst}
                  options={[
                    { label: 'All statuses', value: 'all' },
                    { label: 'Live', value: 'live' },
                    { label: 'Paused by seller', value: 'paused' },
                    { label: 'Pending review', value: 'review' },
                    { label: 'Not approved', value: 'rejected' },
                    { label: 'Removed by staff', value: 'staff' },
                    { label: 'Hidden, seller suspended or banned', value: 'hidden' },
                  ]}
                  onChange={(val) => setLst(String(val))}
                  aria-label="Listing status filter"
                />
              </div>
              <div className="field">
                <label htmlFor="adm-lkind">Type</label>
                <SelectDropdown
                  id="adm-lkind"
                  value={lkind}
                  options={[
                    { label: 'Products and services', value: 'all' },
                    { label: 'Products', value: 'product' },
                    { label: 'Services', value: 'service' },
                  ]}
                  onChange={(val) => setLkind(String(val))}
                  aria-label="Listing type filter"
                />
              </div>
            </div>

            {ownerAcct && (
              <p className="small">
                <span className="chip">
                  Seller: {ownerAcct.name}{' '}
                  <button
                    type="button"
                    aria-label="Clear seller filter"
                    onClick={() => setLowner('')}
                  >
                    <Icon name="x" size="sm" />
                  </button>
                </span>
              </p>
            )}

            <p className="small muted" role="status">
              {filteredListings.length} of{' '}
              {admCount(allListingRows.length, 'campus seller listing')}
              {(lst !== 'all' || lq || lkind !== 'all' || lowner) && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setLq('')
                      setLst('all')
                      setLkind('all')
                      setLowner('')
                    }}
                  >
                    Clear filters
                  </button>
                </>
              )}
            </p>

            {filteredListings.length ? (
              <div className="scroll-x">
                <table className="tbl adm-tbl">
                  <thead>
                    <tr>
                      <th>Listing</th>
                      <th>Seller</th>
                      <th>Type</th>
                      <th>Price</th>
                      <th>Status</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredListings.map((r) => {
                      const p = r.l.product
                      const isApiRow = r.l.lid.startsWith(API_ID_PREFIX)
                      const isLocalRow = db.userListings.some(
                        (x) => x.lid === r.l.lid,
                      )
                      let apiRowActions: React.ReactNode = null
                      if (isApiRow && !isLocalRow) {
                        if (
                          r.l.state === 'review' ||
                          r.l.state === 'removed'
                        ) {
                          apiRowActions = (
                            <button
                              type="button"
                              className="btn ghost sm"
                              onClick={() => navigate('moderation')}
                            >
                              Review in approval
                            </button>
                          )
                        }
                      } else if (r.l.modHold) {
                        apiRowActions = (
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() =>
                              confirmDlg({
                                title: 'Restore this listing?',
                                msg: `"${p.name}" goes back to the state it had before it was removed, and the seller is told.`,
                                yes: 'Restore listing',
                                no: 'Cancel',
                                run: () => {
                                  if (adminRestoreListing(r.l.lid)) {
                                    toast('Listing restored.')
                                  }
                                },
                              })
                          }
                        >
                          Restore
                        </button>
                        )
                      } else {
                        apiRowActions = (
                          <>
                            {r.l.state === 'live' &&
                              (r.l.paused ? (
                                <button
                                  type="button"
                                  className="btn ghost sm"
                                  onClick={() => adminResumeListing(r.l.lid)}
                                >
                                  Resume
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn ghost sm"
                                  onClick={() =>
                                    confirmDlg({
                                      title: 'Pause this listing?',
                                      msg: `"${p.name}" will be temporarily paused and hidden from buyers until resumed. The seller will be notified.`,
                                      yes: 'Pause listing',
                                      no: 'Cancel',
                                      run: () => {
                                        adminPauseListing(
                                          r.l.lid,
                                          'Temporarily paused by administrator for review.',
                                        )
                                      },
                                    })
                                  }
                                >
                                  Pause
                                </button>
                              ))}
                            <button
                              type="button"
                              className="btn danger sm"
                              onClick={() =>
                                openModal({
                                  kind: 'admin-remove-listing',
                                  lid: r.l.lid,
                                })
                              }
                            >
                              Delete
                            </button>
                          </>
                        )
                      }
                      return (
                        <tr key={r.l.lid}>
                          <td data-label="Listing">
                            <b>{p.name}</b>
                            {r.l.modHold && (
                              <div className="tiny muted">
                                Reason: {r.l.modHold.note}
                              </div>
                            )}
                          </td>
                          <td data-label="Seller">
                            {r.o && lowner !== r.l.ownerEmail ? (
                              <button
                                type="button"
                                className="link"
                                onClick={() => {
                                  setLowner(r.l.ownerEmail)
                                  setLq('')
                                  setLst('all')
                                  setLkind('all')
                                }}
                              >
                                {r.o.name}
                              </button>
                            ) : (
                              r.o ? r.o.name : r.l.ownerEmail
                            )}
                          </td>
                          <td data-label="Type">{isSvc(p) ? 'Service' : catOf(p)}</td>
                          <td data-label="Price" className="tnum">{peso(p.price)}</td>
                          <td data-label="Status">
                            <span className={`pill ${r.st[1]}`}>{r.st[0]}</span>
                          </td>
                          <td data-label="Actions" className="adm-td-actions">
                            <span className="row wrap" style={{ gap: 6 }}>
                              <button
                                type="button"
                                className="btn ghost sm"
                                onClick={() => openProduct(p.id)}
                              >
                                View
                              </button>
                              {apiRowActions}
                            </span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                className="card stack"
                style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}
              >
                <b>No listings match</b>
                <p className="small muted">
                  Campus seller listings appear here once campus sellers create them.
                </p>
                {(lst !== 'all' || lq || lkind !== 'all' || lowner) && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setLq('')
                      setLst('all')
                      setLkind('all')
                      setLowner('')
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}

          </>
        )}

        {tab === 'audit' && (
          <>
            <p className="small muted" style={{ maxWidth: '68ch' }}>
              Every staff action on this page and on the other staff pages is written here with who
              did it, what it was done to and when. Entries cannot be edited or deleted from the
              screen.
            </p>
            <div className="card flat adm-filters">
              <div className="field">
                <label htmlFor="adm-aq">Search</label>
                <input
                  className="input"
                  id="adm-aq"
                  value={aq}
                  placeholder="Staff, target or note"
                  autoComplete="off"
                  onChange={(e) => {
                    setAq(e.target.value)
                    setAlimit(50)
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="adm-aact">Action</label>
                <SelectDropdown
                  id="adm-aact"
                  value={aact}
                  options={[
                    { label: 'All actions', value: 'all' },
                    ...auditActs.map((a) => ({ label: a, value: a })),
                  ]}
                  onChange={(val) => {
                    setAact(String(val))
                    setAlimit(50)
                  }}
                  aria-label="Audit action filter"
                />
              </div>
              <div className="field">
                <label htmlFor="adm-atype">Target</label>
                <SelectDropdown
                  id="adm-atype"
                  value={atype}
                  options={[
                    { label: 'All targets', value: 'all' },
                    ...auditTypes.map((t) => ({ label: t, value: t })),
                  ]}
                  onChange={(val) => {
                    setAtype(String(val))
                    setAlimit(50)
                  }}
                  aria-label="Audit target filter"
                />
              </div>
            </div>

            <p className="small muted" role="status">
              {filteredAudit.length} of{' '}
              {admCount(db.audit.length, 'entry', 'entries')}
              {(aq || aact !== 'all' || atype !== 'all') && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setAq('')
                      setAact('all')
                      setAtype('all')
                      setAlimit(50)
                    }}
                  >
                    Clear filters
                  </button>
                </>
              )}
            </p>

            {shownAudit.length ? (
              <>
                <div className="scroll-x">
                  <table className="tbl adm-tbl">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th>Staff</th>
                        <th>Action</th>
                        <th>Target</th>
                        <th>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownAudit.map((a) => (
                        <tr key={a.id}>
                          <td data-label="When" className="tnum" style={{ whiteSpace: 'nowrap' }}>
                            {stamp(a.ts)}
                          </td>
                          <td data-label="Staff">{a.byName || a.by}</td>
                          <td data-label="Action">
                            <b>{a.action}</b>
                          </td>
                          <td data-label="Target">
                            {a.targetType}: {a.targetName || a.targetId}
                          </td>
                          <td data-label="Note" style={{ overflowWrap: 'anywhere' }}>
                            {a.note || ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {filteredAudit.length > shownAudit.length && (
                  <div className="row" style={{ justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => setAlimit((n) => n + 50)}
                    >
                      Show more
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div
                className="card stack"
                style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}
              >
                <b>
                  {db.audit.length
                    ? 'No entries match'
                    : 'No staff actions recorded yet'}
                </b>
                <p className="small muted">
                  {db.audit.length
                    ? 'Try a different search or clear the filters.'
                    : 'When staff suspend an account, remove a listing or moderate the forum, it appears here.'}
                </p>
                {db.audit.length > 0 && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setAq('')
                      setAact('all')
                      setAtype('all')
                      setAlimit(50)
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
