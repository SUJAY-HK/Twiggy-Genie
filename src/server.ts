import { fileURLToPath } from 'node:url'
import express from 'express'
import { z } from 'zod'
import { createAuthRouter } from './auth/routes.ts'
import { createCommerceRouter } from './commerce/routes.ts'
import { openDatabase } from './db/database.ts'
import type { Database } from './db/database.ts'
import { createGenieRouter } from './genie/routes.ts'
import { createGroupsRouter } from './groups/routes.ts'
import { handleApiError } from './http/errors.ts'
import { createMcpRouter } from './mcp/routes.ts'

export function createApp(db: Database) {
  const app = express()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY_HOPS !== undefined) {
    app.set('trust proxy', z.coerce.number().int().nonnegative().parse(process.env.TRUST_PROXY_HOPS))
  }

  app.use('/api', createAuthRouter(db))
  app.use('/api', createCommerceRouter(db))
  app.use('/api', createGenieRouter(db))
  app.use('/api', createGroupsRouter(db))
  app.use('/mcp', createMcpRouter(db))

  app.get('/health', async (_request, response) => {
    try {
      const { rows: [health] } = await db.query<{ ready: boolean }>(`
        SELECT EXISTS (SELECT 1 FROM restaurants)
          AND EXISTS (SELECT 1 FROM dishes) AS ready
      `)
      if (health.ready) {
        response.json({ status: 'ok' })
        return
      }
    } catch (error) {
      console.error('Database readiness check failed:', error instanceof Error ? error.message : error)
    }
    response.status(503).json({ status: 'unavailable' })
  })

  app.use(express.static(fileURLToPath(new URL('../dist/web/', import.meta.url))))
  app.use(handleApiError)
  return app
}

if (import.meta.main) {
  const port = z.coerce.number().int().min(1).max(65_535).parse(process.env.PORT ?? '3000')
  const db = await openDatabase()
  const server = createApp(db).listen(port, '0.0.0.0', () => {
    console.log(`Twiggy Genie listening at http://localhost:${port}`)
  })

  async function stop() {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    await db.close()
  }

  function shutdown() {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
    void stop().catch((error) => {
      console.error('Shutdown failed:', error)
      process.exitCode = 1
    })
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
