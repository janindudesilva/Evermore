# Evermore Backend API

Express 5 + MongoDB backend for the Evermore e-commerce platform. For full-stack setup, environment variables, and Render deployment, see the [root README](../README.md).

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Run production server (`node server.js`) |
| `npm run dev` | Run development server with `nodemon` |
| `npm run dev:local` | Run local test server (`node startTestServer.js`) |
| `npm run seed` | Safely seed baseline catalog/admin when database is empty (`ALLOW_SEED_OVERWRITE=false`) |
| `npm test` | Run backend test suite (`node --test tests/**/*.test.js`) |

## API Endpoints

- **Auth (`/api/auth`):** `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `PUT /profile`
- **Products (`/api/products`):** `GET /` (paginated), `GET /:id`, plus admin-only `POST /`, `PUT /:id`, `DELETE /:id`
- **Orders (`/api/orders`):** `POST /` (atomic inventory reservation), `GET /mine`, `GET /:id`, `POST /:id/cancel` (pending orders only, restores stock), plus admin-only `GET /`, `PUT /:id/status`, `PUT /:id/payment`
- **Inquiries (`/api/inquiries`):** `POST /contact`, `POST /newsletter`
- **Chat Proxy (`/api/chat`):** `POST /`, `POST /rotate`
- **Health:** `GET /api/health` (returns service status and MongoDB connectivity)

## MongoDB Replica-Set & Staging Verification

Order creation and cancellation use multi-document ACID transactions, which require a MongoDB replica set (such as MongoDB Atlas M0+ or a local replica set).

- Provision a least-privileged database user with `readWrite` scoped only to the application database (and a separate user scoped to `chat_sessions` for `CHAT_SESSION_MONGO_URI`).
- Run the non-destructive staging verifier before deploying:

```bash
node utils/verifyStagingConnection.js
```

This checks DNS/cluster connectivity, `ReplicaSetWithPrimary` topology, schema indexes, and an atomic rollback canary without modifying production data.
