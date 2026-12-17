# Evermore Backend API

Express 5 + MongoDB backend for the Evermore e-commerce platform. See the [root README](../README.md) for full-stack setup, environment variables, and Vercel or Render deployment.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Run production server (`node server.js`) |
| `npm run dev` | Run development server with `nodemon` |
| `npm test` | Run backend test suite (`node --test tests/**/*.test.js`) |

Both startup commands use the MongoDB database configured by `MONGO_URI`. Product and admin records come from that database. Automated tests create their own isolated fixtures.

## API Endpoints

- **Auth (`/api/auth`):** `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `PUT /profile`
- **Products (`/api/products`):** `GET /` (paginated), `GET /:id`, `GET /images/:id`, plus admin-only `POST /`, `PUT /:id`, `DELETE /:id`
- **Orders (`/api/orders`):** `POST /` (atomic inventory reservation), `GET /mine`, `GET /:id`, `POST /:id/cancel` (pending orders only, restores stock), plus admin-only `GET /`, `PUT /:id/status`, `PUT /:id/payment`
- **Inquiries (`/api/inquiries`):** `POST /contact`, `POST /newsletter`, `POST /newsletter/confirm`, `POST /newsletter/unsubscribe`
- **Chat Proxy (`/api/chat`):** `GET /health`, `POST /`, `POST /rotate`
- **Health:** `GET /api/health` (returns service status and MongoDB connectivity)

## Evermore Journal confirmation

Set these environment variables on the Express service in Render. Use the storefront origin that customers should open from the email.

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | A Resend key with sending access |
| `NEWSLETTER_FROM_EMAIL` | A bare address on your verified Resend domain, for example `journal@theevermore.com` if `theevermore.com` is verified |
| `NEWSLETTER_PUBLIC_URL` | The public HTTPS storefront origin, for example `https://evermorestorelk.vercel.app` |

The backend supplies the `THE EVERMORE` display name. Confirmation links expire in 24 hours. The email opens the storefront’s `/newsletter/confirm` route, which sends the confirmation request only after the shopper clicks **Confirm**. The signup endpoint applies a one-minute cooldown per email address as well as its existing per-IP limit.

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
