import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import sharp from "sharp";
import app from "../server.js";
import User from "../models/User.js";
import ProductImage from "../models/ProductImage.js";
import { generateToken } from "../utils/generateToken.js";

let mongo, server, origin, admin, customer, adminToken, customerToken, png;
const product = { name: "Linen Work Shirt", category: "Essentials", type: "shirt", price: 48, colors: ["Cream"], sizes: ["M"], stock: { M: 2 } };

before(async () => {
  process.env.JWT_SECRET = "fixture-only-admin-media-jwt-key";
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  await ProductImage.init();
  admin = await User.create({ name: "Fixture Admin", email: "admin@fixture.test", role: "admin", password: "fixture-password" });
  customer = await User.create({ name: "Fixture Customer", email: "customer@fixture.test", password: "fixture-password" });
  adminToken = generateToken(admin);
  customerToken = generateToken(customer);
  png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#e9dfd0" } }).png().toBuffer();
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

function json(path, method, token, body) {
  return fetch(`${origin}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

function upload(path, method, token, data, files) {
  const form = new FormData();
  form.append("product", JSON.stringify(data));
  for (const file of files) form.append("images", new Blob([file], { type: "image/png" }), "fixture.png");
  return fetch(`${origin}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
}

async function expectStatus(response, expected) {
  const data = await response.json();
  assert.equal(response.status, expected, data.message);
  return data.data;
}

test("profile writes target the authenticated account and preserve account privileges", async () => {
  const result = await expectStatus(await json("/api/auth/profile", "PUT", adminToken, {
    _id: customer.id, name: "Updated Admin", phone: "12345", email: "other@fixture.test", role: "customer", permissions: ["all"],
  }), 200);
  assert.equal(result._id, admin.id);
  assert.equal(result.name, "Updated Admin");
  assert.equal(result.phone, "12345");
  assert.equal(result.email, admin.email);
  assert.equal(result.role, "admin");
  assert.equal(result.permissions, undefined);
  assert.equal((await User.findById(customer.id)).name, customer.name);

  const customerProfile = await expectStatus(await json("/api/auth/profile", "PUT", customerToken, { name: "Updated Customer", role: "admin" }), 200);
  assert.equal(customerProfile.name, "Updated Customer");
  assert.equal(customerProfile.role, "customer");
});

test("admin upload persists after reads and edits, supports replacement, and keeps saved data on failure", async () => {
  await expectStatus(await upload("/api/products", "POST", null, product, [png]), 401);
  await expectStatus(await upload("/api/products", "POST", customerToken, product, [png]), 403);
  const created = await expectStatus(await upload("/api/products", "POST", adminToken, product, [png]), 201);
  const [originalImage] = created.images;
  assert.match(originalImage, /^\/api\/products\/images\/[a-f\d]{24}$/);
  const originalResponse = await fetch(`${origin}${originalImage}`);
  assert.equal(originalResponse.status, 200);
  assert.equal(originalResponse.headers.get("content-type"), "image/webp");
  assert.equal((await sharp(Buffer.from(await originalResponse.arrayBuffer())).metadata()).format, "webp");

  const path = `/api/products/${created._id}`;
  const unchanged = await expectStatus(await json(path, "PUT", adminToken, { name: "Updated Linen Shirt" }), 200);
  assert.deepEqual(unchanged.images, [originalImage]);

  const newPng = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#205030" } }).png().toBuffer();
  const replaced = await expectStatus(await upload(path, "PUT", adminToken, { removedImages: [originalImage] }, [newPng]), 200);
  const [replacement] = replaced.images;
  assert.notEqual(replacement, originalImage);
  assert.equal(replaced.images.length, 1);
  const reloaded = await expectStatus(await fetch(`${origin}${path}`), 200);
  assert.deepEqual(reloaded.images, [replacement]);
  const listed = await expectStatus(await fetch(`${origin}/api/products`), 200);
  assert.deepEqual(listed.find(({ _id }) => _id === created._id).images, [replacement]);
  assert.equal((await fetch(`${origin}${replacement}`)).status, 200);

  await expectStatus(await upload(path, "PUT", adminToken, { removedImages: [replacement] }, [Buffer.from("not an image")]), 415);
  await expectStatus(await upload(path, "PUT", adminToken, {}, [Buffer.alloc(2 * 1024 * 1024 + 1)]), 413);
  await expectStatus(await upload(path, "PUT", adminToken, {}, Array(7).fill(png)), 413);
  await expectStatus(await upload(path, "PUT", adminToken, { category: "Invalid", removedImages: [replacement] }, [png]), 400);
  assert.equal(await ProductImage.countDocuments(), 2, "successful uploads are the only stored assets");
  const preserved = await expectStatus(await fetch(`${origin}${path}`), 200);
  assert.equal(preserved.name, "Updated Linen Shirt");
  assert.deepEqual(preserved.images, [replacement]);

  const removed = await expectStatus(await upload(path, "PUT", adminToken, { removedImages: [replacement] }, []), 200);
  assert.deepEqual(removed.images, []);
});

test("garment colours and effective sale prices survive catalogue reads and checkout", async () => {
  const products = "/api/products";
  const details = { ...product, name: "Herringbone Vest", colors: ["Navy", "Cream"] };
  await expectStatus(await json(products, "POST", adminToken, { ...details, colors: [] }), 400);
  await expectStatus(await json(products, "POST", adminToken, { ...details, colors: ["Navy", " navy "] }), 400);
  for (const salePrice of [0, -1, 48, 60, 21.999]) {
    await expectStatus(await json(products, "POST", adminToken, { ...details, salePrice }), 400);
  }

  const created = await expectStatus(await json(products, "POST", adminToken, details), 201);
  assert.deepEqual(created.colors, ["Navy", "Cream"]);
  assert.equal(created.price, 48);
  assert.equal(created.compareAt, null);
  const path = `${products}/${created._id}`;
  const saved = await expectStatus(await json(path, "PUT", adminToken, { colors: ["Cream", "Black"], price: 48, salePrice: 36.5 }), 200);
  assert.deepEqual(saved.colors, ["Cream", "Black"]);
  assert.equal(saved.color, "Cream");
  assert.equal(saved.price, 36.5);
  assert.equal(saved.compareAt, 48);
  await expectStatus(await json(path, "PUT", adminToken, { price: 48, salePrice: 54 }), 400);
  for (const url of [path, products]) {
    const fetched = await expectStatus(await fetch(`${origin}${url}`), 200);
    const entry = Array.isArray(fetched) ? fetched.find(({ _id }) => _id === created._id) : fetched;
    assert.equal(entry.price, 36.5);
  }

  const order = await expectStatus(await json("/api/orders", "POST", customerToken, {
    items: [{ productId: created._id, size: "M", qty: 1, price: 1 }],
    customer: { name: "Fixture Customer", email: "customer@fixture.test", phone: "+94771234567" },
    shippingAddress: { address: "10 Test Street", city: "Negombo", postalCode: "11500", country: "Sri Lanka" },
    paymentMethod: "cod", idempotencyKey: "garment-sale-price-checkout",
  }), 201);
  assert.equal(order.items[0].price, 36.5);
  assert.equal(order.subtotal, 36.5);
  const cleared = await expectStatus(await json(path, "PUT", adminToken, { salePrice: null }), 200);
  assert.equal(cleared.price, 48);
  assert.equal(cleared.compareAt, null);
  assert.deepEqual(cleared.colors, ["Cream", "Black"]);

  const legacy = await expectStatus(await json(products, "POST", adminToken, { ...details, colors: undefined, color: "#1C1B19", price: 30, compareAt: 40 }), 201);
  const legacyCleared = await expectStatus(await json(`${products}/${legacy._id}`, "PUT", adminToken, { price: 30, salePrice: null }), 200);
  assert.equal(legacyCleared.price, 30);
  assert.equal(legacyCleared.compareAt, null);
  assert.equal(legacyCleared.color, "#1C1B19");
});
