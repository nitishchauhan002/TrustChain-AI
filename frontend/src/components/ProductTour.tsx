interface TourStep {
  title: string
  route: string
  description: string
}

const TOUR_STEPS: TourStep[] = [
  { title: '1. Overview Dashboard', route: '/overview', description: 'Monitor portfolio approval vs. referral rates, model accuracy, live AI extraction health, and recent audit blocks.' },
  { title: '2. New Decision Workspace', route: '/decide', description: 'Open the split-screen underwriting console to submit applications or load sample scenarios safely.' },
  { title: '3. Applicant Information', route: '/decide', description: 'Enter the applicant full name (kept private on-server and never transmitted to Groq).' },
  { title: '4. Loan Details', route: '/decide', description: 'Set requested INR loan amount and repayment tenure in whole months (3–360).' },
  { title: '5. Income & Affordability', route: '/decide', description: 'Compare stated monthly income against bank statement deposits; affordability conservatively uses the lower figure.' },
  { title: '6. Credit & Banking Behaviour', route: '/decide', description: 'Enter credit bureau score (300–900), bounced cheques, and decimal employment duration (e.g., 0.5 years = 6 months).' },
  { title: '7. Analyze Application', route: '/decide', description: 'Click Analyze Application or upload a PDF/image preview to run deterministic risk scoring + Groq note extraction.' },
  { title: '8. Decision Results & Policies', route: '/decide', description: 'Review final verdict, triggers, and Hard vs. Soft YAML policy rules that no LLM can override.' },
  { title: '9. Interactive Evidence Graph', route: '/decide', description: 'Inspect Source → Evidence → Decision provenance links and clickable red dashed conflict edges.' },
  { title: '10. Confidence & Calibration', route: '/decide', description: 'See why Decision Confidence differs from repayment likelihood and when calibration bins have >= 8 samples.' },
  { title: '11. Tamper-Evident Audit Ledger', route: '/ledger', description: 'Verify every SHA-256 chained decision and outcome block sequentially from genesis.' },
  { title: '12. TrustBot AI Assistant', route: '/overview', description: 'Use the bottom-right TrustBot for voice/text Q&A in English, Hindi, or Hinglish, form drafts, What-If runs, and PDF reports.' },
  { title: '13. Customer Support & Help Center', route: '/support', description: 'Search 11 help categories, ask TrustBot support questions, or create and track support tickets.' },
]

export function ProductTour({
  stepIdx,
  showPrompt,
  onStart,
  onDismissPrompt,
  onStepChange,
  onFinish,
}: {
  stepIdx: number | null
  showPrompt: boolean
  onStart: () => void
  onDismissPrompt: () => void
  onStepChange: (nextIdx: number, route: string) => void
  onFinish: () => void
}) {
  if (showPrompt && stepIdx === null) {
    return (
      <div className="tour-banner card" role="region" aria-label="Onboarding tour invitation">
        <div>
          <strong>Welcome to TrustChain AI!</strong>{' '}
          <span className="muted">Would you like a quick 13-step guided tour of the platform?</span>
        </div>
        <div className="action-row">
          <button type="button" className="btn ghost btn-sm" onClick={onDismissPrompt}>Explore Myself</button>
          <button type="button" className="btn btn-sm" onClick={onStart}>Start Guided Tour</button>
        </div>
      </div>
    )
  }

  if (stepIdx === null) return null
  const cur = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0]

  return (
    <div className="tour-floating card" role="dialog" aria-label="Guided Product Tour">
      <div className="card-head-row">
        <span className="badge b-chain">Step {stepIdx + 1} / {TOUR_STEPS.length}</span>
        <button type="button" className="btn ghost btn-sm" onClick={onFinish}>Skip</button>
      </div>
      <h4 style={{ marginTop: 8 }}>{cur.title}</h4>
      <p className="muted" style={{ marginTop: 6, fontSize: 13.5 }}>{cur.description}</p>
      <div className="tour-actions" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="btn ghost btn-sm"
          disabled={stepIdx === 0}
          onClick={() => onStepChange(stepIdx - 1, TOUR_STEPS[stepIdx - 1].route)}
        >
          Previous
        </button>
        {stepIdx < TOUR_STEPS.length - 1 ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onStepChange(stepIdx + 1, TOUR_STEPS[stepIdx + 1].route)}
          >
            Next
          </button>
        ) : (
          <button type="button" className="btn btn-sm" onClick={onFinish}>Finish Tour</button>
        )}
      </div>
    </div>
  )
}
