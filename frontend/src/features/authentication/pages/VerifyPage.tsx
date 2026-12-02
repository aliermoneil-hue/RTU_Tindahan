import { useState } from 'react'
import { navigate } from '@/common/router/router'
import { Icon } from '@/common/components/Icon'
import { VerifyForm } from '../components/VerifyForm'
import logoImg from '@/assets/logo-removebg-preview.png'
import { Banderitas } from '@/common/components/Banderitas'
import './VerifyPage.css'

const STEPS = [
  ['Student account', 'Name, RTU email, password'],
  ['Email code', 'Sent to your RTU email'],
  ['All set', 'Start using Tindahan'],
] as const

export function VerifyPage() {
  const [step, setStep] = useState<1 | 2 | 3>(1)

  const handleStep3Complete = () => {
    setStep(3)
  }

  const goBack = () => {
    if (window.history.length > 1) {
      window.history.back()
    } else {
      navigate('')
    }
  }

  const side = STEPS.map((s, i) => {
    const n = i + 1
    const done = step > n
    const cur = step === n
    return (
      <div
        key={n}
        className="step-row"
        style={{
          background: cur ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.06)',
        }}
      >
        <span
          className="avatar"
          style={{
            background: done ? 'var(--green)' : cur ? 'var(--yellow)' : 'rgba(255,255,255,.18)',
          }}
        >
          {done ? <Icon name="check" size="sm" /> : String(n)}
        </span>
        <div>
          <b style={{ fontSize: 13, display: 'block' }}>{s[0]}</b>
          <span className="tiny" style={{ opacity: 0.75 }}>
            {s[1]}
          </span>
        </div>
      </div>
    )
  })

  return (
    <div className="verify-page split rev">
      <div className="l" style={{ position: 'relative' }}>
        <Banderitas variant="canopy" opacity={0.88} />
        <button className="logo" type="button" onClick={goBack} style={{ position: 'relative', zIndex: 2 }}>
          <img className="logo-img" src={logoImg} alt="RTU Tindahan Campus Marketplace" />
        </button>
        <h1 className="verify-hero-mobile">Create your student account.</h1>
        <span className="eyebrow" style={{ position: 'relative', zIndex: 2 }}>JOIN YOUR CAMPUS</span>
        <h1 className="verify-hero-desktop" style={{ position: 'relative', zIndex: 2 }}>Sign up with a code sent to your RTU email.</h1>
        <div className="stack" style={{ gap: 8, position: 'relative', zIndex: 2 }}>{side}</div>
        <div className="note blue" style={{ position: 'relative', zIndex: 2 }}>
          <Icon name="lock" />
          <span>
            Only RTU students and personnel with an @rtu.edu.ph email can join. The code is sent to your RTU
            email only.
          </span>
        </div>
      </div>
      <div className="r">
        <div className="verify-r-col">
          <VerifyForm onStep3Complete={handleStep3Complete} onStepChange={setStep} />
          <div className="verify-signin-prompt">
            <span>Already have an account?</span>
            <button type="button" className="link" onClick={() => navigate('login')}>
              Sign in
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
