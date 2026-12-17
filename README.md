# Evermore

Full-stack e-commerce storefront and backend platform for the Evermore clothing brand, integrated with the [Evermore AI Shopping Assistant](../Evermore-AI-Assistant).

## Main Features

- **Storefront:** Product catalog browsing, search/filtering, garment detail views with real-time size availability, shopping cart, browser-local wishlist drawer, guest and authenticated checkout, and customer account order history/cancellation.
- **Store Backend:** JWT authentication, role-based admin controls, rate limiting, MongoDB ACID transactions for atomic inventory reservation and order cancellation, and a secure `/api/chat` proxy.
- **AI Shopping Widget:** Responsive desktop and mobile `ChatWidget` with quick suggestion prompts, product cards linking directly to `/product/:id`, evidence-based verification badges, retry handling, and signed session continuity.

## Technology Stack

- **Frontend:** React 19, React Router 7, Vite 8, Tailwind CSS 4, Lucide React
- **Backend:** Node.js, Express 5, Mongoose 9, MongoDB (Replica Set), JWT (`jsonwebtoken`), `bcryptjs`
- **Testing & Tooling:** `node --test`, `mongodb-memory-server`, Oxlint

## System Architecture

```text
React Storefront (Vite)
        │  HTTPS + JWT Bearer + Signed Chat Session Token
        ▼
Express Backend API (Backend/server.js)
        ├──► MongoDB Atlas (Users, Products, Orders, ChatSessions)
        │
        │  POST /chat + x-internal-key (ASSISTANT_CHAT_URL)
        ▼
Evermore AI Assistant (Node.js / Render Docker Service)
        └──► GET /api/products, GET /api/products/:id (read-only)
```

## Repository Structure

```text
├── public/                 # Static assets and SPA _redirects
├── src/
│   ├── components/         # UI components including ChatWidget and WishlistDrawer
│   ├── context/            # Auth, Cart, and Wishlist React contexts
│   ├── pages/              # Storefront pages (Shop, ProductDetail, Cart, Checkout, Account, Admin)
│   └── utils/api.js        # Backend API client
├── tests/                  # Browser ChatWidget test suite (chatWidget.browser.mjs)
├── Backend/
│   ├── config/db.js        # MongoDB replica-set connection and health checks
│   ├── controllers/        # Auth, Product, Order, and Inquiry handlers
│   ├── middleware/         # JWT auth, rate limiters, error handling
│   ├── models/             # Mongoose schemas
│   ├── routes/             # /api/auth, /api/products, /api/orders, /api/inquiries, /api/chat
│   ├── services/           # In-memory and MongoDB chat session stores
│   ├── tests/              # Backend unit, security, persistence, and E2E tests
│   └── server.js           # Express application entry point
├── package.json            # Frontend scripts and dependencies
└── vite.config.js          # Vite build and dev proxy configuration
```

## Prerequisites

- Node.js 22.12+ and npm
- MongoDB replica set for transactional order operations

## Installation

```bash
# Install frontend dependencies
npm ci

# Install backend dependencies
cd Backend
npm ci
```

## Environment Variables

Copy `Backend/.env.example` to `Backend/.env` and configure:

| Variable | Purpose |
| --- | --- |
| `PORT` | Backend listening port (default `5000`) |
| `NODE_ENV` | `development`, `staging`, or `production` |
| `MONGO_URI` | MongoDB replica-set connection URI |
| `JWT_SECRET` | Cryptographically random secret (32+ chars) |
| `CORS_ORIGIN` | Comma-separated allowed frontend origins |
| `ASSISTANT_CHAT_URL` | AI assistant `/chat` endpoint URL |
| `EVERMORE_INTERNAL_API_KEY` | Shared secret sent as `x-internal-key` to the assistant |
| `CHAT_SESSION_SECRET` | HMAC-SHA256 signing secret for chat session tokens |
| `MAX_CHAT_SESSIONS` | Chat session store capacity (default `2000`) |
| `CHAT_SESSION_MONGO_URI` | Optional least-privileged MongoDB URI for durable `chat_sessions`. Express keeps verified chat context in memory when unset. |
| `CHAT_SESSION_DB_NAME` | Database name for `chat_sessions` (default `evermore_assistant`) |
| `LLM_MAX_CALLS_PER_TURN` | Shared model-attempt ceiling per turn (default `4`) |
| `LLM_MAX_CALLS_PER_CONVERSATION` | Shared model-attempt ceiling per conversation (default `40`) |
| `TRUST_PROXY_HOPS` | Express `trust proxy` hop count behind Render/reverse proxies |

The backend also accepts the legacy `GEMINI_MAX_CALLS_PER_TURN` and `GEMINI_MAX_CALLS_PER_CONVERSATION` names and applies the stricter configured limit. Set `VITE_API_URL` to a separate backend origin when the storefront and API use different origins. Leave it unset when using the Vite dev proxy or Vercel’s same-origin routing.

## Local Startup

The store backend reads products and accounts from the MongoDB database configured by `MONGO_URI`.

```bash
# Terminal 1: Start Express backend (http://127.0.0.1:5000)
cd Backend
npm run dev

# Terminal 2: Start Vite frontend (http://127.0.0.1:5173)
npm run dev

# Terminal 3: Start the assistant from the sibling repository (port 3001)
cd ../Evermore-AI-Assistant/evermore-assistant
npm start
```

Use the same `EVERMORE_INTERNAL_API_KEY` in the store backend and assistant. For the local store catalogue, set the assistant's `CATALOGUE_SOURCE=api` and `EVERMORE_BACKEND_URL=http://127.0.0.1:5000`. Set the backend's `ASSISTANT_CHAT_URL` to `http://127.0.0.1:3001/chat`. See the [assistant setup and rollback guide](../Evermore-AI-Assistant/docs/V2_ROLLOUT.md).

## AI Assistant Integration

`Backend/routes/chatRoutes.js` proxies storefront chat messages to `ASSISTANT_CHAT_URL` using timing-safe `x-internal-key` authentication, binds sessions to the verified customer ID (`req.user._id`) or signed guest token, rotates tokens on login/logout/reset, and enforces pre-model guards for external retailers and unauthenticated order requests.

## Deployment

The root `vercel.json` defines a Vite storefront at `.` and an Express service at `Backend`. `/api/:path*` routes to Express. The storefront handles the catch-all and rewrites client-side routes to `/index.html`. Set `ASSISTANT_CHAT_URL` to the separate assistant service’s `/chat` endpoint when using the Vercel backend.

For deployments using separate Render services, use these project settings.

| Service | Render Type | Root Directory | Build Command | Start / Publish |
| --- | --- | --- | --- | --- |
| Storefront | Static Site | `.` | `npm ci && npm run build` | Publish: `dist` |
| Store Backend | Node | `Backend` | `npm ci` | `npm start` (Health: `/api/health`) |

For a Render Static Site, configure the SPA rewrite to `/index.html` and response security headers in the hosting settings. Those headers include `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`. The storefront builds the tracked `public/_redirects` file into `dist/`. The checked-in Vercel configuration defines its own rewrites.
