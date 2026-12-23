import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AccountGate } from './account.tsx'
import { api, ApiError } from './api.ts'
import type { User } from './api.ts'
import { Workspace } from './workspace.tsx'
import './styles.css'

function App() {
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
  return <>
    {error && <p className="global-error" role="alert">{error}</p>}
    {user ? <Workspace key={user.id} user={user} onUser={setUser} onLogout={() => void signOut()} /> : <AccountGate onLogin={(account) => {
      setError('')
      setUser(account)
    }} />}
  </>
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
