import type { UserProfile } from '../../src/auth/profile.ts'
import type { GenieEvent } from '../../src/genie/contracts.ts'

export type User = { id: string; email: string | null; profile: UserProfile }

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function checked(response: Response) {
  if (response.ok) return response
  const body = await response.json().catch(() => null)
  const details = body?.error?.fields?.map((field: { field: string; message: string }) => field.message).join(' ')
  throw new ApiError(response.status, details || body?.error?.message || 'Twiggy is unavailable. Try again in a moment.')
}

export function jsonBody(method: 'POST' | 'PATCH', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await checked(await fetch(`/api${path}`, init))
  if (response.status === 204) return undefined as T
  return response.json()
}

export async function fetchReplyAudio(reply: string, signal: AbortSignal): Promise<Blob> {
  const response = await checked(await fetch('/api/genie/speech', { ...jsonBody('POST', { reply }), signal }))
  return response.blob()
}

export async function streamChat(message: string, onEvent: (event: GenieEvent) => void) {
  const response = await checked(await fetch('/api/genie/chat', jsonBody('POST', { message })))
  if (!response.body) throw new Error('The reply stream is unavailable.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let complete = false
  function receive(line: string) {
    if (!line.trim()) return
    const event = JSON.parse(line) as GenieEvent
    if (event.type === 'error') throw new Error(event.message)
    if (event.type === 'done') complete = true
    onEvent(event)
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) receive(line)
    }
    receive(buffer)
    if (!complete) throw new Error('The reply was interrupted. Refresh your cart to see its latest state.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
