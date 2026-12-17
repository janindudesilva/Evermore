process.env.NODE_ENV = "test";

import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { connectDB, disconnectDB, getDatabaseHealth } from "../config/db.js";
import { verifyStagingDatabase } from "../utils/verifyStagingConnection.js";
import app from "../server.js";
import User from "../models/User.js";

let mongod;
let replUri;

test("Staging Database & Startup Suite Setup — Start in-memory replica set", async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  replUri = mongod.getUri();
  assert.ok(replUri, "Replica set URI generated");
});

test("Startup Verification 1 — connectDB throws explicit error when MONGO_URI is missing", async () => {
  const originalUri = process.env.MONGO_URI;
  delete process.env.MONGO_URI;

  try {
    await assert.rejects(
      async () => {
        await connectDB();
      },
      {
        message: /MONGO_URI environment variable is required and was not provided/,
      }
    );
  } finally {
    if (originalUri) process.env.MONGO_URI = originalUri;
  }
});

test("Startup Verification 2 — connectDB fails fast when connection to unreachable host times out", async () => {
  // Use a non-routable IP with the 5000ms serverSelectionTimeoutMS
  const invalidUri = "mongodb://192.0.2.1:27017/unreachable_db?serverSelectionTimeoutMS=1000";
  const start = Date.now();

  await assert.rejects(
    async () => {
      await connectDB(invalidUri);
    },
    (err) => {
      const duration = Date.now() - start;
      assert.ok(duration < 10000, `Expected fast failure within 10s, took ${duration}ms`);
      return true;
    }
  );
});

test("Startup Verification 3 — Health check endpoint returns 503 when database is disconnected", async () => {
  // Ensure mongoose is disconnected
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/health`);
    const data = await res.json();

    assert.equal(res.status, 503, "Status should be 503 when database is disconnected");
    assert.equal(data.status, "degraded");
    assert.equal(data.database, "disconnected");
    assert.equal(data.ping, "failed");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Startup Verification 4 — Health check endpoint returns 200 and passes ping when connected to replica set", async () => {
  await mongoose.connect(replUri);
  assert.equal(mongoose.connection.readyState, 1);

  const server = app.listen(0);
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/health`);
    const data = await res.json();

    assert.equal(res.status, 200, "Status should be 200 when healthy");
    assert.equal(data.status, "ok");
    assert.equal(data.app, "EVERMORE API");
    assert.equal(data.database, "connected");
    assert.equal(data.ping, "ok");
    assert.equal(data.transactionsSupported, true);

    const catalogue = await fetch(`${baseUrl}/api/products`);
    assert.equal(catalogue.status, 200);
    assert.deepEqual((await catalogue.json()).data, []);
    assert.equal(await User.countDocuments({ role: "admin" }), 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Staging Verification 5 — verifyStagingDatabase verifies connection, replica set, indexes, and rollback canary", async () => {
  const report = await verifyStagingDatabase(replUri);

  assert.equal(report.connection.passed, true);
  assert.equal(report.ping.passed, true);
  assert.equal(report.replicaSet.passed, true);
  assert.equal(report.indexes.passed, true);
  assert.equal(report.transactions.passed, true);

  // Confirm collections have verified indexes
  assert.ok(report.indexes.collections.users.length > 0);
  assert.ok(report.indexes.collections.products.length > 0);
  assert.ok(report.indexes.collections.orders.length > 0);
  assert.ok(report.indexes.collections.inquiries.length > 0);
  assert.ok(report.indexes.collections.newsletters.length > 0);
});

test("Staging Database & Startup Suite Teardown", async () => {
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
  }
});
