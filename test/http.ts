import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { Server } from 'node:http'
import type { TestContext } from 'node:test'
import { openLocalDatabase } from '../src/db/database.ts'
import { migrate } from '../src/db/migrate.ts'
import { createApp } from '../src/server.ts'

export async function startTestApp(t: TestContext) {
  const db = await openLocalDatabase('memory://')
  let server: Server | undefined
  t.after(async () => {
    try {
      if (server?.listening) {
        const running = server
        await new Promise<void>((resolve, reject) => {
          running.close((error) => error ? reject(error) : resolve())
        })
      }
    } finally {
      await db.close()
    }
  })
  await migrate(db)
  server = createApp(db).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return { db, url: `http://127.0.0.1:${address.port}/api` }
}

export function sendJson(url: string, method: 'POST' | 'PATCH', body: object, headers: Record<string, string> = {}) {
  return fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}
