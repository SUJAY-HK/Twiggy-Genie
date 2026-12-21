import type { ErrorRequestHandler } from 'express'
import { z } from 'zod'

export class HttpError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export const handleApiError: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error)
    return
  }
  if (error instanceof HttpError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } })
    return
  }
  if (error instanceof z.ZodError) {
    const fields = error.issues.map(({ path, message }) => ({ field: path.join('.'), message }))
    response.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Check the request fields.', fields } })
    return
  }
  const status = error?.status
  if (status === 400 || status === 413 || status === 415) {
    response.status(status).json({ error: { code: 'INVALID_BODY', message: 'Send a valid JSON request body.' } })
    return
  }
  console.error('Twiggy API request failed:', error instanceof Error ? error.name : 'Unknown error')
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Twiggy could not complete the request.' } })
}
