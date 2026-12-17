import express from "express";
import cors from "cors";
import morgan from "morgan";
import dotenv from "dotenv";
import { connectDB, getDatabaseHealth } from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import productRoutes from "./routes/productRoutes.js";
import orderRoutes from "./routes/orderRoutes.js";
import inquiryRoutes from "./routes/inquiryRoutes.js";
import chatRoutes, { chatHealth } from "./routes/chatRoutes.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";
import { generalRateLimiter } from "./middleware/rateLimiter.js";

dotenv.config();

const app = express();
const isVercel = process.env.VERCEL === "1";
const isProduction = process.env.NODE_ENV === "production";
app.disable("x-powered-by");

// Match the number of trusted reverse proxy hops in front of Express.
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
app.set("trust proxy", Number.isSafeInteger(proxyHops) && proxyHops >= 0 ? proxyHops : 0);

// Security headers
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// CORS configuration with trusted origins
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter((origin) => origin && origin !== "*")
  : isProduction ? [] : ["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"];

if (isVercel) {
  for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host) allowedOrigins.push(`https://${host}`);
  }
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(Object.assign(new Error("Origin not allowed"), { status: 403 }), false);
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "1mb" }));
const isTestEnv =
  process.env.NODE_ENV === "test" ||
  process.execArgv.includes("--test") ||
  Boolean(process.env.NODE_TEST_CONTEXT);

if (!isTestEnv) {
  app.use(morgan(":method :status :response-time ms"));
}

// Global rate limiter for API routes
app.use("/api", generalRateLimiter);
app.get("/api/chat/health", chatHealth);

if (isVercel && !isTestEnv) {
  let connection;
  app.use("/api", async (_req, res, next) => {
    connection ??= connectDB(undefined, { exitOnError: false }).catch((error) => {
      connection = undefined;
      throw error;
    });
    try {
      await connection;
      next();
    } catch {
      res.status(503).json({ status: "degraded", message: "Database unavailable." });
    }
  });
}

// Root API status endpoint
app.get("/", (req, res) => {
  res.json({
    app: "EVERMORE Backend API",
    status: "online",
    frontend: "http://localhost:5173",
    health: "/api/health",
    message:
      "This is the EVERMORE API server. To browse and interact with the store, please open the frontend at http://localhost:5173",
  });
});

// Health check endpoint
app.get("/api/health", async (req, res) => {
  const dbHealth = await getDatabaseHealth();
  const isHealthy = dbHealth.connected && dbHealth.ping;
  const statusCode = isHealthy ? 200 : 503;

  res.status(statusCode).json({
    status: isHealthy ? "ok" : "degraded",
    app: "EVERMORE API",
    time: new Date().toISOString(),
    database: dbHealth.state,
    ping: dbHealth.ping ? "ok" : "failed",
    transactionsSupported: dbHealth.supportsTransactions,
  });
});

// Mount domain routes
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/inquiries", inquiryRoutes);
app.use("/api/chat", chatRoutes);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

// Export app for integration tests
export default app;

if (!isTestEnv && !isVercel) {
  connectDB()
    .then(() => {
      app.listen(PORT, () => console.log(`EVERMORE API running on port ${PORT}`));
    })
    .catch((err) => {
      console.error(`Fatal startup failure: unable to connect to database (${err.message})`);
      process.exit(1);
    });
}
