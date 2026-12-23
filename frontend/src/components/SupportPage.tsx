import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import type { HelpArticle, PublicMeta, SupportTicket, User } from '../types'
import { PublicFooter, PublicNavbar } from './LandingPage'
import { nice } from './ui'

const CATEGORIES = [
  ['', 'All Categories'],
  ['getting_started', 'Getting Started'],
  ['account_auth', 'Account & Authentication'],
  ['loan_application', 'Loan Application'],
  ['decision_explanation', 'Decision Explanation'],
  ['evidence_documents', 'Evidence & Documents'],
  ['trustbot_assistant', 'TrustBot AI Assistant'],
  ['voice_troubleshooting', 'Voice Troubleshooting'],
  ['audit_ledger', 'Audit Ledger'],
  ['analytics', 'Analytics'],
  ['technical_issue', 'Technical Issues'],
  ['privacy_security', 'Privacy & Security'],
]

const SUGGESTED_SUPPORT_QS = [
  'How do I create an account?',
  'How do I submit a loan application?',
  'Why is my application under human review?',
  'How do I use voice commands?',
  'Why is my microphone not working?',
  'How do I download a decision report?',
  'How do I contact support?',
]

export function SupportPage({
  user,
  meta,
  initialMode = 'help',
  onNavigate,
  onAskTrustBot,
  onNotifyChanged,
}: {
  user: User | null
  meta: PublicMeta | null
  initialMode?: 'help' | 'faq'
  onNavigate: (path: string) => void
  onAskTrustBot: (question: string) => void
  onNotifyChanged?: () => void
}) {
  const [tab, setTab] = useState<'help' | 'tickets' | 'admin' | 'contact'>('help')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState(initialMode === 'faq' ? 'getting_started' : '')
  const [articles, setArticles] = useState<HelpArticle[]>([])
  const [expandedArt, setExpandedArt] = useState<string | null>(null)

  // Tickets
  const [tickets, setTickets] = useState<SupportTicket[]>([])
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null)
  const [replyText, setReplyText] = useState('')
  const [tSubj, setTSubj] = useState('')
  const [tCat, setTCat] = useState('technical_issue')
  const [tPri, setTPri] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')
  const [tEmail, setTEmail] = useState('')
  const [tAttach, setTAttach] = useState('')
  const [tDesc, setTDesc] = useState('')

  // Admin filters
  const [aStatus, setAStatus] = useState('')
  const [aCat, setACat] = useState('')
  const [aPri, setAPri] = useState('')
  const [aSearch, setASearch] = useState('')
  const [adminTickets, setAdminTickets] = useState<SupportTicket[]>([])

  // Contact form
  const [cName, setCName] = useState(user?.display_name ?? '')
  const [cEmail, setCEmail] = useState('')
  const [cSubj, setCSubj] = useState('')
  const [cMsg, setCMsg] = useState('')
  const [contactOk, setContactOk] = useState('')

  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    api.helpArticles(q, cat, ctrl.signal)
      .then((r) => setArticles(r.articles))
      .catch(() => null)
    return () => ctrl.abort()
  }, [q, cat])

  const loadMyTickets = useCallback(async () => {
    if (!user) return
    try {
      setTickets(await api.myTickets())
    } catch (e) {
      setErr((e as Error).message)
    }
  }, [user])

  const loadAdminTickets = useCallback(async () => {
    if (!user || user.role !== 'admin') return
    try {
      setAdminTickets(await api.adminTickets({ category: aCat, status: aStatus, priority: aPri, q: aSearch }))
    } catch (e) {
      setErr((e as Error).message)
    }
  }, [user, aCat, aStatus, aPri, aSearch])

  useEffect(() => {
    if (tab === 'tickets' && user) void loadMyTickets()
    if (tab === 'admin' && user?.role === 'admin') void loadAdminTickets()
  }, [tab, user, loadMyTickets, loadAdminTickets])

  const submitTicket = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setMsg('')
    setBusy(true)
    try {
      const created = await api.createTicket({
        subject: tSubj,
        category: tCat,
        description: tDesc,
        priority: tPri,
        contact_email: tEmail,
        attachment_name: tAttach.trim() || null,
      })
      setTSubj('')
      setTDesc('')
      setTAttach('')
      setSelectedTicket(created)
      setMsg(`Support ticket ${created.ticket_id} created.`)
      await loadMyTickets()
      onNotifyChanged?.()
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const openTicketDetail = async (id: string) => {
    setErr('')
    try {
      setSelectedTicket(await api.getTicket(id))
    } catch (e2) {
      setErr((e2 as Error).message)
    }
  }

  const sendReply = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedTicket || !replyText.trim()) return
    setBusy(true)
    setErr('')
    try {
      const updated = await api.addTicketMessage(selectedTicket.ticket_id, replyText)
      setSelectedTicket(updated)
      setReplyText('')
      await loadMyTickets()
      if (user?.role === 'admin') await loadAdminTickets()
      onNotifyChanged?.()
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const changeStatus = async (ticketId: string, nextStatus: string) => {
    setBusy(true)
    setErr('')
    try {
      const updated = await api.updateTicketStatus(ticketId, nextStatus)
      setSelectedTicket(updated)
      await loadMyTickets()
      if (user?.role === 'admin') await loadAdminTickets()
      onNotifyChanged?.()
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const submitContact = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setContactOk('')
    setBusy(true)
    try {
      const r = await api.publicContact({ full_name: cName, email: cEmail, subject: cSubj, message: cMsg })
      setContactOk(`${r.message} Reference ID: ${r.reference_id}`)
      setCSubj('')
      setCMsg('')
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const content = (
    <div className="stack">
      <div className="pagehead-row">
        <div className="pagehead">
          <h1>Customer Support &amp; Help Center</h1>
          <p>Search verified documentation, ask TrustBot in support mode, submit tickets, or contact administrators.</p>
        </div>
      </div>

      <div className="subtabs" role="tablist" aria-label="Support sections">
        <button type="button" role="tab" aria-selected={tab === 'help'} className={`subtab ${tab === 'help' ? 'active' : ''}`} onClick={() => setTab('help')}>
          Help Center &amp; Guides
        </button>
        {user && (
          <button type="button" role="tab" aria-selected={tab === 'tickets'} className={`subtab ${tab === 'tickets' ? 'active' : ''}`} onClick={() => setTab('tickets')}>
            My Support Tickets
          </button>
        )}
        {user?.role === 'admin' && (
          <button type="button" role="tab" aria-selected={tab === 'admin'} className={`subtab ${tab === 'admin' ? 'active' : ''}`} onClick={() => setTab('admin')}>
            Admin Support Queue
          </button>
        )}
        <button type="button" role="tab" aria-selected={tab === 'contact'} className={`subtab ${tab === 'contact' ? 'active' : ''}`} onClick={() => setTab('contact')}>
          Contact Us
        </button>
      </div>

      {err && <div className="err" role="alert">{err}</div>}
      {msg && <div className="callout info" role="status">{msg}</div>}

      {tab === 'help' && (
        <div className="stack">
          <section className="card">
            <div className="toolbar">
              <input
                type="search"
                className="search-input"
                placeholder="Search help articles (e.g. confidence, microphone, pdf, ledger)…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search help center"
              />
              <select className="search-input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filter category">
                {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>

            <div style={{ marginTop: 14 }}>
              <span className="muted" style={{ fontSize: 12.5, fontWeight: 600 }}>Ask TrustBot Support Mode (Public &amp; Authenticated Safe):</span>
              <div className="presets" style={{ marginTop: 6 }}>
                {SUGGESTED_SUPPORT_QS.map((sq) => (
                  <button key={sq} type="button" className="chip" onClick={() => onAskTrustBot(sq)}>
                    {sq}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <div className="help-grid">
            {articles.length === 0 ? (
              <div className="card empty">No help articles match your filter.</div>
            ) : (
              articles.map((a) => (
                <article key={a.id} className="card">
                  <span className="badge b-unk">{a.category_label}</span>
                  <h3 style={{ marginTop: 8 }}>{a.title}</h3>
                  <p className="muted" style={{ marginTop: 6 }}>{a.summary}</p>
                  <button
                    type="button"
                    className="btn ghost btn-sm"
                    style={{ marginTop: 10 }}
                    onClick={() => setExpandedArt((cur) => (cur === a.id ? null : a.id))}
                  >
                    {expandedArt === a.id ? 'Hide Guide' : 'Read Guide'}
                  </button>
                  {expandedArt === a.id && (
                    <div className="callout neutral" style={{ marginTop: 10, whiteSpace: 'pre-line' }}>
                      {a.body}
                    </div>
                  )}
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'tickets' && user && (
        <div className="two">
          <section className="card">
            <h3>Create Support Ticket</h3>
            <form className="stack" style={{ marginTop: 12 }} onSubmit={(e) => void submitTicket(e)}>
              <div className="field">
                <label htmlFor="t-subj">Subject *</label>
                <input id="t-subj" required minLength={3} maxLength={120} value={tSubj} onChange={(e) => setTSubj(e.target.value)} placeholder="Brief summary of the issue" />
              </div>
              <div className="form">
                <div className="field">
                  <label htmlFor="t-cat">Category</label>
                  <select id="t-cat" value={tCat} onChange={(e) => setTCat(e.target.value)}>
                    {CATEGORIES.filter(([k]) => k).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="t-pri">Priority</label>
                  <select id="t-pri" value={tPri} onChange={(e) => setTPri(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div className="form">
                <div className="field">
                  <label htmlFor="t-email">Contact Email <span className="opt">(optional)</span></label>
                  <input id="t-email" type="email" value={tEmail} onChange={(e) => setTEmail(e.target.value)} placeholder="name@example.com" />
                </div>
                <div className="field">
                  <label htmlFor="t-att">Attachment Reference <span className="opt">(optional filename)</span></label>
                  <input id="t-att" value={tAttach} onChange={(e) => setTAttach(e.target.value)} placeholder="e.g. trace-D-abc123.json" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="t-desc">Description *</label>
                <textarea id="t-desc" rows={4} required minLength={10} maxLength={4000} value={tDesc} onChange={(e) => setTDesc(e.target.value)} placeholder="Describe what happened and steps to reproduce…" />
              </div>
              <button type="submit" className="btn" disabled={busy}>{busy ? 'Submitting…' : 'Submit Support Ticket'}</button>
            </form>
          </section>

          <section className="card">
            <h3>My Tickets ({tickets.length})</h3>
            {tickets.length === 0 ? (
              <p className="empty" style={{ marginTop: 10 }}>No support tickets created yet.</p>
            ) : (
              <div className="stack" style={{ marginTop: 10 }}>
                {tickets.map((t) => (
                  <button
                    key={t.ticket_id}
                    type="button"
                    className={`ticket-row ${selectedTicket?.ticket_id === t.ticket_id ? 'active' : ''}`}
                    onClick={() => void openTicketDetail(t.ticket_id)}
                  >
                    <div>
                      <b className="mono">{t.ticket_id}</b> · {t.subject}
                      <div className="muted" style={{ fontSize: 12 }}>{nice(t.category)} · Priority: {nice(t.priority)}</div>
                    </div>
                    <span className={`badge ${t.status === 'resolved' || t.status === 'closed' ? 'b-ok' : 'b-soft'}`}>
                      {nice(t.status)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {selectedTicket && (
              <div className="ticket-detail" style={{ marginTop: 16 }}>
                <div className="card-head-row">
                  <h4>{selectedTicket.ticket_id} — {selectedTicket.subject}</h4>
                  <div className="action-row">
                    {selectedTicket.status !== 'closed' ? (
                      <button type="button" className="btn ghost btn-sm" onClick={() => void changeStatus(selectedTicket.ticket_id, 'closed')}>
                        Close Ticket
                      </button>
                    ) : (
                      <button type="button" className="btn ghost btn-sm" onClick={() => void changeStatus(selectedTicket.ticket_id, 'open')}>
                        Reopen Ticket
                      </button>
                    )}
                  </div>
                </div>
                <div className="stack" style={{ marginTop: 10 }}>
                  {(selectedTicket.messages ?? []).map((m) => (
                    <div key={m.id} className="callout neutral">
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        <b>{m.sender_username}</b> ({m.sender_role}) · {m.created_at}
                        {m.attachment_name && ` · Attachment: ${m.attachment_name}`}
                      </div>
                      <p style={{ marginTop: 4 }}>{m.message}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={(e) => void sendReply(e)} style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                  <input value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Write a follow-up reply…" style={{ flex: 1 }} />
                  <button type="submit" className="btn btn-sm" disabled={busy || !replyText.trim()}>Reply</button>
                </form>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'admin' && user?.role === 'admin' && (
        <section className="card stack">
          <div className="toolbar">
            <input className="search-input" placeholder="Search ticket ID, user, or subject…" value={aSearch} onChange={(e) => setASearch(e.target.value)} />
            <div className="action-row">
              <select className="search-input" value={aStatus} onChange={(e) => setAStatus(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="awaiting_user">Awaiting User</option>
                <option value="resolved">Resolved</option>
                <option value="closed">Closed</option>
              </select>
              <select className="search-input" value={aPri} onChange={(e) => setAPri(e.target.value)}>
                <option value="">All Priorities</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <select className="search-input" value={aCat} onChange={(e) => setACat(e.target.value)}>
                {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
          </div>

          <div className="tablewrap">
            <table>
              <thead>
                <tr><th>ID</th><th>User</th><th>Subject</th><th>Category</th><th>Priority</th><th>Status</th><th>Action</th></tr>
              </thead>
              <tbody>
                {adminTickets.length === 0 ? (
                  <tr><td colSpan={7} className="empty">No matching support tickets or contact messages.</td></tr>
                ) : adminTickets.map((t) => (
                  <tr key={t.ticket_id}>
                    <td className="mono">{t.ticket_id}</td>
                    <td>{t.username ?? `${t.full_name} (Public)`}</td>
                    <td>{t.subject}</td>
                    <td>{nice(t.category)}</td>
                    <td>{nice(t.priority)}</td>
                    <td><span className={`badge ${t.status === 'resolved' || t.status === 'closed' ? 'b-ok' : 'b-soft'}`}>{nice(t.status)}</span></td>
                    <td><button type="button" className="btn ghost btn-sm" onClick={() => void openTicketDetail(t.ticket_id)}>Inspect</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedTicket && (
            <div className="ticket-detail">
              <div className="card-head-row">
                <h4>Manage {selectedTicket.ticket_id} — {selectedTicket.subject}</h4>
                <div className="action-row">
                  <select value={selectedTicket.status} onChange={(e) => void changeStatus(selectedTicket.ticket_id, e.target.value)}>
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="awaiting_user">Awaiting User</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                </div>
              </div>
              <div className="stack" style={{ marginTop: 10 }}>
                {(selectedTicket.messages ?? []).map((m) => (
                  <div key={m.id} className="callout neutral">
                    <div className="muted" style={{ fontSize: 11.5 }}><b>{m.sender_username}</b> ({m.sender_role}) · {m.created_at}</div>
                    <p style={{ marginTop: 4 }}>{m.message}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => void sendReply(e)} style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                <input value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Send administrator response…" style={{ flex: 1 }} />
                <button type="submit" className="btn btn-sm" disabled={busy || !replyText.trim()}>Send Reply</button>
              </form>
            </div>
          )}
        </section>
      )}

      {tab === 'contact' && (
        <section className="card" style={{ maxWidth: 640 }}>
          <h3>Contact TrustChain AI Support</h3>
          <p className="muted" style={{ marginBottom: 12 }}>
            Send a general inquiry or support message directly into the administrator review queue. In-app ticket status notifications apply once signed in (no fabricated email delivery claims).
            {meta?.contact_email && <> Configured contact: <a href={`mailto:${meta.contact_email}`}>{meta.contact_email}</a>.</>}
          </p>
          {contactOk && <div className="callout info" role="status" style={{ marginBottom: 12 }}>{contactOk}</div>}
          <form className="stack" onSubmit={(e) => void submitContact(e)}>
            <div className="field">
              <label htmlFor="c-name">Full Name *</label>
              <input id="c-name" required minLength={2} maxLength={80} value={cName} onChange={(e) => setCName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="c-email">Email Address *</label>
              <input id="c-email" type="email" required value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="you@example.com" />
            </div>
            <div className="field">
              <label htmlFor="c-subj">Subject *</label>
              <input id="c-subj" required minLength={3} maxLength={120} value={cSubj} onChange={(e) => setCSubj(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="c-msg">Message *</label>
              <textarea id="c-msg" rows={4} required minLength={10} maxLength={3000} value={cMsg} onChange={(e) => setCMsg(e.target.value)} />
            </div>
            <button type="submit" className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send Contact Message'}</button>
          </form>
        </section>
      )}
    </div>
  )

  if (!user) {
    return (
      <div className="pub-shell">
        <PublicNavbar user={null} activePath="/support" onNavigate={onNavigate} />
        <main className="pub-main pub-narrow">{content}</main>
        <PublicFooter meta={meta} onNavigate={onNavigate} />
      </div>
    )
  }

  return content
}
