import { parse as parseCookies } from 'cookie'
import type { Request } from 'express'
import type { Database } from '../db/database.ts'
import { findUserByToken } from './accounts.ts'

export const sessionCookie = 'twiggy_session'

export function cookieToken(request: Request): string | undefined {
  return parseCookies(request.get('cookie') ?? '')[sessionCookie]
}

export function bearerToken(authorization: string | undefined): string | undefined {
  return /^Bearer +([^\s]+)$/i.exec(authorization ?? '')?.[1]
}

export function authenticateRequest(db: Database, request: Request) {
  const authorization = request.get('authorization')
  if (authorization === undefined) return findUserByToken(db, cookieToken(request), 'session')
  return findUserByToken(db, bearerToken(authorization), 'eval')
}
