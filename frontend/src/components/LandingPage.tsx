import { useState } from 'react'
import type { PublicMeta, User } from '../types'

export function PublicNavbar({
  user,
  activePath,
  onNavigate,
}: {
  user: User | null
  activePath: string
  onNavigate: (path: string) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const go = (path: string) => {
    setMenuOpen(false)
    if (path.startsWith('/#')) {
      const id = path.slice(2)
      if (activePath !== '/') {
        onNavigate('/')
        setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 80)
      } else {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
      }
      return
    }
    onNavigate(path)
  }

  return (
    <header className="pub-nav-wrap">
      <div className="pub-nav">
        <button type="button" className="pub-brand" onClick={() => go('/')}>
          <span className="logo-mark" aria-hidden="true">TC</span>
          <span>
            <strong>TrustChain AI</strong>
            <small>v3.0 · Accountable Decision Intelligence</small>
          </span>
        </button>

        <nav className={`pub-links ${menuOpen ? 'open' : ''}`} aria-label="Public navigation">
          <button type="button" onClick={() => go('/')}>Home</button>
          <button type="button" onClick={() => go('/#features')}>Features</button>
          <button type="button" onClick={() => go('/#how-it-works')}>How It Works</button>
          <button type="button" aria-current={activePath === '/about' ? 'page' : undefined} onClick={() => go('/about')}>About Us</button>
          <button type="button" aria-current={activePath === '/support' ? 'page' : undefined} onClick={() => go('/support')}>Customer Support</button>
          <div className="pub-cta-mobile">
            {user ? (
              <button type="button" className="btn btn-sm" onClick={() => go('/overview')}>Open Dashboard</button>
            ) : (
              <>
                <button type="button" className="btn ghost btn-sm" onClick={() => go('/login')}>Login</button>
                <button type="button" className="btn btn-sm" onClick={() => go('/register')}>Get Started</button>
              </>
            )}
          </div>
        </nav>

        <div className="pub-cta">
          {user ? (
            <button type="button" className="btn btn-sm" onClick={() => go('/overview')}>Open Dashboard</button>
          ) : (
            <>
              <button type="button" className="btn ghost btn-sm" onClick={() => go('/login')}>Login</button>
              <button type="button" className="btn btn-sm" onClick={() => go('/register')}>Get Started</button>
            </>
          )}
          <button
            type="button"
            className="menu-btn pub-hamburger"
            aria-label="Toggle public menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            ☰
          </button>
        </div>
      </div>
    </header>
  )
}

export function PublicFooter({
  meta,
  onNavigate,
}: {
  meta: PublicMeta | null
  onNavigate: (path: string) => void
}) {
  return (
    <footer className="pub-footer">
      <div className="pub-footer-inner">
        <div>
          <div className="pub-footer-brand">
            <span className="logo-mark" aria-hidden="true">TC</span>
            <strong>TrustChain AI 3.0</strong>
          </div>
          <p className="muted" style={{ marginTop: 8, maxWidth: 360 }}>
            {meta?.tagline ?? 'Conversational Intelligence. Transparent Decisions. Accountable AI.'}
          </p>
          <p className="muted" style={{ fontSize: 12, marginTop: 8, maxWidth: 420 }}>
            {meta?.disclaimer ??
              'Educational and hackathon decision-support prototype. Not a regulatory-certified or accredited credit underwriting platform.'}
          </p>
        </div>

        <div className="pub-footer-cols">
          <div>
            <h4>Product</h4>
            <button type="button" onClick={() => onNavigate('/#features')}>Features</button>
            <button type="button" onClick={() => onNavigate('/#how-it-works')}>How It Works</button>
            <button type="button" onClick={() => onNavigate('/about')}>About Us</button>
          </div>
          <div>
            <h4>Resources</h4>
            <button type="button" onClick={() => onNavigate('/support')}>Customer Support</button>
            <button type="button" onClick={() => onNavigate('/help')}>Help Center</button>
            <button type="button" onClick={() => onNavigate('/faq')}>FAQ</button>
          </div>
          <div>
            <h4>Legal &amp; Code</h4>
            <button type="button" onClick={() => onNavigate('/privacy')}>Privacy Policy</button>
            <button type="button" onClick={() => onNavigate('/terms')}>Terms of Use</button>
            <a href={meta?.github_url ?? 'https://github.com/nitishchauhan002/TrustChain-AI'} target="_blank" rel="noreferrer">
              GitHub Repository
            </a>
            {meta?.contact_email && <a href={`mailto:${meta.contact_email}`}>{meta.contact_email}</a>}
          </div>
        </div>
      </div>
    </footer>
  )
}

interface SampleScenario {
  key: string
  label: string
  verdict: string
  badgeClass: string
  repayPct: string
  confidencePct: string
  trigger: string
  conflicts: string[]
  summary: string
  graphSummary: string
}

const SYNTHETIC_SAMPLES: SampleScenario[] = [
  {
    key: 'approve',
    label: 'Approved Application',
    verdict: 'APPROVED',
    badgeClass: 'b-ok',
    repayPct: '91.7%',
    confidencePct: '84.3%',
    trigger: 'SCORE_HIGH (Model Forecast >= 62% & Confidence >= 55%)',
    conflicts: [],
    summary: 'Strong credit bureau signal (780, trust 0.95), salary slip income (₹85,000, trust 0.85), 5.0 years employment, zero bounced cheques.',
    graphSummary: 'Credit Bureau (+0.85) + Employment (+0.48) + Bank Income (+0.43) → Supports APPROVE (0 contradictions).',
  },
  {
    key: 'reject',
    label: 'Rejected Application',
    verdict: 'REJECTED',
    badgeClass: 'b-hard',
    repayPct: '34.2%',
    confidencePct: '85.0% (Policy Floor)',
    trigger: 'HARD_POLICY (P-CREDIT-MIN: score 540 < 600)',
    conflicts: [],
    summary: 'Hard lending policy P-CREDIT-MIN requires credit_score >= 600. Even positive notes cannot override deterministic hard rules.',
    graphSummary: 'Policy Node P-CREDIT-MIN (Violated) → Overrides score path → REJECT + Audit Block appended.',
  },
  {
    key: 'conflict',
    label: 'Conflicting Evidence',
    verdict: 'HUMAN REVIEW REQUIRED',
    badgeClass: 'b-soft',
    repayPct: '64.9%',
    confidencePct: '40.7%',
    trigger: 'LOW_CONFIDENCE (< 55% automation threshold due to -19.0 pp conflicts)',
    conflicts: ['C-INCOME: Stated ₹1,20,000 vs Bank ₹55,000', 'C-SCORE-BEHAVIOUR: Score 780 with 2 bounced cheques', 'C-TENURE-INCOME: 0.5 yrs tenure with ₹1,20,000 income'],
    summary: 'Synthetic sample illustrates why TrustChain separates 64.9% repayment probability from 40.7% confidence so conflicts never pass silently.',
    graphSummary: 'Red dashed conflict edges link Stated Income ↔ Bank Income and Credit Score ↔ Bounced Cheques.',
  },
  {
    key: 'review',
    label: 'Missing Critical Info',
    verdict: 'HUMAN REVIEW REQUIRED',
    badgeClass: 'b-soft',
    repayPct: '56.4%',
    confidencePct: '24.8%',
    trigger: 'CRITICAL_MISSING (credit_score & bank deposits unavailable)',
    conflicts: [],
    summary: 'Critical evidence fields were omitted rather than coerced to zero, imposing a -25.0 pp penalty and requiring manual underwriting.',
    graphSummary: 'Missing-info guard node links absent credit_score (-25 pp) directly to Human Review referral.',
  },
]

const FEATURES = [
  { title: 'Explainable AI Decisions', desc: 'Deterministic log-odds decomposition, driver attribution, and step-by-step reasoning traces.' },
  { title: 'Evidence Intelligence', desc: 'Tracks observed inputs vs. Groq-inferred note signals with strict source reliability weighting.' },
  { title: 'Voice & Text AI Assistant', desc: 'TrustBot supports English, Hindi, and Hinglish across text, mic dictation, voice playback, and continuous voice turns.' },
  { title: 'Confidence Estimation', desc: 'Strictly separates repayment likelihood from decision confidence and honest calibration sample thresholds.' },
  { title: 'Conflict Detection', desc: 'Flags stated vs. bank income mismatches, bureau vs. cheque bounces, and tenure-income discrepancies.' },
  { title: 'Policy-Based Decisioning', desc: 'Versioned YAML hard and soft rules guarantee deterministic policy enforcement that LLMs cannot override.' },
  { title: 'Tamper-Evident Audit Trails', desc: 'Every decision and real outcome appends a SHA-256 hash-chained block verifiable from genesis.' },
  { title: 'Continuous Learning', desc: 'Post-outcome feedback attributes errors by source and updates weights safely with decay regularization.' },
  { title: 'What-If Analysis', desc: 'Test hypothetical credit score, loan amount, or EMI changes in strict dry runs without mutating history.' },
  { title: 'Document Intelligence', desc: 'Secure PDF/image extraction with page citations, confirmation previews, and unverified status labeling.' },
  { title: 'Decision Reports', desc: 'Download deterministic PDF Decision Intelligence Reports, print views, and full machine-readable JSON traces.' },
]

const WORKFLOW_STEPS = [
  ['1. Application Input', 'Enter applicant financials manually, via TrustBot copilot, or upload a document preview.'],
  ['2. Evidence Collection', 'Structures inputs and tags each field as observed structured data or AI-inferred notes.'],
  ['3. Source Reliability', 'Discounts signals toward neutral proportionally to configured or learned source trust.'],
  ['4. Conflict Detection', 'Checks cross-source contradictions and missing structured fields independently of notes.'],
  ['5. Policy Evaluation', 'Evaluates deterministic hard and soft rules from policies.yaml without LLM override risk.'],
  ['6. Decision & Confidence', 'Computes repayment probability separately from calibrated automation confidence.'],
  ['7. Audit Trail', 'Seals the immutable decision snapshot into a SHA-256 hash-chained SQLite block.'],
  ['8. Outcome Feedback', 'Records real repayment outcomes once known with per-source error attribution.'],
  ['9. Continuous Learning', 'Refines feature weights and source trust online without touching historical snapshots.'],
]

const FAQS = [
  ['What is TrustChain AI?', 'TrustChain AI is a Self-Auditing Decision Intelligence platform prototype combining deterministic credit scoring, source provenance, conflict detection, calibrated confidence, SHA-256 audit chains, and TrustBot AI assistance.'],
  ['How does the decision engine work?', 'It computes monthly EMI at an assumed 12% p.a. rate, applies source-reliability weighting to feature components, checks deterministic YAML hard/soft policies, detects cross-source conflicts, and evaluates confidence before reaching APPROVE, REJECT, or REFER_TO_HUMAN.'],
  ['What is decision confidence?', 'Decision confidence measures how certain the system is in automating a verdict after factoring prediction certainty, average scored source trust, documentary conflicts, and missing fields. At least 55% is required for automation.'],
  ['Can TrustBot approve a loan?', 'No. TrustBot is strictly read-only and guidance-focused. It cannot approve/reject loans, override lending policies, edit audit records, or auto-submit applications.'],
  ['How is applicant information protected?', 'Authentication uses scrypt + HMAC tokens + CSRF protection. Applicant names and sensitive full records are stripped before calling external Groq inference, and uploaded files are cleaned up immediately after extraction.'],
  ['What happens when evidence conflicts?', 'Conflicting rules (C-INCOME, C-SCORE-BEHAVIOUR, C-TENURE-INCOME) subtract up to 30 percentage points from decision confidence, classify Evidence Quality as Low under severe clashes, and route to Human Review with verification steps.'],
  ['Does the system guarantee loan approval?', 'No. Hypothetical What-If simulations and TrustBot previews never guarantee approval and never alter historical records.'],
  ['Which languages does TrustBot support?', 'TrustBot supports English, Hindi (Devanagari), and Hinglish—both via text and browser-native voice controls where supported by your browser.'],
]

export function LandingPage({
  user,
  meta,
  onNavigate,
}: {
  user: User | null
  meta: PublicMeta | null
  onNavigate: (path: string) => void
}) {
  const [sampleKey, setSampleKey] = useState<string>('conflict')
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const activeSample = SYNTHETIC_SAMPLES.find((s) => s.key === sampleKey) ?? SYNTHETIC_SAMPLES[0]

  return (
    <div className="pub-shell">
      <PublicNavbar user={user} activePath="/" onNavigate={onNavigate} />

      <main className="pub-main">
        {/* Hero Section */}
        <section className="pub-hero">
          <div className="pub-hero-copy">
            <span className="pill-tag">TrustChain AI 3.0 · SNH-AI-05</span>
            <h1>AI Decisions You Can Understand, Trust, and Audit.</h1>
            <p className="pub-lead">
              TrustChain AI combines intelligent evidence analysis, transparent decision-making, voice-enabled assistance, and
              continuous learning to make financial decisions more explainable and accountable.
            </p>
            <div className="pub-hero-actions">
              <button type="button" className="btn" onClick={() => onNavigate(user ? '/overview' : '/register')}>
                {user ? 'Open Dashboard' : 'Get Started'}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => document.getElementById('features')?.scrollIntoView({ behavior: 'smooth' })}
              >
                Explore Features
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
              Conversational Intelligence. Transparent Decisions. Accountable AI. (Prototype system — not a regulatory-certified lender.)
            </p>
          </div>

          <div className="pub-hero-visual card">
            <div className="pub-flow-title">Live Decision Lifecycle Architecture</div>
            <div className="pub-flow-nodes">
              <div className="pf-node"><b>Evidence Sources</b><span>Bureau · Bank · Docs · Notes</span></div>
              <div className="pf-arrow">↓</div>
              <div className="pf-grid">
                <div className="pf-node accent"><b>Reliability &amp; Conflicts</b><span>Weights trust · Flags clashes</span></div>
                <div className="pf-node accent"><b>Deterministic Policies</b><span>Hard &amp; Soft YAML rules</span></div>
              </div>
              <div className="pf-arrow">↓</div>
              <div className="pf-node ok"><b>Verdict + Confidence + SHA-256 Block</b><span>Explained by TrustBot · Learned from Outcomes</span></div>
            </div>
          </div>
        </section>

        {/* Product Features */}
        <section id="features" className="pub-section">
          <div className="pub-sec-head">
            <h2>Platform Capabilities</h2>
            <p className="muted">Built end-to-end for transparent credit risk assessment, voice-first guidance, and verifiable audits.</p>
          </div>
          <div className="pub-feature-grid">
            {FEATURES.map((f) => (
              <article key={f.title} className="card pub-feat-card">
                <h3>{f.title}</h3>
                <p className="muted">{f.desc}</p>
              </article>
            ))}
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="pub-section pub-band">
          <div className="pub-sec-head">
            <h2>How It Works</h2>
            <p className="muted">Nine traceable stages from application input to outcome-driven learning.</p>
          </div>
          <div className="pub-steps-grid">
            {WORKFLOW_STEPS.map(([title, desc]) => (
              <div key={title} className="card pub-step-card">
                <b>{title}</b>
                <p className="muted">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Interactive Synthetic Product Preview */}
        <section className="pub-section">
          <div className="pub-sec-head">
            <h2>Interactive Decision Preview (Synthetic Data Only)</h2>
            <p className="muted">Explore how TrustChain AI evaluates different scenarios — no real applicant data or ledger mutations.</p>
          </div>
          <div className="card pub-preview-card">
            <div className="presets" role="tablist" aria-label="Synthetic demonstration scenarios">
              {SYNTHETIC_SAMPLES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="tab"
                  aria-selected={sampleKey === s.key}
                  className={`chip ${sampleKey === s.key ? 'active' : ''}`}
                  onClick={() => setSampleKey(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="pub-preview-body">
              <div className="pub-preview-metrics">
                <div>
                  <span className="badge b-unk" style={{ marginBottom: 6 }}>Synthetic Preview Only</span>
                  <div style={{ marginTop: 4 }}>
                    <span className={`badge ${activeSample.badgeClass}`}>{activeSample.verdict}</span>
                  </div>
                  <p style={{ marginTop: 10 }}><b>Trigger:</b> {activeSample.trigger}</p>
                  <p className="muted" style={{ marginTop: 6 }}>{activeSample.summary}</p>
                </div>
                <div className="pub-stat-pair">
                  <div className="mpill">
                    <span>Repayment Forecast</span>
                    <b>{activeSample.repayPct}</b>
                  </div>
                  <div className="mpill">
                    <span>Decision Confidence</span>
                    <b>{activeSample.confidencePct}</b>
                  </div>
                </div>
              </div>

              <div className="pub-preview-graph">
                <div className="callout info">
                  <b>Evidence Graph Topology:</b> {activeSample.graphSummary}
                </div>
                {activeSample.conflicts.length > 0 && (
                  <div className="callout warn-callout" style={{ marginTop: 10 }}>
                    <b>Detected Conflicts ({activeSample.conflicts.length}):</b>
                    <ul className="compact-list" style={{ marginTop: 4 }}>
                      {activeSample.conflicts.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="pub-section pub-band">
          <div className="pub-sec-head">
            <h2>Frequently Asked Questions</h2>
          </div>
          <div className="pub-faq-list">
            {FAQS.map(([q, a], idx) => (
              <div key={q} className="card pub-faq-item">
                <button
                  type="button"
                  className="pub-faq-q"
                  aria-expanded={openFaq === idx}
                  onClick={() => setOpenFaq((cur) => (cur === idx ? null : idx))}
                >
                  <span>{q}</span>
                  <span>{openFaq === idx ? '−' : '+'}</span>
                </button>
                {openFaq === idx && <p className="muted pub-faq-a">{a}</p>}
              </div>
            ))}
          </div>
        </section>
      </main>

      <PublicFooter meta={meta} onNavigate={onNavigate} />
    </div>
  )
}
