# Evermore

Full-stack e-commerce storefront and backend platform for the Evermore clothing brand, integrated with the [Evermore AI Shopping Assistant](https://github.com/janindudesilva/Evermore-AI-Assistant).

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

## Environment configuration

The [storefront template](.env.example) exposes only `VITE_API_URL`, an optional public Express origin without an `/api` suffix. Set it at build time when frontend and API use different origins. Leave it blank for the local Vite proxy or a same-origin deployment. Vite includes `VITE_*` values in browser assets.

Configure Express from [Backend/.env.example](Backend/.env.example) and follow the [Express environment reference](Backend/README.md#environment-reference). See the [assistant repository](https://github.com/janindudesilva/Evermore-AI-Assistant) for its separate configuration.

## Local startup

Install dependencies with `npm ci` in the storefront root, `Backend`, and the assistant's `evermore-assistant` folder. Use a development MongoDB replica set for Express.

| Terminal working directory | Command | Local endpoint |
| --- | --- | --- |
| `D:\Evermore` | `npm run dev` | `http://localhost:5173` |
| `D:\Evermore\Backend` | `npm run dev` | `http://127.0.0.1:5000/api/health` |
| `D:\Evermore-AI-Assistant\evermore-assistant` | `npm start` | `http://127.0.0.1:3001/health` |

Set Express's `ASSISTANT_CHAT_URL=http://127.0.0.1:3001/chat`. For a local API catalogue, set the assistant's `CATALOGUE_SOURCE=api`, `EVERMORE_BACKEND_URL=http://127.0.0.1:5000`, and `SESSION_STORE=backend`. Use the same `EVERMORE_INTERNAL_API_KEY` on both servers.

## Deployment

| Service | Host and root | Build and start |
| --- | --- | --- |
| Vite storefront | Vercel Vite project, repository root `.` | `npm ci`, then `npm run build`. Output `dist`. Set `VITE_API_URL` to the Render Express HTTPS origin. |
| Express API | Render Node Web Service, `Backend` | `npm ci`, then `npm start`. Health `/api/health`. Set the exact deployed storefront origin in `CORS_ORIGIN`. |
| Node assistant | Render Docker Web Service in the sibling repository, `evermore-assistant` | `Dockerfile` runs `npm start`. Health `/health`. Point `EVERMORE_BACKEND_URL` to Express. |

The checked-in [Vercel configuration](vercel.json) also defines a Services deployment with `app` and `backend` under one domain. If choosing that topology, `/api/:path*` routes to Express and `VITE_API_URL` can be blank. Include any storefront custom domain in the Express allowlist. With a Vite-only project, verify the platform applies the SPA fallback to `/index.html` for direct requests. If Services routing is ignored in that project and deep links fail, use a dedicated storefront Vercel configuration with a top-level SPA rewrite. Verify its response headers separately.

## Verification

- From the storefront root, run `npm run build` and `node tests/chatWidget.browser.mjs`. The browser check uses Chrome and mocked API responses.
- From `Backend`, run `npm test` with isolated test credentials and a MongoDB memory-server binary. Keep the sibling assistant checkout alongside this repository for cross-repository chat tests. See the [backend verification notes](Backend/README.md#offline-verification).
- After deployment, verify direct links and refresh on `/shop`, `/admin/profile`, and `/newsletter/confirm`. Check catalogue images, sign-in, admin authorization, checkout and order isolation, and chat at desktop and mobile widths. Compare Express `/api/health`, Express `/api/chat/health`, and assistant `/health` independently. Use approved staging accounts and data for mutation checks.
