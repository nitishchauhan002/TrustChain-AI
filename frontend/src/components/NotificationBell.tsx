import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { NotificationFeed } from '../types'

export function NotificationBell({
  version,
  onNavigate,
}: {
  version: number
  onNavigate: (path: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [feed, setFeed] = useState<NotificationFeed>({ unread_count: 0, items: [] })

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setFeed(await api.notifications(signal))
    } catch {
      /* ignore transient fetch failure */
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load, version])

  const markAll = async () => {
    try {
      await api.markNotificationsRead()
      await load()
    } catch {
      /* ignore */
    }
  }

  const clickItem = async (id: number, path: string) => {
    try {
      await api.markNotificationsRead(id)
      await load()
    } catch {
      /* ignore */
    }
    setOpen(false)
    onNavigate(path)
  }

  return (
    <div className="notif-wrap">
      <button
        type="button"
        className="btn ghost btn-sm notif-btn"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        🔔
        {feed.unread_count > 0 && <span className="notif-badge">{feed.unread_count}</span>}
      </button>

      {open && (
        <div className="notif-dropdown card" role="region" aria-label="Notifications">
          <div className="card-head-row" style={{ marginBottom: 8 }}>
            <strong>Notifications</strong>
            {feed.unread_count > 0 && (
              <button type="button" className="btn ghost btn-sm" onClick={() => void markAll()}>
                Mark all read
              </button>
            )}
          </div>
          {feed.items.length === 0 ? (
            <p className="muted" style={{ fontSize: 12.5 }}>No notifications yet.</p>
          ) : (
            <div className="notif-list">
              {feed.items.slice(0, 12).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  className={`notif-item ${n.is_read ? 'read' : 'unread'}`}
                  onClick={() => void clickItem(n.id, n.link_path)}
                >
                  <div className="notif-title">{n.title}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{n.message}</div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{n.created_at}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
