/** Browser-native Web Speech API helpers (Speech Recognition + Speech Synthesis).
 * Zero audio files are persisted or sent to third-party servers.
 */

export interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onstart: (() => void) | null
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((ev: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechCtor = new () => SpeechRecognitionLike

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor
    webkitSpeechRecognition?: SpeechCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechCtor() !== null
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
}

export function createSpeechRecognizer(langTag: string): SpeechRecognitionLike | null {
  const Ctor = getSpeechCtor()
  if (!Ctor) return null
  const rec = new Ctor()
  rec.lang = langTag
  rec.continuous = false
  rec.interimResults = true
  rec.maxAlternatives = 1
  return rec
}

export function explainSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Click the lock/site icon in your browser address bar, allow Microphone access, and try again (or type your question below).'
    case 'audio-capture':
      return 'No microphone was detected on this device. Connect a microphone or type your question.'
    case 'no-speech':
      return 'No speech was detected. Click the mic button and speak clearly, or type your question.'
    case 'network':
      return 'Browser speech recognition service is unavailable right now. Please type your question.'
    case 'aborted':
      return 'Voice capture stopped.'
    default:
      return `Voice input error (${code}). Text chat remains available below.`
  }
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function pickPreferredVoice(
  voices: SpeechSynthesisVoice[],
  lang: 'en' | 'hi' | 'hinglish',
): { voice: SpeechSynthesisVoice | null; exactMatch: boolean } {
  if (!voices.length) return { voice: null, exactMatch: false }
  if (lang === 'hi') {
    const hiVoice = voices.find((v) => v.lang.toLowerCase().startsWith('hi'))
    if (hiVoice) return { voice: hiVoice, exactMatch: true }
    const inVoice = voices.find((v) => v.lang.toLowerCase().endsWith('-in'))
    return { voice: inVoice ?? voices[0], exactMatch: false }
  }
  if (lang === 'hinglish') {
    const enIn = voices.find((v) => v.lang.toLowerCase() === 'en-in')
    if (enIn) return { voice: enIn, exactMatch: true }
    const hiIn = voices.find((v) => v.lang.toLowerCase().startsWith('hi'))
    if (hiIn) return { voice: hiIn, exactMatch: false }
  }
  const enVoice =
    voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
    voices.find((v) => v.lang.toLowerCase() === 'en-us') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'))
  return { voice: enVoice ?? voices[0], exactMatch: Boolean(enVoice) }
}
