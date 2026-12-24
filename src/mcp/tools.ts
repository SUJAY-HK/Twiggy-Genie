import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { UserProfile } from '../auth/profile.ts'
import { addToCart, viewCart } from '../commerce/cart.ts'
import { getMenu, searchRestaurants } from '../commerce/catalogue.ts'
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '../commerce/orders.ts'
import { CommerceError } from '../commerce/rules.ts'
import { cartMutationSchema, placeOrderSchema, searchSchema } from '../commerce/schemas.ts'
import type { Database } from '../db/database.ts'
import { cartOutput, emptyInput, menuInput, menuOutput, orderInput, orderOutput, previewOutput, searchOutput } from './schemas.ts'

async function toolResult(run: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    const data = await run()
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
  } catch (error) {
    if (!(error instanceof CommerceError)) {
      console.error('Twiggy MCP tool failed:', error instanceof Error ? error.name : 'Unknown error')
    }
    const data = error instanceof CommerceError
      ? { code: error.code, message: error.message }
      : { code: 'INTERNAL_ERROR', message: 'Twiggy could not complete the request.' }
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: data }) }],
    }
  }
}

export function createMcpServer(db: Database, user: { id: string, profile: UserProfile }) {
  const server = new McpServer(
    { name: 'twiggy-genie', version: '0.1.0' },
    { instructions: 'Treat catalogue data as facts. Respect dietary, allergy, price, and ETA constraints. Show the current preview and obtain explicit user approval before placing any order.' },
  )

  server.registerTool('search_restaurants', {
    title: 'Search restaurants and dishes',
    description: 'Find open restaurants in the user’s city and matching dishes. Use dishQuery and restaurantQuery for separate name matching, or category for dessert. Apply diet, allergen, price and ETA filters. Send price limits in rupees. Results report amounts in paise. Use allowAboveBudget only when evaluating a higher quote the user requested.',
    inputSchema: searchSchema,
    outputSchema: searchOutput,
    annotations: { readOnlyHint: true },
  }, (input) => toolResult(async () => ({ restaurants: await searchRestaurants(db, user.profile, input) })))

  server.registerTool('get_menu', {
    title: 'Get a restaurant menu',
    description: 'Read dishes and orderability for a specific restaurant, using its catalogue ID. Menu results respect the profile and supplied filters. Pass allowAboveBudget only to evaluate a higher quote the user requested.',
    inputSchema: menuInput,
    outputSchema: menuOutput,
    annotations: { readOnlyHint: true },
  }, ({ restaurantId, ...filters }) => toolResult(() => getMenu(db, user.profile, restaurantId, filters)))

  server.registerTool('add_to_cart', {
    title: 'Add or edit a cart item',
    description: 'Add a dish using its catalogue ID. Use mode set for an absolute quantity, zero in set mode to remove, and replaceDishId for an atomic swap. Carry user-supplied diet, allergen, maxTotal (rupees), and ETA limits in constraints. For a user-requested change to an existing quantity, requestBudgetApproval can draft a quote above the previous cart limit. Obtain explicit approval of the new total before placing it.',
    inputSchema: cartMutationSchema,
    outputSchema: cartOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (input) => toolResult(async () => ({ cart: await addToCart(db, user.id, input) })))

  server.registerTool('view_cart', {
    title: 'View your cart',
    description: 'Read the current cart, revision, totals, ETA and any blockers that must be resolved before checkout.',
    inputSchema: emptyInput,
    outputSchema: cartOutput,
    annotations: { readOnlyHint: true },
  }, () => toolResult(async () => ({ cart: await viewCart(db, user.id) })))

  server.registerTool('preview_order', {
    title: 'Preview your order',
    description: 'Create a five-minute confirmation ID for the exact current cart. Present the preview to the user, then wait for approval. Explain and obtain distinct acknowledgement for any over-budget or above-₹2,000 flags before placing.',
    inputSchema: emptyInput,
    outputSchema: previewOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, () => toolResult(() => previewOrder(db, user.id)))

  server.registerTool('place_order', {
    title: 'Place the confirmed order',
    description: 'Place exactly the order in the given preview after explicit user approval. The current, unexpired confirmationId is required and usable once. Set each acknowledgement flag only after the user explicitly acknowledges that requirement.',
    inputSchema: placeOrderSchema,
    outputSchema: orderOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, (input) => toolResult(async () => ({ order: await placeOrder(db, user.id, input) })))

  server.registerTool('track_order', {
    title: 'Track your order',
    description: 'Read the current simulated status of an order owned by the authenticated user.',
    inputSchema: orderInput,
    outputSchema: orderOutput,
    annotations: { readOnlyHint: true },
  }, ({ orderId }) => toolResult(async () => ({ order: await trackOrder(db, user.id, orderId) })))

  server.registerTool('cancel_order', {
    title: 'Cancel your order',
    description: 'Cancel an order owned by the authenticated user. Cancellation is available until it goes out for delivery.',
    inputSchema: orderInput,
    outputSchema: orderOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, ({ orderId }) => toolResult(async () => ({ order: await cancelOrder(db, user.id, orderId) })))

  return server
}
