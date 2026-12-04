import { useState } from 'react'
import { navigate, useRoute } from '@/common/router/router'
import { ApiRequestError } from '@/common/api/client'
import { Icon } from '@/common/components/Icon'
import { Banderitas } from '@/common/components/Banderitas'
import logoImg from '@/assets/logo-tindahan.png'
import { appealSuspension, createAppeal, type AppealKind } from '../api/appeals'
import { useTindahan } from '../context/TindahanContext'
import './AppealPage.css'

/**
 * Appeal a decision: account suspension (logged-out split view) or
 * listing/post/comment (signed-in card view inside the marketplace layout).
 *
 * `#/appeal?kind=account` is reached from the sign-in screen by someone who
 * cannot sign in. `#/appeal?kind=listing&id=27` is the usual in-app way in.
 * `#/appeal` opened directly from the Help Center shows a start-an-appeal guide.
 */
export function AppealPage() {
  const { path, params } = useRoute()
  const { currentAccount, canTrade, toast } = useTindahan()
  const kind = (params.get('kind') || 'listing') as AppealKind
  const targetId = Number(params.get('id') || 0)

  const [reason, setReason] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [emailErr, setEmailErr] = useState<string | null>(null)
  const [passErr, setPassErr] = useState<string | null>(null)

  if (path !== 'appeal') return null

  const isLoggedOut = !currentAccount
  const isAccount = kind === 'account'
  const showSplitLayout = isAccount || isLoggedOut

  const what =
    kind === 'account'
      ? 'your account'
      : kind === 'listing'
        ? 'your rejected listing'
        : kind === 'post'
          ? 'your removed post'
          : 'your removed comment'

  // ------------------------------------------------------------------
  // Submit (shared by both layouts)
  // ------------------------------------------------------------------
  async function submit() {
    setBusy(true)
    setError(null)
    setEmailErr(null)
    setPassErr(null)
    try {
      if (reason.trim().length < 10) {
        setError('Write a sentence or two so the reviewer knows what to look at.')
        return
      }
      if (isAccount) {
        await appealSuspension({ email: email.trim(), password, reason })
      } else if (!targetId) {
        setError('That link is missing the item. Open your listing or post and try again.')
        return
      } else {
        await createAppeal({
          kind,
          reason,
          ...(kind === 'listing' ? { listing: targetId } : {}),
          ...(kind === 'post' ? { post: targetId } : {}),
          ...(kind === 'comment' ? { comment: targetId } : {}),
        })
      }
      setDone(true)
      toast('Appeal sent. A moderator who did not decide this will read it.')
    } catch (err) {
      const message =
        err instanceof ApiRequestError ? err.message : 'That appeal could not be sent.'
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  // ------------------------------------------------------------------
  // Case A: Logged-out account suspension appeal - split layout
  // Matches ForgotPasswordPage / LoginPage / VerifyPage structure.
  // ------------------------------------------------------------------
  if (showSplitLayout) {
    const RTU_EMAIL = /^[^@\s]+@rtu\.edu\.ph$/i

    return (
      <div className="appeal-page">
        <div className="split">
          {/* Left navy panel */}
          <div className="l">
            <Banderitas variant="canopy" opacity={0.85} />
            <button className="logo lockup" type="button" onClick={() => navigate('/')} style={{ position: 'relative', zIndex: 2, alignSelf: 'center' }}>
              <img className="logo-img" src={logoImg} alt="RTU Tindahan Campus Marketplace" />
            </button>
            <div className="info-panel-middle">
              <h1 className="hero-h">Appeal a suspension</h1>
              <p className="subtitle">
                Submit your explanation for a fresh review. Every suspension appeal is read carefully
                before a written decision is sent.
              </p>
              <div className="trust-points">
                <div className="trust-row">
                  <Icon name="shield" size="sm" />
                  <span>Independent reviewer</span>
                </div>
                <div className="trust-row">
                  <Icon name="lock" size="sm" />
                  <span>No session started</span>
                </div>
                <div className="trust-row">
                  <Icon name="msg" size="sm" />
                  <span>Written decision sent</span>
                </div>
              </div>
            </div>
            <div className="appeal-note">
              <Icon name="info" />
              <span>
                Only a moderator who did not make the original decision can review your appeal.
              </span>
            </div>
          </div>

          {/* Right form panel */}
          <div className="r">
            <div className="card stack" style={{ width: '100%', maxWidth: 440, gap: 14 }}>
              <div className="back-wrap" style={{ width: '100%', maxWidth: 400, marginBottom: 0 }}>
                <button type="button" className="link back-link" onClick={() => navigate('login')}>
                  <Icon name="triL" /> Back to sign in
                </button>
              </div>
              {done ? (
                <div className="stack" style={{ gap: 10, textAlign: 'center' }}>
                  <div style={{ fontSize: 56, lineHeight: 1, color: 'var(--green)' }}>&#10003;</div>
                  <h2 style={{ fontSize: 22 }}>Appeal sent</h2>
                  <p className="small muted">
                    An independent moderator will review your account suspension and get back to
                    you with a written decision.
                  </p>
                  <button
                    type="button"
                    className="btn yellow block lg"
                    onClick={() => navigate('login')}
                  >
                    Back to sign in
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <h2 style={{ fontSize: 22 }}>Appeal your account suspension</h2>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      File this appeal with your RTU credentials. No session is started.
                    </p>
                  </div>
                  <div className="field">
                    <label htmlFor="ap-email">RTU email address</label>
                    <input
                      id="ap-email"
                      type="email"
                      autoComplete="username"
                      required
                      className={`input ${emailErr ? 'border-red-500' : ''}`}
                      placeholder="you@rtu.edu.ph"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value)
                        setEmailErr(null)
                        setError(null)
                      }}
                    />
                    {emailErr && <p className="err" role="alert">{emailErr}</p>}
                  </div>
                  <div className="field">
                    <div className="row between">
                      <label htmlFor="ap-pass">Password</label>
                    </div>
                    <div className="password-input">
                      <input
                        id="ap-pass"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        className={`input pr-10 ${passErr ? 'border-red-500' : ''}`}
                        placeholder="&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value)
                          setPassErr(null)
                          setError(null)
                        }}
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        onClick={() => setShowPass(!showPass)}
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                      >
                        <Icon name={showPass ? 'eye' : 'eyeoff'} size="sm" />
                      </button>
                    </div>
                    {passErr && <p className="err" role="alert">{passErr}</p>}
                  </div>
                  <div className="field">
                    <div className="label-row">
                      <label htmlFor="ap-reason">Why should this be reviewed?</label>
                      <div className="char-counter">
                        {reason.length} / 1000
                      </div>
                    </div>
                    <textarea
                      id="ap-reason"
                      className="input"
                      rows={5}
                      maxLength={1000}
                      value={reason}
                      placeholder="Explain what happened and why the suspension should be reconsidered."
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </div>
                  {error && <p className="err" role="alert">{error}</p>}
                  <button
                    type="button"
                    className="btn yellow block lg"
                    disabled={busy}
                    onClick={() => {
                      const trimmed = email.trim().toLowerCase()
                      if (!trimmed) {
                        setEmailErr('Enter your RTU email address.')
                        return
                      }
                      if (!RTU_EMAIL.test(trimmed)) {
                        setEmailErr('Use your official RTU email ending in @rtu.edu.ph.')
                        return
                      }
                      setEmailErr(null)
                      submit()
                    }}
                  >
                    {busy ? 'Sending…' : 'Send the appeal'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ------------------------------------------------------------------
  // Case B & C: Signed-in marketplace layout - centered card
  // ------------------------------------------------------------------

  // Case C: missing targetId - start-an-appeal guide card
  if (!targetId) {
    return (
      <div className="appeal-page appeal-marketplace">
        <div className="appeal-container">
          <nav className="breadcrumbs">
            <button type="button" className="link" onClick={() => navigate('marketplace')}>
              Marketplace
            </button>
            <span className="crumb-divider">/</span>
            <span>Appeal a decision</span>
          </nav>
          <div className="appeal-card">
            <span className="eyebrow">COMMUNITY · APPEALS</span>
            <h1>Start an appeal</h1>
            <p className="small muted">
              Choose what you are appealing. Open the item or page, then submit your appeal from there.
            </p>
            <div className="guide-grid">
              <div className="guide-card">
                <div className="card-icon">
                  <Icon name="tag" />
                </div>
                <h3>Rejected listing</h3>
                <p className="tiny muted">
                  Open your shop, find the rejected listing, and appeal it from the listing page.
                </p>
                {canTrade && (
                  <button
                    type="button"
                    className="card-action"
                    onClick={() => navigate('shop')}
                  >
                    Open My Shop <Icon name="arrow" size="sm" />
                  </button>
                )}
              </div>
              <div className="guide-card">
                <div className="card-icon">
                  <Icon name="chat" />
                </div>
                <h3>Removed forum post or comment</h3>
                <p className="tiny muted">
                  Open the forum thread, find the removed post or comment, and appeal it from there.
                </p>
                <button
                  type="button"
                  className="card-action"
                  onClick={() => navigate('forum')}
                >
                  Open Campus Forum <Icon name="arrow" size="sm" />
                </button>
              </div>
              <div className="guide-card">
                <div className="card-icon">
                  <Icon name="shield" />
                </div>
                <h3>Account suspension</h3>
                <p className="tiny muted">
                  If your account is suspended, appeal it from the sign-in screen.
                </p>
                <button
                  type="button"
                  className="card-action"
                  onClick={() => navigate('appeal?kind=account')}
                >
                  Appeal an account suspension <Icon name="arrow" size="sm" />
                </button>
              </div>
            </div>
          </div>
          <div className="chooser-footer">
            <p className="small muted">
              Need more help?{' '}
              <button
                type="button"
                className="link"
                onClick={() => navigate('help?section=reporting-appeals')}
              >
                Help Center: Reporting & Appeals
              </button>
            </p>
            <button
              type="button"
              className="link back-link"
              onClick={() => navigate('marketplace')}
            >
              <Icon name="triL" /> Back to marketplace
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Case B: signed-in appeal form with targetId
  return (
    <div className="appeal-page appeal-marketplace">
      <div className="appeal-container">
        <nav className="breadcrumbs">
          <button type="button" className="link" onClick={() => navigate('marketplace')}>
            Marketplace
          </button>
          <span className="crumb-divider">/</span>
          <span>Appeal a decision</span>
        </nav>
        <div className="appeal-card">
        <div className="appeal-header">
          <div className="appeal-kind-pill">
            <span className="pill">{kind.charAt(0).toUpperCase() + kind.slice(1)}</span>
          </div>
          <h2>Appeal {what}</h2>
          <p className="small muted">
            Explain why the decision should be reviewed. The reviewer sees your words and the
            record, nothing else.
          </p>
        </div>

        <div className="field">
          <div className="label-row">
            <label htmlFor="ap-reason">Why should this be reviewed?</label>
            <div className="char-counter">
              {reason.length} / 1000
            </div>
          </div>
          <textarea
            id="ap-reason"
            className="input"
            rows={5}
            maxLength={1000}
            value={reason}
            placeholder={kind === 'listing'
              ? 'The item is a laboratory microscope, not a prohibited device. The photos show the optics.'
              : kind === 'post'
                ? 'The post was on-topic and followed forum rules. It was removed in error.'
                : 'The comment was relevant and did not violate any community guidelines.'}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        {error && <p className="err" role="alert">{error}</p>}

        <button
          type="button"
          className="btn yellow block lg"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? 'Sending…' : 'Send the appeal'}
        </button>

        <button
          type="button"
          className="link back-link"
          onClick={() => navigate('marketplace')}
          style={{ marginTop: 10, alignSelf: 'flex-start' }}
        >
          <Icon name="triL" /> Back to marketplace
        </button>
      </div>
    </div>
  </div>
  )
}
