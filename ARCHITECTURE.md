# Twiggy Genie architecture

Twiggy Genie serves a React chat, an authenticated REST commerce API, and a Streamable HTTP MCP endpoint from one Express service. The hosted instance uses Render PostgreSQL. Local development can use the same SQL migrations with embedded PGlite. The [live app](https://twiggy-genie-y6jk.onrender.com/) and the [MCP endpoint](https://twiggy-genie-y6jk.onrender.com/mcp) share an origin.

```mermaid
flowchart LR
    Browser["React browser client"] -->|"Session cookie · NDJSON chat"| Genie["Genie turn handler"]
    Browser -->|"Session cookie"| REST["REST commerce and accounts"]
    Client["External MCP client"] -->|"Bearer token · Streamable HTTP"| MCP["/mcp"]
    Runner["Eval runner"] -->|"Fresh eval bearer per case"| Genie
    Genie -->|"Loopback HTTP · per-user MCP bearer"| MCP
    Genie -->|"Intent extraction when configured"| Gemini["Google Gemini"]
    REST --> Commerce["Shared commerce service"]
    MCP --> Commerce
    Genie --> DB[("PostgreSQL")]
    REST --> DB
    Commerce --> DB
```

## Components and data

| Component | Responsibility |
| --- | --- |
| [Browser app](web/src/workspace.tsx) | Renders the streamed tool trace, replies, live cart, and approval controls. Polls the last order status every four seconds while the order is active. |
| [Genie](src/genie/routes.ts) | Streams NDJSON, persists each user's conversation, and runs the same MCP tools available to external clients. A database turn lease prevents concurrent chat turns for one user. |
| [MCP transport and tools](src/mcp/routes.ts) | Validates the bearer on every request and exposes eight typed tools. A stateless Streamable HTTP transport returns JSON responses. |
| [Catalogue and availability](src/commerce/catalogue.ts) | Filters restaurant and dish facts against the user profile and request. Uses the dataset's `is_open` flag and excludes raw restaurant descriptions from tool output. |
| [Cart and checkout](src/commerce/orders.ts) | Applies shared pricing, eligibility, and confirmation checks, writes the order, and exposes tracking and cancellation. |
| [Migrations and seed](migrations/) | Define the catalogue, users, credentials, carts, previews, orders, and conversation state. The repeatable seed preserves the organizer's restaurant and dish IDs. |

Each user has at most one active cart and one Genie thread. A cart can contain dishes from one restaurant and has a revision plus any stricter dietary, allergy, budget, or ETA limits added during the conversation. Orders store the confirmed quote and timestamps so tracking survives a restart. Money is compared in integer paise. ETA is the longest prep time in the cart plus straight-line travel at 20 km/h, rounded up. The delivery origin is the saved address coordinates or the dataset's restaurant centroid for the profile city.

Accounts use scrypt password hashes and HTTP-only browser cookies. The server stores digests of opaque tokens. `POST /api/eval/token` creates a fresh synthetic user with a 24-hour bearer. Signed-in account holders can mint an MCP bearer. Genie mints its own user-scoped bearer for loopback requests and revokes it after the tool session. Carts, previews and orders are scoped by the authenticated owner.

## Asking, acting, and approving

Gemini extracts a structured shopping intent when configured. The interpreter falls back to local rules if the model is unavailable. The model sees the current message, recent conversation, relevant dietary and budget preferences, and cart item names and quantities. Saved addresses and credentials remain server-side. The turn handler decides which MCP calls to make from the interpreted intent and current cart. An ambiguous quantity edit asks which dish to change. A browse request returns options. A specific order request prepares a draft and preview.

Clear meal requests preserve the ordering action through interpretation. Generic meal descriptors stay out of name filters, and explicit dish and restaurant names match against their own catalogue fields. Dessert requests use a category inferred from catalogue dish names. A named ingredient that conflicts with a saved or explicit allergy triggers a refusal before any cart mutation. The commerce service applies catalogue-based constraints during search, cart changes, preview, and placement.

```mermaid
sequenceDiagram
    actor User
    participant Genie
    participant MCP
    participant Commerce
    User->>Genie: Order within my constraints
    Genie->>MCP: Search and add eligible dish
    MCP->>Commerce: Validate and update cart
    Genie->>MCP: preview_order
    Commerce-->>Genie: Quote, expiry, confirmation ID
    Genie-->>User: Show preview and ask for approval
    User->>Genie: Yes
    opt Above profile budget or ₹2,000
        Genie-->>User: Request the applicable separate acknowledgement
        User->>Genie: Approve that amount
    end
    Genie->>MCP: place_order with confirmation and acknowledgements
    MCP->>Commerce: Revalidate and atomically place
    Commerce-->>User: Simulated order via Genie
```

The confirmation ID lives in code because the checkout service must enforce approval prerequisites even when called by a client outside Genie. A preview binds the user, cart revision, quote and five-minute expiry. On placement, a transaction checks ownership, current catalogue and profile eligibility, budget and ETA constraints, exact quote, expiry, and acknowledgements. It consumes the confirmation and creates one order before clearing the cart. An edit, changed quote, expired confirmation, or replay requires a fresh preview. Genie handles positive replies in server code and keeps the confirmation ID on the server. An external MCP client obtains the human response before submitting the tool call.

The simulator derives status from persisted time. Orders start at `PLACED` and progress to `ACCEPTED`, `PREPARING`, `OUT_FOR_DELIVERY`, and `DELIVERED` after 8, 20, 40, and 65 seconds. An order owner can cancel before it goes out for delivery.

## Group orders

The dashboard polls for pending invitations and refreshes the open shared cart. Invites are tied to a registered recipient and expire after ten minutes using the database clock. An accepted invite creates a membership. The server requires the confirmed delivery city when the recipient’s profile city differs. The host’s saved delivery address is fixed for the group and shown to invited recipients and members. Members can change their own contributions. The host can remove contributions and controls checkout. The group menu and checkout apply the strictest diet and combined allergens across current profiles.

Group mutations lock the group row. Item and membership changes advance its revision. The host uses the same five-minute commerce confirmation as personal checkout, scoped to the group and its exact quote. Consuming the confirmation, creating the order, and closing the group happen in one transaction. Members see the simulated order status from the dashboard. Personal carts are stored separately.

## Running and reviewing

[render.yaml](render.yaml) defines the web service, private database connection, build, and health check. The build compiles the browser app and fetches the public dataset. Startup applies migrations and seeds the catalogue. The Gemini key is set in the hosting environment. The [README](README.md) documents local startup, the grader token request, MCP Inspector, and the live eval run.

For the walkthrough, use the spicy vegetarian case to show the same profile checks in the cart and at placement. Then try “make it two” in a fresh chat to show the one-question clarification. For a real failure and correction, the original Gemini 2.5 Flash-Lite default returned HTTP 404 for the new AI Studio project and triggered the local interpreter. Commit [`a12ffe8`](https://github.com/SUJAY-HK/Twiggy-Genie/commit/a12ffe8) moved the default to Gemini 3.5 Flash-Lite. The live browser rerun reported Gemini usage and completed the simulated checkout only after the confirmation click.
