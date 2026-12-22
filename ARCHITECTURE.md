# How discovery works

```mermaid
flowchart TD
  UI[React and TanStack Query] --> HTTP[Express REST routes]
  HTTP --> S[Better Auth session]
  Client[MCP client] --> MCP[Streamable HTTP]
  MCP --> T[Bearer token lookup]
  T --> D[Discovery service]
  S --> D
  D --> DB[(PostgreSQL)]
```

Express serves the Vite build and both interfaces on one origin. Both adapters call the same TypeScript function in apps/api/src/discover.ts. A separate HTTP call between MCP and REST would repeat validation and identity handling within the same process. Shared Zod schemas define the inputs and results.

## Identity and storage

Better Auth stores web identities and sessions. A profile subject uses a web prefix plus the session user ID. Each evaluation request creates a separate profile with a random subject. Only a digest of the opaque bearer token is stored in mcp_tokens. Browser accounts do not yet issue MCP tokens.

Each restaurant has many dishes. A profile owns carts, each tied to one restaurant. Cart lines reference dishes. Preview records preserve cart versions, amounts and snapshots. Approval records reference previews. Orders and order events support a future simulator. Drizzle migrations live in packages/db/drizzle. Money is stored in paise.

## Search decisions

- Return dish rows with restaurant IDs so one result meets every constraint. A restaurant can appear more than once. A menu contains up to the dataset's 25 dishes.
- Filter closed stores using is_open. Use restaurant ratings. Exclude listed allergens, respect diet and cap dish prices at the profile budget. Explicit priceBelowRupees is exclusive. Checkout checks the total separately.
- Add prep time to straight-line travel at an assumed 25 km/h, rounding travel up to minutes. Without coordinates use the mean restaurant location in the city and flag estimatedLocation. The app does not geocode addresses.
- Keep raw restaurant descriptions out of the results. Treat all returned text as untrusted when implementing Genie.

## Next integration

Connect cart and checkout to authenticated profile IDs. The database module checks cart ownership, diet, allergens, price and version. A preview expires after five minutes. Before exposing placement, bind approvals to explicit user actions, including the additional approval above ₹2,000. Test retries and stale previews through MCP. Add tracking, cancellation and the simulator, then run the same tools from Genie.
