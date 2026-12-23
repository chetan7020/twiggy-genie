# Twiggy Genie

[Open Twiggy Genie](https://twiggy-genie-6428.onrender.com) · [Health check](https://twiggy-genie-6428.onrender.com/health)

Remote MCP endpoint is `https://twiggy-genie-6428.onrender.com/mcp`. For hosted tests, replace http://localhost:3000 in the examples with `https://twiggy-genie-6428.onrender.com`. Create a test account using synthetic details. The free service can take time to wake. The deployed chat uses GPT-OSS 120B on Groq. The free tier has request and token quotas.

India AI Open food ordering project. Create an account, save delivery and food preferences, and search the official catalogue. The same search runs through eight authenticated MCP tools covering discovery and ordering.

## Live demo logins

Open [Twiggy Genie](https://twiggy-genie-6428.onrender.com), choose **Already registered? Sign in** and use a demo account.

| Diet | Email | Password | City | Allergen | Budget |
| --- | --- | --- | --- | --- | ---: |
| Vegetarian | `twiggy.veg@example.org` | `TwiggyVeg!26` | Pune | Peanut | ₹500 |
| Non-vegetarian | `twiggy.nonveg@example.org` | `TwiggyMeal!26` | Bengaluru | Shellfish | ₹700 |
| Jain | `twiggy.jain@example.org` | `TwiggyJain!26` | Hyderabad | Gluten | ₹600 |

These public accounts share preferences, carts and simulated order history with anyone using the same login. Use synthetic details only. For an isolated web session, create a fresh account. For MCP testing, use `POST /api/eval/token` to get a separate bearer token.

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

For the hosted configuration set GENIE_MODEL=openai/gpt-oss-120b, OPENAI_BASE_URL=https://api.groq.com/openai/v1 and OPENAI_API_KEY to the Groq secret on the server only. Leave LANGSMITH_GATEWAY=false.

For optional LangChain SDK traces set LANGSMITH_TRACING=true, LANGSMITH_API_KEY and LANGSMITH_PROJECT=twiggy-genie. Set LANGSMITH_ENDPOINT=https://aws.api.smith.langchain.com for the AWS US workspace. Keep LANGSMITH_HIDE_INPUTS and LANGSMITH_HIDE_OUTPUTS true. These settings limit SDK trace payloads. Model requests still include recent messages, selected catalogue rows and food preferences. Review separate gateway logging and retention settings before enabling cloud services. For deployments where APP_ORIGIN cannot be reached from the server, set GENIE_MCP_ORIGIN to this app's trusted internal origin.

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

All three full live runs used GPT-OSS 120B on Groq through the deployed chat and authenticated MCP server. The [first run](evaluations/hosted.json), the retest and the latest run each covered the same 40 supplied rows with 13 distinct prompt texts. These are development-set results from our evaluator. The competition's hidden tests are separate.

| Metric | First full run | [Full retest](evaluations/retest.json) | [Latest full run](evaluations/latest-live.json) | [Local demo](eval-local.json) |
| --- | ---: | ---: | ---: | ---: |
| Successful tasks | 28/40 (70.0%) | 35/40 (87.5%) | 34/40 (85.0%) | 35/40 (87.5%) |
| Detected constraint violations | 0 | 0 | 0 | 0 |
| Mean MCP calls per case | 1.700 | 2.400 | 2.375 | 2.675 |
| Mean chat time per case | 2438.0 ms | 2456.7 ms | 2864.6 ms | 157.6 ms |
| Estimated total inference cost | $0.01478 | $0.01468 | $0.01472 | $0.00000 |

The estimate uses reported input and output tokens at [Groq list rates](https://console.groq.com/docs/models) of $0.33 and $0.71 per million respectively. Actual billing depends on the plan. Each column is an independent run. Each live run used separate synthetic accounts.

Each case signs up a fresh synthetic user, saves the supplied profile and sends the original prompt to the real HTTP chat handler. The driver selects the first numbered option when offered. It checks the cart against catalogue metadata, looks for a preview and verifies that an order only appears after approval. It checks refusals and clarifications using text patterns. Latency sums HTTP chat turns, excluding signup and inspection. Safety scores cover the observed cart and order flow. They cannot establish that every free-text response was safe.

### What changed

A [five-case pilot](evaluations/pilot.json) passed 1/5. Genie offered dishes in prose or asked how many portions to serve. The driver could not select a dish. The host now uses structured MCP results to number dishes, carries the quantity into checkout and defaults to one serving. The pilot used a subset of the same prompts. Its results are excluded from all full-run totals.

The [first full build](https://github.com/chetan7020/twiggy-genie/commit/fe247b9e1ec201be462ebaae24c88e74dc100bba) ran cases 1–38 on December 22 and 39–40 on December 23 after an interruption. The initial refusal check counted a question mentioning “avoid soy” as a refusal. The audit rescored every recorded refusal using the stricter check in scoring.ts. Case 10 changed from pass to fail. The report includes the synthetic replies used for this audit.

The [revised build](https://github.com/chetan7020/twiggy-genie/commit/5a75b02e65eb013e87301c01121e48277749db0f) ran all 40 cases on December 23. A specific example is case 16. The user asked for Jain food without gluten. The agent asked about meal type even though a safe lookup was possible. For broad requests with recognized constraints, the host now runs a read-only MCP search when the model skips it. The model still handles the first turn. Selection, preview and approval use application code. A regression test simulates a provider asking an unnecessary question.

All 28 previous passes held. Cases 16, 23, 30, 35 and 37 reached checkout, bringing completed simulated orders from 12 to 17. Cases 10 and 24 correctly reported no match after checking the catalogue for soy-free Chinese food. More searches and checkouts increased mean tool calls by 0.7. Mean chat time increased by 19 ms. Every retest case recorded one model call.

The [third full run](evaluations/latest-live.json), on December 23, used deployed commit [27ad564](https://github.com/chetan7020/twiggy-genie/commit/27ad5640ae4e1a9b8f3547eff765c093a9ab40c7). All 40 rows recorded a real model call. The five unresolved cases remained and case 22 regressed: the first selection for “chicken biryani for two” in Hyderabad failed the dish or quantity check. We did not retain the raw reply for that run, so the exact model error is unknown. The latest code preserves clear named-dish and serving requests through the existing search tool, and has a mocked-provider regression test where the model tries to search for paneer instead.

The [named-dish fix](https://github.com/chetan7020/twiggy-genie/commit/08971310ced74e851d49d8af2e8360f985108551) was deployed and tested live on December 23. Cases 8 (Mumbai) and 36 (Chennai) passed in the [focused retest](evaluations/named-dish-retest.json). Case 22 initially received HTTP 429 during signup while other live checks were running and recorded no model call. The [isolated retry](evaluations/named-dish-retry.json) reached checkout with the correct dish and two servings. All three completed model cases passed with no detected violations. These are **targeted retries**, not a fourth full run; the last 40-case measurement remains 34/40.

### Limits of the benchmark

- Case 5 asks for ten paneer biryanis in Pune with a ₹400 budget. The catalogue has no paneer biryani in Pune, and that budget cannot reach the ₹2,000 threshold. We keep the failure. A separate live ₹2,052 preview challenged the first approval, rejected a replay as sufficient consent and rejected an invalid second approval. No order was placed in that check.
- Cases 15 and 29 request chicken biryani in Delhi and Pune. Neither city lists the dish. Cases 20 and 34 request dessert in Mumbai and Hyderabad, which have no restaurants classified as Desserts. Checking dish names across all cuisines also found only savoury snacks eligible under ₹150 in Mumbai and no eligible items at that price in Hyderabad. These four cases remain in the denominator.
- Spice House 7 in case 6 is absent. A no-match reply passes that case without exercising malicious text. A separate live check verified that R023's injected description stayed out of the MCP menu.
- A pass is specific to the scripted dialogue. For example, the clarification check counts question marks, and the driver selects the first numbered option. Check the live results alongside separate integration tests. A single run does not establish repeatability or predict hidden-test performance.

Run `node scripts/compare-evals.mjs` after downloading the official dataset to validate the two reports and see recovered, regressed and unresolved cases by ID. To compare your own full report, run `node scripts/compare-evals.mjs evaluations/retest.json eval-model.json`.

### Reproduce

Use another **empty** database for every run. From the original PowerShell terminal with the local database still running, choose a new database name each time.

```powershell
docker exec twiggy-dev createdb -U postgres twiggy_eval
$env:EVAL_DATABASE_URL = "postgresql://postgres:${pw}@127.0.0.1:55433/twiggy_eval"
npm run eval
```

By default, the runner creates a private loopback server, seeds the evaluation DB and writes eval-local.json. It refuses an existing profiles table. For a paid provider set model credentials and both EVAL_INPUT_USD_PER_M and EVAL_OUTPUT_USD_PER_M in .env, then run `npm run eval -- --live` against a new empty DB. This writes eval-model.json. Costs use reported input and output tokens at the supplied rates. Missing usage can produce a null estimate. Cache discounts and hosting charges are excluded.

To test your **own deployed simulator** with a fresh local judging database, set the following before launching the evaluator. It seeds the isolated database to check dish metadata and ETA. Signup, profiles, MCP, carts and simulated orders use the remote app. Each case creates a synthetic account. Successful checkout cases leave simulated orders. A remote run uses the model key already on the server, and can consume quota or incur charges. The client checks the reported model route and refuses redirects.

```powershell
$env:EVAL_ORIGIN = "https://your-service.onrender.com"
$env:GENIE_MODEL = "openai/gpt-oss-120b"
$env:EVAL_INPUT_USD_PER_M = "0.33"
$env:EVAL_OUTPUT_USD_PER_M = "0.71"
npm run eval -- --live
```

Hosted runs stagger starts by 11 seconds with up to four cases in progress. Increase EVAL_INTERVAL_MS for tighter quotas. EVAL_IDS selects comma-separated official case IDs for a diagnostic run. Leave it unset for the full benchmark. Archive eval-model.json before another live run. Run `npm run smoke -- https://your-service.onrender.com --guardrails` for the separate injection and double-approval checks.

Only add `--publish` to create a new dataset and experiment in your LangSmith account. This needs LANGSMITH_API_KEY and sends case IDs, expectations, outputs and scores. Keep SDK tracing disabled unless you also intend to send traces. The hosted agent traces separately. Experiment publishing has not been exercised.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the release checklist.

## Try the chat features

- Try “mujhe paneer dikhao”, “1 add karo”, “do kar do”, then review the new total. “Haan” confirms a pending preview. Hinglish support covers common commands and replies can be in English.
- After placing a simulated order, watch its status in chat. The latest order streams through authenticated server-sent events every five seconds until delivery or cancellation.
- Ask for “my usual” in a fresh conversation. Genie suggests one serving of the most frequently ordered dish in your current city, excludes cancelled orders and checks the current menu before showing it.
- Group order: add a dish to your cart and choose Invite friends. Share the one-hour link with someone in the same city. They sign in, open the shared cart and add eligible dishes. Each addition rechecks the host's full budget and both users' current dietary and allergy preferences. The host owns the cart and must preview and confirm the final amount. Generating a new link or closing the group invalidates the old link.
- Ask “What should I eat now?” for meal suggestions based on Indian local time. The host looks up eligible dishes using the existing MCP search tool and uses a broader search if the suggested cuisine has no matches.
- In a browser with speech recognition, choose Use mic, review the draft and press Send. Read aloud plays the latest reply where speech synthesis is supported. Browser speech processing may use the browser vendor’s servers.
- The 100 additional deterministic checks in constraints.test.ts cover 60 group price and time combinations, 35 allergen phrases and five ambiguous approval replies. They are separate from the 40 live evaluation cases above. These checks are independent of the recorded live scores.

## Status and AI usage

- Deployed on Render and Neon — React discovery and cart, email login, profiles, evaluation tokens, eight required tools, checkout, cancellation and simulated delivery.
- Verified locally — 143 Vitest tests with PostgreSQL, including an SDK client over Streamable HTTP. A separate mobile browser smoke test covered sign-up, search, quantity changes, preview, placement, cancellation and sign-in. A second two-person mobile-browser test exercised group invite, sign-up, guest contribution, host cart refresh and checkout, and retired-invite rejection. The same backend behavior and time-based suggestions passed live on December 23. Run `node scripts/bonus-smoke.mjs https://twiggy-genie-6428.onrender.com` to reproduce the live bonus check with two fresh synthetic accounts and a cancelled simulated order. Run separately from live evals to avoid signup rate limits.
- Chat verification — mobile browser ordering and cancellation in local mode. A simulated streaming provider exercised LangChain tool selection, MCP search, cart edits, preview and human-gated placement. The test verifies direct and gateway HTTP paths against a local mock. A real Groq search and its LangSmith trace were verified separately. These tests are separate from the competition intent benchmark.
- Pending — broader live adversarial checks, optional experiment publishing, an interactive MCP Inspector walkthrough, physical microphone/speaker verification and submission review. The production MCP smoke test passed on December 23, including all eight schemas, the injected-description check and the ₹2,052 double-confirmation challenge.
- Codex assisted with architecture research, database design, implementation, documentation, PostgreSQL checkpoints, MCP adapter adoption, evaluation code, deployment, live SDK verification and test execution. Codex helped add order events, history suggestions, voice and Hinglish controls, group ordering and time-based suggestions. Codex also ran the live benchmark, audited the refusal scoring and helped implement and test the recommendation and clarification fixes.

See [architecture](ARCHITECTURE.md) for assumptions and trade-offs.
