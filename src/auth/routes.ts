import { parse as parseCookies } from 'cookie'
import express from 'express'
import type { CookieOptions, ErrorRequestHandler, Request } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import type { Database } from '../db/database.ts'
import { findUserByToken, login, mintEvalToken, register, revokeSession, sessionTtlSeconds, updateUserProfile } from './accounts.ts'
import { evalProfileSchema, profilePatchSchema, signupProfileSchema } from './profile.ts'

const sessionCookie = 'twiggy_session'
const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) })
const signupSchema = loginSchema.extend({
  password: z.string().min(12).max(128),
  profile: signupProfileSchema,
})

class AuthRequestError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

function cookieToken(request: Request): string | undefined {
  return parseCookies(request.get('cookie') ?? '')[sessionCookie]
}

function unauthorized() {
  return new AuthRequestError(401, 'UNAUTHORIZED', 'A valid Twiggy credential is required.')
}

const handleAuthError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }
  if (error instanceof AuthRequestError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } })
    return
  }
  if (error instanceof z.ZodError) {
    const fields = error.issues.map(({ path, message }) => ({ field: path.join('.'), message }))
    response.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Check the request fields.', fields } })
    return
  }
  if (error.status === 400 || error.status === 413 || error.status === 415) {
    response.status(error.status).json({ error: { code: 'INVALID_BODY', message: 'Send a valid JSON request body.' } })
    return
  }
  console.error('Account request failed:', error instanceof Error ? error.name : 'Unknown error')
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Twiggy could not complete the request.' } })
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
    if (!account) throw new AuthRequestError(409, 'EMAIL_IN_USE', 'An account already uses that email.')
    response.cookie(sessionCookie, account.session, sessionCookieOptions)
    response.status(201).json({ user: account.user })
  })

  router.post('/auth/login', accountLimit, async (request, response) => {
    const { email, password } = loginSchema.parse(request.body)
    const account = await login(db, email, password)
    if (!account) throw new AuthRequestError(401, 'INVALID_CREDENTIALS', 'Check your email and password.')
    response.cookie(sessionCookie, account.session, sessionCookieOptions)
    response.json({ user: account.user })
  })

  router.post('/auth/logout', async (request, response) => {
    await revokeSession(db, cookieToken(request))
    response.clearCookie(sessionCookie, cookieOptions).status(204).end()
  })

  router.get('/profile', async (request, response) => {
    const authorization = request.get('authorization')
    const user = authorization === undefined
      ? await findUserByToken(db, cookieToken(request), 'session')
      : await findUserByToken(db, /^Bearer ([^\s]+)$/i.exec(authorization)?.[1], 'eval')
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

  router.use(handleAuthError)
  return router
}
