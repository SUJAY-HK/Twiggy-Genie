import { randomUUID } from 'node:crypto'
import { loadProfileForUpdate } from '../auth/accounts.ts'
import { sampleAddress } from '../auth/profile.ts'
import type { UserProfile } from '../auth/profile.ts'
import { lockProfile, quoteCart, requireValidQuote } from '../commerce/cart.ts'
import { getMenu, loadDishes } from '../commerce/catalogue.ts'
import { confirmOrderPreview, createOrderPreview, trackOrder } from '../commerce/orders.ts'
import { CommerceError, emptyConstraints, mergeConstraints } from '../commerce/rules.ts'
import { searchSchema } from '../commerce/schemas.ts'
import type { PlaceOrderInput } from '../commerce/schemas.ts'
import type { Database, SqlConnection } from '../db/database.ts'

type Group = {
  id: string, host_id: string, restaurant_id: string, revision: number, closed_at: Date | null, order_id: string | null,
  delivery_city: UserProfile['city'], delivery_address: NonNullable<UserProfile['address']>,
}
type InviteDestination = { deliveryCity: string, deliveryAddress: string }
type InviteSummary = InviteDestination & { groupId: string, restaurant: string, host: string, expiresAt: Date }
const maxMembers = 10

export function groupDashboard(db: SqlConnection, userId: string) {
  return Promise.all([
    db.query<{ id: string, restaurant: string, host: string, isHost: boolean, state: 'OPEN' | 'PLACED' | 'CLOSED' }>(`
      SELECT g.id, r.name AS restaurant, COALESCE(split_part(u.email, '@', 1), 'Host') AS host,
        g.host_id = $1 AS "isHost",
        CASE WHEN g.order_id IS NOT NULL THEN 'PLACED' WHEN g.closed_at IS NOT NULL THEN 'CLOSED' ELSE 'OPEN' END AS state
      FROM group_members m JOIN group_orders g ON g.id = m.group_id
      JOIN restaurants r ON r.id = g.restaurant_id JOIN users u ON u.id = g.host_id
      WHERE m.user_id = $1 ORDER BY g.created_at DESC LIMIT 30
    `, [userId]),
    db.query<InviteSummary & { id: string }>(`
      SELECT i.id, i.group_id AS "groupId", r.name AS restaurant,
        g.delivery_city AS "deliveryCity", g.delivery_address ->> 'line' AS "deliveryAddress",
        COALESCE(split_part(u.email, '@', 1), 'Host') AS host, i.expires_at AS "expiresAt"
      FROM group_invites i JOIN group_orders g ON g.id = i.group_id
      JOIN restaurants r ON r.id = g.restaurant_id JOIN users u ON u.id = g.host_id
      WHERE i.invitee_id = $1 AND i.response IS NULL AND i.expires_at > clock_timestamp()
        AND g.closed_at IS NULL ORDER BY i.expires_at
    `, [userId]),
  ]).then(([groups, invites]) => ({ groups: groups.rows, invites: invites.rows.map((invite) => ({
    ...invite, expiresAt: invite.expiresAt.toISOString(),
  })) }))
}

async function findGroup(tx: SqlConnection, groupId: string, lock = false) {
  const { rows: [group] } = await tx.query<Group>(`SELECT * FROM group_orders WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [groupId])
  if (!group) throw new CommerceError('GROUP_NOT_FOUND', 'That group order was not found.', 404)
  return group
}

async function requireMember(tx: SqlConnection, groupId: string, userId: string) {
  const { rows } = await tx.query('SELECT user_id FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId])
  if (!rows.length) throw new CommerceError('GROUP_NOT_FOUND', 'That group order was not found.', 404)
}

function requireHost(group: Group, userId: string) {
  if (group.host_id !== userId) throw new CommerceError('GROUP_HOST_REQUIRED', 'Only the host can do that.', 403)
}

function requireOpen(group: Group) {
  if (group.closed_at) throw new CommerceError('GROUP_CLOSED', 'This group order is closed.')
}

async function bumpRevision(tx: SqlConnection, groupId: string) {
  await tx.query('UPDATE group_orders SET revision = revision + 1 WHERE id = $1', [groupId])
}

async function membersAndCart(tx: SqlConnection, group: Group) {
  const { rows: members } = await tx.query<{ id: string, name: string }>(`
    SELECT u.id, COALESCE(split_part(u.email, '@', 1), 'Guest') AS name
    FROM group_members m JOIN users u ON u.id = m.user_id WHERE m.group_id = $1 ORDER BY u.id
  `, [group.id])
  let hostProfile: UserProfile | undefined
  let constraints = emptyConstraints
  // All operations lock the group first, then user profiles in ID order.
  for (const member of members) {
    const profile = await loadProfileForUpdate(tx, member.id)
    if (!profile) continue
    if (member.id === group.host_id) hostProfile = profile
    constraints = mergeConstraints(constraints, profile)
  }
  if (!hostProfile) throw new CommerceError('GROUP_NOT_FOUND', 'That group order was not found.', 404)
  const { rows: contributions } = await tx.query<{ userId: string, dishId: string, name: string, quantity: number }>(`
    SELECT i.user_id AS "userId", i.dish_id AS "dishId", d.name, i.quantity
    FROM group_items i JOIN dishes d ON d.id = i.dish_id
    WHERE i.group_id = $1 ORDER BY d.name, i.user_id
  `, [group.id])
  const quantities = new Map<string, number>()
  for (const line of contributions) quantities.set(line.dishId, (quantities.get(line.dishId) ?? 0) + line.quantity)
  const profile = { ...hostProfile, city: group.delivery_city, address: group.delivery_address }
  return { profile, members, contributions, state: { revision: group.revision, constraints, quantities } }
}

export async function createGroup(db: Database, userId: string, restaurantId: string) {
  return db.transaction(async (tx) => {
    const profile = await lockProfile(tx, userId)
    const { rows: [restaurant] } = await tx.query<{ city: string, is_open: boolean }>('SELECT city, is_open FROM restaurants WHERE id = $1', [restaurantId])
    if (!restaurant?.is_open || restaurant.city !== profile.city) {
      throw new CommerceError('GROUP_RESTAURANT_UNAVAILABLE', 'Choose an open restaurant in your delivery city.')
    }
    const id = randomUUID()
    await tx.query(`
      INSERT INTO group_orders (id, host_id, restaurant_id, delivery_city, delivery_address)
      VALUES ($1, $2, $3, $4, $5::jsonb)
    `, [id, userId, restaurantId, profile.city, JSON.stringify(profile.address ?? sampleAddress(profile.city))])
    await tx.query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [id, userId])
    return { id }
  })
}

export async function inviteToGroup(db: Database, userId: string, groupId: string, email: string) {
  return db.transaction(async (tx) => {
    const group = await findGroup(tx, groupId, true)
    requireHost(group, userId)
    requireOpen(group)
    const { rows: [guest] } = await tx.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])
    if (!guest) throw new CommerceError('INVITEE_NOT_FOUND', 'Ask your friend to sign up first, then use their Twiggy email.', 404)
    const { rows } = await tx.query('SELECT user_id FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, guest.id])
    if (rows.length) throw new CommerceError('ALREADY_IN_GROUP', 'That person is already in this group.')
    const id = randomUUID()
    const { rows: [invite] } = await tx.query<{ expires_at: Date }>(`
      INSERT INTO group_invites (id, group_id, invitee_id, expires_at)
      VALUES ($1, $2, $3, clock_timestamp() + interval '10 minutes')
      ON CONFLICT (group_id, invitee_id) DO UPDATE SET id = EXCLUDED.id, expires_at = EXCLUDED.expires_at, response = NULL
      RETURNING expires_at
    `, [id, groupId, guest.id])
    return { id, expiresAt: invite.expires_at.toISOString() }
  })
}

async function inviteFor(db: SqlConnection, userId: string, inviteId: string) {
  const { rows: [invite] } = await db.query<InviteSummary & { response: string | null, expired: boolean }>(`
    SELECT i.group_id AS "groupId", i.response, i.expires_at <= clock_timestamp() AS expired,
      g.delivery_city AS "deliveryCity", g.delivery_address ->> 'line' AS "deliveryAddress",
      i.expires_at AS "expiresAt", r.name AS restaurant, COALESCE(split_part(u.email, '@', 1), 'Host') AS host
    FROM group_invites i JOIN group_orders g ON g.id = i.group_id
    JOIN restaurants r ON r.id = g.restaurant_id JOIN users u ON u.id = g.host_id
    WHERE i.id = $1 AND i.invitee_id = $2
  `, [inviteId, userId])
  if (!invite) throw new CommerceError('INVITE_NOT_FOUND', 'No invitation was found for this account.', 404)
  return invite
}

export async function viewInvite(db: SqlConnection, userId: string, inviteId: string) {
  const invite = await inviteFor(db, userId, inviteId)
  if (invite.expired) throw new CommerceError('INVITE_INACTIVE', 'This invitation has expired.', 410)
  const group = await findGroup(db, invite.groupId)
  const details = { id: inviteId, groupId: group.id, host: invite.host, restaurant: invite.restaurant,
    expiresAt: invite.expiresAt.toISOString(), deliveryCity: invite.deliveryCity, deliveryAddress: invite.deliveryAddress }
  if (invite.response === 'accepted') return { ...details, accepted: true }
  requireOpen(group)
  if (invite.response) throw new CommerceError('INVITE_INACTIVE', 'This invitation has already been answered.', 410)
  return { ...details, accepted: false }
}

export async function answerInvite(db: Database, userId: string, inviteId: string, accept: boolean, confirmedDeliveryCity?: string) {
  return db.transaction(async (tx) => {
    const first = await inviteFor(tx, userId, inviteId)
    const group = await findGroup(tx, first.groupId, true)
    const invite = await inviteFor(tx, userId, inviteId)
    if (invite.expired) throw new CommerceError('INVITE_INACTIVE', 'This invitation has expired.', 410)
    if (accept && invite.response === 'accepted') return { groupId: group.id }
    requireOpen(group)
    if (invite.response) throw new CommerceError('INVITE_INACTIVE', 'This invitation has already been answered.', 410)
    if (accept) {
      const guest = await lockProfile(tx, userId)
      if (guest.city !== group.delivery_city && confirmedDeliveryCity !== group.delivery_city) {
        throw new CommerceError('GROUP_CITY_CONFIRMATION_REQUIRED', `This order will be delivered in ${group.delivery_city}. Confirm that city to join.`)
      }
      const { rows: [size] } = await tx.query<{ count: number }>('SELECT count(*)::integer AS count FROM group_members WHERE group_id = $1', [group.id])
      if (size.count >= maxMembers) throw new CommerceError('GROUP_FULL', 'This group already has 10 members.')
    }
    const { rows } = await tx.query(`
      UPDATE group_invites SET response = $2 WHERE id = $1 AND expires_at > clock_timestamp() RETURNING id
    `, [inviteId, accept ? 'accepted' : 'declined'])
    if (!rows.length) throw new CommerceError('INVITE_INACTIVE', 'This invitation has expired.', 410)
    if (accept) {
      await tx.query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [group.id, userId])
      await bumpRevision(tx, group.id)
    }
    return { groupId: group.id }
  })
}

export async function viewGroup(db: Database, userId: string, groupId: string) {
  return db.transaction(async (tx) => {
    await requireMember(tx, groupId, userId)
    const group = await findGroup(tx, groupId, true)
    const { profile, state, members, contributions } = await membersAndCart(tx, group)
    const order = group.order_id ? await trackOrder(tx, group.host_id, group.order_id) : null
    const quote = order?.cart ?? await quoteCart(tx, profile, state)
    const { rows: [restaurant] } = await tx.query<{ name: string, city: string }>('SELECT name, city FROM restaurants WHERE id = $1', [group.restaurant_id])
    return {
      id: group.id, hostId: group.host_id, restaurant, closed: group.closed_at !== null,
      deliveryCity: group.delivery_city, deliveryAddress: group.delivery_address.line,
      revision: group.revision, members, contributions, totalPaise: quote.totalPaise,
      etaMinutes: quote.etaMinutes, issues: quote.issues,
      order: order ? { id: order.id, status: order.status } : null,
    }
  })
}

export async function groupMenu(db: Database, userId: string, groupId: string) {
  return db.transaction(async (tx) => {
    await requireMember(tx, groupId, userId)
    const group = await findGroup(tx, groupId, true)
    requireOpen(group)
    const { profile, state } = await membersAndCart(tx, group)
    return getMenu(tx, profile, group.restaurant_id, searchSchema.parse({ allowAboveBudget: true, limit: 50 }), state.constraints)
  })
}

export async function setGroupItem(db: Database, userId: string, groupId: string, dishId: string, quantity: number, memberId = userId) {
  return db.transaction(async (tx) => {
    await requireMember(tx, groupId, userId)
    const group = await findGroup(tx, groupId, true)
    requireOpen(group)
    if (memberId !== userId && (group.host_id !== userId || quantity !== 0)) {
      throw new CommerceError('GROUP_ITEM_FORBIDDEN', 'Only a member can add to their own selections.', 403)
    }
    if (quantity === 0) {
      await tx.query('DELETE FROM group_items WHERE group_id = $1 AND user_id = $2 AND dish_id = $3', [groupId, memberId, dishId])
    } else {
      const { profile, state, contributions } = await membersAndCart(tx, group)
      const [dish] = await loadDishes(tx, { dishIds: [dishId] })
      if (dish?.restaurant.id !== group.restaurant_id) throw new CommerceError('GROUP_WRONG_RESTAURANT', 'Choose a dish from the group restaurant.')
      const previous = contributions.find((line) => line.userId === userId && line.dishId === dishId)?.quantity ?? 0
      const total = (state.quantities.get(dishId) ?? 0) - previous + quantity
      if (total > 99) throw new CommerceError('QUANTITY_LIMIT', 'The group can add up to 99 of one dish.')
      state.quantities.set(dishId, total)
      const quote = await quoteCart(tx, profile, state, true)
      if (quote.restaurant?.id !== group.restaurant_id) throw new CommerceError('GROUP_WRONG_RESTAURANT', 'Choose a dish from the group restaurant.')
      requireValidQuote(quote)
      await tx.query(`
        INSERT INTO group_items (group_id, user_id, dish_id, quantity) VALUES ($1, $2, $3, $4)
        ON CONFLICT (group_id, user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity
      `, [groupId, userId, dishId, quantity])
    }
    await bumpRevision(tx, groupId)
  })
}

export async function previewGroup(db: Database, userId: string, groupId: string) {
  return db.transaction(async (tx) => {
    const group = await findGroup(tx, groupId, true)
    requireHost(group, userId)
    requireOpen(group)
    const { profile, state } = await membersAndCart(tx, group)
    const quote = await quoteCart(tx, profile, state)
    if (quote.restaurant && quote.restaurant.id !== group.restaurant_id) throw new CommerceError('GROUP_WRONG_RESTAURANT', 'The cart no longer matches the group restaurant.')
    return createOrderPreview(tx, userId, quote, groupId)
  })
}

export async function placeGroup(db: Database, userId: string, groupId: string, input: PlaceOrderInput) {
  return db.transaction(async (tx) => {
    const group = await findGroup(tx, groupId, true)
    requireHost(group, userId)
    requireOpen(group)
    const { profile, state } = await membersAndCart(tx, group)
    const order = await confirmOrderPreview(tx, userId, input, profile, state, groupId)
    await tx.query('UPDATE group_orders SET order_id = $2, closed_at = clock_timestamp() WHERE id = $1', [groupId, order.id])
    return { id: order.id, status: order.status }
  })
}

export async function closeGroup(db: Database, userId: string, groupId: string) {
  return db.transaction(async (tx) => {
    const group = await findGroup(tx, groupId, true)
    requireHost(group, userId)
    requireOpen(group)
    await tx.query('UPDATE group_orders SET closed_at = clock_timestamp() WHERE id = $1', [groupId])
  })
}
