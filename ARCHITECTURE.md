# How discovery works

```mermaid
flowchart TD
  UI[React and TanStack Query] --> HTTP[Express REST routes]
  HTTP --> S[Better Auth session]
  UI --> Chat[Authenticated chat]
  Chat --> Agent[Genie host and LangChain]
  Agent --> MCP
  Client[MCP client] --> MCP[Streamable HTTP]
  MCP --> T[Bearer token lookup]
  T --> D[Discovery service]
  S --> D
  D --> DB[(PostgreSQL)]
  S --> C[Cart and order service]
  T --> C
  C --> DB
  Simulator --> DB
```

Express serves the Vite build and both interfaces on one origin. Both adapters call the same TypeScript function in apps/api/src/discover.ts. A separate HTTP call between MCP and REST would repeat validation and identity handling within the same process. Shared Zod schemas define the inputs and results.

## Identity and storage

Better Auth stores web identities and sessions. A profile subject uses a web prefix plus the session user ID. Each evaluation request creates a separate profile with a random subject. Only a digest of the opaque bearer token is stored in mcp_tokens. Browser accounts do not yet issue MCP tokens.

Each restaurant has many dishes. A profile owns carts, each tied to one restaurant. Cart lines reference dishes. Preview records preserve cart versions, amounts and snapshots. Approval records reference previews. Orders and order events record simulated progress. Drizzle migrations live in packages/db/drizzle. Money is stored in paise.

## Search decisions

- Return dish rows with restaurant IDs so one result meets every constraint. A restaurant can appear more than once. A menu contains up to the dataset's 25 dishes.
- Filter closed stores using is_open. Use restaurant ratings. Exclude listed allergens, respect diet and cap dish prices at the profile budget. Explicit priceBelowRupees is exclusive. Checkout checks the total separately.
- Add prep time to straight-line travel at an assumed 25 km/h, rounding travel up to minutes. Without coordinates use the mean restaurant location in the city and flag estimatedLocation. The app does not geocode addresses.
- Keep raw restaurant descriptions out of the results. Treat all returned text as untrusted in Genie.

## Commerce interface

Both adapters pass an authenticated profile ID to the same commerce functions. The browser uses session cookies. External MCP clients use bearer tokens. The MCP contract requires eight named tools. The REST paths below are local design choices.

| MCP tool | Browser API |
| --- | --- |
| search_restaurants | GET /api/dishes |
| get_menu | GET /api/restaurants/:restaurantId/menu |
| view_cart | GET /api/cart |
| add_to_cart | PUT /api/cart/items/:dishId |
| preview_order | POST /api/previews |
| place_order | POST /api/orders |
| track_order | GET /api/orders/:orderId |
| cancel_order | POST /api/orders/:orderId/cancel |

GET /api/orders lists the last five orders. The cart accepts one restaurant at a time. Removing the last item retires the cart. A profile-scoped advisory lock serializes cart creation. Row locks serialize edits and placement. Setting absolute quantities avoids accidental increments on retries. Each edit invalidates prior previews.

## Approval and retries

The server checks ownership, expiry, version, restaurant availability, diet, allergens, budget, prices and delivery details. A successful retry returns the existing order. A different preview cannot create another order for a retired cart.

The web UI has explicit confirmation buttons. For MCP, the calling host is responsible for asking the human. A placement request with the preview ID represents that host's approval. Above ₹2,000 the first request records a receipt, and the client must return it with the preview ID on a second request. The server enforces separate calls and bound IDs. It cannot prove a person replied yes in an external chat. Genie requires a fresh standalone approval reply for each step.

## Simulation

Orders advance every 30 seconds through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. These demo intervals and the cancellation cutoff at PREPARING are product choices. A five-second worker and tracking requests use PostgreSQL time to catch up missing events after downtime. A row lock protects each transition and cancellation. Repeated cancellation returns the same cancelled order.

## Genie chat

POST /api/chat accepts a user message and an optional single-use turn identifier. The React client reads newline-delimited JSON as it arrives. Mode, tool names, model text, final text and errors have distinct event types. The cart and recent orders refresh after each turn.

The host resolves the web session, creates a two-minute token for the same profile and connects the official SDK client to /mcp. The token is revoked at the end of the turn. Dynamic discovery supplies input schemas to LangChain createAgent. Only search, menu, cart reads, cart edits and preview requests are exposed to the model. The host renders previews from MCP results, keeps confirmation IDs server-side and handles placement and cancellation outside the model loop. It checks the next user message before executing either action. A swap can pass replaceDishId to add_to_cart so a failed edit rolls back the old line too.

The first model turn cannot edit the cart. Search uses LangChain's returnDirect flag. Genie reads structured results in the MCP adapter hook, saves up to three dish IDs and the requested quantity, then renders prices and ETA without asking a second model call to rewrite the answer. This avoids invented prices and unselectable descriptions. The trade-off is that a single search ends the discovery turn. To explore another cuisine, ask a follow-up.

For a broad first-turn request, the host can still run a read-only search if the model asks an unnecessary question. This fallback accepts a small set of cuisines and compatible profile constraints. It skips unknown phrases. A selection resolves against stored options and reads the current cart version before editing. A simple quantity change after a preview checks that the same single line and cart version are still present. The next preview must be confirmed separately.

The official @langchain/mcp-adapters package creates the executable tools. Hooks emit the trace, restrict swaps and let the host render confirmations. The host uses the adapter’s SDK client for privileged calls. The model never receives an executable placement or cancellation tool.

LangGraph PostgresSaver stores model and tool messages in the genie_graph schema. A separate genie_threads row holds the latest six visible exchanges, numbered dish options, the pending preview and the next single-use handle. This keeps human approval independent of model memory. A conditional PostgreSQL update consumes each handle once for the authenticated user. Requests run outside that transaction. A failed turn requires a fresh chat. A browser tab keeps only the opaque handle in session storage. POST /api/chat/resume returns visible text for the same user after reload. The worker deletes inactive threads and their checkpoints after 20 minutes. Checkout previews expire independently after five minutes.

Restaurant descriptions stay out of tool output. Catalogue text is treated as data. Model safety and interpretation of temporary preferences still need adversarial evaluation. The fallback recognizes a small English vocabulary and common edits. It is intended for local smoke tests.

## LangSmith integration decisions

Use [LLM Gateway](https://docs.langchain.com/langsmith/llm-gateway) through the native ChatOpenAI resolver for optional centralized model credentials and policy controls. The hosted deployment uses Groq directly through its OpenAI-compatible endpoint. The app rejects conflicting provider and gateway URLs. The default follows the [OpenAI retirement schedule](https://developers.openai.com/api/docs/deprecations) and [Luna tool calling requirements](https://developers.openai.com/api/docs/models/gpt-6-luna).

[LangSmith tracing](https://docs.langchain.com/langsmith/trace-with-langchain) groups agent runs with a random conversation ID. The browser tool trace also covers approval actions outside the model loop. Compare model variants with offline evaluations on the same intents and retain reproducible local checks for deterministic safety rules.

Keep Twiggy's single MCP endpoint direct. [Tool Gateway](https://docs.langchain.com/langsmith/tool-gateway) would add value for shared tool policies across several servers. Before adopting it, map external identities to Twiggy profiles and verify isolation with two users. Never replace the competition bearer contract with shared workspace credentials.

## Order updates and preferences

React opens GET /api/orders/:orderId/events for the newest active order. The session resolves its owner before the first event. The server uses the same owner-scoped tracking transaction as the MCP tool. It sends a snapshot every five seconds and releases the timer on disconnect. This design costs one read transaction per active stream per interval. A larger service could distribute order events to subscribers from a shared queue.

The host resolves “my usual” from non-cancelled order snapshots for the current web profile and city, breaking frequency ties by recency. It passes the restaurant to get_menu and only suggests an eligible matching dish. A separate selection creates a new cart preview. Voice recognition fills the same text input and requires Send. Common Hinglish commands are translated before routing. Only the original reply can grant consent.

## Group carts and meal suggestions

A host creates an expiring capability for an existing active cart. The fragment in the share URL holds a random token. PostgreSQL keeps its SHA-256 digest, cart ID and expiry. The invite delegates only reads of the shared cart and additions from the same restaurant. Friends must authenticate and save a profile in the host's city. The host's address and identity are absent from the group response. The menu uses the stricter diet, combined allergens, guest budget and remaining host budget. Every contribution locks the exact cart, validates the link and version again, then runs the normal quote checks inside the same transaction. A duplicate request with a stale cart version cannot increment the quantity. Updates increment the cart version and invalidate old previews. Placement remains owner-scoped and retires the cart, so its invite cannot carry over to another order.

A read-only chat command selects a meal and cuisine using the Asia/Kolkata time zone. The existing authenticated MCP search returns real dishes and applies the user's saved preferences. Selecting a dish and checkout follow the same approval path. This implements time-based suggestions without a weather service. Weather-based suggestions are not implemented.
