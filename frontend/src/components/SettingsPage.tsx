import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import type { AgentLanguage, User, UserPreferences } from '../types'

export function SettingsPage({
  user,
  prefs,
  onUserUpdated,
  onPrefsUpdated,
  onRestartTour,
}: {
  user: User
  prefs: UserPreferences
  onUserUpdated: (u: User) => void
  onPrefsUpdated: (p: UserPreferences) => void
  onRestartTour: () => void
}) {
  const [displayName, setDisplayName] = useState(user.display_name)
  const [localPrefs, setLocalPrefs] = useState<UserPreferences>(prefs)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setLocalPrefs(prefs)
  }, [prefs])

  const saveProfileAndPrefs = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setMsg('')
    setBusy(true)
    try {
      const [u, p] = await Promise.all([
        api.updateProfile(displayName),
        api.savePreferences(localPrefs),
      ])
      onUserUpdated(u)
      onPrefsUpdated(p)
      setMsg('Profile and preferences saved.')
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const updatePassword = async (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    setMsg('')
    if (newPw !== confirmPw) {
      setErr('New passwords do not match.')
      return
    }
    setBusy(true)
    try {
      await api.changePassword(curPw, newPw)
      setCurPw('')
      setNewPw('')
      setConfirmPw('')
      setMsg('Password changed successfully.')
    } catch (e2) {
      setErr((e2 as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <div className="pagehead-row">
        <div className="pagehead">
          <h1>Profile &amp; Workspace Settings</h1>
          <p>Manage account details, password security, TrustBot voice/language preferences, theme, and privacy controls.</p>
        </div>
        <button type="button" className="btn ghost" onClick={onRestartTour}>
          Restart Guided Tour
        </button>
      </div>

      {err && <div className="err" role="alert">{err}</div>}
      {msg && <div className="callout info" role="status">{msg}</div>}

      <div className="two">
        <section className="card">
          <h3>Account &amp; Preferences</h3>
          <form className="stack" style={{ marginTop: 12 }} onSubmit={(e) => void saveProfileAndPrefs(e)}>
            <div className="form">
              <div className="field">
                <label>Username</label>
                <input value={user.username} disabled />
              </div>
              <div className="field">
                <label>Account Role</label>
                <input value={user.role.toUpperCase()} disabled />
              </div>
            </div>
            <div className="field">
              <label htmlFor="s-name">Full / Display Name</label>
              <input id="s-name" required maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </div>

            <div className="form">
              <div className="field">
                <label htmlFor="s-lang">TrustBot Language</label>
                <select
                  id="s-lang"
                  value={localPrefs.language}
                  onChange={(e) => setLocalPrefs((p) => ({ ...p, language: e.target.value as AgentLanguage }))}
                >
                  <option value="auto">Auto Detect (EN / HI / Hinglish)</option>
                  <option value="en">English</option>
                  <option value="hi">Hindi (हिंदी)</option>
                  <option value="hinglish">Hinglish</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="s-theme">Appearance Theme</label>
                <select
                  id="s-theme"
                  value={localPrefs.theme}
                  onChange={(e) => setLocalPrefs((p) => ({ ...p, theme: e.target.value as 'light' | 'dark' }))}
                >
                  <option value="light">Light Workspace</option>
                  <option value="dark">Dark Workspace</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="s-rate">Voice Speech Rate ({localPrefs.voice_rate.toFixed(2)}×)</label>
              <input
                id="s-rate"
                type="range"
                min="0.75"
                max="1.5"
                step="0.05"
                value={localPrefs.voice_rate}
                onChange={(e) => setLocalPrefs((p) => ({ ...p, voice_rate: Number(e.target.value) }))}
              />
            </div>

            <label className="check-label">
              <input
                type="checkbox"
                checked={localPrefs.auto_speak}
                onChange={(e) => setLocalPrefs((p) => ({ ...p, auto_speak: e.target.checked }))}
              />
              Enable automatic voice playback for non-sensitive general replies
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={localPrefs.notifications_enabled}
                onChange={(e) => setLocalPrefs((p) => ({ ...p, notifications_enabled: e.target.checked }))}
              />
              Receive in-app notifications for decisions, reports, and support replies
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                checked={localPrefs.save_history}
                onChange={(e) => setLocalPrefs((p) => ({ ...p, save_history: e.target.checked }))}
              />
              Save bounded TrustBot conversation history in isolated user storage
            </label>

            <button type="submit" className="btn" disabled={busy}>
              {busy ? 'Saving…' : 'Save Preferences'}
            </button>
          </form>
        </section>

        <section className="card">
          <h3>Change Password</h3>
          <p className="muted" style={{ marginTop: 4, marginBottom: 12 }}>
            Update your scrypt-hashed password by verifying your current password. Account roles cannot be self-elevated.
          </p>
          <form className="stack" onSubmit={(e) => void updatePassword(e)}>
            <div className="field">
              <label htmlFor="pw-cur">Current Password</label>
              <input id="pw-cur" type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pw-new">New Password (min 8 chars, letters + numbers)</label>
              <input id="pw-new" type="password" required minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pw-conf">Confirm New Password</label>
              <input id="pw-conf" type="password" required minLength={8} value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} />
            </div>
            <button type="submit" className="btn ghost" disabled={busy}>Update Password</button>
          </form>
        </section>
      </div>
    </div>
  )
}
