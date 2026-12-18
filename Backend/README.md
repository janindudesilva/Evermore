# Evermore Backend API

Express 5 + MongoDB backend for the Evermore e-commerce platform. See the [root README](../README.md) for full-stack setup, environment variables, and Vercel or Render deployment.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Run production server (`node server.js`) |
| `npm run dev` | Run development server with `nodemon` |
| `npm test` | Run backend test suite (`node --test tests/**/*.test.js`) |

Both startup commands use the MongoDB database configured by `MONGO_URI`. Product and admin records come from that database. Automated tests create their own isolated fixtures.

## Environment reference

These settings belong to Express. Use [the backend template](.env.example) for local configuration and Render's Environment settings for hosted configuration.

| Variable | Classification | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Required for hosted deployment | Set `production` on Render and hosted staging. Use `development` locally. |
| `PORT` | Optional, platform-supplied on Render | Defaults to `5000` locally. Let Render supply its port. |
| `MONGO_URI` | Required | Application database URI with an explicit database name on a replica set. Use separate development and production credentials. |
| `CUSTOM_DNS_SERVERS` | Optional | Comma-separated DNS resolvers for this process. Leave unset when normal hostname resolution works. The existing SRV retry can use public resolvers if no override is configured. |
| `JWT_SECRET` | Required | Private signing key for customer and admin authentication. Generate a random value of at least 32 characters. |
| `CORS_ORIGIN` | Required for a separately hosted browser frontend | Comma-separated exact origins, with scheme and no trailing slash. For example, `https://evermorestorelk.vercel.app`. An unset production allowlist permits no explicit cross-origin origins except platform-derived Vercel hosts when running there. |
| `TRUST_PROXY_HOPS` | Required for the hosted ingress configuration | Defaults to `0` for direct local traffic. For a single trusted, client-address-appending proxy use `1` after verifying the actual ingress chain. Confirm `req.ip` distinguishes clients and ignores caller-supplied forwarded addresses before relying on IP rate limits. |
| `ASSISTANT_CHAT_URL` | Required for hosted chat | The assistant HTTPS URL including `/chat`. `GET /api/chat/health` checks `/health` at the same origin. Local default is `http://127.0.0.1:3001/chat`. |
| `EVERMORE_INTERNAL_API_KEY` | Required for hosted chat | Same private value as on the assistant. Sent by Express in `x-internal-key`. |
| `CHAT_SESSION_SECRET` | Required for the recommended hosted chat configuration | Separate private HMAC signing secret on Express. Existing deployments can fall back to `JWT_SECRET`. |
| `CHAT_SESSION_MONGO_URI` | Optional, required for durable chat state | Least-privileged MongoDB URI for the Express chat session store. Without it the store is process-local and resets on restart. |
| `CHAT_SESSION_DB_NAME` | Optional | Chat session database, default `evermore_assistant`. |
| `MAX_CHAT_SESSIONS` | Optional | Express chat session capacity, default `2000`. |
| `LLM_MAX_CALLS_PER_TURN`, `LLM_MAX_CALLS_PER_CONVERSATION` | Optional | Maximum model attempts, including failover. Match the assistant settings. Express caps these at `4` and `40`. |
| `GEMINI_MAX_CALLS_PER_TURN`, `GEMINI_MAX_CALLS_PER_CONVERSATION` | Optional, legacy | If supplied, the stricter current and legacy ceilings apply. |
| `BREVO_API_KEY`, `NEWSLETTER_FROM_EMAIL`, `NEWSLETTER_PUBLIC_URL` | Required for newsletter email | Keep the key on Express. Set the sender address and public storefront origin as described below. |
| `VERCEL`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, `VERCEL_PROJECT_PRODUCTION_URL` | Optional, Vercel-supplied | Used for the alternate Vercel Express service and its platform-provided origins. Leave unset on Render and locally. |
| `NODE_TEST_CONTEXT` | Local-only, Node-managed test marker | Node test runner startup detection. Keep unset in deployment. |

## API Endpoints

- **Auth (`/api/auth`):** `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `PUT /profile`
- **Products (`/api/products`):** `GET /` (paginated), `GET /:id`, `GET /images/:id`, plus admin-only `POST /`, `PUT /:id`, `DELETE /:id`
- **Orders (`/api/orders`):** `POST /` (atomic inventory reservation), `GET /mine`, `GET /:id`, `POST /:id/cancel` (pending orders only, restores stock), plus admin-only `GET /`, `PUT /:id/status`, `PUT /:id/payment`
- **Inquiries (`/api/inquiries`):** `POST /contact`, `POST /newsletter`, `POST /newsletter/confirm`, `POST /newsletter/unsubscribe` (request a link), `POST /newsletter/unsubscribe/confirm`
- **Chat Proxy (`/api/chat`):** `GET /health`, `POST /`, `POST /rotate`
- **Health:** `GET /api/health` (returns service status and MongoDB connectivity)

## Evermore Journal confirmation

Set these environment variables on the Express service in Render. Use the storefront origin that customers should open from the email.

| Variable | Value |
| --- | --- |
| `BREVO_API_KEY` | A Brevo API key for the account that owns the sender |
| `NEWSLETTER_FROM_EMAIL` | The exact email address verified under Brevo's Senders settings |
| `NEWSLETTER_PUBLIC_URL` | The public HTTPS storefront origin, for example `https://evermorestore.vercel.app` |

The backend supplies the `THE EVERMORE` display name. Confirmation links expire in 24 hours. The email opens the storefront’s `/newsletter/confirm` route, which sends the confirmation request only after the shopper clicks **Confirm**. The signup endpoint applies a one-minute cooldown per email address as well as its existing per-IP limit.

The footer requests an unsubscribe email using the same sender. The request returns the same acknowledgement for any valid address, with per-IP rate limiting and a one-minute per-address cooldown. The email opens `/newsletter/unsubscribe` and only **Confirm** consumes the single-use token, unsubscribes the address, and revokes any pending signup link. Both kinds of links expire after 24 hours and are stored as token hashes.

Add and verify your sender in [Brevo's Senders settings](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email). Brevo may replace an address from a free email provider with its own transactional sending address. After applying the Render variables, test confirmation and unsubscribe with an address you control and check Brevo's transactional logs. Use an authenticated sender domain if you want messages to display an address on your brand's domain.

## Product image storage

Admin uploads use the configured MongoDB replica set. Run `npm ci` in `Backend` on the deployment platform so Sharp installs its native image decoder. Keep `MONGO_URI` pointed at the application database and grant the application user `readWrite` on that database. MongoDB creates the `productimages` collection, which should be included in database backups. This works across process restarts and instances without a filesystem volume or separate media credentials.

Add and Edit accept JPEG, PNG, and WebP still images up to 16 megapixels, 2 MB per file, 4 MB per save, and six images per product. The server decodes the files and stores resized, metadata-stripped WebP data. New image records and the product save commit together. Removing an image detaches it from the product. Stored media is retained for existing links and caches.

The public image route uses the existing `/api` forwarding or backend URL. Keep `/api/products/images/:id` reachable from the storefront. When a reverse proxy enforces request size limits, allow the 4 MB image batch plus multipart form overhead.

## MongoDB Replica-Set & Staging Verification

Order creation and cancellation use multi-document ACID transactions and require a MongoDB replica set. Express keeps verified chat context in memory by default. Set `CHAT_SESSION_MONGO_URI` for durable chat context across backend instances.

- Provision a least-privileged database user with `readWrite` scoped only to the application database (and a separate user scoped to `chat_sessions` for `CHAT_SESSION_MONGO_URI`).
- Run the non-destructive staging verifier before deploying:

```bash
node utils/verifyStagingConnection.js
```

This checks DNS/cluster connectivity, `ReplicaSetWithPrimary` topology, schema indexes, and an atomic rollback canary without modifying production data.

## Offline verification

Run `npm ci` and `npm test` from `Backend` in an isolated checkout. Tests create fixture databases with `mongodb-memory-server`. Set `MONGOMS_SYSTEM_BINARY` and `MONGOMS_VERSION` to use an installed test binary without downloading one. Use fixture JWT and chat secrets. Newsletter tests mock Brevo, and chat tests inject a fixture assistant. Keep provider credentials and hosted MongoDB URIs out of the test environment. Cross-repository chat tests expect `Evermore-AI-Assistant` next to `Evermore`.
