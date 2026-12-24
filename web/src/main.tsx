import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AccountGate } from './account.tsx'
import { api, ApiError } from './api.ts'
import type { User } from './api.ts'
import { Workspace } from './workspace.tsx'
import './styles.css'

type Theme = 'light' | 'dark'
const themeKey = 'twiggy-theme'

function readTheme(): Theme {
  try {
    return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#181512' : '#f8f5ed')
}

const initialTheme = readTheme()
applyTheme(initialTheme)

function App() {
  const [theme, setTheme] = useState(initialTheme)
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    api<{ user: User }>('/profile').then(({ user }) => setUser(user)).catch((reason) => {
      if (!(reason instanceof ApiError && reason.status === 401)) setError('Twiggy is unavailable. Refresh to try again.')
    }).finally(() => setLoading(false))
  }, [])

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST' })
      setUser(null)
    } catch {
      setError('Couldn’t sign out. Try again in a moment.')
    }
  }

  if (loading) return <main className="loading" role="status">Opening Twiggy Genie…</main>
  const themeToggle = <button type="button" className="theme-toggle" aria-label="Dark mode" aria-pressed={theme === 'dark'}
    title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => {
      const next = theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      setTheme(next)
      try { localStorage.setItem(themeKey, next) } catch { /* Theme still applies for this visit. */ }
    }}>
    <span aria-hidden="true">{theme === 'dark' ? '☀' : '☾'}</span>
  </button>
  return <>
    {error && <p className="global-error" role="alert">{error}</p>}
    {user ? <Workspace key={user.id} user={user} onUser={setUser} onLogout={() => void signOut()} themeToggle={themeToggle} /> : <AccountGate themeToggle={themeToggle} onLogin={(account) => {
      setError('')
      setUser(account)
    }} />}
  </>
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
