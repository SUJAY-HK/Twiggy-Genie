import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seedCatalogue } from '../src/catalog/seed.ts'
import { sendJson, startTestApp } from './http.ts'

test('recipient-only invites expire and a host checks out the shared cart without touching personal carts', async (t) => {
  const { db, url } = await startTestApp(t)
  const restaurant = { city: 'Mumbai', cuisine: 'Indian', description: '', lat: 19.07, lng: 72.88,
    rating: 4.5, open_hours: '10:00-23:00', is_open: true, price_band: 2 }
  const dish = { restaurant_id: 'R1', veg_type: 'veg' as const, jain_friendly: true,
    spice_level: 2, allergens: [], prep_minutes: 12, rating: 4.5, price: 100 }
  await seedCatalogue(db, {
    restaurants: [{ ...restaurant, id: 'R1', name: 'Group Cafe' }, { ...restaurant, id: 'R2', name: 'Other Cafe' }],
    dishes: [
      { ...dish, id: 'D1', name: 'Jain Thali', price: 750 },
      { ...dish, id: 'D2', name: 'Peanut Chaat', allergens: ['peanut'] },
      { ...dish, id: 'D3', name: 'Aloo Paratha', jain_friendly: false },
      { ...dish, id: 'D4', name: 'Other Cafe Thali', restaurant_id: 'R2' },
    ],
  })
  async function signup(email: string, diet: string, allergens: string[] = [], city = 'Mumbai') {
    const address = { line: `Test delivery address for ${email.split('@')[0]}` }
    const response = await sendJson(`${url}/auth/signup`, 'POST', { email, password: 'group-test-passphrase',
      profile: { city, diet, allergens, budget: 500, address } })
    assert.equal(response.status, 201)
    const { user } = await response.json()
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    return { id: user.id, email, address, headers: { Cookie: cookie } }
  }
  const host = await signup('host@example.test', 'veg')
  const guest = await signup('guest@example.test', 'jain', ['peanuts'])
  const outsider = await signup('outsider@example.test', 'veg')
  const remote = await signup('remote@example.test', 'veg', [], 'Pune')
  const post = (path: string, body: object, headers = host.headers) => sendJson(`${url}${path}`, 'POST', body, headers)
  const get = (path: string, headers = host.headers) => fetch(`${url}${path}`, { headers })
  async function item(path: string, dishId: string, quantity: number, headers = host.headers, memberId?: string) {
    return sendJson(`${url}${path}/items`, 'PATCH', { dishId, quantity, memberId }, headers)
  }

  assert.equal((await post('/cart/items', { dishId: 'D4' })).status, 200)
  const personalPreview = await (await post('/orders/preview', {})).json()
  const created = await post('/groups', { restaurantId: 'R1' })
  assert.equal(created.status, 201)
  const path = `/groups/${(await created.json()).id}`
  assert.equal((await item(path, 'D2', 1)).status, 204)
  assert.equal((await get(path, guest.headers)).status, 404)
  const invite = await post(`${path}/invites`, { email: guest.email.toUpperCase() })
  assert.equal(invite.status, 201)
  const link = await invite.json()
  const expiry = Date.parse(link.expiresAt) - Date.now()
  assert.ok(expiry > 598_000 && expiry <= 600_000)
  const dashboardInvite = (await (await get('/groups', guest.headers)).json()).invites[0]
  assert.equal(dashboardInvite.id, link.id)
  assert.equal(dashboardInvite.deliveryCity, 'Mumbai')
  assert.equal(dashboardInvite.deliveryAddress, host.address.line)
  assert.equal((await get(`/groups/invites/${link.id}`, outsider.headers)).status, 404)
  assert.equal((await post(`/groups/invites/${link.id}`, { accept: true }, outsider.headers)).status, 404)
  const linked = await get(`/groups/invites/${link.id}`, guest.headers)
  assert.equal(linked.status, 200)
  assert.equal((await linked.json()).deliveryAddress, host.address.line)

  await db.query("UPDATE group_invites SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [link.id])
  assert.equal((await (await get('/groups', guest.headers)).json()).invites.length, 0)
  assert.equal((await post(`/groups/invites/${link.id}`, { accept: true }, guest.headers)).status, 410)
  const { id: declineId } = await (await post(`${path}/invites`, { email: outsider.email })).json()
  assert.equal((await post(`/groups/invites/${declineId}`, { accept: false }, outsider.headers)).status, 200)
  assert.equal((await post(`/groups/invites/${declineId}`, { accept: true }, outsider.headers)).status, 410)
  const { id: newId } = await (await post(`${path}/invites`, { email: guest.email })).json()
  assert.notEqual(newId, link.id)
  assert.equal((await post(`/groups/invites/${newId}`, { accept: true }, guest.headers)).status, 200)
  assert.equal((await post(`/groups/invites/${newId}`, { accept: true }, guest.headers)).status, 200)
  const shared = await (await get(path, guest.headers)).json()
  assert.equal(shared.members.length, 2)
  assert.equal(shared.issues[0].code, 'ALLERGEN_CONFLICT')
  assert.equal(shared.deliveryAddress, host.address.line)
  assert.ok(!JSON.stringify(shared).includes(guest.address.line))
  assert.ok(!JSON.stringify(shared).includes('coordinates'))

  const { id: remoteId } = await (await post(`${path}/invites`, { email: remote.email })).json()
  const remotePath = `/groups/invites/${remoteId}`
  const unconfirmed = await post(remotePath, { accept: true }, remote.headers)
  assert.equal(unconfirmed.status, 409)
  assert.equal((await unconfirmed.json()).error.code, 'GROUP_CITY_CONFIRMATION_REQUIRED')
  assert.equal((await get(path, remote.headers)).status, 404)
  assert.equal((await post(remotePath, { accept: true, confirmedDeliveryCity: 'Pune' }, remote.headers)).status, 409)
  assert.equal((await post(remotePath, { accept: true, confirmedDeliveryCity: 'Mumbai' }, remote.headers)).status, 200)
  assert.equal((await (await get(path, remote.headers)).json()).members.length, 3)
  assert.equal((await post(`${path}/preview`, {})).status, 409)
  assert.equal((await item(path, 'D2', 0)).status, 204)
  assert.equal((await item(path, 'D3', 1, guest.headers)).status, 409)
  assert.equal((await item(path, 'D4', 1, guest.headers)).status, 409)
  assert.deepEqual((await (await get(`${path}/menu`, guest.headers)).json()).dishes.map((row: { id: string }) => row.id), ['D1'])

  assert.equal((await item(path, 'D1', 1, guest.headers)).status, 204)
  assert.equal((await item(path, 'D1', 0, guest.headers, host.id)).status, 403)
  assert.equal((await post(`${path}/preview`, {}, guest.headers)).status, 403)
  const quoted = await post(`${path}/preview`, {})
  assert.equal(quoted.status, 200)
  const stale = await quoted.json()
  assert.equal((await post('/orders', { confirmationId: stale.confirmationId })).status, 409)
  assert.equal((await post(`${path}/order`, { confirmationId: personalPreview.confirmationId })).status, 409)
  assert.equal((await item(path, 'D1', 2)).status, 204)
  const staleOrder = await post(`${path}/order`, { confirmationId: stale.confirmationId })
  assert.equal((await staleOrder.json()).error.code, 'STALE_CONFIRMATION')
  const preview = await (await post(`${path}/preview`, {})).json()
  assert.equal((await sendJson(`${url}/profile`, 'PATCH', { city: 'Delhi', address: { line: 'New private address' } }, host.headers)).status, 200)
  assert.deepEqual(preview.cart.destination, { city: 'Mumbai', address: host.address })
  assert.equal((await (await get(path, remote.headers)).json()).deliveryAddress, host.address.line)
  assert.equal(preview.cart.totalPaise, 225_000)
  assert.equal(preview.cart.items[0].quantity, 3)
  assert.equal(preview.cart.requiresAboveBudgetAcknowledgement, true)
  assert.equal(preview.cart.requiresHighTotalAcknowledgement, true)
  const approval = { confirmationId: preview.confirmationId, acknowledgeHighTotal: true }
  assert.equal((await post(`${path}/order`, approval)).status, 409)
  assert.equal((await post(`${path}/order`, { ...approval, acknowledgeAboveBudget: true }, guest.headers)).status, 403)
  const placed = await post(`${path}/order`, { ...approval, acknowledgeAboveBudget: true })
  assert.equal(placed.status, 201)
  const order = await placed.json()
  assert.equal(order.status, 'PLACED')
  assert.equal((await post(`${path}/order`, { ...approval, acknowledgeAboveBudget: true })).status, 409)
  assert.equal((await item(path, 'D1', 3, guest.headers)).status, 409)
  assert.equal((await (await get(path, guest.headers)).json()).order.id, order.id)
  assert.equal((await (await get('/cart')).json()).cart.items[0].dishId, 'D4')
  assert.equal((await (await get('/cart', guest.headers)).json()).cart.items.length, 0)
})
