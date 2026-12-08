import { Component, useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, clearStoredSession, formToApplicantPayload, setUnauthorizedHandler } from './api'
import { AuthPage } from './components/AuthPages'
import { DatasetEval } from './components/DatasetEval'
import { DecisionForm } from './components/DecisionForm'
import { DecisionView } from './components/DecisionView'
import { Learning } from './components/Learning'
import { Ledger } from './components/Ledger'
import { Overview } from './components/Overview'
import type { ApplicantForm, Health, Trace, User, Verify } from './types'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (this.state.error) {
      return (
        <div className="main" style={{ margin: '40px auto' }}>
          <div className="card">
            <h2>Something went wrong</h2>
            <p className="muted" style={{ marginTop: 8 }}>{this.state.error.message}</p>
            <button type="button" className="btn" style={{ marginTop: 14 }} onClick={() => { this.setState({ error: null }); window.location.assign('/overview') }}>
              Return to Overview
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

type Route =
  | { page: 'login' }
  | { page: 'register' }
  | { page: 'overview' }
  | { page: 'decide'; decisionId?: string }
  | { page: 'ledger' }
  | { page: 'learning' }
  | { page: 'dataset' }

function parsePath(pathname: string): Route {
  const p = pathname.replace(/\/+$/, '') || '/'
  if (p === '/login') return { page: 'login' }
  if (p === '/register') return { page: 'register' }
  if (p === '/ledger') return { page: 'ledger' }
  if (p === '/learning') return { page: 'learning' }
  if (p === '/dataset') return { page: 'dataset' }
  if (p === '/decide') return { page: 'decide' }
  if (p.startsWith('/decisions/')) {
    return { page: 'decide', decisionId: decodeURIComponent(p.slice('/decisions/'.length)) }
  }
  return { page: 'overview' }
}

const PAGE_TITLES: Record<Route['page'], string> = {
  login: 'Sign In',
  register: 'Create Account',
  overview: 'Overview',
  decide: 'New Decision & Trace',
  ledger: 'Audit Ledger',
  learning: 'Learning & Analytics',
  dataset: 'Dataset Evaluation',
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parsePath(window.location.pathname))
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [health, setHealth] = useState<Health | null>(null)
  const [ver, setVer] = useState<Verify | null>(null)
  const [version, setVersion] = useState(0)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  const [trace, setTrace] = useState<Trace | null>(null)
  const [draftForm, setDraftForm] = useState<ApplicantForm | null>(null)
  const [busyDecide, setBusyDecide] = useState(false)
  const [busyTrace, setBusyTrace] = useState(false)
  const [err, setErr] = useState('')

  const navigate = useCallback((path: string, replace = false) => {
    if (window.location.pathname !== path) {
      if (replace) window.history.replaceState(null, '', path)
      else window.history.pushState(null, '', path)
    }
    setRoute(parsePath(path))
    setMobileNavOpen(false)
  }, [])

  useEffect(() => {
    const onPop = () => setRoute(parsePath(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null)
      navigate('/login', true)
    })
  }, [navigate])

  const bump = useCallback(() => setVersion((v) => v + 1), [])

  // Bootstrap health and current authenticated session
  useEffect(() => {
    let cancelled = false
    const ctrl = new AbortController()
    Promise.all([
      api.health(ctrl.signal).catch(() => null),
      api.me(ctrl.signal).catch(() => null),
    ]).then(([h, u]) => {
      if (cancelled) return
      setHealth(h)
      setUser(u)
      setAuthReady(true)
    })
    return () => {
      cancelled = true
      ctrl.abort()
    }
  }, [])

  // Keep verification badge fresh while logged in
  useEffect(() => {
    if (!user) return
    const ctrl = new AbortController()
    api.verify(ctrl.signal).then(setVer).catch(() => setVer(null))
    return () => ctrl.abort()
  }, [user, version])

  // Redirect guards once auth state is resolved
  useEffect(() => {
    if (!authReady) return
    if (!user && route.page !== 'login' && route.page !== 'register') {
      navigate('/login', true)
    } else if (user && (route.page === 'login' || route.page === 'register')) {
      navigate('/overview', true)
    }
  }, [authReady, user, route.page, navigate])

  // Load trace when URL is /decisions/:id
  useEffect(() => {
    if (!user || route.page !== 'decide' || !route.decisionId) return
    if (trace?.decision_id === route.decisionId) return
    const ctrl = new AbortController()
    setBusyTrace(true)
    setErr('')
    api.trace(route.decisionId, ctrl.signal)
      .then((t) => setTrace(t))
      .catch((e) => {
        if ((e as Error).name !== 'AbortError') setErr((e as Error).message)
      })
      .finally(() => setBusyTrace(false))
    return () => ctrl.abort()
  }, [user, route, trace?.decision_id])

  const handleAuthSuccess = (u: User) => {
    setUser(u)
    api.health().then(setHealth).catch(() => null)
    navigate('/overview', true)
    bump()
  }

  const handleLogout = async () => {
    try {
      await api.logout()
    } catch {
      /* clear local state anyway */
    }
    setUser(null)
    setTrace(null)
    setVer(null)
    clearStoredSession()
    navigate('/login', true)
  }

  const runDecision = async (f: ApplicantForm) => {
    setBusyDecide(true)
    setErr('')
    try {
      const t = await api.decide(f)
      setTrace(t)
      setDraftForm(f)
      navigate(`/decisions/${encodeURIComponent(t.decision_id)}`)
      bump()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusyDecide(false)
    }
  }

  const openDecision = async (id: string) => {
    setErr('')
    setBusyTrace(true)
    navigate(`/decisions/${encodeURIComponent(id)}`)
    try {
      setTrace(await api.trace(id))
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusyTrace(false)
    }
  }

  if (!authReady) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <div className="logo-mark" aria-hidden="true">TC</div>
          <p className="muted">Connecting to TrustChain AI…</p>
        </div>
      </div>
    )
  }

  if (!user) {
    const mode = route.page === 'register' ? 'register' : 'login'
    return (
      <ErrorBoundary>
        <AuthPage
          mode={mode}
          health={health}
          onSuccess={handleAuthSuccess}
          onSwitchMode={(next) => navigate(next === 'register' ? '/register' : '/login')}
        />
      </ErrorBoundary>
    )
  }

  const navItems: { page: Route['page']; path: string; label: string; adminOnly?: boolean }[] = [
    { page: 'overview', path: '/overview', label: 'Overview' },
    { page: 'decide', path: '/decide', label: 'New Decision' },
    { page: 'ledger', path: '/ledger', label: 'Audit Ledger' },
    { page: 'learning', path: '/learning', label: 'Learning & Analytics' },
    { page: 'dataset', path: '/dataset', label: 'Dataset Evaluation', adminOnly: true },
  ]

  return (
    <ErrorBoundary>
      <div className="shell">
        {mobileNavOpen && <div className="drawer-backdrop" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />}

        <aside className={`side ${mobileNavOpen ? 'open' : ''}`} aria-label="Sidebar Navigation">
          <div className="brand">
            <div className="brand-row">
              <span className="logo-mark" aria-hidden="true">TC</span>
              <div>
                <strong>TrustChain AI</strong>
                <small>Transparent Decisions. Accountable Intelligence.</small>
              </div>
            </div>
          </div>

          <nav className="nav" aria-label="Primary sections">
            {navItems
              .filter((item) => !item.adminOnly || user.role === 'admin')
              .map((item) => (
                <button
                  key={item.page}
                  type="button"
                  aria-current={route.page === item.page ? 'page' : undefined}
                  onClick={() => navigate(item.path)}
                >
                  {item.label}
                  {item.adminOnly && <span className="nav-tag">Admin</span>}
                </button>
              ))}
          </nav>

          <div className="chainbox">
            <div className="chainbox-head">Ledger Integrity</div>
            {ver === null ? (
              <span className="muted-light">Checking backend…</span>
            ) : (
              <>
                <div className={ver.valid ? 'ok' : 'bad'}>
                  {ver.valid ? '● Chain Intact' : `▲ Tampered at #${ver.broken_at}`}
                </div>
                <div className="muted-light">{ver.length} chained block(s)</div>
              </>
            )}
            <button type="button" onClick={bump}>Verify Chain</button>
          </div>
        </aside>

        <div className="workspace">
          <header className="topbar">
            <div className="topbar-left">
              <button
                type="button"
                className="menu-btn"
                aria-label="Toggle navigation menu"
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen((s) => !s)}
              >
                ☰
              </button>
              <span className="topbar-title">{PAGE_TITLES[route.page]}</span>
              <span className={`status-pill ${health?.status === 'ok' ? 'ok' : 'bad'}`}>
                {health?.status === 'ok' ? `Engine Online · ${health.model_version}` : 'Backend Offline'}
              </span>
              {health?.status === 'ok' && (
                <span
                  className={`status-pill ${health.llm_enabled ? 'llm-ready' : 'llm-off'}`}
                  title={
                    health.llm_enabled
                      ? `Groq LLM note extraction configured (${health.llm_model ?? 'openai/gpt-oss-120b'})`
                      : health.llm_feature_enabled === false
                        ? 'LLM extraction disabled via config; deterministic keyword rules active'
                        : 'GROQ_API_KEY not configured; deterministic keyword rules active'
                  }
                >
                  {health.llm_enabled
                    ? `AI Notes: Groq (${health.llm_model ?? 'openai/gpt-oss-120b'})`
                    : 'AI Notes: Deterministic Fallback'}
                </span>
              )}
            </div>

            <div className="topbar-right">
              <div className="user-pill">
                <span className="user-name">{user.display_name}</span>
                <span className={`badge ${user.role === 'admin' ? 'b-chain' : 'b-unk'}`}>{user.role}</span>
              </div>
              <button type="button" className="btn ghost btn-sm" onClick={() => void handleLogout()}>
                Sign Out
              </button>
            </div>
          </header>

          <main className="main">
            {route.page === 'overview' && (
              <Overview
                version={version}
                health={health}
                userRole={user.role}
                onNavigate={(p) => navigate(p)}
                onOpenDecision={(id) => void openDecision(id)}
                onVerifyAudit={bump}
              />
            )}

            {route.page === 'decide' && (() => {
              const isModifiedSinceTrace = (() => {
                if (!trace || !draftForm) return false
                const cur = formToApplicantPayload(draftForm) as Record<string, unknown>
                const orig = trace.applicant
                return Object.keys(cur).some((k) => {
                  const a = cur[k] ?? ''
                  const b = orig[k] ?? ''
                  return String(a) !== String(b)
                })
              })()
              return (
                <>
                  <div className="pagehead">
                    <h1>Loan Decision &amp; Explainable Trace</h1>
                    <p>
                      Submit an application to compute deterministic risk probability, confidence, evidence provenance, conflicts, missing
                      information, policy rules, and a tamper-evident audit block.
                    </p>
                  </div>
                  <div className="split">
                    <DecisionForm
                      busy={busyDecide}
                      hasActiveTrace={Boolean(trace)}
                      isModifiedSinceTrace={isModifiedSinceTrace}
                      initialApplicant={trace?.applicant ?? null}
                      hydrateKey={trace?.decision_id ?? ''}
                      onFormChange={setDraftForm}
                      onSubmit={(f) => void runDecision(f)}
                    />
                    <div className="result-col">
                      {err && <div className="err" role="alert" style={{ marginBottom: 14 }}>{err}</div>}
                      {trace && isModifiedSinceTrace && (
                        <div className="callout warn-callout" role="status" style={{ marginBottom: 14 }}>
                          <b>Application inputs have changed.</b> Analyze the application again to generate an updated decision.
                          (Currently showing saved trace <code>{trace.decision_id}</code> for <b>{String(trace.applicant.applicant_name ?? 'Applicant')}</b>.)
                        </div>
                      )}
                      {busyTrace ? (
                        <div className="card loading">Loading decision trace…</div>
                      ) : trace ? (
                        <DecisionView
                          key={trace.decision_id}
                          trace={trace}
                          onChanged={(t) => {
                            setTrace(t)
                            bump()
                          }}
                        />
                      ) : (
                        <div className="card empty-box">
                          <h3>Ready for Assessment</h3>
                          <p className="muted">
                            Select a sample scenario or enter applicant financials on the left, then click <b>Analyze Application</b> to
                            inspect the full decision lifecycle.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )
            })()}

            {route.page === 'ledger' && (
              <Ledger onOpen={(id) => void openDecision(id)} version={version} onVerified={setVer} />
            )}

            {route.page === 'learning' && (
              <Learning version={version} role={user.role} onNavigate={(p) => navigate(p)} />
            )}

            {route.page === 'dataset' && (
              user.role === 'admin' ? (
                <DatasetEval onChanged={bump} />
              ) : (
                <div className="card">
                  <h2>Admin Access Required</h2>
                  <p className="muted" style={{ marginTop: 8 }}>
                    Dataset import, benchmark evaluation, synthetic simulation, and system reset are restricted to Admin accounts.
                    Your current role is <b>{user.role}</b>.
                  </p>
                  <button type="button" className="btn" style={{ marginTop: 14 }} onClick={() => navigate('/overview')}>
                    Back to Overview
                  </button>
                </div>
              )
            )}
          </main>
        </div>
      </div>
    </ErrorBoundary>
  )
}
