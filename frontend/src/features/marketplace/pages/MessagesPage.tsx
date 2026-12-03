import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/common/components/Icon'
import { playMessage, playPop } from '@/common/sounds'
import { navigate } from '@/common/router/router'
import { ago, isSvc, refLabel, stamp } from '../constants'
import { API_ID_PREFIX } from '../api/listings'
import { useTindahan } from '../context/TindahanContext'
import type { ChatMessage, Conversation, MessageRef } from '../types'
import {
  MESSAGE_REPORT_REASONS,
  apiConversationId,
  isStaffRole,
  reportConversation,
  type MessageReportReason,
} from '../api/messages'
import { ApiRequestError } from '@/common/api/client'
import { AvatarBadge } from '../components/AvatarBadge'
import './MessagesPage.css'

const CHAT_EMOJIS = ['👍', '❤️', '😊', '😮', '🙏', '🎉']

export function MessagesPage() {
  const {
    currentAccount,
    isStaffUser,
    selectedConvId,
    setSelectedConvId,
    myConversations,
    unreadMessagesCount,
    unreadInConv,
    myListings,
    byId,
    acctByEmail,
    openProduct,
    startEditListing,
    sendChatMessage,
    reactToChatMessage,
    markConvRead,
    openContextOrder,
  } = useTindahan()

  const [draftText, setDraftText] = useState('')
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  // MS-04: reporting a message, or the whole thread, from inside the thread.
  const [reportFor, setReportFor] = useState<{ messageId?: string } | null>(null)
  const [reportReason, setReportReason] = useState<MessageReportReason>('off_platform')
  const [reportDetails, setReportDetails] = useState('')
  const [reportBusy, setReportBusy] = useState(false)
  const [reportErr, setReportErr] = useState<string | null>(null)
  const [reportDone, setReportDone] = useState(false)
  // Which message's "..." menu is open. One at a time, like the picker.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)

  // A popover closes when the click lands anywhere else, or on Escape.
  useEffect(() => {
    if (!menuFor) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (target && target.closest('.m-msg-menu-wrap')) return
      setMenuFor(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuFor(null)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuFor])

  async function sendReport() {
    if (!cur) return
    const conversationId = apiConversationId(cur.id)
    if (!conversationId) {
      setReportErr('This conversation is not on the server yet, so it cannot be reported.')
      return
    }
    const messageId = reportFor?.messageId
    // The office is not a counterparty: a report about staff goes through an
    // appeal, and the server refuses these too.
    if (!messageId && staffPeer(cur)) {
      setReportErr('Conversations with RTU staff cannot be reported.')
      return
    }
    if (messageId) {
      const target = cur.msgs.find((m) => m.id === messageId)
      if (target?.staff) {
        setReportErr('Messages from RTU staff cannot be reported.')
        return
      }
    }
    const numericMessage = messageId?.startsWith('api:m')
      ? Number(messageId.slice('api:m'.length))
      : undefined
    setReportBusy(true)
    setReportErr(null)
    try {
      await reportConversation(conversationId, {
        reason: reportReason,
        details: reportDetails.trim(),
        ...(numericMessage ? { message: numericMessage } : {}),
      })
      setReportDone(true)
    } catch (err) {
      setReportErr(
        err instanceof ApiRequestError ? err.message : 'That report could not be sent.',
      )
    } finally {
      setReportBusy(false)
    }
  }

  const cur = selectedConvId
    ? myConversations.find(
        (c) => c.id === selectedConvId || (c.alias || []).includes(selectedConvId),
      ) || null
    : null

  useEffect(() => {
    if (cur && currentAccount && unreadInConv(cur) > 0) {
      markConvRead(cur.id)
    }
  }, [cur, currentAccount, unreadInConv, markConvRead])

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [cur?.id, cur?.msgs.length])

  if (!currentAccount) return null

  const pool = (c: Conversation) => !c.seller && isStaffUser
  const peer = (c: Conversation) =>
    currentAccount.email === c.buyer
      ? c.seller
        ? c.sellerName
        : 'RTU Pasig Campus Store'
      : c.buyerName
  const peerEmail = (c: Conversation) =>
    currentAccount.email === c.buyer ? c.seller : c.buyer

  // The office is not a counterparty: conversations with staff are not
  // reportable, and neither is anything those accounts wrote. The server role
  // travels with the thread; the local snapshot's accounts cover demo data.
  const staffPeer = (c: Conversation): boolean => {
    if (!c.seller && currentAccount.email === c.buyer) return true
    const role = currentAccount.email === c.buyer ? c.sellerRole : c.buyerRole
    if (isStaffRole(role)) return true
    const email = peerEmail(c)
    return isStaffRole(email ? acctByEmail(email)?.role : undefined)
  }

  // Only a server-backed message from another member has an action.
  const canReportMessage = (m: ChatMessage): boolean =>
    m.id.startsWith('api:m') && !m.staff && m.from !== currentAccount.email

  const isMyListing = (id: string) =>
    myListings.some((l) => `${API_ID_PREFIX}${l.slug}` === id) ||
    currentAccount.sellerList?.some((l) => l.lid === id)

  const renderCtxChip = (r: MessageRef, c: Conversation) => {
    const isOrder = r.type === 'order'
    const listing = !isOrder && r.id ? byId(r.id) : undefined
    const isMyRejectedOrDraft = !isOrder && r.id && isMyListing(r.id)
    return (
      <div className="m-ctx">
        <span className="refchip">
          <span>{refLabel(r)}</span>· {r.name || ''}
        </span>
        {isOrder ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              openContextOrder(r.id, c.id)
            }}
          >
            View order {r.id}
          </button>
        ) : listing ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              openProduct(listing.id)
            }}
          >
            View {isSvc(listing) ? 'service' : 'listing'}
          </button>
        ) : isMyRejectedOrDraft ? (
          <button
            type="button"
            className="link"
            onClick={() => {
              startEditListing(r.id)
            }}
          >
            Edit & resubmit listing
          </button>
        ) : (
          <span className="tiny muted">Under review / not public</span>
        )}
      </div>
    )
  }

  const handleSend = () => {
    if (!cur) return
    if (sendChatMessage(cur.id, draftText)) {
      setDraftText('')
      playMessage()
    }
  }

  const handleReactionClick = (msgIdx: number, emoji: string) => {
    if (!cur) return
    playPop()
    reactToChatMessage(cur.id, msgIdx, emoji)
    setPickerIndex(null)
  }

  return (
    <>
      <div>
        <span className="eyebrow">COMMUNITY · MESSAGES</span>
        <h1>Messages</h1>
        <p className="muted small">
          Chat with sellers, service providers, buyers, and RTU administrators.{' '}
          {unreadMessagesCount > 0 && <b>{unreadMessagesCount} unread. </b>}
          Only the people in a conversation can read it.
          {isStaffUser ? ' As staff you also see chats with the Official RTU Store.' : ''}
        </p>
      </div>

      <div className={`msgs ${cur ? 'has-thread' : ''}`.trim()}>
        <div className="m-list" aria-label="Conversations">
          {myConversations.length ? (
            myConversations.map((c) => {
              const un = unreadInConv(c)
              const last = c.msgs[c.msgs.length - 1]
              const nm = peer(c)
              const pe = peerEmail(c)
              const peerAcct = pe ? acctByEmail(pe) : undefined
              const isStaffPeer = staffPeer(c)
              const hasAdminReview = c.msgs.some((m) => Boolean(m.adminReview))

              return (
                <button
                  key={c.id}
                  type="button"
                  className={`m-item ${cur && cur.id === c.id ? 'on' : ''} ${
                    un ? 'unread' : ''
                  }`.trim()}
                  onClick={() => {
                    setMenuFor(null)
                    setSelectedConvId(c.id)
                  }}
                >
                  <AvatarBadge
                    account={peerAcct}
                    name={nm}
                    isStaff={isStaffPeer}
                    size="md"
                    noTip
                  />
                  <span className="m-t">
                    <span className="row between" style={{ gap: 6 }}>
                      <b
                        className="small"
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {nm}
                      </b>
                      <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>
                        {last ? ago(last.ts) : ''}
                      </span>
                    </span>
                    <span className="row wrap" style={{ gap: 4 }}>
                      {hasAdminReview && (
                        <span className="pill red" style={{ fontSize: 10, padding: '1px 6px' }}>
                          Admin Review
                        </span>
                      )}
                      <span className="refchip" style={{ alignSelf: 'flex-start' }}>
                        <span>{refLabel(c.ref)}</span>·{' '}
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: 135,
                          }}
                        >
                          {c.ref.name}
                        </span>
                      </span>
                    </span>
                    <span className="m-prev">
                      {last
                        ? (last.from === currentAccount.email ? 'You: ' : '') + last.text
                        : 'No messages yet'}
                    </span>
                  </span>
                  {un > 0 && <span className="m-dot">{un}</span>}
                </button>
              )
            })
          ) : (
            <div className="m-empty" style={{ padding: 24 }}>
              <b className="small">No conversations</b>
              <p className="small muted">Your chats will be listed here.</p>
            </div>
          )}
        </div>

        <div className="m-thread">
          {cur ? (
            <>
              {(() => {
                const nm = peer(cur)
                const pe = peerEmail(cur)
                const peerAcct = pe ? acctByEmail(pe) : undefined
                const isStaffPeer = staffPeer(cur)
                const listing = cur.ref.pid ? byId(cur.ref.pid) : undefined
                const canEditRejectedListing = cur.ref.pid && isMyListing(cur.ref.pid)

                return (
                  <div className="m-head">
                    <button
                      type="button"
                      className="btn ghost sm m-back"
                      onClick={() => {
                        setSelectedConvId(null)
                      }}
                    >
                      <Icon name="back" size="sm" />
                      Back
                    </button>
                    <AvatarBadge
                      account={peerAcct}
                      name={nm}
                      isStaff={isStaffPeer}
                      size="md"
                    />
                    <div className="grow">
                      <b>{nm}</b>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <span className="refchip">
                          {refLabel(cur.ref)}: {cur.ref.name}
                        </span>
                        {pool(cur) && (
                          <span className="tiny muted">Official RTU Store inbox</span>
                        )}
                      </div>
                    </div>
                    {listing ? (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          openProduct(listing.id)
                        }}
                      >
                        View {isSvc(listing) ? 'service' : 'listing'}
                      </button>
                    ) : canEditRejectedListing && cur.ref.pid ? (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          startEditListing(cur.ref.pid!)
                        }}
                      >
                        <Icon name="edit" size="sm" />
                        Edit & resubmit
                      </button>
                    ) : null}
                    {!isStaffPeer && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          setReportFor({})
                          setReportErr(null)
                          setReportDone(false)
                        }}
                      >
                        <Icon name="flag" size="sm" /> Report
                      </button>
                    )}
                    {cur.ref.type === 'order' && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          navigate(
                            currentAccount.email === cur.buyer
                              ? 'orders'
                              : pool(cur)
                                ? 'transactions'
                                : 'shop',
                          )
                        }}
                      >
                        View order
                      </button>
                    )}
                  </div>
                )
              })()}

              <div
                ref={bodyRef}
                className="m-body"
                aria-live="polite"
                onClick={() => {
                  if (pickerIndex !== null) setPickerIndex(null)
                  if (menuFor !== null) setMenuFor(null)
                }}
              >
                {cur.msgs.map((m, i) => {
                  const me = m.from === currentAccount.email
                  const pr = i ? cur.msgs[i - 1].ref : null
                  const r = m.ref
                  const same = pr && r && pr.type === r.type && pr.id === r.id

                  // Count reactions grouped by emoji
                  const counts: Record<string, { count: number; hasMine: boolean }> = {}
                  if (m.reacts) {
                    Object.entries(m.reacts).forEach(([userEmail, emoji]) => {
                      if (!counts[emoji]) counts[emoji] = { count: 0, hasMine: false }
                      counts[emoji].count++
                      if (userEmail === currentAccount.email) {
                        counts[emoji].hasMine = true
                      }
                    })
                  }
                  const reactionEntries = Object.entries(counts)

                  return (
                    <div
                      key={m.id || i}
                      className={`m-row ${me ? 'me' : 'them'}`}
                    >
                      {r && !same && renderCtxChip(r, cur)}
                      <div className="m-bub-wrap">
                        <div
                          className={`bub ${me ? 'me' : 'them'} ${
                            m.adminReview ? 'admin-review-bub' : ''
                          }`.trim()}
                        >
                          {m.adminReview && (
                            <div className="m-admin-review-head">
                              <Icon name="shield" size="sm" />
                              <span>
                                Administrative Listing Review · {m.adminReview.decision}
                              </span>
                            </div>
                          )}
                          {m.text}
                          <small>
                            {me ? 'You' : m.name} · {stamp(m.ts)}
                          </small>
                        </div>

                        {/* Requirement #8: Reaction button and reaction pills anchored at the bottom corner of the message bubble */}
                        <div className="m-react-dock">
                          {reactionEntries.length > 0 && (
                            <div className={`m-react-pills ${me ? 'me' : 'them'}`}>
                              {reactionEntries.map(([emoji, data]) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  className={`m-react-pill ${data.hasMine ? 'active' : ''}`}
                                  title={data.hasMine ? 'Remove reaction' : 'Add reaction'}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleReactionClick(i, emoji)
                                  }}
                                >
                                  <span>{emoji}</span>
                                  <span className="tiny tnum">{data.count}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          <button
                            type="button"
                            className={`m-react-trigger ${pickerIndex === i ? 'is-open' : ''}`.trim()}
                            title="Add reaction"
                            aria-label="Add reaction"
                            onClick={(e) => {
                              e.stopPropagation()
                              playPop()
                              setPickerIndex(pickerIndex === i ? null : i)
                            }}
                          >
                            <Icon name="star" size="sm" />
                          </button>

                          {pickerIndex === i && (
                            <div
                              className="m-react-picker"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {CHAT_EMOJIS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  className="m-react-emoji-btn"
                                  onClick={() => handleReactionClick(i, emoji)}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Message actions sit under the bubble, not inside
                              it: the text stays the only thing in the bubble. */}
                          {canReportMessage(m) && (
                            <div className="m-msg-menu-wrap">
                              <button
                                type="button"
                                className={`m-msg-more ${
                                  menuFor === m.id ? 'is-open' : ''
                                }`.trim()}
                                title="Message actions"
                                aria-label="Message actions"
                                aria-haspopup="menu"
                                aria-expanded={menuFor === m.id}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  playPop()
                                  setMenuFor(menuFor === m.id ? null : m.id)
                                }}
                              >
                                <Icon name="dots" size="sm" />
                              </button>
                              {menuFor === m.id && (
                                <div
                                  className="m-msg-menu"
                                  role="menu"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="m-msg-menu-item"
                                    onClick={() => {
                                      setMenuFor(null)
                                      setReportFor({ messageId: m.id })
                                      setReportErr(null)
                                      setReportDone(false)
                                    }}
                                  >
                                    <Icon name="flag" size="sm" />
                                    Report this message
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {reportFor && (
                <div className="card stack m-report-panel" style={{ gap: 8, margin: 10 }}>
                  {reportDone ? (
                    <div className="row between wrap">
                      <p className="small" role="status" style={{ margin: 0 }}>
                        <Icon name="check" size="sm" /> Reported. A moderator sees only the
                        message you reported - the rest of this conversation stays private.
                      </p>
                      <button
                        type="button"
                        className="link"
                        onClick={() => setReportFor(null)}
                      >
                        Close
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="row between wrap">
                        <b className="small">
                          {reportFor.messageId
                            ? 'Report this message'
                            : 'Report this conversation'}
                        </b>
                        <button
                          type="button"
                          className="link"
                          onClick={() => setReportFor(null)}
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="row wrap small" style={{ gap: 10 }}>
                        <label className="small" style={{ gap: 4 }}>
                          Reason
                          <select
                            className="input"
                            value={reportReason}
                            onChange={(e) =>
                              setReportReason(e.target.value as MessageReportReason)
                            }
                          >
                            {MESSAGE_REPORT_REASONS.map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="small grow" style={{ gap: 4 }}>
                          Anything the moderator should know (optional)
                          <input
                            className="input"
                            maxLength={600}
                            value={reportDetails}
                            onChange={(e) => setReportDetails(e.target.value)}
                          />
                        </label>
                      </div>
                      {reportErr && (
                        <p className="small" role="alert" style={{ color: 'var(--danger, #b3261e)' }}>
                          {reportErr}
                        </p>
                      )}
                      <div className="row">
                        <button
                          type="button"
                          className="btn sm"
                          disabled={reportBusy}
                          onClick={() => void sendReport()}
                        >
                          {reportBusy ? 'Sending…' : 'Send the report'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              <form
                className="m-comp"
                onSubmit={(e) => {
                  e.preventDefault()
                  handleSend()
                }}
              >
                <textarea
                  className="input"
                  id="mi-text"
                  rows={1}
                  placeholder={
                    cur.ref.type === 'product'
                      ? 'Write a message about this listing...'
                      : 'Write a message...'
                  }
                  aria-label="Message"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      handleSend()
                    }
                  }}
                />
                <button type="submit" className="btn">
                  <Icon name="send" size="sm" />
                  Send
                </button>
              </form>
            </>
          ) : (
            <div className="m-empty" style={{ margin: 'auto' }}>
              <span style={{ color: 'var(--blue)' }}>
                <Icon name="msg" />
              </span>
              <b>{myConversations.length ? 'Pick a conversation' : 'No messages yet'}</b>
              <p className="small muted">
                {myConversations.length
                  ? 'Choose a chat on the left to read it and reply.'
                  : 'Open any listing or service and tap Message seller or Contact provider. When a buyer or administrator writes to you, the chat shows up here.'}
              </p>
              {!myConversations.length && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    navigate('browse')
                  }}
                >
                  Browse listings
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
