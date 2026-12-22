# Twiggy Genie

Genie chat milestone for India AI Open. Create an account, save delivery and food preferences, and search the official catalogue. The same search runs through eight authenticated MCP tools covering discovery and ordering.

## Run locally on Windows

Use Node.js 24, npm and PostgreSQL. Run commands at the repository root. Extract the [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) so that twiggy_genie_v1 contains dishes.json and restaurants.json.

With Docker Desktop, this PowerShell example starts a local database with temporary credentials. Keep this terminal open. Removing the container discards the local database.

```powershell
npm ci
$pw = [guid]::NewGuid().ToString("N")
docker run --rm -d --name twiggy-dev -p 127.0.0.1:55433:5432 -e POSTGRES_PASSWORD=$pw postgres:19
$env:DATABASE_URL = "postgresql://postgres:${pw}@127.0.0.1:55433/postgres"
$env:BETTER_AUTH_SECRET = node -p "require('crypto').randomBytes(32).toString('hex')"
npm run build
docker exec twiggy-dev pg_isready -U postgres
```

Once PostgreSQL accepts connections, run these commands.

```powershell
npm run seed
npm start
```

Alternatively copy .env.example to .env, supply a PostgreSQL connection and a private random secret, then run the same install, build, seed and start commands. Set APP_ORIGIN to the exact browser origin without a trailing slash. Seed applies Drizzle and Better Auth migrations and inserts missing catalogue IDs. Rebuild after frontend changes.

Open [Twiggy](http://localhost:3000) and create a test account. Try Pune, veg, peanut excluded, ₹500. Search for paneer. The UI uses dish, restaurant and cuisine substring matching. Use the Ask Genie panel for chat.

## Try Genie

With no API key, the panel shows **Local demo** after the first message. This limited rule-based path exercises the authenticated MCP server and checkout without model charges. Try each line as a separate message.

1. Find paneer
2. Add 1
3. Make it two
4. Yes
5. Track my order
6. Cancel it
7. Yes

## Model hosting and tracing

The React client talks to Express. The agent runs in Express. The model runs at the configured provider. No model weights ship with this repo. The chat header displays the configured route and model after the first message. This label cannot identify a fallback selected by a remote gateway.

Set server variables in a private .env and restart. Choose one route.

| Route | Configuration |
| --- | --- |
| Local demo | Leave model keys empty and LANGSMITH_GATEWAY=false. No inference calls. |
| LangSmith LLM Gateway | Configure OpenAI access in your LangSmith workspace and check model availability and spend limits. Set LANGSMITH_GATEWAY=true and LANGSMITH_GATEWAY_API_KEY to a LangSmith key. Leave OPENAI_API_KEY and both direct provider URLs empty. |
| Direct | Set OPENAI_API_KEY and keep LANGSMITH_GATEWAY=false. OPENAI_BASE_URL is optional for a trusted compatible provider. |

GENIE_MODEL defaults to gpt-6-luna with reasoning effort none for Chat Completions tool calls. Override it with a supported streaming tool model if needed. Update old .env files explicitly. Model calls can incur charges. Never commit credentials.

For optional LangChain SDK traces set LANGSMITH_TRACING=true, LANGSMITH_API_KEY and LANGSMITH_PROJECT=twiggy-genie. Keep LANGSMITH_HIDE_INPUTS and LANGSMITH_HIDE_OUTPUTS true. These settings limit SDK trace payloads. Model requests still include recent messages, selected catalogue rows and food preferences. Review separate gateway logging and retention settings before enabling cloud services. For deployments where APP_ORIGIN cannot be reached from the server, set GENIE_MCP_ORIGIN to this app's trusted internal origin.

Try “Find a spicy vegetarian dish under ₹300 within 30 minutes”, then “Add the first one” and “Swap it for something less spicy”. Inspect the cart and tool trace. A chat approval belongs to the latest preview. Editing the cart invalidates an old approval. Starting a new chat clears the visible conversation and keeps the cart.

## Try MCP

In a second PowerShell window, request a fresh evaluation user.

```powershell
$body = '{"city":"Pune","diet":"veg","allergens":["peanut"],"budget":500}'
$token = (Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token -ContentType application/json -Body $body).token
```

Use a Streamable HTTP client with http://localhost:3000/mcp and Authorization set to Bearer followed by a space and the token value. Tokens expire in two hours. Use a native client that omits Origin or sends the configured origin. The SDK integration test demonstrates this connection.

1. Call search_restaurants with `{"priceBelowRupees":300,"minSpice":2,"maxEtaMinutes":30}`.
2. Pass a returned restaurantId to get_menu. Both tools filter by the authenticated user's profile.

3. Call add_to_cart with a returned dishId and quantity. Quantity is absolute, so 2 means two in total and 0 removes the item. Use view_cart to get the current version for optional optimistic concurrency checks.
4. Call preview_order with an empty object. Show the items and total, then wait for explicit approval. Only then call place_order with the returned confirmationId. The preview lasts five minutes.
5. Above ₹2,000 the first call returns a null order and a secondConfirmationId. Ask again. After another explicit yes, send both IDs to place_order. Retrying the first call alone never places a high-value order.
6. Use order.orderId as orderId for track_order or cancel_order. Cancellation is available before PREPARING. These are simulated orders.

The browser also supports ordering. Click Add on a dish, adjust quantities, preview, then confirm. The cart panel shows the five most recent orders and refreshes every five seconds while open. Web sessions and evaluation tokens have separate profiles.

## Tests

Use a fresh, disposable database every run. The suite changes catalogue rows and refuses a database containing profiles. In the original shell after stopping the server with Ctrl+C, run the following.

```powershell
docker exec twiggy-dev createdb -U postgres twiggy_test
$env:TEST_DATABASE_URL = "postgresql://postgres:${pw}@127.0.0.1:55433/twiggy_test"
npm test
```

For a repeat run, choose another unused test database name in both commands. The tests cover the seed, checkout transactions, account isolation, validation and the MCP client. Agent evaluation results are pending.

## Status and AI usage

- Working locally — React discovery and cart, email login, profiles, evaluation tokens, eight required tools, checkout, cancellation and simulated delivery.
- Verified locally — 26 Vitest tests with PostgreSQL, including an SDK client over Streamable HTTP. A separate mobile browser smoke test covered sign-up, search, quantity changes, preview, placement, cancellation and sign-in.
- Chat verification — mobile browser ordering and cancellation in local mode. A simulated streaming provider exercised LangChain tool selection, MCP search, cart edits, preview and human-gated placement. The test verifies direct and gateway HTTP paths against a local mock. No paid provider was called or cloud trace verified. These tests are separate from the competition intent benchmark.
- Pending — real-provider quality checks, prompt-injection evaluation, sample intent benchmarks, external client testing on a live URL and deployment.
- Codex assisted with architecture research, database design, implementation, documentation and test execution. Review the code and update this log as development continues.

See [architecture](ARCHITECTURE.md) for assumptions and trade-offs.
