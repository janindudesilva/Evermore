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
React Storefront (Vite / Render Static Site)
        │  HTTPS + JWT Bearer + Signed Chat Session Token
        ▼
Express Backend API (Backend/server.js / Render Node Service)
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
│   ├── services/           # Persistent chat session store (chatSessionStore.js)
│   ├── tests/              # Backend unit, security, persistence, and E2E tests
│   └── server.js           # Express application entry point
├── package.json            # Frontend scripts and dependencies
└── vite.config.js          # Vite build and dev proxy configuration
```

## Prerequisites

- Node.js 22+ and npm
- MongoDB replica set (MongoDB Atlas M0+ or local replica set) for transactional order operations

## Installation

```bash
# Install frontend dependencies
npm install

# Install backend dependencies
cd Backend
npm install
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
| `MAX_CHAT_SESSIONS` | In-memory session map capacity |
| `CHAT_SESSION_MONGO_URI` | Least-privileged MongoDB URI for `chat_sessions` persistence |
| `CHAT_SESSION_DB_NAME` | Database name for `chat_sessions` (default `evermore_assistant`) |
| `GEMINI_MAX_CALLS_PER_TURN` | Per-turn model budget forwarded to the assistant |
| `GEMINI_MAX_CALLS_PER_CONVERSATION` | Per-conversation model budget |
| `TRUST_PROXY_HOPS` | Express `trust proxy` hop count behind Render/reverse proxies |
| `ALLOW_SEED_OVERWRITE` | Keep `false` in staging/production |

For the frontend in production, set `VITE_API_URL` to the deployed backend base URL.

## Local Startup

```bash
# Terminal 1: Start Express backend (http://127.0.0.1:5000)
cd Backend
npm run dev

# Terminal 2: Start Vite frontend (http://127.0.0.1:5173)
npm run dev
```

## AI Assistant Integration

`Backend/routes/chatRoutes.js` proxies storefront chat messages to `ASSISTANT_CHAT_URL` using timing-safe `x-internal-key` authentication, binds sessions to the verified customer ID (`req.user._id`) or signed guest token, rotates tokens on login/logout/reset, and enforces pre-model guards for external retailers and unauthenticated order requests.

## Render Deployment

| Service | Render Type | Root Directory | Build Command | Start / Publish |
| --- | --- | --- | --- | --- |
| Storefront | Static Site | `.` | `npm ci && npm run build` | Publish: `dist` |
| Store Backend | Node | `Backend` | `npm ci` | `npm start` (Health: `/api/health`) |

For the Static Site, configure SPA routing (`public/_redirects`) and response security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`) in Render.
