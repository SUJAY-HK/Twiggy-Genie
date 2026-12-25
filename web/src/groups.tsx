import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { groupDashboard, groupMenu, viewGroup, viewInvite } from '../../src/groups/service.ts'
import type { Preview } from '../../src/genie/contracts.ts'
import { api, jsonBody } from './api.ts'

type Dashboard = Awaited<ReturnType<typeof groupDashboard>>
type Group = Awaited<ReturnType<typeof viewGroup>>
type Menu = Awaited<ReturnType<typeof groupMenu>>
type LinkedInvite = Awaited<ReturnType<typeof viewInvite>>
type Invite = Dashboard['invites'][number]
type Restaurant = { id: string, name: string }

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const price = (paise: number) => money.format(paise / 100)
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Couldn’t complete that group order action.'

function inviteUrl(id: string) {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('groupInvite', id)
  return url.href
}

export function GroupOrders({ userId, city, address }: { userId: string, city: string, address?: string }) {
  const linkedId = new URLSearchParams(window.location.search).get('groupInvite')
  const [open, setOpen] = useState(Boolean(linkedId))
  const [dashboard, setDashboard] = useState<Dashboard>({ groups: [], invites: [] })
  const [linkedInvite, setLinkedInvite] = useState<Invite | null>(null)
  const [confirmingInvite, setConfirmingInvite] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [restaurants, setRestaurants] = useState<Restaurant[] | null>(null)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let active = true
    const refresh = () => api<Dashboard>('/groups').then((data) => { if (active) setDashboard(data) }).catch(() => {})
    void refresh()
    const timer = window.setInterval(() => void refresh(), 7_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [userId])

  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
  }, [open])

  useEffect(() => {
    if (!linkedId) return
    let active = true
    api<LinkedInvite>(`/groups/invites/${encodeURIComponent(linkedId)}`).then((invite) => {
      if (!active) return
      if (invite.accepted) setSelected(invite.groupId)
      else setLinkedInvite(invite)
    }).catch((reason: unknown) => { if (active) setError(messageOf(reason)) })
    return () => { active = false }
  }, [linkedId, userId])

  useEffect(() => { setRestaurants(null) }, [city])
  useEffect(() => {
    if (!creating) return
    let active = true
    api<{ restaurants: { restaurant: Restaurant }[] }>('/restaurants?allowAboveBudget=true&limit=50').then((data) => {
      if (active) setRestaurants(data.restaurants.map(({ restaurant }) => restaurant).sort((a, b) => a.name.localeCompare(b.name)))
    }).catch((reason: unknown) => {
      if (active) { setRestaurants([]); setError(messageOf(reason)) }
    })
    return () => { active = false }
  }, [creating, city])

  function clearLink() {
    if (!linkedId) return
    const url = new URL(window.location.href)
    url.searchParams.delete('groupInvite')
    window.history.replaceState(window.history.state, '', url)
    setLinkedInvite(null)
  }

  function close() {
    clearLink()
    setOpen(false)
    setSelected(null)
    setCreating(false)
    setConfirmingInvite(null)
    setError('')
  }

  async function respond(invite: Invite, accept: boolean, confirmedDeliveryCity?: string) {
    setBusy(true)
    setError('')
    try {
      const result = await api<{ groupId: string }>(`/groups/invites/${invite.id}`, jsonBody('POST', { accept, confirmedDeliveryCity }))
      setConfirmingInvite(null)
      if (invite.id === linkedId) clearLink()
      setDashboard(await api<Dashboard>('/groups'))
      if (accept) setSelected(result.groupId)
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const restaurantId = new FormData(event.currentTarget).get('restaurant')
    setBusy(true)
    setError('')
    try {
      const { id } = await api<{ id: string }>('/groups', jsonBody('POST', { restaurantId }))
      setCreating(false)
      setSelected(id)
      setDashboard(await api<Dashboard>('/groups'))
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const invites = linkedInvite && Date.parse(linkedInvite.expiresAt) > Date.now() && !dashboard.invites.some((invite) => invite.id === linkedInvite.id)
    ? [linkedInvite, ...dashboard.invites] : dashboard.invites
  return <>
    <button type="button" className="profile-button group-button" onClick={() => setOpen(true)}>
      Groups {invites.length > 0 && <span className="group-badge" aria-label={`${invites.length} pending invites`}>{invites.length}</span>}
    </button>
    {open && <dialog className="profile-dialog group-dialog" ref={dialog} onCancel={close} aria-labelledby="groups-title">
      <div className="dialog-head"><h2 id="groups-title">Group orders</h2><button className="quiet" type="button" onClick={close}>Close</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {selected ? <>
        <button type="button" className="quiet group-back" onClick={() => { setSelected(null); clearLink(); setError('') }}>← All groups</button>
        <GroupCart key={selected} id={selected} userId={userId} />
      </> : <div className="group-sections">
        <section aria-labelledby="group-invitations">
          <h3 id="group-invitations">Invitations</h3>
          {!invites.length && <p className="group-note">No pending invitations.</p>}
          {invites.map((invite) => <article className="group-invite-card" key={invite.id}>
            <div className="group-row">
              <div><strong>{invite.restaurant}</strong><p className="group-note">From {invite.host} · Expires at {new Date(invite.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
                <p className="group-note group-address">Delivering to {invite.deliveryAddress}, {invite.deliveryCity}</p></div>
              {confirmingInvite !== invite.id && <div className="group-actions">
                <button className="secondary" type="button" disabled={busy} onClick={() => {
                  if (invite.deliveryCity === city) void respond(invite, true)
                  else setConfirmingInvite(invite.id)
                }}>Join</button>
                <button className="quiet" type="button" disabled={busy} onClick={() => void respond(invite, false)}>Decline</button>
              </div>}
            </div>
            {confirmingInvite === invite.id && <div className="group-city-warning">
              <p role="alert">Your profile city is {city}. This order will be delivered to the host in {invite.deliveryCity}. Do you still want to join?</p>
              <div className="group-actions">
                <button className="primary" type="button" disabled={busy} onClick={() => void respond(invite, true, invite.deliveryCity)}>Join anyway</button>
                <button className="quiet" type="button" disabled={busy} onClick={() => setConfirmingInvite(null)}>Go back</button>
              </div>
            </div>}
          </article>)}
        </section>
        <section aria-labelledby="your-groups-title">
          <div className="group-row group-section-head"><h3 id="your-groups-title">Your groups</h3>
            <button type="button" className="secondary" onClick={() => setCreating(!creating)}>{creating ? 'Back' : 'Start a group'}</button></div>
          {creating && <form onSubmit={create}>
            <p className="group-note group-address">Invited friends and group members can see the group’s delivery address{address ? ` (${address}, ${city})` : ''}.</p>
            <label>Restaurant in {city}<select name="restaurant" required defaultValue="" disabled={!restaurants?.length || busy}>
              <option value="" disabled>{restaurants ? 'Choose a restaurant' : 'Loading restaurants…'}</option>
              {restaurants?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            {restaurants?.length === 0 && <p className="group-note">No open matching restaurants in {city}.</p>}
            <button type="submit" className="primary" disabled={busy || !restaurants?.length}>Create group</button>
          </form>}
          {dashboard.groups.map((group) => <button type="button" className="group-row group-list-item" key={group.id} onClick={() => setSelected(group.id)}>
            <strong>{group.restaurant}</strong><span>{group.isHost ? 'Hosting' : group.host} · {group.state.toLowerCase()}</span>
          </button>)}
          {!creating && !dashboard.groups.length && <p className="group-note">Start a group or join an invitation to order with friends.</p>}
        </section>
      </div>}
    </dialog>}
  </>
}

function GroupCart({ id, userId }: { id: string, userId: string }) {
  const [group, setGroup] = useState<Group | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [copied, setCopied] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [budget, setBudget] = useState(false)
  const [highTotal, setHighTotal] = useState(false)
  const working = useRef(false)
  const sequence = useRef(0)
  const path = `/groups/${id}`

  async function refresh() {
    const attempt = ++sequence.current
    const latest = await api<Group>(path)
    if (attempt !== sequence.current) return
    setGroup(latest)
    if (!latest.closed) {
      const currentMenu = await api<Menu>(`${path}/menu`)
      if (attempt === sequence.current) setMenu(currentMenu)
    }
  }

  useEffect(() => {
    let active = true
    const update = () => {
      if (!working.current) void refresh().catch((reason: unknown) => { if (active) setError(messageOf(reason)) })
    }
    update()
    const timer = window.setInterval(update, 5_000)
    return () => { active = false; sequence.current++; window.clearInterval(timer) }
  }, [id])

  async function perform(action: () => Promise<void>, refreshView = true) {
    if (working.current) return
    working.current = true
    sequence.current++
    setBusy(true)
    setError('')
    try {
      await action()
      if (refreshView) await refresh()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  function setItem(dishId: string, quantity: number, memberId?: string) {
    void perform(async () => {
      await api(`${path}/items`, jsonBody('PATCH', { dishId, quantity, memberId }))
      setPreview(null)
    })
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const email = new FormData(form).get('email')
    void perform(async () => {
      const { id: inviteId } = await api<{ id: string }>(`${path}/invites`, jsonBody('POST', { email }))
      setInviteLink(inviteUrl(inviteId))
      setCopied(false)
      form.reset()
    }, false)
  }

  function review() {
    void perform(async () => {
      setBudget(false)
      setHighTotal(false)
      setPreview(await api<Preview>(`${path}/preview`, jsonBody('POST', {})))
    }, false)
  }

  function place() {
    if (!preview) return
    void perform(async () => {
      try {
        await api(`${path}/order`, jsonBody('POST', {
          confirmationId: preview.confirmationId, acknowledgeAboveBudget: budget, acknowledgeHighTotal: highTotal,
        }))
      } finally {
        setPreview(null)
      }
    })
  }

  if (!group) return error ? <p role="alert" className="error">{error}</p> : <p role="status">Loading group cart…</p>
  const isHost = group.hostId === userId
  const own = new Map(group.contributions.filter((line) => line.userId === userId).map((line) => [line.dishId, line.quantity]))
  const names = new Map(group.members.map((member) => [member.id, member.id === userId ? 'You' : member.name]))
  const visiblePreview = preview?.cart.revision === group.revision && Date.parse(preview.expiresAt) > Date.now() ? preview : null

  return <div className="group-sections">
    <section>
      <h3>{group.restaurant.name}</h3>
      <p className="group-note">{group.members.length} {group.members.length === 1 ? 'person' : 'people'}</p>
      <p className="group-note group-address">Delivering to {group.deliveryAddress}, {group.deliveryCity}</p>
      {group.order && <p className="group-order-status" role="status">Order {group.order.status.toLowerCase().replaceAll('_', ' ')}</p>}
      {group.closed && !group.order && <p className="group-note">This group was closed by the host.</p>}
    </section>
    {error && <p className="error" role="alert">{error}</p>}
    {isHost && !group.closed && <section>
      <form className="group-invite-form" onSubmit={invite}>
        <label>Friend’s Twiggy email<input name="email" type="email" placeholder="friend@example.com" required maxLength={254} /></label>
        <button type="submit" className="secondary" disabled={busy}>Send invite</button>
      </form>
      {inviteLink && <>
        <p className="group-note" role="status">Invite sent to their dashboard. The link expires after 10 minutes.</p>
        <div className="group-share"><input readOnly value={inviteLink} aria-label="Invitation link" onFocus={(event) => event.target.select()} />
          <button type="button" className="quiet" onClick={() => {
            void navigator.clipboard?.writeText(inviteLink).then(() => setCopied(true), () => setCopied(false))
          }}>{copied ? 'Copied' : 'Copy link'}</button></div>
      </>}
    </section>}
    <section aria-labelledby="shared-cart-title">
      <h3 id="shared-cart-title">Shared cart</h3>
      {!group.contributions.length && <p className="group-note">No dishes added yet.</p>}
      {group.contributions.map((line) => <div className="group-row" key={`${line.userId}:${line.dishId}`}>
        <div><strong>{line.quantity} × {line.name}</strong><p className="group-note">{names.get(line.userId)}</p></div>
        {!group.closed && (isHost || line.userId === userId) && <button type="button" className="quiet" disabled={busy} onClick={() => setItem(line.dishId, 0, line.userId)}>Remove</button>}
      </div>)}
      <div className="group-row group-total"><strong>Total</strong><strong>{price(group.totalPaise)}</strong></div>
      {group.etaMinutes !== null && <p className="group-note">Estimated delivery · {group.etaMinutes} min</p>}
      {!group.closed && group.issues.map((issue) => <p className="error" key={`${issue.code}:${issue.message}`}>{issue.message}</p>)}
    </section>
    {!group.closed && <section aria-labelledby="group-menu-title">
      <h3 id="group-menu-title">Menu</h3><p className="group-note">The menu filters for everyone’s diet and allergens.</p>
      {!menu ? <p className="group-note">Loading menu…</p> : !menu.canOrder || !menu.dishes.length ? <p className="group-note">No matching dishes are currently available.</p> :
        <div className="group-menu">{menu.dishes.map((dish) => <div className="group-row" key={dish.id}>
          <div><strong>{dish.name}</strong><p className="group-note">{price(dish.pricePaise)}</p></div>
          <div className="group-actions" role="group" aria-label={`${dish.name} quantity`}>
            <button className="quiet" type="button" aria-label={`Remove one ${dish.name}`} disabled={busy || !own.get(dish.id)} onClick={() => setItem(dish.id, (own.get(dish.id) ?? 1) - 1)}>−</button>
            <span>{own.get(dish.id) ?? 0}</span>
            <button className="secondary" type="button" aria-label={`Add one ${dish.name}`} disabled={busy || own.get(dish.id) === 99} onClick={() => setItem(dish.id, (own.get(dish.id) ?? 0) + 1)}>+</button>
          </div>
        </div>)}</div>}
    </section>}
    {isHost && !group.closed && <section className="group-checkout">
      {visiblePreview ? <>
        <h3>Review group order</h3>
        <p>{visiblePreview.cart.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')}</p>
        <p>Total <strong>{price(visiblePreview.cart.totalPaise)}</strong></p>
        {visiblePreview.cart.requiresAboveBudgetAcknowledgement && <label><input type="checkbox" checked={budget} onChange={(event) => setBudget(event.target.checked)} /> I approve the total above my {price(visiblePreview.cart.profileBudgetPaise)} budget.</label>}
        {visiblePreview.cart.requiresHighTotalAcknowledgement && <label><input type="checkbox" checked={highTotal} onChange={(event) => setHighTotal(event.target.checked)} /> I confirm the order above ₹2,000.</label>}
        <div className="group-actions"><button className="primary" type="button" disabled={busy || (visiblePreview.cart.requiresAboveBudgetAcknowledgement && !budget) || (visiblePreview.cart.requiresHighTotalAcknowledgement && !highTotal)} onClick={place}>Place group order</button>
          <button className="quiet" type="button" onClick={() => setPreview(null)}>Back</button></div>
      </> : <div className="group-actions">
        <button className="primary" type="button" disabled={busy || !group.contributions.length || Boolean(group.issues.length)} onClick={review}>Review group order</button>
        <button className="quiet" type="button" disabled={busy} onClick={() => { if (window.confirm('Close this group order for everyone?')) void perform(async () => { await api(`${path}/close`, jsonBody('POST', {})) }) }}>Close group</button>
      </div>}
      {preview && !visiblePreview && <p className="group-note">The cart changed or the preview expired. Review it again before ordering.</p>}
    </section>}
  </div>
}
