import mongoose from "mongoose";
import dotenv from "dotenv";
import { pathToFileURL } from "url";
import User from "../models/User.js";
import Product from "../models/Product.js";
import Order from "../models/Order.js";
import Inquiry from "../models/Inquiry.js";
import Newsletter from "../models/Newsletter.js";

dotenv.config();

/**
 * Performs a comprehensive, safe, non-destructive verification of a MongoDB connection.
 * Verifies replica-set topology, index configurations, and ACID transactional rollback
 * without modifying real or production data.
 *
 * @param {string} [customUri] Optional connection URI to test.
 * @returns {Promise<object>} Verification report containing status of each check.
 */
export async function verifyStagingDatabase(customUri) {
  const uri = customUri || process.env.MONGO_URI;

  if (!uri) {
    throw new Error(
      "Verification failed: MONGO_URI is required. Please set MONGO_URI in your environment or provide it to verifyStagingDatabase()."
    );
  }

  const results = {
    timestamp: new Date().toISOString(),
    connection: { passed: false, host: null, database: null, error: null },
    ping: { passed: false, error: null },
    replicaSet: { passed: false, type: null, error: null },
    indexes: { passed: false, collections: {}, error: null },
    transactions: { passed: false, error: null },
  };

  let connectedLocally = false;

  try {
    // 1. Connection check
    if (mongoose.connection.readyState !== 1) {
      await mongoose.connect(uri, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 10000,
      });
      connectedLocally = true;
    }

    results.connection.passed = mongoose.connection.readyState === 1;
    results.connection.host = mongoose.connection.host;
    results.connection.database = mongoose.connection.name;

    // 2. Ping check
    await mongoose.connection.db.admin().ping();
    results.ping.passed = true;

    // 3. Topology & Replica Set check (transactions require a replica set)
    const topology = mongoose.connection.client?.topology?.description;
    results.replicaSet.type = topology?.type || "unknown";

    const isReplicaSet =
      topology?.type === "ReplicaSetWithPrimary" ||
      topology?.type === "ReplicaSetNoPrimary" ||
      Boolean(topology?.setName);

    results.replicaSet.passed = isReplicaSet;
    if (!isReplicaSet) {
      results.replicaSet.error =
        "The connected MongoDB instance is a standalone server and NOT a replica set. Multi-document ACID transactions will fail.";
    }

    // 4. Schema Indexes verification
    const collectionsToCheck = [
      { model: User, name: "users" },
      { model: Product, name: "products" },
      { model: Order, name: "orders" },
      { model: Inquiry, name: "inquiries" },
      { model: Newsletter, name: "newsletters" },
    ];

    let allIndexesOk = true;
    for (const { model, name } of collectionsToCheck) {
      try {
        await model.init(); // Ensure indexes are compiled in Mongoose
        const indexes = await model.collection.indexes();
        results.indexes.collections[name] = indexes.map((idx) => idx.name);
      } catch (err) {
        allIndexesOk = false;
        results.indexes.collections[name] = `Index initialization error: ${err.message}`;
      }
    }
    results.indexes.passed = allIndexesOk;

    // 5. Safe ACID Transactional Rollback Test
    // Perform a non-destructive canary write inside a transaction and abort it
    if (isReplicaSet) {
      const session = await mongoose.startSession();
      try {
        const canaryEmail = `staging-canary-${Date.now()}@test.local`;
        session.startTransaction();

        // Write canary document within transaction
        await User.create(
          [
            {
              name: "Staging Canary Probe",
              email: canaryEmail,
              password: "CanaryPassword123!",
              role: "customer",
            },
          ],
          { session }
        );

        // Abort transaction immediately
        await session.abortTransaction();

        // Verify canary document was rolled back and does not exist
        const found = await User.findOne({ email: canaryEmail });
        if (found) {
          throw new Error("Canary document persisted despite transaction abort!");
        }

        results.transactions.passed = true;
      } catch (txnErr) {
        results.transactions.passed = false;
        results.transactions.error = txnErr.message;
      } finally {
        await session.endSession();
      }
    } else {
      results.transactions.passed = false;
      results.transactions.error = "Skipped transaction test because database is not a replica set.";
    }
  } catch (err) {
    if (!results.connection.passed) {
      results.connection.error = err.message;
    }
    throw err;
  } finally {
    if (connectedLocally) {
      await mongoose.disconnect();
    }
  }

  return results;
}

// CLI runner if executed directly: node utils/verifyStagingConnection.js
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("EVERMORE Staging Database Connection Verifier");
  console.log("===============================================");
  verifyStagingDatabase()
    .then((report) => {
      console.log("Staging Verification Succeeded:");
      console.log(JSON.stringify(report, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`Verification Failed: ${err.message}`);
      process.exit(1);
    });
}
