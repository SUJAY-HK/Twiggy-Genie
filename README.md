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

## Verify

```sh
npm run check
npm test
```
