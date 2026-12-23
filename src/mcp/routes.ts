import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import express from 'express'
import type { ErrorRequestHandler, Response } from 'express'
import { findMcpUserByToken } from '../auth/accounts.ts'
import { bearerToken } from '../auth/request.ts'
import type { Database } from '../db/database.ts'
import { createMcpServer } from './tools.ts'

function rpcError(response: Response, status: number, code: number, message: string): void {
  response.status(status).json({ jsonrpc: '2.0', id: null, error: { code, message } })
}

const handleMcpError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }
  if (error?.status === 400) {
    rpcError(response, 400, -32700, 'Parse error')
    return
  }
  if (error?.status === 413 || error?.status === 415) {
    rpcError(response, error.status, -32600, 'Unsupported request body')
    return
  }
  console.error('Twiggy MCP request failed:', error instanceof Error ? error.name : 'Unknown error')
  rpcError(response, 500, -32603, 'Internal error')
}

export function createMcpRouter(db: Database) {
  const router = express.Router()
  const allowedOrigins = new Set((process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean))

  router.all('/', async (request, response, next) => {
    response.set('Cache-Control', 'no-store')
    const origin = request.get('origin')
    if (origin !== undefined && !allowedOrigins.has(origin)) {
      rpcError(response, 403, -32000, 'Origin not allowed')
      return
    }
    const user = await findMcpUserByToken(db, bearerToken(request.get('authorization')))
    if (!user) {
      response.set('WWW-Authenticate', 'Bearer realm="twiggy-mcp"')
      rpcError(response, 401, -32000, 'A valid Twiggy MCP bearer token is required.')
      return
    }
    if (request.method !== 'POST') {
      response.set('Allow', 'POST')
      rpcError(response, 405, -32000, 'Method not allowed')
      return
    }
    response.locals.user = user
    next()
  })

  router.post('/', express.json({ limit: '64kb', inflate: false }), async (request, response) => {
    const server = createMcpServer(db, response.locals.user)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    response.once('close', () => {
      void server.close().catch(() => console.error('Twiggy MCP transport failed to close.'))
    })
    await server.connect(transport)
    await transport.handleRequest(request, response, request.body)
  })

  router.use(handleMcpError)
  return router
}
