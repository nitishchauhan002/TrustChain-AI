import type { PublicMeta, User } from '../types'
import { PublicFooter, PublicNavbar } from './LandingPage'

export function AboutPage({
  user,
  meta,
  standalone = true,
  onNavigate,
}: {
  user: User | null
  meta: PublicMeta | null
  standalone?: boolean
  onNavigate: (path: string) => void
}) {
  const inner = (
    <div className="stack">
        <div className="pagehead">
          <span className="pill-tag">About TrustChain AI</span>
          <h1 style={{ marginTop: 8 }}>Explainable, Self-Auditing AI Decision Intelligence</h1>
          <p className="muted">
            TrustChain AI is an explainable and self-auditing AI decision platform designed to improve transparency,
            accountability, and usability in financial decision workflows.
          </p>
        </div>

        <div className="two" style={{ marginTop: 18 }}>
          <section className="card">
            <h3>Our Mission</h3>
            <p style={{ marginTop: 8 }}>
              “To make AI-driven decisions transparent, understandable, auditable, and accountable.”
            </p>
          </section>
          <section className="card">
            <h3>Our Vision</h3>
            <p style={{ marginTop: 8 }}>
              “To build intelligent decision-support systems that combine AI capabilities with human oversight,
              responsible automation, and continuous improvement.”
            </p>
          </section>
        </div>

        <div className="two" style={{ marginTop: 18 }}>
          <section className="card">
            <h3>The Problem We Address</h3>
            <ul className="compact-list" style={{ marginTop: 8 }}>
              <li>Black-box predictions with bare labels and no verifiable rationale.</li>
              <li>Limited decision transparency across documentary vs. unverified sources.</li>
              <li>Hidden conflicting evidence between income claims, bank deposits, and behaviour.</li>
              <li>Uncertain predictions without honest calibration boundaries.</li>
              <li>Difficult post-hoc auditing without immutable trails.</li>
              <li>Lack of continuous learning or source-level error attribution.</li>
              <li>Complex interfaces that exclude non-technical stakeholders.</li>
            </ul>
          </section>
          <section className="card">
            <h3>How TrustChain AI Solves It</h3>
            <ul className="compact-list" style={{ marginTop: 8 }}>
              <li>Deterministic YAML policy enforcement that LLMs cannot override.</li>
              <li>Observed vs. inferred evidence provenance with trust weighting.</li>
              <li>Separated confidence estimation and bin-wise calibration tracking.</li>
              <li>Step-by-step explainable decision traces and interactive graphs.</li>
              <li>Human review referrals when confidence or critical evidence is insufficient.</li>
              <li>Tamper-evident SHA-256 hash-chained audit ledger verification.</li>
              <li>Outcome-based learning plus English, Hindi &amp; Hinglish voice assistance.</li>
            </ul>
          </section>
        </div>

        <section className="card" style={{ marginTop: 18 }}>
          <h3>Technology Stack</h3>
          <div className="pub-tech-pills" style={{ marginTop: 10 }}>
            {['React', 'TypeScript', 'Vite', 'Python', 'FastAPI', 'SQLite', 'Groq AI', 'Vercel', 'Railway'].map((t) => (
              <span key={t} className="badge b-chain">{t}</span>
            ))}
          </div>
        </section>

        <section className="card" style={{ marginTop: 18 }}>
          <h3>Responsible AI Principles</h3>
          <div className="pub-principles-grid" style={{ marginTop: 10 }}>
            {[
              ['Transparency', 'Every score factor, conflict penalty, and calibration count is inspectable.'],
              ['Human Oversight', 'Low confidence or critical missingness automatically defers to humans.'],
              ['Accountability', 'Decisions and outcomes link cryptographically in a verifiable ledger.'],
              ['Privacy', 'Personal identifiers stay minimized; notes are sanitized before LLM extraction.'],
              ['Evidence-Based Decisions', 'Self-declared figures never equal verified bureau or bank inputs silently.'],
              ['Responsible Automation', 'Strict hard rules never permit silent LLM overrides or fake approvals.'],
              ['Continuous Improvement', 'Feedback attributes prediction errors to misleading evidence sources.'],
            ].map(([t, d]) => (
              <div key={t} className="mpill">
                <b>{t}</b>
                <small>{d}</small>
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>
            Note: TrustChain AI is an educational/hackathon prototype and does not claim formal regulatory certification or third-party security accreditation.
          </p>
        </section>

        <section className="card" style={{ marginTop: 18 }}>
          <h3>Product Evolution</h3>
          <div className="pub-journey" style={{ marginTop: 10 }}>
            <div className="mpill"><span>TrustChain AI 1.0</span><b>Self-Auditing AI Decision Engine</b><small>Deterministic scoring, evidence graph, policies, SHA-256 ledger, online learning.</small></div>
            <div className="mpill"><span>TrustChain AI 2.0</span><b>Context-Aware Voice &amp; Text AI Assistant</b><small>TrustBot multilingual chat, Web Speech voice I/O, tool grounding &amp; safeguards.</small></div>
            <div className="mpill"><span>TrustChain AI 3.0</span><b>Agentic AI Decision Intelligence Platform</b><small>Streaming, voice conversation mode, document extraction, PDF reports, support &amp; telemetry.</small></div>
          </div>
        </section>

        {meta && meta.team.length > 0 && (
          <section className="card" style={{ marginTop: 18 }}>
            <h3>Team &amp; Contributors</h3>
            <div className="pub-feature-grid" style={{ marginTop: 10 }}>
              {meta.team.map((m) => (
                <div key={m.name} className="mpill">
                  {m.avatar_url && <img src={m.avatar_url} alt={m.name} className="team-avatar" />}
                  <b>{m.name}</b>
                  {m.role && <small>{m.role}</small>}
                  {m.bio && <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{m.bio}</p>}
                  <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
                    {m.github && <a href={m.github} target="_blank" rel="noreferrer">GitHub</a>}
                    {m.linkedin && <a href={m.linkedin} target="_blank" rel="noreferrer">LinkedIn</a>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
    </div>
  )
  if (!standalone) return inner
  return (
    <div className="pub-shell">
      <PublicNavbar user={user} activePath="/about" onNavigate={onNavigate} />
      <main className="pub-main pub-narrow">{inner}</main>
      <PublicFooter meta={meta} onNavigate={onNavigate} />
    </div>
  )
}

export function LegalPage({
  kind,
  user,
  meta,
  onNavigate,
}: {
  kind: 'privacy' | 'terms'
  user: User | null
  meta: PublicMeta | null
  onNavigate: (path: string) => void
}) {
  return (
    <div className="pub-shell">
      <PublicNavbar user={user} activePath={kind === 'privacy' ? '/privacy' : '/terms'} onNavigate={onNavigate} />
      <main className="pub-main pub-narrow">
        <div className="callout warn-callout" style={{ marginBottom: 16 }}>
          <b>Draft Document Notice:</b> This is a project-specific draft prepared for demonstration and requires qualified legal review before any real commercial deployment.
        </div>

        {kind === 'privacy' ? (
          <article className="card stack">
            <h1>Privacy Policy (Draft)</h1>
            <p className="muted">Describes how TrustChain AI processes application, conversation, document, and support data.</p>
            <h3>1. Information Collected</h3>
            <p>Account credentials (hashed via scrypt), loan assessment inputs supplied by analysts, optional underwriter notes, TrustBot conversation turns (when history saving is enabled), and support tickets submitted voluntarily.</p>
            <h3>2. Groq AI Involvement &amp; Data Minimization</h3>
            <p>Only sanitized underwriter notes (up to 2,000 characters) and scrubbed decision telemetry are sent when Groq is enabled. Applicant names (<code>applicant_name</code>) and full raw financial dossiers are stripped prior to inference.</p>
            <h3>3. Voice &amp; Document Processing</h3>
            <p>Voice input/output runs via browser-native Web Speech APIs; no raw voice audio is recorded or stored by TrustChain servers. Uploaded PDF/image files are parsed inside temporary storage that is deleted immediately upon completion.</p>
            <h3>4. Retention, Access &amp; Deletion Controls</h3>
            <p>Conversations and support tickets are isolated by authenticated username. Users may delete single conversations or clear all history, disable conversation storage in Settings, and export decision records.</p>
            {meta?.contact_email && (
              <>
                <h3>5. Privacy Contact</h3>
                <p>Configured contact: <a href={`mailto:${meta.contact_email}`}>{meta.contact_email}</a></p>
              </>
            )}
          </article>
        ) : (
          <article className="card stack">
            <h1>Terms of Use (Draft)</h1>
            <p className="muted">Prototype terms governing educational and analytical usage of TrustChain AI.</p>
            <h3>1. Prototype &amp; Decision-Support Scope</h3>
            <p>TrustChain AI is an academic and hackathon prototype—not an accredited bank, NBFC, or regulated credit bureau. It does not guarantee loan approval or extend credit.</p>
            <h3>2. Automated Predictions &amp; Human Review</h3>
            <p>Probability estimates and confidence heuristics support analyst workflows and explicitly defer uncertain or conflicting cases for human review. No regulatory certification (such as RBI, DPDP Act, GDPR, SOC 2, or ISO 27001) is claimed.</p>
            <h3>3. Acceptable Use &amp; Security</h3>
            <p>Users must not attempt prompt injection, unauthorized decision enumeration, automated abuse, or bypassing role-based access controls.</p>
          </article>
        )}
      </main>
      <PublicFooter meta={meta} onNavigate={onNavigate} />
    </div>
  )
}
