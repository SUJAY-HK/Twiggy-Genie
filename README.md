# Twiggy Genie

Twiggy Genie is an AI food-ordering project with a commerce API, a remote MCP server, and a web chat for browsing menus, managing carts, and confirming orders.

## Run the foundation locally

Install Node.js 24 and place the [organizer's dataset ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) in the repository root as `1797832421911-twiggy_genie_v1.zip`. Use `DATASET_ZIP` in a local `.env` file to specify a different path. See [.env.example](.env.example) for configuration.

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run dev
```

Open [the readiness endpoint](http://localhost:3000/health). It returns HTTP 200 with `{"status":"ok"}` when the database can serve the catalogue.

Local development uses an embedded PostgreSQL database stored in `.local-db/`. Stop the local server before running database commands against that directory. For a PostgreSQL server, set `DATABASE_URL` before migrating, seeding, and starting the API. Production requires `DATABASE_URL`.

The importer reads the JSON entries directly from the ZIP, preserves the organizer's IDs, and upserts both tables in a single transaction. A fresh seed should report 120 restaurants and 3,000 dishes. The ZIP includes spice level 0, so the importer accepts levels 0 through 5.

## Accounts and profiles

Run `npm run db:migrate` before starting the updated server. The account API uses JSON request bodies.

| Endpoint | Request and response |
| --- | --- |
| `POST /api/auth/signup` | Send `email`, `password`, and `profile`. Returns HTTP 201 with `{ "user": ... }` and sets the session cookie. |
| `POST /api/auth/login` | Send `email` and `password`. Returns the same user shape and a fresh session cookie. |
| `POST /api/auth/logout` | Send the session cookie. Revokes that session and returns HTTP 204. |
| `GET /api/profile` | Send the session cookie or an eval bearer token. Returns `{ "user": { "id": ..., "email": ..., "profile": ... } }`. |
| `PATCH /api/profile` | Send the session cookie and the profile fields to update. Returns the updated user. |

Sign-up accepts passwords of 12–128 characters and requires a profile with `diet`, `allergens`, `city`, and `budget` in rupees. The supported diets are `veg`, `jain`, `eggetarian`, and `nonveg`. An optional address has a `line` and optional `coordinates` with `lat` and `lng`. Use `address: null` to clear it. Changing the city clears the old address unless the request also supplies a replacement.

Browser sessions last seven days and use an HTTP-only cookie with `SameSite=Lax` and `Secure` in production. Passwords use scrypt. The database stores token digests. The unauthenticated account and eval routes use per-IP rate limits for the single-service deployment. Set `TRUST_PROXY_HOPS` to match the trusted ingress path when deploying behind a proxy.

## Get a grader token

```powershell
$profile = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$eval = Invoke-RestMethod -Uri http://localhost:3000/api/eval/token -Method Post -ContentType 'application/json' -Body $profile
Invoke-RestMethod -Uri http://localhost:3000/api/profile -Headers @{ Authorization = "Bearer $($eval.token)" }
```

`POST /api/eval/token` returns `{ "token": "..." }` and creates a fresh eval user each time. The token lasts 24 hours. The profile request above verifies the same bearer credential that the planned `/mcp` endpoint will consume.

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

## Verify

```sh
npm run check
npm test
```
