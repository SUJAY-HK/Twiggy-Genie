import { randomUUID } from 'node:crypto'
import type { Database } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import type { Thread } from './contracts.ts'

function threadState(saved?: Partial<Thread>): Thread {
  return { messages: saved?.messages ?? [], pending: saved?.pending ?? null, lastOrderId: saved?.lastOrderId ?? null }
}

export async function readThread(db: Database, userId: string) {
  const { rows: [row] } = await db.query<{ state: Partial<Thread> }>(
    'SELECT state FROM genie_threads WHERE user_id = $1', [userId],
  )
  return threadState(row?.state)
}

export async function beginTurn(db: Database, userId: string) {
  const id = randomUUID()
  const { rows: [row] } = await db.query<{ state: Partial<Thread> }>(`
    INSERT INTO genie_threads (user_id, active_turn, lease_until)
    VALUES ($1, $2, now() + interval '2 minutes')
    ON CONFLICT (user_id) DO UPDATE SET active_turn = $2, lease_until = EXCLUDED.lease_until
    WHERE genie_threads.active_turn IS NULL OR genie_threads.lease_until < now()
    RETURNING state
  `, [userId, id])
  if (!row) throw new HttpError(409, 'TURN_IN_PROGRESS', 'Genie is still working on your last message.')
  return { id, state: threadState(row.state) }
}

export async function finishTurn(db: Database, userId: string, id: string, state: Thread) {
  const trimmed = { ...state, messages: state.messages.slice(-40) }
  const { rows } = await db.query(`
    UPDATE genie_threads SET state = $3::jsonb, active_turn = NULL, lease_until = NULL
    WHERE user_id = $1 AND active_turn = $2 RETURNING user_id
  `, [userId, id, JSON.stringify(trimmed)])
  if (rows.length === 0) throw new HttpError(409, 'TURN_EXPIRED', 'This turn expired. Refresh your cart and try again.')
}

export async function releaseTurn(db: Database, userId: string, id: string) {
  await db.query(`
    UPDATE genie_threads SET active_turn = NULL, lease_until = NULL
    WHERE user_id = $1 AND active_turn = $2
  `, [userId, id])
}
