import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/common/components/Icon'
import { DatePicker } from '@/common/components/DatePicker'
import { navigate } from '@/common/router/router'
import { REACTS, TOPICS, ago, peso, priceLabel, reactionEmoji, stamp } from '../constants'
import { useTindahan } from '../context/TindahanContext'
import { IMG_RULES, imgsOf, imgSrc, imgSrcAt } from '../imageStore'
import type { ForumPost } from '../types'
import { AvatarBadge } from '../components/AvatarBadge'
import { PhotoUploader } from '../components/PhotoUploader'
import { ScreeningNotice } from '@/common/components/ScreeningNotice'
import { ScheduleLine } from '../components/ScheduleLine'
import './ForumPage.css'

function postTitle(f: ForumPost): string {
  const t = String(f.title || '').trim()
  if (t) return t
  const b = String(f.body || '').trim().replace(/\s+/g, ' ')
  return b ? (b.length > 70 ? b.slice(0, 70).trim() + '...' : b) : 'Untitled post'
}

export function ForumPage() {
  const {
    db,
    currentAccount,
    isStaffUser,
    allOnSale,
    acctByEmail,
    openProduct,
    openPost,
    createForumPost,
    deleteForumPost,
    toggleForumReaction,
    togglePinPost,
    toggleHidePost,
    openModal,
  } = useTindahan()

  const [forumTab, setForumTab] = useState<'all' | 'post' | 'listing' | 'notice'>('all')
  const [forumSort, setForumSort] = useState<'latest' | 'popular'>('latest')
  const [fpLimit, setFpLimit] = useState(10)

  // Infinite scroll: the feed arrives in one fetch, so the "next page" is the
  // next slice of a list already in memory. A sentinel below the last card
  // reveals it when the reader approaches the bottom.
  const [sentinelNode, setSentinelNode] = useState<HTMLDivElement | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadTick, setLoadTick] = useState(0)
  const loadLockRef = useRef(false)
  const moreRef = useRef(false)
  const loadTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!sentinelNode) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        // One reveal at a time, and nothing once the tab is exhausted.
        if (!moreRef.current || loadLockRef.current) return
        loadLockRef.current = true
        setLoadingMore(true)
        loadTimerRef.current = window.setTimeout(() => {
          loadTimerRef.current = null
          setFpLimit((n) => n + 10)
          setLoadingMore(false)
          loadLockRef.current = false
          // Re-create the observer: if the sentinel is still on screen (a tall
          // monitor, a short tab) it fires again and fills the viewport.
          setLoadTick((t) => t + 1)
        }, 180)
      },
      // Start a little before the footer so the next cards are already there
      // when the reader arrives.
      { rootMargin: '200px 0px' },
    )
    observer.observe(sentinelNode)
    return () => {
      observer.disconnect()
      if (loadTimerRef.current !== null) {
        window.clearTimeout(loadTimerRef.current)
        loadTimerRef.current = null
      }
      loadLockRef.current = false
    }
  }, [sentinelNode, loadTick])

  // Switching tab or sort is a new list; start from the top of it.
  useEffect(() => {
    setFpLimit(10)
    setLoadingMore(false)
    loadLockRef.current = false
    setLoadTick((t) => t + 1)
  }, [forumTab, forumSort])

  // Create post modal state (Facebook two-step pattern)
  const [createPostOpen, setCreatePostOpen] = useState(false)
  const [showPhotos, setShowPhotos] = useState(false)
  const [posting, setPosting] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [topic, setTopic] = useState<string>(TOPICS[0])
  const [imgs, setImgs] = useState<string[]>([])
  const [asNotice, setAsNotice] = useState(false)
  // CF-05: a selling schedule is an appointment, so the composer asks for one.
  const [eventDate, setEventDate] = useState('')
  const [eventStart, setEventStart] = useState('')
  const [eventEnd, setEventEnd] = useState('')
  const [eventPlace, setEventPlace] = useState('')
  const [eventErr, setEventErr] = useState<string | null>(null)
  const isSellingSchedule = topic === 'Selling schedule'
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null)

  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null)
  const [openReactPostId, setOpenReactPostId] = useState<string | null>(null)

  const closeCreatePost = useCallback(() => {
    setCreatePostOpen(false)
    setShowPhotos(false)
    setTitle('')
    setBody('')
    setTopic(TOPICS[0])
    setImgs([])
    setPosting(false)
    setAsNotice(false)
    setEventDate('')
    setEventStart('')
    setEventEnd('')
    setEventPlace('')
    setEventErr(null)
    bodyTextareaRef.current = null
  }, [])

  useEffect(() => {
    if (!openMenuKey && !openReactPostId) return
    const onDocClick = () => {
      setOpenMenuKey(null)
      setOpenReactPostId(null)
    }
    window.addEventListener('click', onDocClick)
    return () => window.removeEventListener('click', onDocClick)
  }, [openMenuKey, openReactPostId])

  // Close Create post modal on Escape; lock background scroll while open
  useEffect(() => {
    if (!createPostOpen) return
    const scrollY = window.scrollY
    const root = document.documentElement
    const body = document.body
    root.style.overflow = 'hidden'
    root.style.position = 'fixed'
    root.style.top = `-${scrollY}px`
    root.style.width = '100%'
    body.style.overflow = 'hidden'
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.width = '100%'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCreatePost()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      root.style.removeProperty('overflow')
      root.style.removeProperty('position')
      root.style.removeProperty('top')
      root.style.removeProperty('width')
      body.style.removeProperty('overflow')
      body.style.removeProperty('position')
      body.style.removeProperty('top')
      body.style.removeProperty('width')
      window.scrollTo(0, scrollY)
    }
  }, [createPostOpen, closeCreatePost])

  const notice = isStaffUser && asNotice

  const handleCreatePost = useCallback(() => {
    // CF-05: a selling schedule is an appointment, and an appointment without a
    // date, a time and a place is not one. The backend refuses it; say so here.
    if (isSellingSchedule && !notice) {
      if (!eventDate || !eventStart || !eventPlace.trim()) {
        setEventErr('A selling schedule needs a date, a start time and a campus location.')
        return
      }
      if (eventEnd && eventEnd <= eventStart) {
        setEventErr('The end time must be after the start time.')
        return
      }
    }
    setEventErr(null)

    if (posting || (!body.trim() && !imgs.length)) return
    setPosting(true)
    const schedule =
      isSellingSchedule && !notice
        ? {
            date: eventDate,
            start: eventStart,
            end: eventEnd || undefined,
            place: eventPlace.trim(),
          }
        : undefined
    const ok = createForumPost(title, body, topic, notice, imgs || [], schedule)
    if (ok) {
      closeCreatePost()
      setForumSort('latest')
    } else {
      setPosting(false)
    }
  }, [
    title, body, topic, imgs, posting, notice, isSellingSchedule,
    eventDate, eventStart, eventEnd, eventPlace,
    closeCreatePost, createForumPost, setForumSort,
  ])

  const firstName = currentAccount?.first || 'Member'

  if (!currentAccount) return null

  const fpVisible = (f: ForumPost) =>
    (!f.hidden && !f.held) || isStaffUser || f.authorEmail === currentAccount.email
  const cmLive = (c: { deleted?: boolean; hidden?: unknown; held?: unknown }) =>
    !c.deleted && !c.hidden && !c.held
  const cmCount = (f: ForumPost) => (f.comments || []).filter(cmLive).length
  const popScore = (f: ForumPost) => Object.keys(f.reacts || {}).length + cmCount(f)

  const inTab = (f: ForumPost, k: 'all' | 'post' | 'listing' | 'notice') =>
    k === 'all' ||
    (k === 'post'
      ? f.kind === 'post'
      : k === 'listing'
        ? f.kind === 'listing' || f.kind === 'student' || f.kind === 'school'
        : f.kind === 'notice')

  const vis = db.feed.filter(fpVisible)
  const list = vis
    .filter((f) => inTab(f, forumTab))
    .sort(
      (a, b) =>
        (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
        (forumSort === 'popular' ? popScore(b) - popScore(a) : 0) ||
        String(b.ts).localeCompare(String(a.ts)),
    )
  const shown = list.slice(0, fpLimit)
  // Read by the observer, which is created before this line runs.
  moreRef.current = list.length > shown.length
  const nOpenReports = isStaffUser
    ? db.freports.filter((r) => r.status !== 'resolved').length
    : 0
  const tabs: ['all' | 'post' | 'listing' | 'notice', string][] = [
    ['all', 'All posts'],
    ['post', 'Discussions'],
    ['listing', 'New listings'],
    ['notice', 'Notices'],
  ]

  return (
    <div className="fcol">
      <div>
        <span className="eyebrow">COMMUNITY · FORUM</span>
        <h1>Campus forum</h1>
        <p className="muted small">
          Ask questions, share tips and talk with other RTU Pasig students. Open a post to read it
          all and join the discussion.
        </p>
      </div>

      {nOpenReports > 0 && (
        <div
          className="note"
          role="status"
          style={{ background: 'var(--red-bg)', borderColor: 'transparent' }}
        >
          <Icon name="flag" />
          <span>
            <b>
              {nOpenReports} forum report{nOpenReports === 1 ? ' is' : 's are'} waiting.
            </b>{' '}
            <button
              type="button"
              className="link"
              onClick={() => navigate('forum-reports')}
            >
              Open Forum Reports
            </button>
          </span>
        </div>
      )}

      {/* Compact "What's on your mind?" trigger bar (Facebook two-step pattern) */}
      <div className="composer-trigger card">
        <AvatarBadge account={currentAccount} isStaff={isStaffUser} size="md" />
        <button
          type="button"
          className="composer-pill"
          aria-label="Create post"
          onClick={() => {
            setShowPhotos(false)
            setCreatePostOpen(true)
          }}
        >
          What's on your mind, {firstName}?
        </button>
        <button
          type="button"
          className="composer-photo-btn"
          aria-label="Add photo"
          title="Add photo"
          onClick={() => {
            setShowPhotos(true)
            setCreatePostOpen(true)
          }}
        >
          <Icon name="img" size="sm" />
        </button>
      </div>

      {/* "Create post" popup modal / bottom sheet - portaled to document.body */}
      {createPostOpen && createPortal(
          <div
            className="create-post-modal"
            onClick={closeCreatePost}
            role="dialog"
            aria-modal="true"
            aria-label="Create post"
          >
            <div
              className="create-post-shell"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Drag handle pill - visible only on mobile <= 768px */}
              <div className="forum-sheet-handle" aria-hidden="true" />

              {/* Fixed header */}
              <header className="create-post-header">
                <h2 className="create-post-title-text">Create post</h2>
                <button
                  type="button"
                  className="create-post-close"
                  aria-label="Close"
                  onClick={closeCreatePost}
                >
                  &times;
                </button>
              </header>

              {/* Scrollable body */}
              <div className="create-post-body-scroll">
                <div className="create-post-author">
                  <AvatarBadge account={currentAccount} isStaff={isStaffUser} size="sm" />
                  <div className="create-post-author-info">
                    <div className="create-post-author-name">
                      {currentAccount.name}
                    </div>
                    <select
                      className="create-post-topic"
                      id="fp-topic"
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                    >
                      {TOPICS.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <input
                  className="create-post-title-input"
                  id="fp-title"
                  maxLength={120}
                  value={title}
                  placeholder="Title (optional)"
                  aria-label="Post title"
                  autoComplete="off"
                  onChange={(e) => setTitle(e.target.value)}
                />

                <textarea
                  className="create-post-body-input"
                  id="fp-text"
                  maxLength={2000}
                  placeholder={`What's on your mind, ${firstName}?`}
                  aria-label="Write a post"
                  value={body}
                  ref={bodyTextareaRef}
                  onChange={(e) => setBody(e.target.value)}
                  onFocus={() => {
                    if (!showPhotos) setShowPhotos(false)
                  }}
                />

                <div className="create-post-add-bar">
                  <span className="create-post-add-label">Add to your post</span>
                  <button
                    type="button"
                    className="create-post-photo-toggle"
                    aria-label="Add photo"
                    title="Add photo"
                    onClick={() => setShowPhotos((prev) => !prev)}
                  >
                    <Icon name="img" size="sm" />
                  </button>
                </div>

                {showPhotos && (
                  <div className="create-post-photos">
                    <PhotoUploader
                      ids={imgs}
                      max={IMG_RULES.post}
                      label="Photos (optional)"
                      onChange={setImgs}
                    />
                    <button
                      type="button"
                      className="create-post-photos-hide"
                      onClick={() => setShowPhotos(false)}
                    >
                      Hide photos
                    </button>
                  </div>
                )}

                {isSellingSchedule && !notice && (
                  <div className="create-post-schedule stack" style={{ gap: 6 }}>
                    <div className="row wrap small" style={{ gap: 10 }}>
                      <label className="small" style={{ gap: 4 }}>
                        Selling on
                        <DatePicker
                          className="input"
                          value={eventDate}
                          onChange={(v) => setEventDate(v)}
                          aria-label="Selling date"
                        />
                      </label>
                      <label className="small" style={{ gap: 4 }}>
                        From
                        <input
                          className="input"
                          type="time"
                          value={eventStart}
                          onChange={(e) => setEventStart(e.target.value)}
                        />
                      </label>
                      <label className="small" style={{ gap: 4 }}>
                        To (optional)
                        <input
                          className="input"
                          type="time"
                          value={eventEnd}
                          onChange={(e) => setEventEnd(e.target.value)}
                        />
                      </label>
                      <label className="small grow" style={{ gap: 4 }}>
                        Campus location
                        <input
                          className="input"
                          maxLength={120}
                          value={eventPlace}
                          placeholder="Main lobby, beside the guard house"
                          onChange={(e) => setEventPlace(e.target.value)}
                        />
                      </label>
                    </div>
                    {eventErr && (
                      <p className="small" role="alert" style={{ color: 'var(--danger, #b3261e)' }}>
                        {eventErr}
                      </p>
                    )}
                  </div>
                )}

                {isStaffUser && (
                  <>
                    <div className="forum-notice-row">
                      <input
                        type="checkbox"
                        id="fp-notice"
                        className="forum-notice-checkbox"
                        checked={asNotice}
                        onChange={(e) => setAsNotice(e.target.checked)}
                      />
                      <label htmlFor="fp-notice" className="forum-notice-label">
                        Official notice (alerts every member)
                      </label>
                    </div>
                    <p className="forum-notice-disclaimer">
                      Official notices are pushed to all RTU members as alerts.
                    </p>
                  </>
                )}

                <ScreeningNotice />
              </div>

              {/* Fixed footer */}
              <footer className="create-post-footer">
                <button
                  type="button"
                  className="create-post-post-btn"
                  disabled={posting || (!body.trim() && !imgs.length)}
                  onClick={handleCreatePost}
                >
                  {posting ? 'Posting…' : 'Post'}
                </button>
              </footer>
            </div>
          </div>,
          document.body,
        )}

      <div className="row between wrap" style={{ gap: 10 }}>
        <div className="tabs" role="tablist" aria-label="Forum filter">
          {tabs.map((t) => (
            <button
              key={t[0]}
              type="button"
              className={`tab ${forumTab === t[0] ? 'on' : ''}`.trim()}
              role="tab"
              aria-selected={forumTab === t[0]}
              onClick={() => setForumTab(t[0])}
            >
              {t[1]}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 6 }} role="group" aria-label="Sort posts">
          <button
            type="button"
            className={`btn sm ${forumSort === 'latest' ? '' : 'ghost'}`.trim()}
            aria-pressed={forumSort === 'latest'}
            onClick={() => setForumSort('latest')}
          >
            Latest
          </button>
          <button
            type="button"
            className={`btn sm ${forumSort === 'popular' ? '' : 'ghost'}`.trim()}
            aria-pressed={forumSort === 'popular'}
            onClick={() => setForumSort('popular')}
          >
            Popular
          </button>
        </div>
      </div>

      <p className="tiny muted" role="status">
        {forumSort === 'popular'
          ? 'Popular puts posts with the most reactions plus comments first. Pinned posts stay on top.'
          : 'Latest shows the newest posts first. Pinned posts stay on top.'}
      </p>

      {shown.length ? (
        shown.map((f) => {
          const author = f.authorEmail ? acctByEmail(f.authorEmail) : undefined
          const isStaffPost =
            f.kind === 'notice' || f.kind === 'school' || author?.role === 'moderator'
          const by = f.kind === 'notice' ? 'Office of Student Affairs' : f.by || 'RTU'
          const nrep = isStaffUser
            ? db.freports.filter((r) => r.status !== 'resolved' && r.postId === f.id).length
            : 0
          const mine = f.authorEmail === currentAccount.email
          const reported = db.freports.some(
            (r) =>
              r.type === 'post' &&
              r.postId === f.id &&
              r.reporterEmail === currentAccount.email,
          )
          const nReact = Object.keys(f.reacts || {}).length
          const nCm = cmCount(f)
          // Any post that points at a product — a New listing card or an
          // official Notice — draws the same rich preview, not a text body.
          const hasProduct = Boolean(f.pid)
          const itemPrefix =
            f.kind === 'notice' ? 'Official item: ' : f.svc ? 'New service: ' : 'New: '
          const showTitle =
            f.kind !== 'student' &&
            f.kind !== 'school' &&
            f.kind !== 'listing' &&
            !hasProduct
          const bodyStr = String(f.body || '')
          const menuKey = `p:${f.id}`
          const menuOpen = openMenuKey === menuKey

          const liveProd =
            f.pid && allOnSale.some((p) => p.id === f.pid)
              ? allOnSale.find((p) => p.id === f.pid)
              : undefined
          // Any post that points at a product — a New listing card or an
          // official Notice — draws the same rich preview, not a text body.
          const prodImgs = liveProd ? imgsOf(liveProd) : []
          const postImgs = f.imgs || []

          const reactTrayOpen = openReactPostId === f.id

          const reactLabels: Record<string, string> = {}
          REACTS.forEach((r) => {
            reactLabels[r[0]] = r[2]
          })

          // `f.reacts` is member -> reaction key, so the tally is a count of
          // keys, not the value itself.
          const reactCounts = Object.values(f.reacts || {}).reduce<Record<string, number>>(
            (acc, key) => {
              acc[key] = (acc[key] ?? 0) + 1
              return acc
            },
            {},
          )
          const topReacts: Array<[string, number]> = Object.entries(reactCounts)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 3)
          const reactTotal = Object.values(reactCounts).reduce((sum, n) => sum + n, 0)

          // The pill shows the viewer's own reaction; with none, the post's
          // most common one. A post with reactions must never show 👍 by
          // default when everyone chose 😢.
          const firstReactEmoji = reactionEmoji(
            f.reacts?.[currentAccount.email] || topReacts[0]?.[0],
          )

          const myReact = f.reacts[currentAccount.email]
          const reactLabel = myReact ? reactLabels[myReact] || 'React' : 'React'

          return (
            <article
              key={f.id}
              className={`card fpost ${f.pinned ? 'pinned' : ''} ${
                f.hidden || f.held ? 'is-hidden' : ''
              }`.trim()}
              id={`post-${f.id}`}
            >
              <div className="fpost-top">
                <div className="fhead">
                  <AvatarBadge
                    account={f.kind !== 'notice' ? author : undefined}
                    name={by}
                    isStaff={isStaffPost}
                    size="md"
                  />
                  <div className="grow">
                    <div className="row wrap" style={{ gap: 6 }}>
                      <b style={{ fontSize: 14 }}>{by}</b>
                      {isStaffPost && <span className="pill navy">Staff</span>}
                      {f.kind === 'notice' && <span className="pill yellow">Notice</span>}
                      {(f.kind === 'student' ||
                        f.kind === 'school' ||
                        f.kind === 'listing') && (
                        <span className={`srcpill ${f.kind}`}>
                          {f.kind === 'school'
                            ? 'Official RTU Store'
                            : f.kind === 'listing'
                              ? 'New listing'
                              : 'Campus seller'}
                        </span>
                      )}
                      {f.topic && f.kind === 'post' && <span className="pill">{f.topic}</span>}
                      {f.pinned && <span className="pill yellow">Pinned</span>}
                      {f.hidden && <span className="pill red">Hidden by staff</span>}
                      {f.held && <span className="pill red">Held for review</span>}
                      {isStaffUser && f.held && f.screening?.reasons?.length ? (
                        <span className="tiny muted" title={f.screening.reasons.join(' ')}>
                          {f.screening.reasons[0]}
                        </span>
                      ) : null}
                      {nrep > 0 && (
                        <button
                          type="button"
                          className="pill red linkpill"
                          title="Open Forum Reports"
                          onClick={() => navigate('forum-reports')}
                        >
                          {nrep} open report{nrep === 1 ? '' : 's'}
                        </button>
                      )}
                    </div>
                    <div className="tiny muted" title={ago(f.ts)}>
                      {stamp(f.ts)} · {ago(f.ts)}
                      {f.edited && (
                        <>
                          {' '}
                          ·{' '}
                          <span className="edited-tag" title={`Edited ${stamp(f.edited)}`}>
                            edited
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="amenu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="iconbtn amenu-btn"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      aria-label="More actions for this post"
                      title="More actions"
                      onClick={() =>
                        setOpenMenuKey((cur) => (cur === menuKey ? null : menuKey))
                      }
                    >
                      <Icon name="dots" size="sm" />
                    </button>
                    {menuOpen && (
                      <div className="amenu" role="menu">
                        {mine && f.kind === 'post' && !f.hidden && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item"
                            onClick={() => {
                              setOpenMenuKey(null)
                              openModal({ kind: 'forum-edit-post', postId: f.id })
                            }}
                          >
                            <Icon name="edit" size="sm" />
                            <span>Edit post</span>
                          </button>
                        )}
                        {!mine && f.authorEmail && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item"
                            onClick={() => {
                              setOpenMenuKey(null)
                              const q = new URLSearchParams()
                              q.set('seller', f.authorEmail!)
                              if (f.kind === 'listing' && f.pid)
                                q.set('listing', String(f.pid).replace(/^api:/, ''))
                              navigate(`messages?${q.toString()}`)
                            }}
                          >
                            <Icon name="msg" size="sm" />
                            <span>Message seller</span>
                          </button>
                        )}
                        {!mine && f.kind !== 'notice' && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item"
                            disabled={reported}
                            onClick={() => {
                              setOpenMenuKey(null)
                              openModal({
                                kind: 'forum-report',
                                postId: f.id,
                                commentId: null,
                              })
                            }}
                          >
                            <Icon name="flag" size="sm" />
                            <span>{reported ? 'Reported' : 'Report post'}</span>
                          </button>
                        )}
                        {isStaffUser && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item"
                            onClick={() => {
                              setOpenMenuKey(null)
                              togglePinPost(f.id)
                            }}
                          >
                            <Icon name="pin" size="sm" />
                            <span>{f.pinned ? 'Unpin post' : 'Pin post'}</span>
                          </button>
                        )}
                        {isStaffUser && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item"
                            onClick={() => {
                              setOpenMenuKey(null)
                              toggleHidePost(f.id)
                            }}
                          >
                            <Icon name="eye" size="sm" />
                            <span>{f.hidden ? 'Restore post' : f.held ? 'Release post' : 'Hide post'}</span>
                          </button>
                        )}
                        {(mine || isStaffUser) && (
                          <button
                            type="button"
                            role="menuitem"
                            className="amenu-item danger"
                            onClick={() => {
                              setOpenMenuKey(null)
                              deleteForumPost(f.id)
                            }}
                          >
                            <Icon name="trash" size="sm" />
                            <span>Delete post</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {showTitle && (
                  <h3 className="ftitle">
                    <button
                      type="button"
                      className="ftitle-btn"
                      onClick={() => openPost(f.id)}
                    >
                      {postTitle(f)}
                    </button>
                  </h3>
                )}

                <ScheduleLine
                  date={f.eventDate}
                  start={f.eventStart}
                  end={f.eventEnd}
                  place={f.eventPlace}
                />

                {showTitle ? (
                  bodyStr &&
                  !(f.kind === 'post' && !String(f.title || '').trim() && bodyStr.length <= 70) && (
                    <div className="fbody">
                      {bodyStr.length > 280
                        ? bodyStr.slice(0, 280).trim() + '...'
                        : bodyStr}
                      {bodyStr.length > 280 && (
                        <>
                          {' '}
                          <button
                            type="button"
                            className="link"
                            onClick={() => openPost(f.id)}
                          >
                            Read more
                          </button>
                        </>
                      )}
                    </div>
                  )
                ) : (
                  <div className="fprod">
                    {prodImgs.length > 0 && imgSrc(prodImgs[0]) && (
                      <button
                        type="button"
                        className="fprod-thumb"
                        aria-label={`Open ${f.title || 'the listing'}`}
                        disabled={!liveProd}
                        onClick={() => {
                          if (liveProd) openProduct(liveProd.id)
                        }}
                      >
                        <img
                          className="fprod-img"
                          src={imgSrcAt(prodImgs[0], 384)}
                          alt={f.title || ''}
                        />
                      </button>
                    )}
                    <div className="grow" style={{ minWidth: 180 }}>
                      <b className="fprod-name">
                        {itemPrefix}
                        {liveProd ? (
                          <button
                            type="button"
                            className="link fprod-title"
                            onClick={() => openProduct(liveProd.id)}
                          >
                            {f.title}
                          </button>
                        ) : (
                          f.title
                        )}
                      </b>
                      <div className="small muted" style={{ overflowWrap: 'anywhere' }}>
                        {bodyStr.length > 200 ? bodyStr.slice(0, 200) + '...' : bodyStr}
                      </div>
                      <div className="small tnum" style={{ marginTop: 2 }}>
                        {liveProd ? priceLabel(liveProd) : peso(f.price || 0)}
                        {f.tag ? ` · ${f.tag}` : ''}
                      </div>
                    </div>
                    {liveProd ? (
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => openProduct(liveProd.id)}
                      >
                        View {f.svc ? 'service' : 'listing'}
                      </button>
                    ) : (
                      <span className="pill">No longer available</span>
                    )}
                  </div>
                )}

                {postImgs.length > 0 && (
                  <div className={`fimgs n${Math.min(postImgs.length, 4)}`}>
                    {postImgs.map((id, idx) => {
                      const src = imgSrc(id)
                      if (!src) {
                        return (
                          <div key={`${id}-${idx}`} className="fimg-miss">
                            <Icon name="info" size="sm" />
                            <span>Image unavailable</span>
                          </div>
                        )
                      }
                      return (
                        <button
                          key={`${id}-${idx}`}
                          type="button"
                          className="fimg"
                          aria-label={`Open photo ${idx + 1} of ${postImgs.length}`}
                          onClick={() =>
                            openModal({ kind: 'forum-photo', postId: f.id, index: idx })
                          }
                        >
                          <img
                            src={src}
                            alt={`Photo ${idx + 1} attached to the post ${postTitle(f)}`}
                            loading="lazy"
                          />
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="fpost-foot">
                <div className="fact-group">
                  <div className="freact-wrap" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`fact-btn ${myReact ? 'on' : ''}`}
                      aria-pressed={Boolean(myReact)}
                      aria-label={`React: ${reactLabel}`}
                      title={reactLabel}
                      onClick={() => {
                        setOpenMenuKey(null)
                        setOpenReactPostId((cur) => (cur === f.id ? null : f.id))
                      }}
                    >
                      <span>{firstReactEmoji}</span>{' '}
                      {nReact > 0 ? `${nReact}` : reactLabel}
                    </button>
                    {reactTrayOpen && (
                      <div className="freact-tray" role="menu">
                        {REACTS.map((r) => {
                          const myReactFor = f.reacts[currentAccount.email]
                          const already = myReactFor === r[0]
                          return (
                            <button
                              key={r[0]}
                              type="button"
                              className={`freact-pick ${already ? 'on' : ''}`}
                              aria-pressed={already}
                              aria-label={r[2]}
                              title={r[2]}
                              onClick={() => {
                                toggleForumReaction(f.id, r[0])
                                setOpenReactPostId(null)
                              }}
                            >
                              {r[1]}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="fact-btn"
                    aria-label="Comment"
                    title="Comment"
                    onClick={() => {
                      setOpenMenuKey(null)
                      setOpenReactPostId(null)
                      openPost(f.id)
                    }}
                  >
                    <Icon name="msg" size="sm" />{' '}
                    {nCm > 0 ? `${nCm}` : 'Comment'}
                  </button>
                </div>

                <div className="freact-stack">
                  {reactTotal > 0 && (
                    <button
                      type="button"
                      className="freact-pill"
                      title="See who reacted"
                      aria-label={`${reactTotal} reactions. See who reacted.`}
                      onClick={(e) => {
                        e.stopPropagation()
                        openModal({ kind: 'forum-reactions', postId: f.id })
                      }}
                    >
                      <span className="freact-pill-emoji" aria-hidden="true">
                        {topReacts.map(([key]) => reactionEmoji(key)).join('')}
                      </span>
                      <span className="tnum">{reactTotal}</span>
                    </button>
                  )}
                  {reactTotal > 0 && (
                    <button
                      type="button"
                      className="freact-more"
                      aria-label="Who reacted"
                      title="Who reacted"
                      onClick={(e) => {
                        e.stopPropagation()
                        openModal({ kind: 'forum-reactions', postId: f.id })
                      }}
                    >
                      <span aria-hidden="true">⋯</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          )
        })
      ) : (
        <div
          className="card stack"
          style={{ alignItems: 'center', textAlign: 'center', padding: 40 }}
        >
          <span style={{ color: 'var(--blue)' }}>
            <Icon name="msg" />
          </span>
          <b>
            {forumTab === 'all' || forumTab === 'post'
              ? 'Be the first to post'
              : 'Nothing here yet'}
          </b>
          <p className="small muted" style={{ maxWidth: '48ch' }}>
            {forumTab === 'notice'
              ? 'Notices from RTU staff will show up here.'
              : forumTab === 'listing'
                ? 'When a listing is approved or the school adds an official product, it is announced here.'
                : 'Start a conversation above. Other students can react and reply.'}
          </p>
        </div>
      )}

      {list.length > 0 && (
        <>
          {/* The observer watches this strip; keep it out of the tab order. */}
          <div ref={setSentinelNode} className="fsentinel" aria-hidden="true" />
          {loadingMore && (
            <div className="fsentinel-load" role="status" aria-live="polite">
              <span className="fspin" aria-hidden="true" />
              Loading more posts…
            </div>
          )}
          {!moreRef.current && (
            <p className="fsentinel-end small muted">You&rsquo;re all caught up.</p>
          )}
        </>
      )}
    </div>
  )
}
