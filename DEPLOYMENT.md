# Release checklist

## Render quick start

[Deploy to Render](https://render.com/deploy?repo=https://github.com/chetan7020/twiggy-genie)

The Blueprint uses a free Docker web service in Singapore. Supply a dedicated PostgreSQL connection string in Render's private DATABASE_URL field. A direct Neon connection with TLS works as the intended configuration. The Blueprint generates the auth secret, sets the local MCP origin and uses Render's assigned HTTPS origin. Add model credentials separately in the service environment for real inference. With no key the deployment uses the limited local demo.

The free web instance can sleep after 15 idle minutes. Allow time for startup before the walkthrough. A free Render database expires after 30 days, too early for the January 31 requirement if created in December. Confirm your database stays available. Automatic deploys are off, so select the latest commit manually after each update.

The /live probe checks the web process. The /health endpoint checks PostgreSQL. Polling pauses during inactivity and order reads catch up automatically. Run the smoke command in section 4 against the assigned public URL.

## 1. Choose the account resources

Use a persistent PostgreSQL database and an always-on Node.js or Docker host with HTTPS and streaming responses. Keep the app available through 31 January 2027. Use a database role capable of creating tables and the genie_graph schema. Use separate disposable databases for tests and evaluations.

## 2. Set private environment variables

- Set DATABASE_URL to the application database connection string.
- Set BETTER_AUTH_SECRET to a stable private random value. Generate one with `node -p "require('crypto').randomBytes(32).toString('hex')"`.
- Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash. Use the port supplied by the host. The default is 3000.
- For local server-to-server calls, set GENIE_MCP_ORIGIN to the internal HTTP origin with the actual port, such as http://127.0.0.1:3000. Only use an origin you control. This endpoint receives a temporary bearer token.
- Configure one model route from the [README](README.md#model-hosting-and-tracing). Set a provider spending cap and verify the selected model supports streamed tool calls. Leaving credentials blank enables the limited local demo.
- Cloud telemetry is optional. Keep private values out of client variables, git, screenshots and submission text.

## 3. Deploy

The root Dockerfile builds the web app and fetches the verified dataset. At startup it applies migrations, inserts missing catalogue IDs and starts Express. The equivalent commands for a Node service are below.

```sh
npm ci --include=dev
npm run dataset
npm run build
npm run seed
npm start
```

Run seed once before scaling out. Keep the initial deployment to one instance. Configure /health as the health check. Disable response buffering for /api/chat and /mcp. Confirm that the host supports long requests and forwards a trusted client IP. Verify rate limiting on that host. The local production-mode test had no forwarded IP, so Better Auth used a shared rate-limit bucket.

## 4. Verify and submit manually

1. Run `npm run smoke -- https://your-public-origin` on your machine. Use the real deployed origin. This check requires no model key on the client.
2. Open the site in an incognito window. Register a synthetic account. Confirm the chat displays the chosen provider route. Check a search, an edit, a reload, approval, tracking and cancellation.
3. Obtain an evaluation token using the README. Connect an independent client to the public /mcp endpoint. Confirm the eight named tools and verify a stale confirmation is rejected.
4. Run the live evaluation on a disposable database. Review failures, record the measured results separately from the local demo and verify the README, architecture and AI usage log.
5. Review the public repository and code before submitting. Do not submit until both URLs work.

## Walkthrough notes

- The model can change a cart. The host collects a new user response before placement. The commerce transaction verifies the preview owner, expiry, cart version, amounts, policy and approvals.
- A vague request needs one focused question. A numbered selection can resolve a choice. A bare yes without a pending preview cannot place an order.
- The serving-count regression came from treating a selection as a new order. The selected option now carries the earlier quantity, and the test checks the resulting total.

## Draft three-line submission

Twiggy Genie lets users discover meals, edit a cart and confirm simulated orders in chat or through eight MCP tools.
React, TypeScript, PostgreSQL and LangChain share the same authenticated commerce rules and approval checks.
Next I would expand multilingual evaluation and improve alternatives when a meal is unavailable.
