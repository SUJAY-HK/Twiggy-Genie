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

## Verify

```sh
npm run check
npm test
```
