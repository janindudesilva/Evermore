import mongoose from "mongoose";
import dns from "dns";

// Allow DNS override for environments with SRV resolution constraints if configured
if (process.env.CUSTOM_DNS_SERVERS) {
  try {
    const servers = process.env.CUSTOM_DNS_SERVERS.split(",").map((s) => s.trim());
    dns.setServers(servers);
  } catch (e) {
    console.warn(`Warning: Failed to set custom DNS servers: ${e.message}`);
  }
}

/**
 * Connect to MongoDB database.
 * Requires an explicit MONGO_URI (or customUri passed by caller/test harness).
 * Unsafe localhost fallbacks are strictly prohibited.
 */
export async function connectDB(customUri) {
  const uri = customUri || process.env.MONGO_URI;
  const isTest =
    process.env.NODE_ENV === "test" ||
    process.execArgv.includes("--test") ||
    Boolean(process.env.NODE_TEST_CONTEXT);

  if (!uri) {
    const errorMsg =
      "Fatal database configuration error: MONGO_URI environment variable is required and was not provided. Unsafe connection fallbacks are prohibited.";
    console.error(errorMsg);
    if (!isTest) {
      process.exit(1);
    }
    throw new Error(errorMsg);
  }

  try {
    const conn = await mongoose.connect(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10000,
    });
    console.log(`MongoDB connected: ${conn.connection.host}`);
    return conn;
  } catch (err) {
    console.error(`MongoDB connection error: ${err.message}`);
    if (!isTest) {
      process.exit(1);
    }
    throw err;
  }
}

/**
 * Disconnect from MongoDB (used during teardown and graceful shutdown).
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

/**
 * Safely inspect database connection health and replica-set capability
 * without leaking credentials or sensitive URI parameters.
 */
export async function getDatabaseHealth() {
  const stateMap = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };

  const readyState = mongoose.connection.readyState;
  const stateString = stateMap[readyState] || "unknown";
  let pingOk = false;
  let isReplicaSet = false;

  if (readyState === 1 && mongoose.connection.db) {
    try {
      await mongoose.connection.db.admin().ping();
      pingOk = true;
    } catch {
      pingOk = false;
    }

    try {
      const topology = mongoose.connection.client?.topology?.description;
      isReplicaSet =
        topology?.type === "ReplicaSetWithPrimary" ||
        topology?.type === "ReplicaSetNoPrimary" ||
        Boolean(topology?.setName);
    } catch {
      isReplicaSet = false;
    }
  }

  return {
    state: stateString,
    connected: readyState === 1,
    ping: pingOk,
    supportsTransactions: isReplicaSet,
  };
}
