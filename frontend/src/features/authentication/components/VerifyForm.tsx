'use client'

import { useState, useCallback, useEffect } from 'react'
import { navigate } from '@/common/router/router'
import { Icon } from '@/common/components/Icon'
import { ScreeningNotice } from '@/common/components/ScreeningNotice'

import { Button } from '@/common/components/Button'
import { SelectDropdown } from '@/common/components/SelectDropdown'
import { useAuth } from '../AuthContext'

const RTU_EMAIL = /^[^@\s]+@rtu\.edu\.ph$/i
const STUDENT_EMAIL = /^\d{4}-\d{6}@rtu\.edu\.ph$/i

const PROGRAM_OPTIONS: { label: string; value: string }[] = [
  { label: 'Staff', value: 'Staff' },
  { label: 'Bachelor of Science in Information Technology', value: 'BS Information Technology' },
  { label: 'BSBA in Financial Management', value: 'BSBA in Financial Management' },
  { label: 'BSBA in Human Resource Management', value: 'BSBA in Human Resource Management' },
  { label: 'BSBA in Marketing Management', value: 'BSBA in Marketing Management' },
  { label: 'BSBA in Operations Management', value: 'BSBA in Operations Management' },
  { label: 'BSE in English', value: 'BSE in English' },
  { label: 'BSE in Mathematics', value: 'BSE in Mathematics' },
  { label: 'BSE in Social Studies', value: 'BSE in Social Studies' },
]

// Fresh-form and "back to student" default: the first student degree program.
// "Staff" is picked explicitly or auto-selected when a non-numerical
// staff/faculty @rtu.edu.ph address is typed.
const DEFAULT_PROGRAM = PROGRAM_OPTIONS[1].value

const YEAR_OPTIONS: { label: string; value: string }[] = [
  { label: '1st year', value: '1' },
  { label: '2nd year', value: '2' },
  { label: '3rd year', value: '3' },
  { label: '4th year', value: '4' },
  { label: '5th year', value: '5' },
  { label: '6th year', value: '6' },
]

interface Step1Data {
  first: string
  last: string
  prog: string
  year: number | null
  email: string
  pass: string
  pass2: string
  code: string
  agree: boolean
  member_type: string
}

interface VerifyFormProps {
  onStep3Complete?: () => void
  onStepChange?: (step: 1 | 2 | 3) => void
}

export function VerifyForm({ onStep3Complete, onStepChange }: VerifyFormProps) {
  const { register, resendCode, confirmCode, otp, clearOtp } = useAuth()
  const DRAFT_KEY = 'rtu:register-draft'

  const defaultStep1: Step1Data = {
    first: '',
    last: '',
    prog: DEFAULT_PROGRAM,
    year: 1,
    email: '',
    pass: '',
    pass2: '',
    code: '',
    agree: false,
    member_type: 'student',
  }

  const loadDraft = (): Step1Data => {
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY)
      if (!raw) return defaultStep1
      const parsed = JSON.parse(raw)
      // Older drafts may hold the resolved staff label; map it back to the
      // dropdown's option value so the picker never shows a non-option.
      const prog = String(parsed.prog ?? defaultStep1.prog)
      return {
        ...defaultStep1,
        first: String(parsed.first ?? ''),
        last: String(parsed.last ?? ''),
        prog: prog === 'RTU Staff / Faculty' ? 'Staff' : prog,
        year: parsed.year == null ? 1 : Number(parsed.year) || defaultStep1.year,
        email: String(parsed.email ?? ''),
        agree: Boolean(parsed.agree),
        member_type: String(parsed.member_type ?? defaultStep1.member_type),
      }
    } catch {
      return defaultStep1
    }
  }

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [step1, setStep1] = useState<Step1Data>(loadDraft)

  // Persist the draft (name, program, year, email, agree) so a reload or
  // navigating away and back does not lose what was filled in. Never store
  // passwords or the code.
  useEffect(() => {
    try {
      const { first, last, prog, year, email, agree, member_type } = step1
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ first, last, prog, year, email, agree, member_type }))
    } catch {
      /* sessionStorage unavailable or quota-exceeded; ignore */
    }
  }, [step1])

  // Drop the draft once registration is complete.
  useEffect(() => {
    if (step === 3) {
      try {
        sessionStorage.removeItem(DRAFT_KEY)
      } catch {
        /* ignore */
      }
    }
  }, [step])

  // Notify the page header whenever the step changes.
  useEffect(() => {
    onStepChange?.(step)
  }, [step])

  // Per-field errors shown below each input
  const [firstErr, setFirstErr] = useState<string | null>(null)
  const [lastErr, setLastErr] = useState<string | null>(null)
  const [emailErr, setEmailErr] = useState<string | null>(null)
  const [passErr, setPassErr] = useState<string | null>(null)
  const [pass2Err, setPass2Err] = useState<string | null>(null)
  const [codeErr, setCodeErr] = useState<string | null>(null)
  const [agreeErr, setAgreeErr] = useState<string | null>(null)
  const [showPass, setShowPass] = useState(false)
  const [showPass2, setShowPass2] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const clearAllErr = useCallback(() => {
    setFirstErr(null)
    setLastErr(null)
    setEmailErr(null)
    setPassErr(null)
    setPass2Err(null)
    setCodeErr(null)
    setAgreeErr(null)
  }, [])

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back()
    } else {
      navigate('')
    }
  }

  // -----------------------------------------------------------------------
  // STEP 1: account sign up - name, program, RTU email, password
  // -----------------------------------------------------------------------
  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault()
    clearAllErr()
    const { first, last, email, pass, pass2, prog, year, agree } = step1

    if (!first.trim() || !last.trim()) {
      if (!first.trim()) setFirstErr('Enter your first name.')
      if (!last.trim()) setLastErr('Enter your last name.')
      return
    }
    const em = email.trim().toLowerCase()
    if (!RTU_EMAIL.test(em)) {
      setEmailErr('Enter your RTU email ending in @rtu.edu.ph.')
      return
    }
    if (!pass) {
      setPassErr('Enter a password.')
      return
    }
    if (pass.length < 8) {
      setPassErr('Choose a password with at least 8 characters.')
      return
    }
    if (!pass2) {
      setPass2Err('Confirm your password.')
      return
    }
    if (pass !== pass2) {
      setPass2Err('The two passwords do not match.')
      return
    }
    if (!agree) {
      setAgreeErr('Accept the privacy notice to create your account.')
      return
    }

    // Staff/faculty mode: non-numerical @rtu.edu.ph email or "Staff" chosen.
    // Program is set to RTU Staff / Faculty and year level is Not Applicable (null).
    const isStaff = prog === 'Staff' || !STUDENT_EMAIL.test(em)
    const memberType = isStaff ? 'personnel' : 'student'
    const staffProg = isStaff ? 'RTU Staff / Faculty' : prog
    const staffYear = isStaff ? null : (year ?? 1)

    setIsLoading(true)
    try {
      // Creates the visitor account and emails the 6-digit code.
      await register({
        first: first.trim(),
        last: last.trim(),
        email: em,
        pass,
        prog: staffProg,
        year: staffYear,
        member_type: memberType,
        consent: agree,
      })
      setStep1((prev) => ({
        ...prev,
        email: em,
        member_type: memberType,
        prog: isStaff ? 'Staff' : prog,
        year: staffYear,
      }))
      setStep(2)
      window.scrollTo(0, 0)
    } catch (err) {
      setEmailErr(err instanceof Error ? err.message : 'Account creation failed. Try again.')
    } finally {
      setIsLoading(false)
    }
  }

  // -----------------------------------------------------------------------
  // STEP 2a: before code sent - "Send code" button
  // -----------------------------------------------------------------------
  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault()
    clearAllErr()
    setIsLoading(true)
    try {
      await resendCode(step1.email.trim().toLowerCase())
      window.scrollTo(0, 0)
    } catch (err) {
      setEmailErr(err instanceof Error ? err.message : 'Could not send code. Try again.')
    } finally {
      setIsLoading(false)
    }
  }

  // -----------------------------------------------------------------------
  // STEP 2b: code sent - enter the 6-digit code
  // -----------------------------------------------------------------------
  const handleResendCode = async () => {
    clearAllErr()
    setIsLoading(true)
    try {
      await resendCode(otp?.to || step1.email.trim().toLowerCase())
    } catch (err) {
      setEmailErr(err instanceof Error ? err.message : 'Could not resend code. Try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleChangeEmail = () => {
    clearOtp()
    setStep(1)
    setStep1((prev) => ({ ...prev, code: '' }))
  }

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault()
    clearAllErr()
    if (!/^\d{6}$/.test(step1.code)) {
      setCodeErr('Enter the 6 digits from the email.')
      return
    }
    setIsLoading(true)
    try {
      // Correct code activates the account and signs the user in.
      await confirmCode(otp?.to || step1.email, step1.code)
      setStep(3)
      onStep3Complete?.()
    } catch (err) {
      setCodeErr(err instanceof Error ? err.message : 'Code verification failed. Try again.')
    } finally {
      setIsLoading(false)
    }
  }

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------
  const maskMail = (m: string) => {
    const p = String(m).split('@')
    return `${p[0].slice(0, 2)}***@${p[1] || ''}`
  }

  const otpEmail = otp?.to ?? step1.email

  // Staff/faculty mode: "Staff" chosen, or a complete non-numerical
  // @rtu.edu.ph address typed. The Program dropdown ALWAYS stays visible so
  // the user sees "Staff" selected and can switch back to a degree program
  // anytime; only the Year-level field hides (submitted as Not Applicable).
  const draftEmail = step1.email.trim().toLowerCase()
  const isStaffMode =
    step1.prog === 'Staff' || (RTU_EMAIL.test(draftEmail) && !STUDENT_EMAIL.test(draftEmail))

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (step === 1) {
          handleStep1Submit(e)
        } else if (step === 2 && otp) {
          handleVerifyCode(e)
        } else if (step === 2 && !otp) {
          handleSendCode(e)
        }
      }}
      className="stack verify-card-shell"
      style={{ gap: 14, maxWidth: 560, minHeight: 'dvh', overflowY: 'auto', display: 'flex', flexDirection: 'column' }}
      noValidate
    >
      {/* Step header row inside the unified card (mobile) */}
      <div className="row between" style={{ marginBottom: 14, width: '100%' }}>
        <span className="eyebrow">STEP {step} OF 3</span>
        <span className="pill green">
          <Icon name="lock" size="sm" /> Secure sign up
        </span>
      </div>
      {/* ============ STEP 1 ============ */}
      {step === 1 ? (
        <>
          <h1 className="verify-hero-desktop" style={{ fontSize: 26, letterSpacing: '-0.02em', marginBottom: 4 }}>
            {isStaffMode ? 'Create your RTU account' : 'Create your student account'}
          </h1>
          <p className="small muted" style={{ marginBottom: 16 }}>
            Your official @rtu.edu.ph email. Next we will send a 6-digit code to that same RTU email.
          </p>
          <div className="card stack" style={{ gap: 12 }}>
            <b>About you</b>
            <div className="grid2">
              <div className="field">
                <label htmlFor="v-first">First name</label>
                <input
                  id="v-first"
                  className={`input ${firstErr ? 'border-red-500' : ''}`}
                  autoComplete="given-name"
                  value={step1.first}
                  onChange={(e) => {
                    setStep1((prev) => ({ ...prev, first: e.target.value }))
                    setFirstErr(null)
                  }}
                />
                {firstErr && <p className="err" role="alert">{firstErr}</p>}
              </div>
              <div className="field">
                <label htmlFor="v-last">Last name</label>
                <input
                  id="v-last"
                  className={`input ${lastErr ? 'border-red-500' : ''}`}
                  autoComplete="family-name"
                  value={step1.last}
                  onChange={(e) => {
                    setStep1((prev) => ({ ...prev, last: e.target.value }))
                    setLastErr(null)
                  }}
                />
                {lastErr && <p className="err" role="alert">{lastErr}</p>}
              </div>
            </div>

            {/* Program is ALWAYS visible: students pick a degree program,
                staff/faculty see "Staff" selected and can switch back anytime.
                Only the Year-level field hides while "Staff" is selected (or a
                non-numerical RTU staff/faculty email is entered); it comes back
                defaulted to 1st year when a college program is chosen. */}
            <div className="grid2 prog-row">
              <div
                className="field"
                style={isStaffMode ? { gridColumn: '1 / -1' } : undefined}
              >
                <label htmlFor="v-prog">Program</label>
                <SelectDropdown
                  id="v-prog"
                  value={step1.prog}
                  options={PROGRAM_OPTIONS}
                  onChange={(value) => {
                    setStep1((prev) => ({
                      ...prev,
                      prog: value,
                      // Leaving "Staff" for a degree program: Year level returns
                      // right next to Program, defaulted to 1st year.
                      year:
                        value === 'Staff'
                          ? null
                          : prev.prog === 'Staff' || prev.year == null
                            ? 1
                            : prev.year,
                    }))
                    setEmailErr(null)
                  }}
                  aria-label="Program"
                />
              </div>
              {!isStaffMode && (
                <div className="field">
                  <label htmlFor="v-year">Year level</label>
                  <SelectDropdown
                    id="v-year"
                    value={String(step1.year ?? 1)}
                    options={YEAR_OPTIONS}
                    onChange={(value) =>
                      setStep1((prev) => ({ ...prev, year: Number(value) }))
                    }
                    aria-label="Year level"
                  />
                </div>
              )}
            </div>
          </div>
          <div className="card stack" style={{ gap: 12 }}>
            <b>Sign-in details</b>
            <div className="field">
              <label htmlFor="v-email">RTU email address</label>
              <input
                className={`input tnum ${emailErr ? 'border-red-500' : ''}`}
                id="v-email"
                type="email"
                inputMode="email"
                autoComplete="username"
                value={step1.email}
                placeholder="you@rtu.edu.ph"
                onChange={(e) => {
                  const value = e.target.value
                  setStep1((prev) => {
                    const em = value.trim().toLowerCase()
                    let prog = prev.prog
                    if (em && RTU_EMAIL.test(em) && !STUDENT_EMAIL.test(em)) {
                      // Non-numerical staff/faculty address — switch to Staff mode.
                      prog = 'Staff'
                    } else if (prev.prog === 'Staff' && (!em || STUDENT_EMAIL.test(em))) {
                      // Cleared or a student-number address — restore student program.
                      prog = DEFAULT_PROGRAM
                    }
                    return { ...prev, email: value, prog }
                  })
                  setEmailErr(null)
                }}
              />
              <span className="tiny muted">Must end with @rtu.edu.ph (student number or staff/faculty address)</span>
              {emailErr && <p className="err" role="alert">{emailErr}</p>}
            </div>
            <div className="grid2">
              <div className="field">
                <label htmlFor="v-pass">Password</label>
                <div className="password-input">
                  <input
                    className={`input ${passErr ? 'border-red-500' : ''} pr-10`}
                    id="v-pass"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={step1.pass}
                    placeholder="At least 8 characters"
                    onChange={(e) => {
                      setStep1((prev) => ({ ...prev, pass: e.target.value }))
                      setPassErr(null)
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
                <label htmlFor="v-pass2">Confirm password</label>
                <div className="password-input">
                  <input
                    className={`input ${pass2Err ? 'border-red-500' : ''} pr-10`}
                    id="v-pass2"
                    type={showPass2 ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={step1.pass2}
                    onChange={(e) => {
                      setStep1((prev) => ({ ...prev, pass2: e.target.value }))
                      setPass2Err(null)
                    }}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPass2(!showPass2)}
                    aria-label={showPass2 ? 'Hide password' : 'Show password'}
                  >
                    <Icon name={showPass2 ? 'eye' : 'eyeoff'} size="sm" />
                  </button>
                </div>
                {pass2Err && <p className="err" role="alert">{pass2Err}</p>}
              </div>
            </div>
          </div>
          <label className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <input
              type="checkbox"
              checked={step1.agree}
              onChange={(e) => {
                setStep1((prev) => ({ ...prev, agree: e.target.checked }))
                setAgreeErr(null)
              }}
              style={{ marginTop: 3 }}
            />
            <span className="small">
              I accept the{' '}
              <button
                type="button"
                className="link"
                style={{ display: 'inline', padding: 0 }}
                onClick={() => navigate('privacy')}
              >
                privacy notice
              </button>
              . My RTU email, program, and year level are used only to run the marketplace
              (RA 10173).
            </span>
          </label>
          <ScreeningNotice tone="auth" />
          {agreeErr && (
            <p className="err" role="alert">
              {agreeErr}
            </p>
          )}
          <div className="row between wrap" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn ghost"
              onClick={goBack}
            >
              <Icon name="back" size="sm" /> Back
            </button>
            <span className="row" style={{ alignItems: 'center', gap: 10 }}>
              <span className="small muted" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>Takes about 2 minutes</span>
              <Button variant="yellow" size="lg" isLoading={isLoading} style={{ width: 'auto', minWidth: '140px', paddingInline: '24px' }}>
                Continue
              </Button>
            </span>
          </div>
          {otp && (
            <div className="row wrap" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="link"
                onClick={() => setStep(2)}
              >
                I already have a code
              </button>
            </div>
          )}
        </>
      ) : (
        // ============ STEP 2 ============
        <>
          {!otp ? (
            // Step 2 before code sent
            <>
              <h1 style={{ fontSize: 26, letterSpacing: '-0.02em', marginBottom: 4 }}>
                Confirm your RTU email
              </h1>
              <p className="small muted" style={{ marginBottom: 16 }}>
                We will email a 6-digit code to <b>{maskMail(step1.email)}</b>. Open that inbox,
                copy the code and enter it on the next screen.
              </p>
              <div className="card stack" style={{ gap: 12 }}>
                <div className="note blue">
                  <Icon name="lock" size="sm" />
                  <span>
                    The code goes only to your RTU email. It proves the account is
                    really yours.
                  </span>
                </div>
              </div>
              {emailErr && <div className="err" role="alert">{emailErr}</div>}
              <div className="row between wrap">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={handleChangeEmail}
                >
                  <Icon name="back" size="sm" /> Back
                </button>
                <Button variant="yellow" size="lg" isLoading={isLoading} className="block" onClick={handleSendCode}>
                  Send code
                </Button>
              </div>
            </>
          ) : (
            // Step 2 after code sent - enter the code
            <>
              <h1 style={{ fontSize: 26, letterSpacing: '-0.02em', marginBottom: 4 }}>
                Enter your code
              </h1>
              <p className="small muted" style={{ marginBottom: 16 }}>
                We sent a 6-digit code to your RTU email <b>{maskMail(otpEmail)}</b>. It expires in
                5 minutes. Check your spam folder if you do not see it.
              </p>
              <div className="card stack" style={{ gap: 12 }}>
                <div className="field">
                  <label htmlFor="v-code">6-digit code</label>
                  <input
                    className={`input otp tnum ${codeErr ? 'border-red-500' : ''}`}
                    id="v-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    pattern="[0-9]*"
                    value={step1.code}
                    placeholder="000000"
                    onChange={(e) => {
                      setStep1((prev) => ({ ...prev, code: e.target.value.replace(/\D/g, '') }))
                      setCodeErr(null)
                    }}
                  />
                  {codeErr && <p className="err" role="alert">{codeErr}</p>}
                </div>
                <div className="row wrap">
                  <button
                    type="button"
                    className="link"
                    onClick={handleResendCode}
                  >
                    Send a new code
                  </button>
                  <span className="muted">·</span>
                  <button
                    type="button"
                    className="link"
                    onClick={handleChangeEmail}
                  >
                    Use a different RTU email
                  </button>
                </div>
              </div>
              <div className="row between wrap">
                <button
                  type="button"
                  className="btn ghost"
                  onClick={handleChangeEmail}
                >
                  <Icon name="back" size="sm" /> Back
                </button>
                <Button variant="yellow" size="lg" isLoading={isLoading} className="block" type="submit">
                  Verify and create account
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {/* ============ STEP 3 ============ */}
      {step === 3 && (
        <div className="card stack" style={{ maxWidth: 560, gap: 14, alignItems: 'flex-start' }}>
          <span
            className="avatar"
            style={{
              background: 'var(--green-bg)',
              color: 'var(--green)',
              width: 46,
              height: 46,
            }}
          >
            <Icon name="check" />
          </span>
          <h2 style={{ fontSize: 24 }}>Welcome, {step1.first.trim() || 'friend'}</h2>
          <p className="muted">
            Your RTU email is confirmed and your account is ready. You can buy from the marketplace
            and sell from My shop. New listings are checked by RTU staff before they appear.
          </p>
          <div className="row wrap">
            <button
              className="btn"
              onClick={() => {
                navigate('marketplace', { replace: true })
                onStep3Complete?.()
              }}
            >
              Go to marketplace
            </button>
            <button className="btn ghost" onClick={() => navigate('', { replace: true })}>
              Back to homepage
            </button>
          </div>
        </div>
      )}
    </form>
  )
}