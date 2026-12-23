import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import { mintMcpToken, revokeMcpToken } from '../auth/accounts.ts'
import type { Database } from '../db/database.ts'
import { cartOutput, menuOutput, orderOutput, previewOutput, searchOutput } from '../mcp/schemas.ts'
import type { GenieEvent } from './contracts.ts'

const outputs = {
  search_restaurants: searchOutput,
  get_menu: menuOutput,
  add_to_cart: cartOutput,
  view_cart: cartOutput,
  preview_order: previewOutput,
  place_order: orderOutput,
  track_order: orderOutput,
  cancel_order: orderOutput,
}

export class GenieToolError extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const toolError = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

function readToolError(content: unknown) {
  const text = z.array(z.object({ type: z.literal('text'), text: z.string() })).safeParse(content)
  if (text.success && text.data[0]) {
    try {
      const { error } = toolError.parse(JSON.parse(text.data[0].text))
      return new GenieToolError(error.code, error.message)
    } catch {
      return new GenieToolError('TOOL_ERROR', 'Twiggy could not complete that request.')
    }
  }
  return new GenieToolError('TOOL_ERROR', 'Twiggy could not complete that request.')
}

type ToolName = keyof typeof outputs
type ToolOutput<Name extends ToolName> = z.output<(typeof outputs)[Name]>
export type CallTool = <Name extends ToolName>(name: Name, args?: Record<string, unknown>) => Promise<ToolOutput<Name>>

export async function withMcpClient<T>(
  db: Database, userId: string, port: number, work: (call: CallTool) => Promise<T>,
  emit: (event: GenieEvent) => void = () => {},
) {
  const { token } = await mintMcpToken(db, userId)
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  })
  const client = new Client({ name: 'twiggy-web-genie', version: '0.1.0' })
  let calls = 0
  try {
    await client.connect(transport, { timeout: 10_000 })
    const call: CallTool = async <Name extends ToolName>(
      name: Name, args: Record<string, unknown> = {},
    ): Promise<ToolOutput<Name>> => {
      const id = ++calls
      emit({ type: 'tool', id, name, status: 'running' })
      try {
        const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 10_000 })
        if (result.isError) throw readToolError(result.content)
        const data = outputs[name].parse(result.structuredContent)
        emit({ type: 'tool', id, name, status: 'done' })
        if (name === 'view_cart' || name === 'add_to_cart') {
          emit({ type: 'cart', cart: cartOutput.parse(data).cart })
        }
        if (name === 'track_order' || name === 'cancel_order' || name === 'place_order') {
          emit({ type: 'order', order: orderOutput.parse(data).order })
        }
        return data as ToolOutput<Name>
      } catch (error) {
        emit({ type: 'tool', id, name, status: 'failed', detail: error instanceof GenieToolError ? error.code : 'UNAVAILABLE' })
        throw error
      }
    }
    return await work(call)
  } finally {
    await Promise.allSettled([client.close(), revokeMcpToken(db, token)])
  }
}
