import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { api } from '../api'
import type {
  AgentAction,
  AgentActivity,
  AgentConversation,
  AgentLanguage,
  AgentStatus,
  AgentWhatIfComparison,
  ApplicantForm,
  Trace,
  User,
  UserPreferences,
} from '../types'
import {
  cleanTextForSpeech,
  createSpeechRecognizer,
  explainSpeechError,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  pickPreferredVoice,
  type SpeechRecognitionLike,
} from '../utils/voice'
import { MarkdownText } from './MarkdownText'
import { nice, pct } from './ui'

interface ChatMessage {
  id: string
  serverMessageId?: number | null
  requestId?: string
  role: 'user' | 'assistant'
  content: string
  language: 'en' | 'hi' | 'hinglish'
  actions?: AgentAction[]
  sources?: string[]
  suggestedQuestions?: string[]
  mode?: string
  fallbackUsed?: boolean
  hasFinancialData?: boolean
  activity?: AgentActivity
  feedback?: 'up' | 'down' | null
  streaming?: boolean
  error?: boolean
  retryPrompt?: string
  whatIfResult?: AgentWhatIfComparison | null
}

export interface TrustBotProps {
  user: User | null
  page: string
  trace: Trace | null
  prefs?: UserPreferences
  docked?: boolean
  externalPrompt?: { seq: number; text: string } | null
  onToggleDock?: () => void
  onNavigate: (path: string, tab?: string) => void
  onApplyFormDraft: (draft: Partial<ApplicantForm>) => void
  onApplyWhatIf?: (decisionId: string, changes: Record<string, unknown>) => void
}

const PAGE_LABELS: Record<string, string> = {
  landing: 'Home',
  about: 'About Us',
  support: 'Customer Support',
  help: 'Help Center',
  faq: 'FAQ',
  privacy: 'Privacy Policy',
  terms: 'Terms of Use',
  login: 'Sign In',
  register: 'Register',
  overview: 'Overview',
  decide: 'New Decision',
  ledger: 'Audit Ledger',
  learning: 'Learning & Analytics',
  dataset: 'Dataset Evaluation',
  settings: 'Profile & Settings',
}

const WELCOME_TEXT =
  "Hello! I'm **TrustBot**, your context-aware TrustChain AI 3.0 assistant. Ask about the active decision, conflicts, confidence scores, dictate loan details by voice, run dry-run What-Ifs, or download a PDF report—in **English**, **Hindi**, or **Hinglish**."

const PUBLIC_WELCOME =
  "Hello! I'm **TrustBot (Public Help Mode)**. Sign in to inspect specific loan decisions—or ask me general questions about how TrustChain AI 3.0 works."

export function TrustBot({
  user,
  page,
  trace,
  prefs,
  docked = false,
  externalPrompt = null,
  onToggleDock,
  onNavigate,
  onApplyFormDraft,
  onApplyWhatIf,
}: TrustBotProps) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [showConvs, setShowConvs] = useState(false)
  const [showVoiceSettings, setShowVoiceSettings] = useState(false)
  const [concise, setConcise] = useState(true)
  const [language, setLanguage] = useState<AgentLanguage>(prefs?.language ?? 'auto')
  const [sttLocale, setSttLocale] = useState<'en-IN' | 'hi-IN'>('en-IN')
  const [autoSpeak, setAutoSpeak] = useState<boolean>(prefs?.auto_speak ?? false)
  const [speechRate, setSpeechRate] = useState<number>(prefs?.voice_rate ?? 1.0)
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(prefs?.voice_name ?? '')
  const [status, setStatus] = useState<AgentStatus | null>(null)

  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversations, setConversations] = useState<AgentConversation[]>([])
  const [convSearch, setConvSearch] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [streamStage, setStreamStage] = useState('')

  // Voice conversation state
  const sttSupported = isSpeechRecognitionSupported()
  const ttsSupported = isSpeechSynthesisSupported()
  const [voiceConvMode, setVoiceConvMode] = useState(false)
  const [micMuted, setMicMuted] = useState(false)
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const recRef = useRef<SpeechRecognitionLike | null>(null)
  const isSpeakingRef = useRef(false)
  const voiceLoopRef = useRef(false)
  const micMutedRef = useRef(false)

  // TTS state
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null)
  const [speechPaused, setSpeechPaused] = useState(false)
  const [ttsNote, setTtsNote] = useState('')
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])

  // Interactive Draft Preview & Confirmation state
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [editingDraftKey, setEditingDraftKey] = useState<string | null>(null)
  const [editableDraft, setEditableDraft] = useState<Record<string, string>>({})
  const [appliedActionIds, setAppliedActionIds] = useState<Record<string, boolean>>({})
  const [cancelledDraftKeys, setCancelledDraftKeys] = useState<Record<string, boolean>>({})

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const streamAbortRef = useRef<AbortController | null>(null)
  const prevUsernameRef = useRef<string | null>(null)
  const lastExtPromptRef = useRef<number>(0)

  useEffect(() => {
    voiceLoopRef.current = voiceConvMode
  }, [voiceConvMode])

  useEffect(() => {
    micMutedRef.current = micMuted
  }, [micMuted])

  useEffect(() => {
    if (!prefs) return
    setLanguage(prefs.language)
    setAutoSpeak(prefs.auto_speak)
    setSpeechRate(prefs.voice_rate || 1.0)
    if (prefs.voice_name) setSelectedVoiceName(prefs.voice_name)
  }, [prefs])

  // Reset conversation state cleanly on login / logout / user switch
  useEffect(() => {
    const uname = user?.username ?? null
    if (prevUsernameRef.current !== uname) {
      prevUsernameRef.current = uname
      streamAbortRef.current?.abort()
      setMessages([])
      setConversations([])
      setConversationId(null)
      setVoiceError('')
      setTtsNote('')
      setAppliedActionIds({})
      setVoiceConvMode(false)
      if (ttsSupported) window.speechSynthesis.cancel()
      isSpeakingRef.current = false
      setSpeakingMsgId(null)
      setSpeechPaused(false)
    }
  }, [user?.username, ttsSupported])

  const loadConversations = useCallback(async (q = '') => {
    if (!user) return
    try {
      setConversations(await api.agentConversations(q))
    } catch {
      /* ignore */
    }
  }, [user])

  // Load agent status & latest conversation once authenticated and opened
  useEffect(() => {
    if (!user || (!open && !docked)) return
    const ctrl = new AbortController()
    api.agentStatus(ctrl.signal).then(setStatus).catch(() => null)
    void loadConversations(convSearch)
    if (messages.length === 0) {
      api.agentHistory(conversationId, ctrl.signal)
        .then((hist) => {
          if (hist.conversation_id) setConversationId(hist.conversation_id)
          if (hist.messages.length > 0) {
            setMessages(
              hist.messages.map((m) => ({
                id: `hist-${m.id}`,
                serverMessageId: m.id,
                role: m.role,
                content: m.content,
                language: (m.language === 'hi' || m.language === 'hinglish' ? m.language : 'en') as 'en' | 'hi' | 'hinglish',
                mode: typeof m.meta?.mode === 'string' ? m.meta.mode : undefined,
                sources: Array.isArray(m.meta?.sources) ? (m.meta.sources as string[]) : undefined,
                activity: (m.meta?.activity as AgentActivity | undefined) ?? undefined,
              })),
            )
          }
        })
        .catch(() => null)
    }
    return () => ctrl.abort()
  }, [user, open, docked, conversationId, messages.length, convSearch, loadConversations])

  // Populate browser speechSynthesis voices
  useEffect(() => {
    if (!ttsSupported) return
    const updateVoices = () => setVoices(window.speechSynthesis.getVoices())
    updateVoices()
    window.speechSynthesis.addEventListener?.('voiceschanged', updateVoices)
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', updateVoices)
  }, [ttsSupported])

  useEffect(() => {
    if (!open && !docked) return
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages, busy, open, docked])

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort()
      try {
        recRef.current?.abort()
      } catch {
        /* ignore */
      }
      if (ttsSupported) window.speechSynthesis.cancel()
    }
  }, [ttsSupported])

  const stopMic = useCallback(() => {
    try {
      recRef.current?.abort()
    } catch {
      /* ignore */
    }
    recRef.current = null
    setListening(false)
  }, [])

  const stopSpeaking = useCallback(() => {
    if (!ttsSupported) return
    window.speechSynthesis.cancel()
    isSpeakingRef.current = false
    setSpeakingMsgId(null)
    setSpeechPaused(false)
  }, [ttsSupported])

  const startVoiceRecognition = useCallback(
    (autoSubmitOnFinal: boolean) => {
      if (!sttSupported || micMutedRef.current || isSpeakingRef.current) return
      setVoiceError('')
      const locale = language === 'hi' ? 'hi-IN' : sttLocale
      const rec = createSpeechRecognizer(locale)
      if (!rec) {
        setVoiceError('Speech recognition is unavailable in this browser. Text chat remains active.')
        return
      }
      let latestTranscript = ''
      const baseText = autoSubmitOnFinal ? '' : input.trim()
      rec.onstart = () => setListening(true)
      rec.onresult = (ev) => {
        if (isSpeakingRef.current) return // Echo guard
        let combined = ''
        let hasFinal = false
        for (let i = 0; i < ev.results.length; i++) {
          const r = ev.results[i]
          combined += r[0]?.transcript ?? ''
          if (r.isFinal) hasFinal = true
        }
        latestTranscript = combined.trim()
        const next = baseText ? `${baseText} ${latestTranscript}`.trim() : latestTranscript
        setInput(next)
        if (autoSubmitOnFinal && hasFinal && latestTranscript) {
          rec.stop()
        }
      }
      rec.onerror = (ev) => {
        if (ev.error !== 'aborted') setVoiceError(explainSpeechError(ev.error))
        setListening(false)
      }
      rec.onend = () => {
        setListening(false)
        if (autoSubmitOnFinal && latestTranscript && !isSpeakingRef.current) {
          void sendMessageRef.current(latestTranscript, true)
        } else {
          inputRef.current?.focus()
        }
      }
      recRef.current = rec
      try {
        rec.start()
      } catch {
        setVoiceError('Unable to access microphone. Check browser permissions.')
        setListening(false)
      }
    },
    [sttSupported, language, sttLocale, input],
  )

  const speakMessage = useCallback(
    (msg: ChatMessage, isAuto = false) => {
      if (!ttsSupported) {
        setTtsNote('Speech synthesis is unavailable in this browser.')
        return
      }
      if (isAuto && msg.hasFinancialData && !voiceLoopRef.current) {
        setTtsNote('Auto-voice skipped sensitive decision values for privacy. Click Speak to play aloud.')
        return
      }
      // Pause microphone while speaking so TrustBot never hears itself
      stopMic()
      setTtsNote('')
      window.speechSynthesis.cancel()
      const utt = new SpeechSynthesisUtterance(cleanTextForSpeech(msg.content))
      utt.rate = speechRate
      const chosenByName = selectedVoiceName ? voices.find((v) => v.name === selectedVoiceName) ?? null : null
      const { voice, exactMatch } = chosenByName
        ? { voice: chosenByName, exactMatch: true }
        : pickPreferredVoice(voices, msg.language)
      if (voice) utt.voice = voice
      utt.lang = msg.language === 'hi' ? 'hi-IN' : msg.language === 'hinglish' ? 'en-IN' : 'en-US'
      if (!exactMatch && (msg.language === 'hi' || msg.language === 'hinglish')) {
        setTtsNote('Dedicated Hindi/Indian-English voice unavailable on this device; playing closest voice.')
      }
      utt.onstart = () => {
        isSpeakingRef.current = true
      }
      utt.onend = () => {
        isSpeakingRef.current = false
        setSpeakingMsgId(null)
        setSpeechPaused(false)
        if (voiceLoopRef.current && !micMutedRef.current) {
          setTimeout(() => startVoiceRecognition(true), 250)
        }
      }
      utt.onerror = () => {
        isSpeakingRef.current = false
        setSpeakingMsgId(null)
        setSpeechPaused(false)
      }
      isSpeakingRef.current = true
      setSpeakingMsgId(msg.id)
      setSpeechPaused(false)
      window.speechSynthesis.speak(utt)
    },
    [ttsSupported, speechRate, selectedVoiceName, voices, stopMic, startVoiceRecognition],
  )

  const togglePauseSpeech = () => {
    if (!ttsSupported || !speakingMsgId) return
    if (speechPaused) {
      window.speechSynthesis.resume()
      setSpeechPaused(false)
    } else {
      window.speechSynthesis.pause()
      setSpeechPaused(true)
    }
  }

  const sendMessage = useCallback(
    async (textOverride?: string, usedVoice = false) => {
      const raw = (textOverride ?? input).trim()
      if (!raw || busy) return
      stopMic()
      setVoiceError('')
      setInput('')

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: raw,
        language: language === 'auto' ? 'en' : language,
      }
      const streamPlaceholderId = `a-stream-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        userMsg,
        ...(user
          ? [{
              id: streamPlaceholderId,
              role: 'assistant' as const,
              content: '',
              language: (language === 'auto' ? 'en' : language) as 'en' | 'hi' | 'hinglish',
              streaming: true,
            }]
          : []),
      ])
      setBusy(true)
      setStreamStage('Connecting to TrustBot…')

      const ctrl = new AbortController()
      streamAbortRef.current = ctrl

      try {
        const res = user
          ? await api.agentChatStream(
              {
                message: raw,
                conversation_id: conversationId,
                context: { page, decision_id: trace?.decision_id ?? null },
                language,
                voice_used: usedVoice || voiceConvMode,
                concise,
              },
              {
                onActivity: (ev) => {
                  if (typeof ev.label === 'string') setStreamStage(ev.label)
                  else if (Array.isArray(ev.tools)) setStreamStage(`Ran ${ev.tools.length} grounded tool(s)…`)
                },
                onDelta: (chunk) => {
                  setMessages((prev) =>
                    prev.map((m) => (m.id === streamPlaceholderId ? { ...m, content: m.content + chunk } : m)),
                  )
                },
              },
              ctrl.signal,
            )
          : await api.agentPublicHelp(raw, language)

        if (res.conversation_id) setConversationId(res.conversation_id)
        const finalMsg: ChatMessage = {
          id: streamPlaceholderId,
          serverMessageId: res.message_id,
          requestId: res.request_id,
          role: 'assistant',
          content: res.message,
          language: res.language,
          actions: res.actions,
          sources: res.sources,
          suggestedQuestions: res.suggested_questions,
          mode: res.mode,
          fallbackUsed: res.fallback_used,
          hasFinancialData: res.has_financial_data,
          activity: res.activity,
          streaming: false,
        }
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === streamPlaceholderId)
          return exists ? prev.map((m) => (m.id === streamPlaceholderId ? finalMsg : m)) : [...prev, finalMsg]
        })
        if (user) void loadConversations(convSearch)
        if (autoSpeak || voiceConvMode) {
          speakMessage(finalMsg, true)
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === streamPlaceholderId
                ? { ...m, streaming: false, content: m.content || 'Generation stopped by user.' }
                : m,
            ),
          )
        } else {
          const errMsg: ChatMessage = {
            id: streamPlaceholderId,
            role: 'assistant',
            content: (e as Error).message || 'TrustBot could not reach the backend.',
            language: 'en',
            error: true,
            retryPrompt: raw,
            streaming: false,
          }
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === streamPlaceholderId)
            return exists ? prev.map((m) => (m.id === streamPlaceholderId ? errMsg : m)) : [...prev, errMsg]
          })
        }
      } finally {
        setBusy(false)
        setStreamStage('')
        streamAbortRef.current = null
      }
    },
    [input, busy, stopMic, language, user, conversationId, page, trace?.decision_id, voiceConvMode, concise, autoSpeak, speakMessage, loadConversations, convSearch],
  )

  const sendMessageRef = useRef(sendMessage)
  useEffect(() => {
    sendMessageRef.current = sendMessage
  }, [sendMessage])

  // Trigger external Help Center prompt
  useEffect(() => {
    if (!externalPrompt || externalPrompt.seq <= lastExtPromptRef.current) return
    lastExtPromptRef.current = externalPrompt.seq
    setOpen(true)
    setTimeout(() => void sendMessageRef.current(externalPrompt.text, false), 60)
  }, [externalPrompt])

  const toggleVoiceConversation = () => {
    if (!sttSupported) {
      setVoiceError('Browser Speech Recognition is unsupported here. Please type below.')
      return
    }
    if (voiceConvMode) {
      setVoiceConvMode(false)
      stopMic()
      stopSpeaking()
      return
    }
    setVoiceConvMode(true)
    setMicMuted(false)
    micMutedRef.current = false
    startVoiceRecognition(true)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void sendMessage()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendMessage()
    }
  }

  const startNewChat = async () => {
    stopSpeaking()
    setMessages([])
    setAppliedActionIds({})
    if (user) {
      try {
        const created = await api.agentCreateConversation('New Chat', trace?.decision_id ?? null)
        setConversationId(created.conversation_id)
        void loadConversations(convSearch)
      } catch {
        setConversationId(null)
      }
    } else {
      setConversationId(null)
    }
    setShowConvs(false)
  }

  const switchConversation = async (cid: string) => {
    stopSpeaking()
    setConversationId(cid)
    try {
      const hist = await api.agentHistory(cid)
      setMessages(
        hist.messages.map((m) => ({
          id: `hist-${m.id}`,
          serverMessageId: m.id,
          role: m.role,
          content: m.content,
          language: (m.language === 'hi' || m.language === 'hinglish' ? m.language : 'en') as 'en' | 'hi' | 'hinglish',
          mode: typeof m.meta?.mode === 'string' ? m.meta.mode : undefined,
          sources: Array.isArray(m.meta?.sources) ? (m.meta.sources as string[]) : undefined,
          activity: (m.meta?.activity as AgentActivity | undefined) ?? undefined,
        })),
      )
      setShowConvs(false)
    } catch {
      /* ignore */
    }
  }

  const handleClearAll = async () => {
    stopSpeaking()
    if (user) {
      try {
        await api.agentClearHistory(null)
        setConversations([])
      } catch {
        /* ignore */
      }
    }
    setMessages([])
    setConversationId(null)
    setAppliedActionIds({})
  }

  const handleActionClick = async (msg: ChatMessage, idx: number, act: AgentAction) => {
    const actionKey = `${msg.id}-${idx}`
    if (act.type === 'navigate' && act.path) {
      onNavigate(act.path, act.tab)
      return
    }
    if (act.type === 'download_report' && act.payload?.decision_id) {
      try {
        await api.downloadDecisionPdf(String(act.payload.decision_id))
        setAppliedActionIds((prev) => ({ ...prev, [actionKey]: true }))
      } catch (e) {
        setVoiceError((e as Error).message)
      }
      return
    }
    if (act.type === 'apply_form_draft' && act.payload) {
      const rawMap = editingDraftKey === actionKey ? editableDraft : act.payload
      const mapped: Partial<ApplicantForm> = {}
      const pickStr = (key: string) =>
        rawMap[key] !== undefined && rawMap[key] !== null && String(rawMap[key]).trim() !== ''
          ? String(rawMap[key])
          : undefined
      if (pickStr('applicant_name')) mapped.applicant_name = pickStr('applicant_name')
      if (pickStr('requested_amount')) mapped.requested_amount = pickStr('requested_amount')
      if (pickStr('tenure_months')) mapped.tenure_months = pickStr('tenure_months')
      if (pickStr('stated_income')) mapped.stated_income = pickStr('stated_income')
      if (pickStr('bank_avg_income')) mapped.bank_avg_income = pickStr('bank_avg_income')
      if (pickStr('existing_emi')) mapped.existing_emi = pickStr('existing_emi')
      if (pickStr('credit_score')) mapped.credit_score = pickStr('credit_score')
      if (pickStr('employment_years')) mapped.employment_years = pickStr('employment_years')
      if (pickStr('bounced_cheques')) mapped.bounced_cheques = pickStr('bounced_cheques')
      if (pickStr('notes')) mapped.notes = pickStr('notes')
      if (rawMap.income_source === 'salary_slip' || rawMap.income_source === 'self_declared') mapped.income_source = rawMap.income_source
      if (rawMap.employment_source === 'hr_letter' || rawMap.employment_source === 'self_declared') mapped.employment_source = rawMap.employment_source
      onApplyFormDraft(mapped)
      setEditingDraftKey(null)
      setAppliedActionIds((prev) => ({ ...prev, [actionKey]: true }))
      return
    }
    if (act.type === 'confirm_whatif' && act.payload) {
      const did = String(act.payload.decision_id ?? trace?.decision_id ?? '')
      const ch = (act.payload.changes as Record<string, unknown>) ?? {}
      if (!did) return
      try {
        const cmp = await api.agentWhatIfConfirm(did, ch)
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, whatIfResult: cmp } : m)))
        setAppliedActionIds((prev) => ({ ...prev, [actionKey]: true }))
        onApplyWhatIf?.(did, ch)
      } catch (e) {
        setVoiceError((e as Error).message)
      }
    }
  }

  const sendFeedback = async (msg: ChatMessage, fb: 'up' | 'down') => {
    if (!user || !conversationId) return
    setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, feedback: fb } : m)))
    try {
      await api.agentFeedback(conversationId, fb, msg.serverMessageId ?? null, msg.requestId)
    } catch {
      /* ignore */
    }
  }

  const pageLabel = PAGE_LABELS[page] ?? nice(page)
  const roleLabel = user ? nice(user.role) : 'Public Visitor'
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && !m.error)
  const quickPrompts = !user
    ? ['What does TrustChain AI do?', 'How does decision confidence work?', 'Mera loan reject kyun hota hai?']
    : trace
      ? [
          'Why was this decision made?',
          'Explain the evidence conflicts',
          'What happens if loan amount decreases from 3 lakh to 2 lakh?',
          'Download PDF decision report',
        ]
      : [
          'My name is Rahul Sharma. I need three lakh for 36 months, salary 85 hazaar, score 780',
          'How does decision confidence work?',
          'Where can I check the audit ledger?',
          'Mera loan human review me kyun jata hai?',
        ]

  const isVisible = open || docked

  return (
    <div className={docked ? 'trustbot-docked-wrap' : 'trustbot-root'}>
      {!isVisible && (
        <button
          type="button"
          className="trustbot-fab"
          aria-label="Open TrustBot AI Assistant"
          onClick={() => setOpen(true)}
        >
          <span className="trustbot-fab-dot" aria-hidden="true">AI</span>
          <span>TrustBot</span>
        </button>
      )}

      {isVisible && (
        <section
          className={`trustbot-panel ${expanded ? 'expanded' : ''} ${docked ? 'docked' : ''}`}
          role="dialog"
          aria-label="TrustBot Intelligent Decision Assistant"
        >
          <header className="trustbot-head">
            <div className="trustbot-head-title">
              <div className="logo-mark trustbot-mark" aria-hidden="true">TB</div>
              <div>
                <strong>TrustBot 3.0</strong>
                <small>
                  <span className="online-dot" aria-hidden="true" />{' '}
                  {!user
                    ? 'Public Support Mode'
                    : status?.llm_ready
                      ? `Online · Groq (${status.model})`
                      : 'Online · Deterministic Help'}
                </small>
              </div>
            </div>
            <div className="trustbot-head-actions">
              <button type="button" className="trustbot-icon-btn" title="New chat" aria-label="New chat" onClick={() => void startNewChat()}>+</button>
              {user && (
                <button
                  type="button"
                  className="trustbot-icon-btn"
                  title="Conversations history"
                  aria-label="Conversations history"
                  onClick={() => setShowConvs((s) => !s)}
                >
                  ☰
                </button>
              )}
              <button
                type="button"
                className="trustbot-icon-btn"
                title="Voice settings"
                aria-label="Voice settings"
                onClick={() => setShowVoiceSettings((s) => !s)}
              >
                ⚙
              </button>
              {onToggleDock && (
                <button
                  type="button"
                  className="trustbot-icon-btn trustbot-dock-btn"
                  title={docked ? 'Switch to floating popup' : 'Dock as side panel'}
                  aria-label={docked ? 'Undock TrustBot' : 'Dock TrustBot'}
                  onClick={onToggleDock}
                >
                  ◫
                </button>
              )}
              {!docked && (
                <button
                  type="button"
                  className="trustbot-icon-btn"
                  title={expanded ? 'Compact view' : 'Expand view'}
                  aria-label={expanded ? 'Collapse panel size' : 'Expand panel size'}
                  onClick={() => setExpanded((e) => !e)}
                >
                  {expanded ? '⤡' : '⤢'}
                </button>
              )}
              <button
                type="button"
                className="trustbot-icon-btn"
                title="Minimize TrustBot"
                aria-label="Close TrustBot"
                onClick={() => {
                  stopSpeaking()
                  stopMic()
                  setVoiceConvMode(false)
                  setOpen(false)
                  if (docked && onToggleDock) onToggleDock()
                }}
              >
                ×
              </button>
            </div>
          </header>

          <div className="trustbot-toolbar">
            <span className="trustbot-ctx-pill" title="Active workspace context">
              {user ? `${pageLabel}${trace ? ` · ${trace.decision_id}` : ''} · ${roleLabel}` : 'Public Help Mode'}
            </span>
            <div className="trustbot-toolbar-controls">
              <button
                type="button"
                className={`trustbot-toggle ${!concise ? 'active' : ''}`}
                title="Toggle concise vs detailed explanations"
                onClick={() => setConcise((c) => !c)}
              >
                {concise ? 'Concise' : 'Detailed'}
              </button>
              <select
                aria-label="Response language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as AgentLanguage)}
                className="trustbot-select"
              >
                <option value="auto">Lang: Auto</option>
                <option value="en">English</option>
                <option value="hi">हिंदी</option>
                <option value="hinglish">Hinglish</option>
              </select>
            </div>
          </div>

          {/* Conversations Management Drawer */}
          {showConvs && user && (
            <div className="trustbot-subpanel">
              <div className="card-head-row" style={{ marginBottom: 6 }}>
                <input
                  type="search"
                  className="trustbot-mini-input"
                  placeholder="Search conversations…"
                  value={convSearch}
                  onChange={(e) => setConvSearch(e.target.value)}
                />
                <button type="button" className="btn ghost btn-sm" onClick={() => void handleClearAll()}>
                  Clear All
                </button>
              </div>
              {conversations.length === 0 ? (
                <p className="muted" style={{ fontSize: 12 }}>No saved conversations yet.</p>
              ) : (
                <div className="trustbot-conv-list">
                  {conversations.map((cv) => (
                    <div key={cv.conversation_id} className={`trustbot-conv-item ${cv.conversation_id === conversationId ? 'active' : ''}`}>
                      {renamingId === cv.conversation_id ? (
                        <form
                          style={{ display: 'flex', gap: 4, flex: 1 }}
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (renameText.trim()) {
                              void api.agentRenameConversation(cv.conversation_id, renameText.trim()).then(() => {
                                setRenamingId(null)
                                void loadConversations(convSearch)
                              })
                            }
                          }}
                        >
                          <input className="trustbot-mini-input" value={renameText} onChange={(e) => setRenameText(e.target.value)} />
                          <button type="submit" className="btn btn-sm">Save</button>
                        </form>
                      ) : (
                        <>
                          <button type="button" className="trustbot-conv-title" onClick={() => void switchConversation(cv.conversation_id)}>
                            <b>{cv.title}</b>
                            <small>{cv.message_count} msgs · {cv.updated_at.slice(0, 10)}</small>
                          </button>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button type="button" className="trustbot-mini-btn" title="Rename" onClick={() => { setRenamingId(cv.conversation_id); setRenameText(cv.title) }}>✎</button>
                            <button
                              type="button"
                              className="trustbot-mini-btn"
                              title="Delete conversation"
                              onClick={() => {
                                void api.agentDeleteConversation(cv.conversation_id).then(() => {
                                  if (cv.conversation_id === conversationId) setMessages([])
                                  void loadConversations(convSearch)
                                })
                              }}
                            >
                              🗑
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Voice Settings Bar */}
          {showVoiceSettings && (
            <div className="trustbot-subpanel stack" style={{ gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                <label className="check-label" style={{ fontSize: 12 }}>
                  <input type="checkbox" checked={autoSpeak} onChange={(e) => setAutoSpeak(e.target.checked)} />
                  Auto-speak replies
                </label>
                <span>Rate: {speechRate.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min="0.75"
                max="1.5"
                step="0.05"
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                aria-label="Speech playback speed"
              />
              {voices.length > 0 && (
                <select
                  className="trustbot-select"
                  value={selectedVoiceName}
                  onChange={(e) => setSelectedVoiceName(e.target.value)}
                  aria-label="Preferred device voice"
                >
                  <option value="">Voice: Auto Match Language</option>
                  {voices.slice(0, 25).map((v) => (
                    <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* Active Voice Conversation Banner */}
          {voiceConvMode && (
            <div className="trustbot-voice-bar">
              <div className="trustbot-voice-status">
                <span className="waveform" aria-hidden="true">
                  <i className={listening || speakingMsgId ? 'anim' : ''} />
                  <i className={listening || speakingMsgId ? 'anim' : ''} />
                  <i className={listening || speakingMsgId ? 'anim' : ''} />
                  <i className={listening || speakingMsgId ? 'anim' : ''} />
                </span>
                <span>
                  {busy ? 'Thinking…' : speakingMsgId ? 'Speaking…' : micMuted ? 'Mic Muted' : listening ? `Listening (${sttLocale})…` : 'Voice Mode Ready'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn ghost btn-sm"
                  onClick={() => {
                    const next = !micMuted
                    setMicMuted(next)
                    micMutedRef.current = next
                    if (next) stopMic()
                    else if (!isSpeakingRef.current) startVoiceRecognition(true)
                  }}
                >
                  {micMuted ? 'Unmute' : 'Mute'}
                </button>
                <button type="button" className="btn ghost btn-sm" onClick={toggleVoiceConversation}>End Voice</button>
              </div>
            </div>
          )}

          <div className="trustbot-feed" ref={scrollRef} aria-live="polite">
            {messages.length === 0 && (
              <div className="trustbot-welcome">
                <MarkdownText content={user ? WELCOME_TEXT : PUBLIC_WELCOME} />
                <div className="trustbot-chips" style={{ marginTop: 10 }}>
                  {quickPrompts.map((q) => (
                    <button key={q} type="button" className="trustbot-chip" onClick={() => void sendMessage(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`trustbot-msg ${m.role} ${m.error ? 'is-error' : ''}`}>
                <div className="trustbot-bubble">
                  {m.role === 'assistant' ? (
                    m.content ? <MarkdownText content={m.content} /> : <span className="trustbot-typing">{streamStage || 'TrustBot is thinking…'}</span>
                  ) : (
                    <div className="trustbot-msg-text">{m.content}</div>
                  )}

                  {m.role === 'assistant' && m.sources && m.sources.length > 0 && !m.streaming && (
                    <div className="trustbot-sources">
                      {m.sources.slice(0, 5).map((s) => (
                        <span key={s} className="trustbot-source-tag">{s}</span>
                      ))}
                      {m.fallbackUsed && <span className="trustbot-mode-tag">Deterministic Fallback</span>}
                    </div>
                  )}

                  {/* Actions, Form Draft Preview & What-If Comparison */}
                  {m.role === 'assistant' && m.actions && m.actions.length > 0 && !m.streaming && (
                    <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                      {m.actions.map((act, idx) => {
                        const actionKey = `${m.id}-${idx}`
                        const done = Boolean(appliedActionIds[actionKey])
                        if (act.type === 'apply_form_draft' && act.payload && !cancelledDraftKeys[actionKey]) {
                          const isEditing = editingDraftKey === actionKey
                          return (
                            <div key={actionKey} className="trustbot-draft-card">
                              <div className="card-head-row" style={{ marginBottom: 6 }}>
                                <strong>Structured Form Draft Preview</strong>
                                <span className="badge b-unk">Review Before Apply</span>
                              </div>
                              <div className="trustbot-draft-grid">
                                {Object.entries(act.payload).map(([k, v]) => (
                                  <div key={k} className="trustbot-draft-field">
                                    <span>{nice(k)}</span>
                                    {isEditing ? (
                                      <input
                                        value={editableDraft[k] ?? String(v)}
                                        onChange={(e) => setEditableDraft((p) => ({ ...p, [k]: e.target.value }))}
                                      />
                                    ) : (
                                      <b className="mono">{String(v)}</b>
                                    )}
                                  </div>
                                ))}
                              </div>
                              <div className="trustbot-action-row">
                                <button
                                  type="button"
                                  className="trustbot-action-btn apply_form_draft"
                                  onClick={() => void handleActionClick(m, idx, act)}
                                >
                                  {done ? '✓ Applied to Form' : 'Apply to Form'}
                                </button>
                                <button
                                  type="button"
                                  className="trustbot-action-btn"
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingDraftKey(null)
                                    } else {
                                      const init: Record<string, string> = {}
                                      for (const [k, v] of Object.entries(act.payload ?? {})) init[k] = String(v)
                                      setEditableDraft(init)
                                      setEditingDraftKey(actionKey)
                                    }
                                  }}
                                >
                                  {isEditing ? 'Done Editing' : 'Edit Details'}
                                </button>
                                <button
                                  type="button"
                                  className="trustbot-action-btn"
                                  onClick={() => setCancelledDraftKeys((p) => ({ ...p, [actionKey]: true }))}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )
                        }
                        return (
                          <button
                            key={actionKey}
                            type="button"
                            className={`trustbot-action-btn ${act.type}`}
                            onClick={() => void handleActionClick(m, idx, act)}
                          >
                            {done ? `✓ ${act.label}` : act.label}
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {m.whatIfResult && (
                    <div className="trustbot-draft-card" style={{ marginTop: 8 }}>
                      <div className="card-head-row" style={{ marginBottom: 6 }}>
                        <strong>Hypothetical What-If Comparison</strong>
                        <span className="badge b-ok">Dry Run · Ledger Unchanged</span>
                      </div>
                      <div className="md-table-wrap">
                        <table className="md-table">
                          <thead>
                            <tr><th>Metric</th><th>Original</th><th>Hypothetical</th></tr>
                          </thead>
                          <tbody>
                            <tr><td>Loan Amount</td><td>₹{m.whatIfResult.base.requested_amount ?? '–'}</td><td>₹{m.whatIfResult.modified.requested_amount ?? '–'}</td></tr>
                            <tr><td>Credit Score</td><td>{m.whatIfResult.base.credit_score ?? '–'}</td><td>{m.whatIfResult.modified.credit_score ?? '–'}</td></tr>
                            <tr><td>Repayment Forecast</td><td>{pct(m.whatIfResult.base.p_repay, 1)}</td><td><b>{pct(m.whatIfResult.modified.p_repay, 1)}</b></td></tr>
                            <tr><td>Decision Confidence</td><td>{pct(m.whatIfResult.base.confidence, 1)}</td><td><b>{pct(m.whatIfResult.modified.confidence, 1)}</b></td></tr>
                            <tr><td>Verdict</td><td>{nice(m.whatIfResult.base.decision)}</td><td><b>{nice(m.whatIfResult.modified.decision)}</b></td></tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {m.role === 'assistant' && m.activity && !m.streaming && (
                    <details className="trustbot-activity">
                      <summary>Agent Activity ({m.activity.tools_executed.length} tool(s) · {m.activity.latency_ms} ms)</summary>
                      <div className="trustbot-activity-body">
                        <div><b>Model:</b> {m.activity.model} · <b>Source:</b> {nice(m.activity.data_source)}</div>
                        <div><b>Request ID:</b> <code>{m.activity.request_id}</code> · <b>Fallback:</b> {m.activity.fallback_used ? 'Yes' : 'No'}</div>
                        <ul className="compact-list">
                          {m.activity.tools_executed.map((t, ti) => (
                            <li key={ti}>{nice(t.name)} — <code>{t.status}</code></li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  )}

                  {m.role === 'assistant' && m.suggestedQuestions && m.suggestedQuestions.length > 0 && m.id === lastAssistant?.id && !m.streaming && (
                    <div className="trustbot-chips" style={{ marginTop: 8 }}>
                      {m.suggestedQuestions.map((q) => (
                        <button key={q} type="button" className="trustbot-chip" onClick={() => void sendMessage(q)}>
                          {q}
                        </button>
                      ))}
                    </div>
                  )}

                  {m.role === 'assistant' && !m.streaming && (
                    <div className="trustbot-msg-tools">
                      {m.error && m.retryPrompt ? (
                        <button type="button" onClick={() => void sendMessage(m.retryPrompt)}>↻ Retry</button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(m.content)
                              setCopiedId(m.id)
                              setTimeout(() => setCopiedId((cur) => (cur === m.id ? null : cur)), 1500)
                            }}
                          >
                            {copiedId === m.id ? 'Copied' : 'Copy'}
                          </button>
                          {ttsSupported && (
                            speakingMsgId === m.id ? (
                              <>
                                <button type="button" onClick={togglePauseSpeech}>{speechPaused ? '▶ Resume' : '⏸ Pause'}</button>
                                <button type="button" onClick={stopSpeaking}>⏹ Stop</button>
                              </>
                            ) : (
                              <button type="button" onClick={() => speakMessage(m, false)}>🔊 Speak</button>
                            )
                          )}
                          {m.id === lastAssistant?.id && !busy && (
                            <button type="button" onClick={() => {
                              const lu = [...messages].reverse().find((x) => x.role === 'user')
                              if (lu) void sendMessage(lu.content)
                            }}>
                              ↻ Regenerate
                            </button>
                          )}
                          {user && conversationId && (
                            <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                              <button
                                type="button"
                                aria-label="Helpful response"
                                className={m.feedback === 'up' ? 'pos' : ''}
                                onClick={() => void sendFeedback(m, 'up')}
                              >
                                👍
                              </button>
                              <button
                                type="button"
                                aria-label="Unhelpful response"
                                className={m.feedback === 'down' ? 'neg' : ''}
                                onClick={() => void sendFeedback(m, 'down')}
                              >
                                👎
                              </button>
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {(voiceError || ttsNote || (listening && !voiceConvMode)) && (
            <div className={`trustbot-notice ${voiceError ? 'err-note' : ''}`} role="status">
              {listening && !voiceConvMode && <span>🎙 Listening ({sttLocale})… Speak now, then edit/send below.</span>}
              {!listening && voiceError && <span>{voiceError}</span>}
              {!listening && !voiceError && ttsNote && <span>{ttsNote}</span>}
            </div>
          )}

          <form className="trustbot-compose" onSubmit={handleSubmit}>
            <div className="trustbot-input-wrap">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask in English, Hindi, or Hinglish…"
                aria-label="Ask TrustBot a question"
                maxLength={2000}
              />
            </div>
            <div className="trustbot-compose-btns">
              {sttSupported && (
                <>
                  <button
                    type="button"
                    className="trustbot-locale-btn"
                    title="Switch mic speech language (EN / HI)"
                    onClick={() => setSttLocale((l) => (l === 'en-IN' ? 'hi-IN' : 'en-IN'))}
                  >
                    {sttLocale === 'hi-IN' ? 'HI' : 'EN'}
                  </button>
                  <button
                    type="button"
                    className={`trustbot-locale-btn ${voiceConvMode ? 'pos' : ''}`}
                    title="Toggle continuous turn-based Voice Conversation Mode"
                    onClick={toggleVoiceConversation}
                  >
                    {voiceConvMode ? 'Live' : 'Voice'}
                  </button>
                </>
              )}
              <button
                type="button"
                className={`trustbot-mic-btn ${listening ? 'recording' : ''}`}
                disabled={!sttSupported}
                title={sttSupported ? (listening ? 'Stop mic' : 'Dictate once (editable text, no audio stored)') : 'Voice unsupported in this browser'}
                aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                onClick={() => (listening ? stopMic() : startVoiceRecognition(false))}
              >
                🎤
              </button>
              {busy ? (
                <button
                  type="button"
                  className="trustbot-send-btn stop"
                  title="Stop generation"
                  aria-label="Stop generation"
                  onClick={() => streamAbortRef.current?.abort()}
                >
                  ■
                </button>
              ) : (
                <button
                  type="submit"
                  className="trustbot-send-btn"
                  disabled={!input.trim()}
                  aria-label="Send message"
                >
                  ➤
                </button>
              )}
            </div>
          </form>
        </section>
      )}
    </div>
  )
}
