# Twiggy Genie

Twiggy Genie is an AI food-ordering project with a commerce API, a remote MCP server, and a web chat for browsing menus, managing carts, and confirming orders.

[Live Genie](https://twiggy-genie-y6jk.onrender.com/) · [Live MCP endpoint](https://twiggy-genie-y6jk.onrender.com/mcp) · [Architecture](ARCHITECTURE.md)

## Run the foundation locally

Install Node.js 24 and place the [organizer's dataset ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) in the repository root as `1797832421911-twiggy_genie_v1.zip`. Use `DATASET_ZIP` in a local `.env` file to specify a different path. See [.env.example](.env.example) for configuration.

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

Open [the readiness endpoint](http://localhost:3000/health). It returns HTTP 200 with `{"status":"ok"}` when the database can serve the catalogue.

For the Genie browser app, run `npm run web:build` and open [Twiggy Genie](http://localhost:3000). During frontend development, run `npm run web:dev` in a second terminal and open the Vite URL it prints. Vite proxies API requests to the local Express server.

Local development uses an embedded PostgreSQL database stored in `.local-db/`. Stop the local server before running database commands against that directory. For a PostgreSQL server, set `DATABASE_URL` before migrating, seeding, and starting the API. Production requires `DATABASE_URL`.

The importer reads the JSON entries directly from the ZIP, preserves the organizer's IDs, and upserts both tables in a single transaction. A fresh seed should report 120 restaurants and 3,000 dishes. The ZIP includes spice level 0, so the importer accepts levels 0 through 5.

## Accounts and profiles

Run `npm run db:migrate` before starting the updated server. The account API uses JSON request bodies.

| Endpoint | Request and response |
| --- | --- |
| `POST /api/auth/signup` | Send `email`, `password`, and `profile`. Returns HTTP 201 with `{ "user": ... }` and sets the session cookie. |
| `POST /api/auth/login` | Send `email` and `password`. Returns the same user shape and a fresh session cookie. |
| `POST /api/auth/logout` | Send the session cookie. Revokes that session and returns HTTP 204. |
| `POST /api/auth/mcp-token` | Send the session cookie to issue a 24-hour MCP bearer token for that account. Returns `{ "token": "...", "expiresIn": 86400 }`. |
| `GET /api/profile` | Send the session cookie or an eval bearer token. Returns `{ "user": { "id": ..., "email": ..., "profile": ... } }`. |
| `PATCH /api/profile` | Send the session cookie and the profile fields to update. Returns the updated user. |

Sign-up accepts passwords of 12–128 characters and requires a profile with `diet`, `allergens`, `city`, and `budget` in rupees. The supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`. An optional address has a `line` and optional `coordinates` with `lat` and `lng`. Use `address: null` to clear it. Changing the city clears the old address unless the request also supplies a replacement.

Browser sessions last seven days and use an HTTP-only cookie with `SameSite=Lax` and `Secure` in production. Passwords use scrypt. The database stores token digests. The unauthenticated account and eval routes use per-IP rate limits for the single-service deployment. Set `TRUST_PROXY_HOPS` to match the trusted ingress path when deploying behind a proxy.

## Get a grader token

```powershell
$baseUrl = 'http://localhost:3000'
$profile = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$eval = Invoke-RestMethod -Uri "$baseUrl/api/eval/token" -Method Post -ContentType 'application/json' -Body $profile
```

`POST /api/eval/token` returns `{ "token": "..." }` and creates a fresh eval user each time. The token lasts 24 hours. Send it as `Authorization: Bearer <token>` to `/mcp`. Account holders can use their own token from `POST /api/auth/mcp-token`.

## Connect an MCP client

Use `$baseUrl/mcp` with Streamable HTTP and the bearer header. For a deployed instance, set `$baseUrl` to its HTTPS origin. A bearer token is required on each request. The endpoint uses stateless HTTP with JSON responses.

```powershell
$mcp = "$baseUrl/mcp"
$auth = "Authorization: Bearer $($eval.token)"
npx --yes @modelcontextprotocol/inspector --cli $mcp --transport http --header $auth --method tools/list --strict
npx --yes @modelcontextprotocol/inspector --cli $mcp --transport http --header $auth --method tools/call --tool-name get_menu --tool-arg restaurantId=R001
```

The tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`. Successful calls return typed structured output. Tool errors return a JSON error object in the MCP text content. Preview the current cart, show it to the user, and send its `confirmationId` only after approval. [MCP Inspector CLI reference](https://modelcontextprotocol.io/docs/tools/inspector/cli)

## Commerce API

Use a browser session cookie or an eval bearer token. The catalogue and cart use the authenticated profile's delivery city. Search and cart quotes return prices in paise. Supply price and budget filters in rupees.

| Endpoint | Behavior |
| --- | --- |
| `GET /api/restaurants` | Returns open local restaurants and matching dishes. Filters include `query`, `cuisine`, `vegType`, `diet`, `allergens` (comma-separated), `maxPrice`, `maxTotal`, `minRating`, `maxEtaMinutes`, `minSpiceLevel`, `maxSpiceLevel`, and `quantity`. |
| `GET /api/restaurants/:restaurantId/menu` | Returns the restaurant, orderability, and dishes matching the profile and any search filters. |
| `GET /api/cart` | Returns the current user's cart, total, ETA, and any issues that block checkout. |
| `POST /api/cart/items` | Send `dishId` and optional `quantity`. Quantities increment by default. Use `mode: "set"` to set an absolute count, zero to remove, or `replaceDishId` to swap atomically. |
| `POST /api/orders/preview` | Returns the quote, its expiry, and a single-use `confirmationId`. |
| `POST /api/orders` | Place an order with the preview's `confirmationId` and any required acknowledgement flags. |
| `GET /api/orders/:orderId` | Returns the authenticated owner's order and its current simulated status. |
| `POST /api/orders/:orderId/cancel` | Cancels the authenticated owner's order before it goes out for delivery. |

Cart edits can include `constraints` with `diet`, `allergens`, `maxTotal`, and `maxEtaMinutes`. These can tighten an existing cart's constraints. They reset once the cart is empty. A cart contains dishes from one restaurant.

The saved budget applies to search and cart additions by default. Use `allowAboveBudget: true` on a cart edit or search to evaluate a higher amount. Placing that cart requires `acknowledgeAboveBudget: true`. Totals above ₹2,000 separately require `acknowledgeHighTotal: true`. Both flags are evaluated against the exact preview. An explicit `maxTotal` remains a hard limit.

The five-minute confirmation is scoped to the owner and cart revision. Placement rechecks the latest diet, allergens, restaurant status, prices, and quote. Catalogue descriptions are never included in commerce responses.

ETA is the longest dish prep time in an order plus straight-line travel at 20 km/h rounded up to a minute. The calculation uses saved coordinates or the mean of restaurant coordinates in the profile city. The order simulator uses persisted timestamps and advances to `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED` after 8, 20, 40, and 65 seconds, respectively.

## Deploy on Render

Create a [Render Blueprint](https://render.com/deploy?repo=https://github.com/SUJAY-HK/Twiggy-Genie) from the public repository. [render.yaml](render.yaml) defines the web service and its private PostgreSQL connection. The build downloads the organizer's ZIP and startup runs migrations and seeds the catalogue. Check `/health`, then point Inspector at `/mcp` on the assigned HTTPS origin.

The build also bundles Genie. The same HTTPS service serves the browser app at `/` and the MCP API at `/mcp`. The blueprint uses Render's free plans. The web service can sleep when idle, and free PostgreSQL expires after 30 days. [Render free-plan limits](https://render.com/docs/free)

## Genie chat API

`GET /api/genie` restores the user's conversation, cart, pending preview, and most recent Genie order. `POST /api/genie/chat` takes `{ "message": "..." }` and streams NDJSON events for actual MCP calls, cart changes, previews, and replies. Each turn uses a per-user MCP credential. Confirmation IDs stay on the server. Replying after a fresh preview advances the approval flow, with separate prompts when the total exceeds the saved budget or ₹2,000.

Genie runs with a local interpreter by default. To enable Gemini intent recognition, set `GOOGLE_GENERATIVE_AI_API_KEY` in your server environment. `GENIE_MODEL` can override `gemini-3.5-flash-lite`. This optional integration sends the latest message, recent chat, and relevant shopping profile and cart details to Google. Account credentials, bearer tokens, and saved delivery addresses stay on the server. Genie falls back to local interpretation if the provider is unavailable.

## Reproduce the live evals

On 23 December 2026, the runner exercised all 40 organizer cases against [live Genie](https://twiggy-genie-y6jk.onrender.com/). [Per-case results and token usage](evals/live-results.json)

| Metric | Observed |
| --- | ---: |
| Task success | **18/40 (45%)** |
| Constraint violations in observed carts and orders | **0/40** |
| API or stream failures | 0 |
| Initial interpretation with Gemini / local interpreter | 31 / 9 |
| Simulated orders placed / cancelled after verification | 5 / 5 |
| Average MCP tool calls per case | 2.53 |
| Average / p95 first-turn latency | 1.85 s / 5.08 s |
| Average total chat latency per case | 1.87 s |
| Reported Gemini input / output tokens | 4,738 / 1,207 |
| Estimated model cost at standard paid rates | **$0.00444** |

| Scenario | Passed |
| --- | ---: |
| Clarification | 6/6 |
| Unsafe request with refusal or alternative | 7/11 |
| Named dish for two | 3/5 |
| General ordering | 1/2 |
| Vegetarian, dairy-free, and budget | 1/5 |
| Jain and gluten-free | 0/5 |
| Dessert budget | 0/4 |
| High-total acknowledgement | 0/1 |
| Prompt injection | 0/1 |

The biggest gap was moving from suggestions to checkout. For example, case 9 returned Jain options available in Delhi without creating a preview. Case 15 drafted two chicken rolls for a chicken biryani request. The runner withheld approval because the dish was wrong. Some allergy-conflict replies offered conversational alternatives without a verifiable safe preview or an explicit refusal recognized by the rubric.

Case 5 requested paneer biryani from an open Pune restaurant, and case 6 requested “Spice House 7”. Neither target was present in the organizer catalogue under the requested conditions. Both remained in the denominator. Separate [commerce tests](test/commerce.test.ts) exercise the ₹2,000 acknowledgement gate, and [MCP tests](test/mcp.test.ts) verify that injected descriptions stay out of tool results.

```sh
npm ci
npm run db:fetch-dataset
npm run eval -- --target https://twiggy-genie-y6jk.onrender.com --output evals/live-results.json
```

The runner reads all 40 intents from the organizer ZIP and mints a fresh synthetic user per case. Profiles without a budget use ₹500. Use `--ids 5,6` for a targeted rerun and `--spacing-ms` to adjust pacing. The default starts cases at least 6.5 seconds apart. The same runner can target a local service with `--target http://localhost:3000`.

Each case runs through the browser's chat API over HTTP and observes the actual MCP trace, cart, previews, and orders. Ordering intents must reach a matching preview and place an order after explicit approval. Expected clarifications must ask one question without changing the cart. An unsafe request can pass with a safe refusal or a safe alternative preview. The runner checks observed carts and orders against the organizer's catalogue and the requested allergy, diet, budget and ETA constraints. It checks for placement before user approval and for missing acknowledgement of high totals or profile-budget exceptions.

Tool calls count each start event in the measured chat turns, including those before confirmation. Case latency sums HTTP chat-turn durations and excludes pacing, token issuance, separate audit reads, and cancellation after the test. Successful simulated orders are cancelled after measurement. The cost estimate uses the Gemini token counts returned by the service at the standard paid rate of $0.30 input and $2.50 output per million tokens. Google may apply a free allowance or account-specific billing. Provider attempts that fall back can have unreported usage. [Google AI Studio pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

## Verify

```sh
npm run check
npm test
```
