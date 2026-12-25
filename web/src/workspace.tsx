import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Approval, Cart, GenieEvent, Message, Order, ThreadView } from '../../src/genie/contracts.ts'
import { api, streamChat } from './api.ts'
import type { User } from './api.ts'
import { Brand, dietLabels, ProfileDialog } from './account.tsx'
import { GroupOrders } from './groups.tsx'
import { useVoiceInput } from './voice-input.ts'
import { useVoiceOutput } from './voice-output.ts'

type Trace = Extract<GenieEvent, { type: 'tool' }>
const prompts = [
  ['Spicy under ₹300', 'Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian'],
  ['A Jain lunch', 'Show me Jain dishes under ₹350'],
  ['Something mild', 'Find a mild South Indian dish'],
  ['What should I eat now?', 'What should I eat right now?'],
] as const
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const money = (paise: number) => inr.format(paise / 100)
const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const
const statusLabels: Record<Order['status'], string> = {
  PLACED: 'Placed', ACCEPTED: 'Accepted', PREPARING: 'Preparing', OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered', CANCELLED: 'Cancelled',
}
const approvals: Record<Approval, string> = {
  confirm: 'Confirm order',
  budget: 'Approve higher budget',
  high_total: 'Confirm order above ₹2,000',
}

function MessageBubble({ message }: { message: Message }) {
  return <article className={`bubble bubble-${message.role}`}>
    <span className="bubble-author">{message.role === 'assistant' ? 'Genie' : 'You'}</span>
    {message.text}
  </article>
}

function ToolTrace({ calls }: { calls: Trace[] }) {
  if (!calls.length) return null
  const running = calls.some((call) => call.status === 'running')
  return <details className="trace" open={running || undefined}>
    <summary>{calls.length} MCP {calls.length === 1 ? 'call' : 'calls'}{running ? ' in progress' : ''}</summary>
    <ol>
      {calls.map((call) => <li key={call.id}>
        <code>{call.name}</code>
        <span className={`trace-${call.status}`}>{call.detail?.toLowerCase().replaceAll('_', ' ') ?? call.status}</span>
      </li>)}
    </ol>
  </details>
}

function OrderCard({ order, onSend, busy }: { order: Order; onSend: (message: string) => void; busy: boolean }) {
  const position = order.status === 'CANCELLED' ? -1 : stages.indexOf(order.status)
  return <section className="order-card" aria-label="Order status">
    <div className="panel-heading"><h2>Order status</h2><span className="status-chip" role="status">{statusLabels[order.status]}</span></div>
    <p>{order.cart.restaurant?.name} · {money(order.cart.totalPaise)}</p>
    {position >= 0 && <ol className="timeline">
      {stages.map((status, index) => <li key={status} className={index <= position ? 'stage-done' : ''} aria-current={index === position ? 'step' : undefined}>
        <span aria-hidden="true" />{statusLabels[status]}
      </li>)}
    </ol>}
    {position >= 0 && position < 3 && <button type="button" className="quiet cancel-link" disabled={busy} onClick={() => onSend('Cancel my order')}>Cancel order</button>}
  </section>
}

function CartCard({ cart, busy, pending, onSend }: {
  cart: Cart | null; busy: boolean; pending: ThreadView['pending']; onSend: (message: string) => void
}) {
  return <section className="cart-card" aria-label="Current cart">
    <div className="panel-heading"><h2>Your cart</h2><span className="count">{cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0}</span></div>
    {cart?.items.length ? <>
      <p className="restaurant-name">{cart.restaurant?.name}</p>
      <ul className="items">
        {cart.items.map((item) => <li key={item.dishId}>
          <div><strong>{item.name}</strong><span>Qty {item.quantity}</span></div>
          <strong>{money(item.subtotalPaise)}</strong>
        </li>)}
      </ul>
      <div className="cart-total"><span>Total</span><strong>{money(cart.totalPaise)}</strong></div>
      {cart.etaMinutes !== null && <p className="cart-eta">Estimated delivery · {cart.etaMinutes} min</p>}
      {cart.issues.map((issue) => <p className="error" key={issue.code}>{issue.message}</p>)}
      {pending ? <div className="approval-card">
        <button className="primary" disabled={busy} onClick={() => onSend('Yes')}>{approvals[pending.approval]}</button>
        <button className="quiet" disabled={busy} onClick={() => onSend('Not now')}>Not now</button>
      </div> : <button className="secondary" disabled={busy || !!cart.issues.length} onClick={() => onSend('Review my order')}>Review order</button>}
    </> : <div className="empty-cart"><span aria-hidden="true">＋</span><strong>Your cart is empty</strong><p>Tell Genie what you’d like to eat.</p></div>}
  </section>
}

export function Workspace({ user, onUser, onLogout, themeToggle }: {
  user: User; onUser: (user: User) => void; onLogout: () => void; themeToggle: ReactNode
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [cart, setCart] = useState<Cart | null>(null)
  const [order, setOrder] = useState<Order | null>(null)
  const [pending, setPending] = useState<ThreadView['pending']>(null)
  const [trace, setTrace] = useState<Trace[]>([])
  const [reply, setReply] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [error, setError] = useState('')
  const scrollEnd = useRef<HTMLDivElement>(null)
  const voice = useVoiceInput()
  const spoken = useVoiceOutput()
  const lastReply = messages.findLast((message) => message.role === 'assistant')?.text

  function loadView(view: ThreadView) {
    setMessages(view.messages)
    setCart(view.cart)
    setOrder(view.order)
    setPending(view.pending)
    setReady(true)
  }

  useEffect(() => {
    let active = true
    api<ThreadView>('/genie').then((view) => { if (active) loadView(view) }).catch((reason: Error) => {
      if (active) setError(reason.message)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    scrollEnd.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, reply, trace.length, busy])

  const orderId = order?.id
  const orderStatus = order?.status
  useEffect(() => {
    if (!orderId || orderStatus === 'DELIVERED' || orderStatus === 'CANCELLED') return
    let active = true
    const interval = window.setInterval(() => {
      api<{ order: Order | null }>('/genie/order').then(({ order: latest }) => {
        if (active && latest?.id === orderId) setOrder(latest)
      }).catch(() => {})
    }, 4_000)
    return () => { active = false; window.clearInterval(interval) }
  }, [orderId, orderStatus])

  useEffect(() => {
    if (!pending) return
    const timeout = window.setTimeout(() => setPending(null), Math.max(0, Date.parse(pending.expiresAt) - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [pending])

  async function reload() {
    try {
      loadView(await api<ThreadView>('/genie'))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t refresh Genie.')
    }
  }

  async function send(message: string) {
    const text = message.trim()
    if (!text || busy || !ready) return
    voice.discard()
    spoken.stop()
    setBusy(true)
    setDraft('')
    setReply('')
    setPending(null)
    setError('')
    setTrace([])
    setMessages((current) => [...current, { role: 'user', text }])
    let answer = ''
    try {
      await streamChat(text, (event) => {
        switch (event.type) {
          case 'tool':
            setTrace((current) => event.status === 'running'
              ? [...current, event] : current.map((call) => call.id === event.id ? event : call))
            break
          case 'cart': setCart(event.cart); break
          case 'preview': setPending(event); setCart(event.cart); break
          case 'order': setOrder(event.order); break
          case 'text': answer += event.delta; setReply(answer); break
          case 'done': if (!event.approval) setPending(null); break
        }
      })
      if (answer) {
        setMessages((current) => [...current, { role: 'assistant', text: answer }])
        void spoken.speak(answer)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t get a reply from Genie.')
    } finally {
      setReply('')
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (voice.listening) return
    void send(draft)
  }

  return <div className="site">
    <header className="site-header">
      <Brand />
      <div className="header-actions">
        <GroupOrders key={user.id} userId={user.id} city={user.profile.city} address={user.profile.address?.line} />
        <button className="profile-button" disabled={busy} onClick={() => setProfileOpen(true)}>{user.profile.city}<span className="city-chevron" aria-hidden="true" /></button>
        {themeToggle}
        <button className="quiet" disabled={busy} onClick={onLogout}>Sign out</button>
      </div>
    </header>
    <main className="workspace">
      <section className="chat" aria-labelledby="chat-title">
        <div className="chat-heading"><h1 id="chat-title">Chat with Genie</h1><span>{dietLabels[user.profile.diet]} · {money(user.profile.budget * 100)} budget</span></div>
        <div className="chat-scroll">
          {!messages.length && ready && <div className="welcome">
            <span className="welcome-mark" aria-hidden="true">✦</span>
            <h2>What are you hungry for?</h2>
            <p>Tell me your craving, budget, or delivery time.</p>
            <div className="prompts">
              {prompts.map(([label, message]) => <button key={label} onClick={() => void send(message)}>{label}<span aria-hidden="true">↗</span></button>)}
            </div>
          </div>}
          <div className="messages" role="log" aria-label="Conversation">
            {messages.map((message, index) => <MessageBubble message={message} key={index} />)}
            {reply && <MessageBubble message={{ role: 'assistant', text: reply }} />}
          </div>
          <ToolTrace calls={trace} />
          {busy && !reply && <p className="working" role="status">Genie is working…</p>}
          {!ready && !error && <p className="working" role="status">Loading your cart…</p>}
          <div ref={scrollEnd} />
        </div>
        <form className="composer" onSubmit={submit}>
          {error && <div className="composer-error" role="alert"><span>{error}</span><button type="button" className="quiet" onClick={() => void reload()}>Refresh</button></div>}
          <div className="composer-input">
            <textarea aria-label="Message Genie" rows={2} maxLength={2_000} value={draft} readOnly={voice.listening}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }}
              placeholder="Anything you’re craving?" />
            <button type="button" className="voice-button" disabled={!voice.supported || busy || !ready}
              aria-label={voice.listening ? 'Stop dictation' : 'Start dictation'} aria-pressed={voice.listening}
              aria-describedby="voice-status" onClick={() => { spoken.stop(); voice.toggle(draft, setDraft) }}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6" />
              </svg>
            </button>
            <button type="submit" className="primary" disabled={!ready || busy || voice.listening || !draft.trim()}>Send <span aria-hidden="true">↑</span></button>
          </div>
          <div className="voice-controls">
            <p className="voice-status" id="voice-status" role="status">{voice.message || (voice.supported
              ? 'Dictation uses your browser’s speech service.' : 'Dictation is unavailable in this browser.')}</p>
            <button type="button" className="quiet voice-option" aria-pressed={spoken.enabled} aria-describedby="spoken-reply-provider" onClick={spoken.toggle}>Spoken replies</button>
            {spoken.enabled && lastReply && <button type="button" className="quiet voice-option" disabled={voice.listening || busy} onClick={() => void spoken.speak(lastReply)}>Read latest reply</button>}
          </div>
          <p className="voice-status" id="spoken-reply-provider" hidden={!spoken.enabled}>Genie sends the reply text to Google Gemini for playback.</p>
          {spoken.message && <p className="voice-status" role="status">{spoken.message}</p>}
        </form>
      </section>
      <aside className="sidebar" aria-label="Order summary">
        <CartCard cart={cart} pending={pending} busy={busy} onSend={(message) => void send(message)} />
        {order && <OrderCard order={order} busy={busy} onSend={(message) => void send(message)} />}
      </aside>
    </main>
    {profileOpen && <ProfileDialog user={user} onClose={() => setProfileOpen(false)} onSave={(updated) => {
      onUser(updated)
      void reload()
    }} />}
  </div>
}
