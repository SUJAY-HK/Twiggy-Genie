import type { z } from 'zod'
import type { cartOutput, orderOutput, previewOutput } from '../mcp/schemas.ts'

export type Cart = z.infer<typeof cartOutput>['cart']
export type Order = z.infer<typeof orderOutput>['order']
export type Preview = z.infer<typeof previewOutput>
export type Message = { role: 'user' | 'assistant'; text: string }
export type Approval = 'confirm' | 'budget' | 'high_total'

export type Thread = {
  messages: Message[]
  lastOrderId: string | null
  pending: { preview: Preview; approval: Approval } | null
}

export type Usage = { mode: 'local' | 'gemini'; model?: string; inputTokens?: number; outputTokens?: number }
export type GenieEvent =
  | { type: 'tool'; id: number; name: string; status: 'running' | 'done' | 'failed'; detail?: string }
  | { type: 'cart'; cart: Cart }
  | { type: 'preview'; cart: Cart; expiresAt: string; approval: Approval }
  | { type: 'order'; order: Order }
  | { type: 'text'; delta: string }
  | { type: 'error'; message: string }
  | { type: 'done'; approval: Approval | null; usage: Usage }

export type ThreadView = {
  messages: Message[]
  cart: Cart
  order: Order | null
  pending: { cart: Cart; expiresAt: string; approval: Approval } | null
}

export function visiblePreview(pending: NonNullable<Thread['pending']>) {
  return { cart: pending.preview.cart, expiresAt: pending.preview.expiresAt, approval: pending.approval }
}
