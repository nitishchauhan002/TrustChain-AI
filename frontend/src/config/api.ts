const rawConfigured = (import.meta.env.VITE_API_URL ?? import.meta.env.VITE_API_BASE ?? '').trim()

export const API_BASE_URL = (rawConfigured || 'http://localhost:8000').replace(/\/+$/, '')

export function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalizedPath}`
}
