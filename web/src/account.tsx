import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { UserProfile } from '../../src/auth/profile.ts'
import { api, jsonBody } from './api.ts'
import type { User } from './api.ts'

export const dietLabels = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' }
const cities = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const

function fieldsProfile(data: FormData, previous?: UserProfile): UserProfile {
  const city = data.get('city') as UserProfile['city']
  const line = String(data.get('address') ?? '').trim()
  const unchangedAddress = city === previous?.city && line === previous.address?.line
  return {
    city, diet: data.get('diet') as UserProfile['diet'], budget: Number(data.get('budget')),
    allergens: String(data.get('allergens') ?? '').split(',').map((value) => value.trim()).filter(Boolean),
    address: line ? { line, coordinates: unchangedAddress ? previous?.address?.coordinates : undefined } : null,
  }
}

function ProfileFields({ profile }: { profile?: UserProfile }) {
  return <>
    <div className="field-grid">
      <label>City
        <select name="city" defaultValue={profile?.city ?? 'Bengaluru'}>
          {cities.map((city) => <option key={city}>{city}</option>)}
        </select>
      </label>
      <label>Diet
        <select name="diet" defaultValue={profile?.diet ?? 'veg'}>
          {Object.entries(dietLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
    </div>
    <label>Default budget (₹)<input name="budget" type="number" min="0" step="0.01" required defaultValue={profile?.budget ?? 500} /></label>
    <label>Allergens<input name="allergens" placeholder="e.g. peanut, dairy" defaultValue={profile?.allergens.join(', ')} /></label>
    <label>Delivery address <span className="optional">(optional)</span>
      <input name="address" autoComplete="street-address" maxLength={300} defaultValue={profile?.address?.line ?? ''} placeholder="Street or neighbourhood" />
    </label>
  </>
}

export function Brand() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true">✦</span><span>Twiggy <em>Genie</em></span></span>
}

export function AccountGate({ onLogin, themeToggle }: { onLogin: (user: User) => void; themeToggle: ReactNode }) {
  const [signup, setSignup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const credentials = { email: data.get('email'), password: data.get('password') }
    setBusy(true)
    setError('')
    try {
      const { user } = await api<{ user: User }>(signup ? '/auth/signup' : '/auth/login', jsonBody('POST',
        signup ? { ...credentials, profile: fieldsProfile(data) } : credentials,
      ))
      onLogin(user)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t sign in.')
    } finally {
      setBusy(false)
    }
  }
  return <main className="gate">
    <section className="gate-intro">
      <div className="gate-header"><Brand />{themeToggle}</div>
      <div>
        <h1>Dinner starts<br />with a conversation.</h1>
        <p>Tell Genie what sounds good, when you want it, and what to leave out.</p>
        <blockquote>“Something spicy under ₹300, ready in 30 minutes. No peanuts.”</blockquote>
      </div>
    </section>
    <section className="account-panel" aria-label="Twiggy account">
      <div className="tabs" role="group" aria-label="Account options">
        <button type="button" aria-pressed={!signup} onClick={() => { setSignup(false); setError('') }}>Sign in</button>
        <button type="button" aria-pressed={signup} onClick={() => { setSignup(true); setError('') }}>Create account</button>
      </div>
      <h2>{signup ? 'Make it yours' : 'Welcome back'}</h2>
      <form onSubmit={submit}>
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'}
          minLength={signup ? 12 : 1} maxLength={128} required
          placeholder={signup ? 'At least 12 characters' : undefined} /></label>
        {signup && <ProfileFields />}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
      </form>
    </section>
  </main>
}

export function ProfileDialog({ user, onClose, onSave }: {
  user: User; onClose: () => void; onSave: (user: User) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = fieldsProfile(new FormData(event.currentTarget), user.profile)
    setBusy(true)
    setError('')
    try {
      const { user: updated } = await api<{ user: User }>('/profile', jsonBody('PATCH', next))
      onSave(updated)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t save your profile.')
    } finally {
      setBusy(false)
    }
  }
  return <dialog className="profile-dialog" ref={dialog} onCancel={onClose} aria-labelledby="profile-title">
    <div className="dialog-head"><h2 id="profile-title">Your profile</h2><button type="button" className="quiet" onClick={onClose}>Close</button></div>
    <form onSubmit={submit}>
      <ProfileFields profile={user.profile} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  </dialog>
}
