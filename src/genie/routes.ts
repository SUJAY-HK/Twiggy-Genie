import { isDeepStrictEqual } from 'node:util'
import express from 'express'
import type { Request } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { authenticateRequest } from '../auth/request.ts'
import type { Database } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import { visiblePreview } from './contracts.ts'
import type { GenieEvent, ThreadView } from './contracts.ts'
import { withMcpClient } from './mcp.ts'
import { maxSpeechTextLength, synthesizeReply } from './speech.ts'
import { beginTurn, finishTurn, readThread, releaseTurn } from './store.ts'
import { runTurn } from './turn.ts'
import { replyVoiceLocale } from './voice-language.ts'

const input = z.strictObject({ message: z.string().trim().min(1).max(2_000) })
const speechInput = z.strictObject({ reply: z.string().min(1).max(maxSpeechTextLength) })

function backendPort(request: Request) {
  const port = request.socket.localPort
  if (!port) throw new HttpError(503, 'GENIE_UNAVAILABLE', 'Genie could not connect to Twiggy.')
  return port
}

export function createGenieRouter(db: Database) {
  const router = express.Router()
  const chatLimit = rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' } },
  })
  const speechLimit = rateLimit({
    windowMs: 60_000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'SPEECH_LIMITED', message: 'Too many playback requests. Try again in a minute.' } },
  })
  router.use('/genie', async (request, response, next) => {
    response.set('Cache-Control', 'no-store')
    const user = await authenticateRequest(db, request)
    if (!user) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to use Genie.')
    response.locals.user = user
    next()
  }, express.json({ limit: '12kb' }))

  router.get('/genie', async (request, response) => {
    const userId: string = response.locals.user.id
    const state = await readThread(db, userId)
    const view = await withMcpClient(db, userId, backendPort(request), async (call): Promise<ThreadView> => {
      const { cart } = await call('view_cart')
      const order = state.lastOrderId ? (await call('track_order', { orderId: state.lastOrderId })).order : null
      const preview = state.pending?.preview
      const pending = state.pending && preview && isDeepStrictEqual(preview.cart, cart)
        && new Date(preview.expiresAt).getTime() > Date.now() ? visiblePreview(state.pending) : null
      return { messages: state.messages, cart, order, pending }
    })
    response.json(view)
  })

  router.get('/genie/order', async (request, response) => {
    const userId: string = response.locals.user.id
    const { lastOrderId } = await readThread(db, userId)
    if (!lastOrderId) {
      response.json({ order: null })
      return
    }
    response.json(await withMcpClient(db, userId, backendPort(request), (call) => call('track_order', { orderId: lastOrderId })))
  })

  router.post('/genie/speech', speechLimit, async (request, response) => {
    const { reply } = speechInput.parse(request.body)
    const { messages } = await readThread(db, response.locals.user.id)
    const index = messages.findLastIndex((message) => message.role === 'assistant')
    const previous = messages[index - 1]
    if (messages[index]?.text !== reply || previous?.role !== 'user') {
      throw new HttpError(409, 'SPEECH_REPLY_CHANGED', 'Refresh Genie before replaying the latest reply.')
    }
    const audio = await synthesizeReply(reply, replyVoiceLocale(previous.text))
    response.type('audio/wav').send(audio)
  })

  router.post('/genie/chat', chatLimit, async (request, response) => {
    const { message } = input.parse(request.body)
    const user = response.locals.user
    const port = backendPort(request)
    const turn = await beginTurn(db, user.id)
    const emit = (event: GenieEvent) => {
      if (!response.destroyed) response.write(`${JSON.stringify(event)}\n`)
    }
    try {
      response.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' })
      response.flushHeaders()
      const result = await withMcpClient(db, user.id, port, (call) => runTurn(call, turn.state, message, user.profile, emit), emit)
      turn.state.messages.push({ role: 'user', text: message }, { role: 'assistant', text: result.text })
      await finishTurn(db, user.id, turn.id, turn.state)
      for (const delta of result.text.match(/[^\n]+\n*|\n+/g) ?? []) emit({ type: 'text', delta })
      emit({ type: 'done', approval: turn.state.pending?.approval ?? null, usage: result.usage })
    } catch (error) {
      console.error('Genie turn failed:', error instanceof Error ? error.name : 'Unknown error')
      emit({ type: 'error', message: 'Genie couldn’t finish this turn. Refresh your cart before trying again.' })
      await releaseTurn(db, user.id, turn.id)
    } finally {
      response.end()
    }
  })

  return router
}
