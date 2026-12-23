import express from 'express'
import type { CookieOptions } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import type { Database } from '../db/database.ts'
import { HttpError } from '../http/errors.ts'
import { findUserByToken, login, mintEvalToken, mintMcpToken, register, revokeSession, sessionTtlSeconds, updateUserProfile } from './accounts.ts'
import { evalProfileSchema, profilePatchSchema, signupProfileSchema } from './profile.ts'
import { authenticateRequest, cookieToken, sessionCookie } from './request.ts'
const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) })
const signupSchema = loginSchema.extend({
  password: z.string().min(12).max(128),
  profile: signupProfileSchema,
})

function unauthorized() {
  return new HttpError(401, 'UNAUTHORIZED', 'A valid Twiggy credential is required.')
}

function limitRequests(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' } },
  })
}

export function createAuthRouter(db: Database) {
  const router = express.Router()
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/api',
  }
  const sessionCookieOptions = { ...cookieOptions, maxAge: sessionTtlSeconds * 1_000 }
  const accountLimit = limitRequests(20)
  const evalLimit = limitRequests(120)

  router.use(['/auth', '/profile', '/eval'], (_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, express.json({ limit: '16kb' }))

  router.post('/auth/signup', accountLimit, async (request, response) => {
    const { email, password, profile } = signupSchema.parse(request.body)
    const account = await register(db, email, password, { ...profile, address: profile.address ?? null })
    if (!account) throw new HttpError(409, 'EMAIL_IN_USE', 'An account already uses that email.')
    response.cookie(sessionCookie, account.session, sessionCookieOptions)
    response.status(201).json({ user: account.user })
  })

  router.post('/auth/login', accountLimit, async (request, response) => {
    const { email, password } = loginSchema.parse(request.body)
    const account = await login(db, email, password)
    if (!account) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Check your email and password.')
    response.cookie(sessionCookie, account.session, sessionCookieOptions)
    response.json({ user: account.user })
  })

  router.post('/auth/logout', async (request, response) => {
    await revokeSession(db, cookieToken(request))
    response.clearCookie(sessionCookie, cookieOptions).status(204).end()
  })

  router.post('/auth/mcp-token', accountLimit, async (request, response) => {
    const user = await findUserByToken(db, cookieToken(request), 'session')
    if (!user) throw unauthorized()
    response.json(await mintMcpToken(db, user.id))
  })

  router.get('/profile', async (request, response) => {
    const user = await authenticateRequest(db, request)
    if (!user) throw unauthorized()
    response.json({ user })
  })

  router.patch('/profile', async (request, response) => {
    const user = await findUserByToken(db, cookieToken(request), 'session')
    if (!user) throw unauthorized()
    const patch = profilePatchSchema.parse(request.body)
    const updated = await updateUserProfile(db, user.id, patch)
    if (!updated) throw unauthorized()
    response.json({ user: updated })
  })

  router.post('/eval/token', evalLimit, async (request, response) => {
    const token = await mintEvalToken(db, evalProfileSchema.parse(request.body))
    response.json({ token })
  })

  return router
}
