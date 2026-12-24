import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Database, SqlConnection } from '../db/database.ts'
import type { UserProfile } from '../auth/profile.ts'
import { loadCart, lockProfile, quoteCart, requireValidQuote, saveCart } from './cart.ts'
import type { CartQuote, CartState } from './cart.ts'
import { CommerceError, emptyConstraints } from './rules.ts'
import type { PlaceOrderInput } from './schemas.ts'

type OrderRow = {
  id: string
  quote: CartQuote
  placed_at: Date
  cancelled_at: Date | null
}

const orderColumns = 'id, quote, placed_at, cancelled_at'

const timeline = [
  { offset: 65, status: 'DELIVERED' },
  { offset: 40, status: 'OUT_FOR_DELIVERY' },
  { offset: 20, status: 'PREPARING' },
  { offset: 8, status: 'ACCEPTED' },
] as const

function orderStatus(row: OrderRow) {
  if (row.cancelled_at) return 'CANCELLED'
  const elapsed = (Date.now() - row.placed_at.getTime()) / 1_000
  return timeline.find(({ offset }) => elapsed >= offset)?.status ?? 'PLACED'
}

function publicOrder(row: OrderRow) {
  return {
    id: row.id,
    status: orderStatus(row),
    placedAt: row.placed_at.toISOString(),
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    cart: row.quote,
  }
}

export async function previewOrder(db: Database, userId: string) {
  return db.transaction(async (tx) => {
    const profile = await lockProfile(tx, userId)
    const state = await loadCart(tx, userId)
    return createOrderPreview(tx, userId, await quoteCart(tx, profile, state))
  })
}

export async function createOrderPreview(tx: SqlConnection, userId: string, quote: CartQuote, groupId: string | null = null) {
  if (!quote.restaurant) throw new CommerceError('EMPTY_CART', 'Add a dish before previewing an order.')
  requireValidQuote(quote)
  const confirmationId = randomUUID()
  const { rows: [preview] } = await tx.query<{ expires_at: Date }>(`
    INSERT INTO order_previews (id, user_id, cart_revision, quote, expires_at, group_order_id)
    VALUES ($1, $2, $3, $4::jsonb, clock_timestamp() + interval '5 minutes', $5)
    RETURNING expires_at
  `, [confirmationId, userId, quote.revision, JSON.stringify(quote), groupId])
  return { confirmationId, expiresAt: preview.expires_at.toISOString(), cart: quote }
}

export async function placeOrder(db: Database, userId: string, input: PlaceOrderInput) {
  return db.transaction(async (tx) => {
    const profile = await lockProfile(tx, userId)
    const state = await loadCart(tx, userId)
    const order = await confirmOrderPreview(tx, userId, input, profile, state)
    await saveCart(tx, userId, { revision: state.revision + 1, constraints: emptyConstraints, quantities: new Map() })
    return order
  })
}

export async function confirmOrderPreview(
  tx: SqlConnection, userId: string, input: PlaceOrderInput, profile: UserProfile, state: CartState, groupId: string | null = null,
) {
  const { rows: [preview] } = await tx.query<{
    cart_revision: number
    quote: CartQuote
    used: boolean
    expired: boolean
  }>(`
    SELECT cart_revision, quote, used_at IS NOT NULL AS used, expires_at <= clock_timestamp() AS expired
    FROM order_previews WHERE user_id = $1 AND id = $2 AND group_order_id IS NOT DISTINCT FROM $3::uuid
  `, [userId, input.confirmationId, groupId])
  if (!preview) throw new CommerceError('INVALID_CONFIRMATION', 'Preview your cart to get a confirmation ID.')
  if (preview.used) throw new CommerceError('CONFIRMATION_USED', 'This confirmation has already placed an order.')
  if (preview.expired) throw new CommerceError('CONFIRMATION_EXPIRED', 'Preview your cart again. The confirmation expired.')

  if (state.revision !== preview.cart_revision) {
    throw new CommerceError('STALE_CONFIRMATION', 'The cart changed. Preview it again.')
  }
  const quote = await quoteCart(tx, profile, state, true)
  requireValidQuote(quote)
  if (!quote.restaurant || !isDeepStrictEqual(quote, preview.quote)) {
    throw new CommerceError('STALE_CONFIRMATION', 'The quote changed. Preview your cart again.')
  }
  if (quote.requiresHighTotalAcknowledgement && !input.acknowledgeHighTotal) {
    throw new CommerceError('HIGH_TOTAL_ACK_REQUIRED', 'Confirm again to place an order above ₹2,000.')
  }
  if (quote.requiresAboveBudgetAcknowledgement && !input.acknowledgeAboveBudget) {
    throw new CommerceError('BUDGET_ACK_REQUIRED', 'Confirm the quoted total above your budget.')
  }

  const { rows: [used] } = await tx.query(`
    UPDATE order_previews SET used_at = clock_timestamp()
    WHERE user_id = $1 AND id = $2 AND used_at IS NULL AND expires_at > clock_timestamp()
    RETURNING id
  `, [userId, input.confirmationId])
  if (!used) throw new CommerceError('CONFIRMATION_EXPIRED', 'Preview your cart again. The confirmation expired.')
  const { rows: [order] } = await tx.query<OrderRow>(`
    INSERT INTO orders (id, user_id, confirmation_id, restaurant_id, quote)
    VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING ${orderColumns}
  `, [randomUUID(), userId, input.confirmationId, quote.restaurant.id, JSON.stringify(quote)])
  return publicOrder(order)
}

async function loadOrder(connection: SqlConnection, userId: string, orderId: string, lock = false) {
  const { rows: [row] } = await connection.query<OrderRow>(`
    SELECT ${orderColumns} FROM orders WHERE user_id = $1 AND id = $2 ${lock ? 'FOR UPDATE' : ''}
  `, [userId, orderId])
  if (!row) throw new CommerceError('ORDER_NOT_FOUND', 'That order was not found.', 404)
  return row
}

export async function trackOrder(db: SqlConnection, userId: string, orderId: string) {
  return publicOrder(await loadOrder(db, userId, orderId))
}

export async function cancelOrder(db: Database, userId: string, orderId: string) {
  return db.transaction(async (tx) => {
    const row = await loadOrder(tx, userId, orderId, true)
    const status = orderStatus(row)
    if (status === 'CANCELLED') return publicOrder(row)
    if (status === 'OUT_FOR_DELIVERY' || status === 'DELIVERED') {
      throw new CommerceError('CANCELLATION_CLOSED', 'This order can no longer be cancelled.')
    }
    const { rows: [cancelled] } = await tx.query<OrderRow>(`
      UPDATE orders SET cancelled_at = clock_timestamp()
      WHERE user_id = $1 AND id = $2
      RETURNING ${orderColumns}
    `, [userId, orderId])
    return publicOrder(cancelled)
  })
}
