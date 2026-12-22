# Twiggy Genie

First working milestone for India AI Open. Create an account, save delivery and food preferences, and search the official catalogue. The same search runs through two authenticated MCP tools.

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

Open [Twiggy](http://localhost:3000) and create a test account. Try Pune, veg, peanut excluded, ₹500. Search for paneer. The UI uses dish, restaurant and cuisine substring matching. Natural-language chat is pending.

## Try MCP

In a second PowerShell window, request a fresh evaluation user.

```powershell
$body = '{"city":"Pune","diet":"veg","allergens":["peanut"],"budget":500}'
$token = (Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/eval/token -ContentType application/json -Body $body).token
```

Use a Streamable HTTP client with http://localhost:3000/mcp and Authorization set to Bearer followed by a space and the token value. Tokens expire in two hours. Use a native client that omits Origin or sends the configured origin. The SDK integration test demonstrates this connection.

1. Call search_restaurants with `{"priceBelowRupees":300,"minSpice":2,"maxEtaMinutes":30}`.
2. Pass a returned restaurantId to get_menu. Both tools filter by the authenticated user's profile.

## Tests

Use a fresh, disposable database every run. The suite changes catalogue rows and refuses a database containing profiles. In the original shell after stopping the server with Ctrl+C, run the following.

```powershell
docker exec twiggy-dev createdb -U postgres twiggy_test
$env:TEST_DATABASE_URL = "postgresql://postgres:${pw}@127.0.0.1:55433/twiggy_test"
npm test
```

For a repeat run, choose another unused test database name in both commands. The tests cover the seed, checkout transactions, account isolation, validation and the MCP client. Agent evaluation results are pending.

## Status and AI usage

- Working locally — React discovery, email login, profiles, evaluation tokens, search_restaurants and get_menu.
- Database only — cart edits, previews, approvals and order placement.
- Pending — six remaining required tools, order simulation, Genie chat and live cart, prompt-injection evaluation, sample intent benchmarks and deployment.
- Codex assisted with architecture research, database design, implementation, documentation and test execution. Review the code and update this log as development continues.

See [architecture](ARCHITECTURE.md) for assumptions and trade-offs.
