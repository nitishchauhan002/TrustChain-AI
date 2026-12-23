import { useState, type FormEvent } from 'react'
import { api } from '../api'
import type { Health, User } from '../types'

function AuthIllustration() {
  return (
    <svg viewBox="0 0 360 190" className="auth-svg" role="img" aria-label="Abstract TrustChain evidence verification network">
      <defs>
        <marker id="auth-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,1 L8,5 L0,9 z" fill="#6366F1" />
        </marker>
      </defs>
      <path d="M72,38 C115,38 122,68 158,68" fill="none" stroke="#6366F1" strokeWidth="1.5" strokeOpacity="0.6" markerEnd="url(#auth-arrow)" />
      <path d="M72,95 C115,95 122,68 158,68" fill="none" stroke="#6366F1" strokeWidth="1.5" strokeOpacity="0.6" markerEnd="url(#auth-arrow)" />
      <path d="M72,152 C115,152 122,126 158,126" fill="none" stroke="#10B981" strokeWidth="1.5" strokeOpacity="0.7" markerEnd="url(#auth-arrow)" />
      <path d="M236,68 C264,68 264,95 290,95" fill="none" stroke="#10B981" strokeWidth="2" markerEnd="url(#auth-arrow)" />
      <path d="M236,126 C264,126 264,95 290,95" fill="none" stroke="#F59E0B" strokeWidth="1.8" strokeDasharray="4 3" markerEnd="url(#auth-arrow)" />

      <g>
        <rect x="14" y="22" width="58" height="32" rx="7" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" />
        <text x="43" y="42" textAnchor="middle" fontSize="10.5" fill="#E2E8F0">Bureau</text>
        <rect x="14" y="79" width="58" height="32" rx="7" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" />
        <text x="43" y="99" textAnchor="middle" fontSize="10.5" fill="#E2E8F0">Bank</text>
        <rect x="14" y="136" width="58" height="32" rx="7" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.22)" />
        <text x="43" y="156" textAnchor="middle" fontSize="10.5" fill="#E2E8F0">Policy</text>
      </g>
      <g>
        <rect x="158" y="50" width="78" height="36" rx="8" fill="rgba(79,70,229,0.28)" stroke="#818CF8" />
        <text x="197" y="72" textAnchor="middle" fontSize="11" fill="#FFFFFF" fontWeight="600">Provenance</text>
        <rect x="158" y="108" width="78" height="36" rx="8" fill="rgba(245,158,11,0.18)" stroke="#FBBF24" />
        <text x="197" y="130" textAnchor="middle" fontSize="11" fill="#FEF3C7" fontWeight="600">Conflicts</text>
      </g>
      <g>
        <rect x="290" y="73" width="58" height="44" rx="10" fill="#10B981" />
        <text x="319" y="99" textAnchor="middle" fontSize="11.5" fill="#FFFFFF" fontWeight="700">Audit</text>
      </g>
    </svg>
  )
}

export function AuthPage({
  mode,
  health,
  onSuccess,
  onSwitchMode,
  onNavigate,
}: {
  mode: 'login' | 'register'
  health: Health | null
  onSuccess: (user: User) => void
  onSwitchMode: (next: 'login' | 'register') => void
  onNavigate?: (path: string) => void
}) {
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const openSignup = health?.open_signup ?? true
  const firstUserAdmin = health ? !health.has_users && health.allow_first_admin : false

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    const uname = username.trim().toLowerCase()
    if (uname.length < 3) {
      setErr('Username must be at least 3 characters.')
      return
    }
    if (mode === 'register') {
      if (!/^[a-z0-9._-]{3,40}$/.test(uname)) {
        setErr('Username may only contain lowercase letters, digits, dot, dash, or underscore.')
        return
      }
      if (password.length < 8) {
        setErr('Password must be at least 8 characters long.')
        return
      }
      if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        setErr('Password must include at least one letter and one number.')
        return
      }
      if (password !== confirmPw) {
        setErr('Passwords do not match.')
        return
      }
    } else if (!password) {
      setErr('Please enter your password.')
      return
    }

    setBusy(true)
    try {
      const res =
        mode === 'login'
          ? await api.login(uname, password)
          : await api.register(uname, password, displayName.trim())
      onSuccess(res.user)
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-brand-panel">
        <div className="auth-brand-inner">
          <div className="auth-logo">
            <span className="logo-mark" aria-hidden="true">TC</span>
            <div>
              <strong>TrustChain AI</strong>
              <span>Transparent Decisions. Accountable Intelligence.</span>
            </div>
          </div>

          <h1>Explainable credit decisions with a verifiable audit trail.</h1>
          <p className="auth-lead">
            Every loan assessment records its evidence provenance, source reliability, conflicting signals,
            uncertainty calibration, and outcome learning in a cryptographically linked ledger.
          </p>

          <AuthIllustration />

          <ul className="auth-pillars">
            <li>
              <strong>Explainable Decisions</strong>
              <span>Separate repayment probability from decision confidence, with step-by-step reasoning and policy traceability.</span>
            </li>
            <li>
              <strong>Tamper-Evident Audit Integrity</strong>
              <span>Every decision and actual outcome appends a SHA-256 chained block for deterministic verification.</span>
            </li>
            <li>
              <strong>Adaptive Outcome Learning</strong>
              <span>Attributes prediction errors to misleading sources and updates feature weights and source reliability over time.</span>
            </li>
          </ul>
        </div>
      </div>

      <main className="auth-form-panel">
        <div className="auth-card">
          <div className="auth-card-head">
            <span className="pill-tag">SNH-AI-05 · Decision Intelligence</span>
            <h2>{mode === 'login' ? 'Sign in to TrustChain AI' : 'Create your account'}</h2>
            <p className="muted">
              {mode === 'login'
                ? 'Enter your credentials to access loan decisioning, audit verification, and model analytics.'
                : firstUserAdmin
                  ? 'Initial setup: the first registered account is assigned the Admin role.'
                  : 'New accounts are provisioned with the Analyst role.'}
            </p>
          </div>

          {health === null && (
            <div className="err" role="alert" style={{ marginBottom: 12 }}>
              Unable to reach the TrustChain backend API. Verify the backend server is online before signing in.
            </div>
          )}

          <form onSubmit={submit} noValidate className="auth-form">
            <div className="field">
              <label htmlFor="auth-username">Account Username</label>
              <input
                id="auth-username"
                name="username"
                type="text"
                autoComplete="username"
                required
                placeholder="e.g. analyst.verma"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>

            {mode === 'register' && (
              <div className="field">
                <label htmlFor="auth-display">Display Name <span className="opt">(optional)</span></label>
                <input
                  id="auth-display"
                  name="displayName"
                  type="text"
                  maxLength={60}
                  placeholder="e.g. Asha Verma"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="auth-password">Password</label>
              <div className="pw-wrap">
                <input
                  id="auth-password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  placeholder={mode === 'register' ? 'Min 8 chars, letters + numbers' : 'Enter your password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="pw-toggle"
                  onClick={() => setShowPw((s) => !s)}
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                >
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {mode === 'register' && (
              <div className="field">
                <label htmlFor="auth-confirm">Confirm Password</label>
                <input
                  id="auth-confirm"
                  name="confirmPassword"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  placeholder="Re-enter password"
                  value={confirmPw}
                  onChange={(e) => setConfirmPw(e.target.value)}
                />
              </div>
            )}

            {err && <div className="err" role="alert">{err}</div>}

            <button className="btn btn-block" type="submit" disabled={busy}>
              {busy ? (mode === 'login' ? 'Signing in…' : 'Creating account…') : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="auth-switch">
            {mode === 'login' ? (
              openSignup ? (
                <p>
                  Need an account?{' '}
                  <button type="button" className="link-btn" onClick={() => { setErr(''); onSwitchMode('register') }}>
                    Create an account
                  </button>
                </p>
              ) : (
                <p className="muted">Self-registration is disabled. Contact your administrator for access.</p>
              )
            ) : (
              <p>
                Already have an account?{' '}
                <button type="button" className="link-btn" onClick={() => { setErr(''); onSwitchMode('login') }}>
                  Back to sign in
                </button>
              </p>
            )}
            {onNavigate && (
              <div className="auth-public-links">
                <button type="button" className="link-btn" onClick={() => onNavigate('/')}>Home</button>
                <span>·</span>
                <button type="button" className="link-btn" onClick={() => onNavigate('/about')}>About Us</button>
                <span>·</span>
                <button type="button" className="link-btn" onClick={() => onNavigate('/support')}>Support</button>
                <span>·</span>
                <button type="button" className="link-btn" onClick={() => onNavigate('/privacy')}>Privacy</button>
                <span>·</span>
                <button type="button" className="link-btn" onClick={() => onNavigate('/terms')}>Terms</button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
