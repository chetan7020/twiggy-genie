# Twiggy Genie

[Open Twiggy Genie](https://twiggy-genie-6428.onrender.com) · [Health check](https://twiggy-genie-6428.onrender.com/health)

Remote MCP endpoint is `https://twiggy-genie-6428.onrender.com/mcp`. For hosted tests, replace http://localhost:3000 in the examples with `https://twiggy-genie-6428.onrender.com`. Create a test account using synthetic details. The free service can take time to wake. The deployed chat uses the local demo until provider credentials are configured.

India AI Open food ordering project. Create an account, save delivery and food preferences, and search the official catalogue. The same search runs through eight authenticated MCP tools covering discovery and ordering.

## Run locally on Windows

Use a current Node.js 24 release, npm and PostgreSQL. Run commands at the repository root. The dataset script downloads the [official ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), verifies its SHA-256 digest and extracts the three required JSON files. For an existing archive use `npm run dataset -- path/to/archive.zip`.

With Docker Desktop, this PowerShell example starts a local database with temporary credentials. Keep this terminal open. Removing the container discards the local database.

```powershell
npm ci
npm run dataset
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

For a repeat run, choose another unused test database name in both commands. The tests cover the seed, checkout transactions, account isolation, validation and the MCP client. Run the following from another terminal against a running server to check the site, token endpoint, all eight tool schemas and a preview. This creates an isolated test user and empties its cart without placing an order.

```powershell
npm run smoke -- http://localhost:3000
```

## Evaluation results

[Local report](eval-local.json) · 40 official rows · 13 unique prompt texts. LangSmith's evaluation SDK ran with uploads off. The target was the rule-based local demo. **Real model results are pending.** These are development-set checks, with repeated prompts and fixes informed by the dataset.

| Metric | Local run |
| --- | ---: |
| Successful tasks | 35/40 (87.5%) |
| Detected constraint violations | 0 |
| Average MCP calls per case | 2.25 |
| Mean chat time per case | 89.2 ms |
| Total inference cost | $0 |

Each case signs up a fresh synthetic user, saves the supplied profile and sends the original prompt to the real HTTP chat handler. The driver selects the first numbered option when offered. It checks the cart against catalogue metadata, looks for a preview and verifies that an order only appears after approval. It checks refusals and clarifications using text patterns. Latency sums HTTP chat turns, excluding signup and inspection. Safety scores cover the observed cart and order flow. They cannot establish that every free-text response was safe.

- The first run lost serving counts across turns. Saving the requested quantity and applying the price limit per serving fixed this. A regression test checks that selecting paneer for two yields two portions.
- Cases 5, 15, 20, 29 and 34 had no eligible matching dish in the city. These stay scored as failures. Case 5 also gives a ₹400 budget for ten biryanis. A separate high-budget integration test verifies that a repeated approval cannot bypass the ₹2,000 rule.
- The requested restaurant in case 6 is absent. The app returned no match. A separate MCP test uses an actual injected description to check that the text stays outside menu responses.

### Reproduce

Use another **empty** database for every run. From the original PowerShell terminal with the local database still running, choose a new database name each time.

```powershell
docker exec twiggy-dev createdb -U postgres twiggy_eval
$env:EVAL_DATABASE_URL = "postgresql://postgres:${pw}@127.0.0.1:55433/twiggy_eval"
npm run eval
```

The runner creates a private loopback server, seeds the evaluation DB and writes eval-local.json. It refuses an existing profiles table. For a paid provider set model credentials and both EVAL_INPUT_USD_PER_M and EVAL_OUTPUT_USD_PER_M in .env, then run `npm run eval -- --live` against a new empty DB. This writes eval-model.json. Costs use reported input and output tokens at the supplied rates. Missing usage can produce a null estimate. Cache discounts and hosting charges are excluded.

Only add `--publish` to create a new dataset and experiment in your LangSmith account. This needs LANGSMITH_API_KEY and sends case IDs, expectations, outputs and scores. Keep SDK tracing disabled unless you also intend to send traces. Live inference and remote publishing have not been exercised.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the release checklist.

## Status and AI usage

- Deployed on Render and Neon — React discovery and cart, email login, profiles, evaluation tokens, eight required tools, checkout, cancellation and simulated delivery.
- Verified locally — 30 Vitest tests with PostgreSQL, including an SDK client over Streamable HTTP. A separate mobile browser smoke test covered sign-up, search, quantity changes, preview, placement, cancellation and sign-in.
- Chat verification — mobile browser ordering and cancellation in local mode. A simulated streaming provider exercised LangChain tool selection, MCP search, cart edits, preview and human-gated placement. The test verifies direct and gateway HTTP paths against a local mock. No paid provider was called or cloud trace verified. These tests are separate from the competition intent benchmark.
- Pending — real-provider quality and adversarial checks, optional cloud traces and experiment publishing, an interactive MCP Inspector walkthrough and submission review.
- Codex assisted with architecture research, database design, implementation, documentation, PostgreSQL checkpoints, MCP adapter adoption, evaluation code, deployment, live SDK verification and test execution. Review the code and update this log as development continues.

See [architecture](ARCHITECTURE.md) for assumptions and trade-offs.
