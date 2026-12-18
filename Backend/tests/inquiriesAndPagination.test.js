import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import Inquiry from "../models/Inquiry.js";
import Newsletter from "../models/Newsletter.js";
import Product from "../models/Product.js";
import Order from "../models/Order.js";
import User from "../models/User.js";
import {
  submitContact,
  submitNewsletter,
  confirmNewsletter,
  requestNewsletterUnsubscribe,
  confirmNewsletterUnsubscribe,
  getInquiries,
  updateInquiryStatus,
} from "../controllers/inquiryController.js";
import { getProducts } from "../controllers/productController.js";
import { getAllOrders } from "../controllers/orderController.js";
import { mockBrevo } from "./helpers/mockBrevo.js";

let mongod;

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
}

test("Setup in-memory MongoDB Replica Set for Inquiries and Pagination Tests", async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri());
  await Newsletter.init();
  assert.equal(mongoose.connection.readyState, 1, "Connected to replica set");
});

test("Part A.1 — Successful contact inquiry storage in MongoDB with timestamps & status", async () => {
  const req = {
    body: {
      name: "Dharshana Silva",
      email: "dharshana@atelier.test",
      subject: "Bespoke Sizing",
      message: "Can this jacket be adjusted for custom sleeve measurements?",
    },
    ip: "192.168.1.100",
  };
  const res = createMockRes();

  await submitContact(req, res);

  assert.equal(res.statusCode, 200, "Submission should return 200");
  assert.equal(res.body.success, true);
  assert.match(res.body.message, /inquiry has been received/i);

  // Verify persistence in MongoDB
  const savedInquiry = await Inquiry.findById(res.body.data.id);
  assert.ok(savedInquiry, "Inquiry must be stored in database");
  assert.equal(savedInquiry.name, "Dharshana Silva");
  assert.equal(savedInquiry.email, "dharshana@atelier.test");
  assert.equal(savedInquiry.subject, "Bespoke Sizing");
  assert.equal(savedInquiry.status, "new", "Initial status must be 'new'");
  assert.ok(savedInquiry.createdAt instanceof Date, "Submission timestamp must exist");
});

test("Part A.2 — Invalid contact form submissions rejected with 400", async () => {
  // 1. Missing name
  const res1 = createMockRes();
  await submitContact({ body: { email: "valid@test.com", message: "Hello world" } }, res1);
  assert.equal(res1.statusCode, 400);
  assert.match(res1.body.message, /name/i);

  // 2. Invalid email format
  const res2 = createMockRes();
  await submitContact({ body: { name: "Valid Name", email: "not-an-email", message: "Hello world" } }, res2);
  assert.equal(res2.statusCode, 400);
  assert.match(res2.body.message, /valid email/i);

  // 3. Message too short
  const res3 = createMockRes();
  await submitContact({ body: { name: "Valid Name", email: "valid@test.com", message: "Hi" } }, res3);
  assert.equal(res3.statusCode, 400);
  assert.match(res3.body.message, /message/i);
});

test("Part A.3 — Failed database write on contact inquiry returns 500 error cleanly", async () => {
  // Temporarily stub Inquiry.create to throw a database error
  const originalCreate = Inquiry.create;
  Inquiry.create = async () => {
    throw new Error("Simulated MongoDB connection failure during write");
  };

  try {
    const req = {
      body: {
        name: "Test User",
        email: "test@error.com",
        message: "This will fail on write",
      },
    };
    const res = createMockRes();

    await submitContact(req, res);

    assert.equal(res.statusCode, 500, "Should return 500 on database failure");
    assert.equal(res.body.success, false);
    assert.match(res.body.message, /database error/i);
  } finally {
    Inquiry.create = originalCreate;
  }
});

test("Part A.4 — Admin reviews and updates contact inquiry status", async () => {
  const inquiry = await Inquiry.create({
    name: "Customer Review",
    email: "review@customer.test",
    subject: "Order Inquiry",
    message: "When will the coat restock?",
    status: "new",
  });

  // Admin fetches inquiries
  const reqList = { query: { page: "1", limit: "10" } };
  const resList = createMockRes();
  await getInquiries(reqList, resList);

  assert.equal(resList.statusCode, 200);
  assert.ok(resList.body.data.inquiries.length >= 1);
  assert.ok(resList.body.data.pagination.total >= 1);

  // Admin marks inquiry as resolved
  const reqUpdate = {
    params: { id: String(inquiry._id) },
    body: { status: "resolved", notes: "Answered via email." },
  };
  const resUpdate = createMockRes();
  await updateInquiryStatus(reqUpdate, resUpdate);

  assert.equal(resUpdate.statusCode, 200);
  assert.equal(resUpdate.body.data.status, "resolved");

  const checkDb = await Inquiry.findById(inquiry._id);
  assert.equal(checkDb.status, "resolved");
  assert.equal(checkDb.notes, "Answered via email.");
});


async function newsletterRequest(handler, body) {
  const response = createMockRes();
  await handler({ body }, response);
  const { statusCode, body: data, headers } = response;
  return { statusCode, body: data, headers };
}

async function allowNewsletterRetry(email) {
  await Newsletter.updateOne({ email }, { lastConfirmationAttemptAt: new Date(Date.now() - 120_000) });
}

test("Newsletter signup requires explicit consent and confirms exactly once", async (t) => {
  const emails = mockBrevo(t);
  const email = "subscriber_test@evermore.test";
  for (const consent of [undefined, null, false, "true", 1]) {
    const denied = await newsletterRequest(submitNewsletter, { email, consent });
    assert.equal(denied.statusCode, 400);
    assert.match(denied.body.message, /consent/i);
  }
  assert.equal(await Newsletter.exists({ email }), null);
  assert.equal(emails.length, 0);

  const signups = await Promise.all([
    newsletterRequest(submitNewsletter, { email: " Subscriber_Test@evermore.test ", consent: true }),
    newsletterRequest(submitNewsletter, { email, consent: true }),
  ]);
  assert.deepEqual(signups.map(({ statusCode }) => statusCode).sort(), [200, 429]);
  assert.equal(signups.find(({ statusCode }) => statusCode === 200).body.message, "Check your inbox to confirm your subscription");
  assert.ok(signups.find(({ statusCode }) => statusCode === 429).headers["Retry-After"] > 0);
  assert.equal(emails.length, 1);
  const { sender, to, subject, token, link, htmlContent } = emails[0];
  assert.deepEqual(sender, { name: "THE EVERMORE", email: "journal@sender.test" });
  assert.deepEqual(to, [{ email }]);
  assert.equal(subject, "Confirm your Evermore Journal subscription");
  assert.equal(link.origin, "https://storefront.test");
  assert.equal(link.pathname, "/newsletter/confirm");
  assert.equal(link.search, "");
  assert.ok(htmlContent.includes(link.href));

  const saved = await Newsletter.findOne({ email }).select("+confirmationTokenHash").lean();
  assert.equal(saved.status, "pending");
  assert.equal(saved.subscribedAt, null);
  assert.equal(saved.consent, true);
  assert.equal(saved.confirmationTokenHash, createHash("sha256").update(token).digest("hex"));
  assert.ok(!JSON.stringify(saved).includes(token));
  assert.equal(saved.confirmationExpiresAt - saved.lastConfirmationAttemptAt, 24 * 60 * 60 * 1000);

  const attempts = await Promise.all([
    newsletterRequest(confirmNewsletter, { token }),
    newsletterRequest(confirmNewsletter, { token }),
  ]);
  assert.deepEqual(attempts.map(({ statusCode }) => statusCode).sort(), [200, 410]);
  const active = await Newsletter.findOne({ email }).select("+confirmationTokenHash");
  assert.equal(active.status, "subscribed");
  assert.ok(active.subscribedAt instanceof Date);
  assert.equal(active.confirmationTokenHash, undefined);
  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).statusCode, 409);
  assert.equal(emails.length, 1);
});

test("Expired and unsubscribed links stay invalid after resubscription", async (t) => {
  const emails = mockBrevo(t);
  const signupToken = (index) => emails.filter(({ link }) => link.pathname === "/newsletter/confirm")[index].token;
  const email = "unsubscribe_flow@evermore.test";
  await Newsletter.create({ email, status: "subscribed", consent: true, subscribedAt: new Date("2025-01-01") });
  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).statusCode, 409);
  assert.equal((await Newsletter.findOne({ email })).subscribedAt.toISOString(), "2025-01-01T00:00:00.000Z");

  assert.equal((await newsletterRequest(requestNewsletterUnsubscribe, { email })).statusCode, 202);
  assert.equal((await Newsletter.findOne({ email })).status, "subscribed");
  assert.equal((await newsletterRequest(confirmNewsletterUnsubscribe, { token: emails.at(-1).token })).statusCode, 200);
  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).body.data.status, "pending");
  await Newsletter.updateOne({ email }, { confirmationExpiresAt: new Date(Date.now() - 1000) });
  assert.equal((await newsletterRequest(confirmNewsletter, { token: signupToken(0) })).statusCode, 410);
  assert.equal((await Newsletter.findOne({ email })).status, "pending");
  await allowNewsletterRetry(email);

  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).body.data.status, "pending");
  const beforeRequest = await Newsletter.findOne({ email }).select("+confirmationTokenHash");
  await Newsletter.updateOne({ email }, { $unset: { lastUnsubscribeAttemptAt: "" } });
  assert.equal((await newsletterRequest(requestNewsletterUnsubscribe, { email })).statusCode, 202);
  const requested = await Newsletter.findOne({ email }).select("+confirmationTokenHash +unsubscribeTokenHash");
  assert.equal(requested.status, "pending");
  assert.equal(requested.confirmationTokenHash, beforeRequest.confirmationTokenHash);
  const unsubscribeToken = emails.at(-1).token;
  assert.equal(emails.at(-1).link.pathname, "/newsletter/unsubscribe");
  assert.equal(requested.unsubscribeTokenHash, createHash("sha256").update(unsubscribeToken).digest("hex"));
  assert.equal((await newsletterRequest(confirmNewsletterUnsubscribe, { token: signupToken(1) })).statusCode, 410);
  assert.equal((await newsletterRequest(confirmNewsletter, { token: unsubscribeToken })).statusCode, 410);
  const claims = await Promise.all([
    newsletterRequest(confirmNewsletterUnsubscribe, { token: unsubscribeToken }),
    newsletterRequest(confirmNewsletterUnsubscribe, { token: unsubscribeToken }),
  ]);
  assert.deepEqual(claims.map(({ statusCode }) => statusCode).sort(), [200, 410]);
  const saved = await Newsletter.findOne({ email }).select("+confirmationTokenHash +unsubscribeTokenHash");
  assert.equal(saved.status, "unsubscribed");
  assert.ok(saved.unsubscribedAt instanceof Date);
  assert.equal(saved.confirmationTokenHash, undefined);
  assert.equal(saved.unsubscribeTokenHash, undefined);
  assert.equal((await newsletterRequest(confirmNewsletter, { token: signupToken(1) })).statusCode, 410);
  await allowNewsletterRetry(email);

  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).body.data.status, "pending");
  assert.equal((await newsletterRequest(confirmNewsletter, { token: signupToken(1) })).statusCode, 410);
  assert.equal((await newsletterRequest(confirmNewsletter, { token: signupToken(2) })).statusCode, 200);
  assert.equal((await Newsletter.findOne({ email })).unsubscribedAt, null);
});

test("Unsubscribe requests use a generic response and enforce cooldown across concurrent requests", async (t) => {
  const emails = mockBrevo(t);
  const email = "unsubscribe_generic@evermore.test";
  const stopped = "unsubscribe_stopped@evermore.test";
  const unknown = "unsubscribe_unknown@evermore.test";
  await Newsletter.create([
    { email, status: "subscribed", consent: true },
    { email: stopped, status: "unsubscribed", consent: true },
  ]);
  const replies = await Promise.all([unknown, stopped, email, email].map(
    (address) => newsletterRequest(requestNewsletterUnsubscribe, { email: address })
  ));
  assert.equal(replies[0].statusCode, 202);
  assert.equal(replies[0].body.data, null);
  assert.match(replies[0].body.message, /If this address/);
  for (const reply of replies.slice(1)) assert.deepEqual(reply, replies[0]);
  assert.equal(emails.length, 1);
  assert.deepEqual(emails[0].to, [{ email }]);
  assert.equal(await Newsletter.exists({ email: unknown }), null);
  assert.equal((await Newsletter.findOne({ email })).status, "subscribed");
});

test("Expired unsubscribe links cannot be used and a failed resend preserves the last valid link", async (t) => {
  t.mock.method(console, "warn", () => {});
  const emails = mockBrevo(t, (attempt) => attempt === 3
    ? new Response(null, { status: 503 })
    : Response.json({ messageId: "<fixture-delivery@sender.test>" }, { status: 201 }));
  const email = "unsubscribe_retry@evermore.test";
  await Newsletter.create({ email, status: "subscribed", consent: true });
  const accepted = await newsletterRequest(requestNewsletterUnsubscribe, { email });
  await Newsletter.updateOne({ email }, {
    $set: { unsubscribeExpiresAt: new Date(Date.now() - 1000) },
    $unset: { lastUnsubscribeAttemptAt: "" },
  });
  assert.equal((await newsletterRequest(confirmNewsletterUnsubscribe, { token: emails[0].token })).statusCode, 410);
  await newsletterRequest(requestNewsletterUnsubscribe, { email });
  await Newsletter.updateOne({ email }, { $unset: { lastUnsubscribeAttemptAt: "" } });
  const failed = await newsletterRequest(requestNewsletterUnsubscribe, { email });
  assert.deepEqual(failed, accepted);
  assert.equal((await newsletterRequest(confirmNewsletterUnsubscribe, { token: emails[2].token })).statusCode, 410);
  assert.equal((await Newsletter.findOne({ email })).status, "subscribed");
  assert.equal((await newsletterRequest(confirmNewsletterUnsubscribe, { token: emails[1].token })).statusCode, 200);
});

test("Brevo failures stay pending and a failed resend preserves the last delivered link", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const emails = mockBrevo(t, (attempt) => {
    if (attempt === 1) return Response.json({ message: "rate limited" }, { status: 429 });
    if (attempt === 2) return Response.json({}, { status: 201 });
    if (attempt === 4) throw new Error("Simulated provider network failure");
    return Response.json({ messageId: "<fixture-accepted-email@sender.test>" }, { status: 201 });
  });
  const email = "retry_flow@evermore.test";
  for (const attempt of [0, 1]) {
    const failed = await newsletterRequest(submitNewsletter, { email, consent: true });
    assert.equal(failed.statusCode, 503);
    assert.match(failed.body.message, /try again/i);
    assert.doesNotMatch(failed.body.message, /check your inbox/i);
    const saved = await Newsletter.findOne({ email }).select("+confirmationTokenHash");
    assert.equal(saved.status, "pending");
    assert.equal(saved.confirmationTokenHash, undefined);
    assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).statusCode, 429);
    assert.equal(emails.length, attempt + 1);
    await allowNewsletterRetry(email);
  }
  const accepted = await newsletterRequest(submitNewsletter, { email, consent: true });
  assert.equal(accepted.body.message, "Check your inbox to confirm your subscription");
  await allowNewsletterRetry(email);
  assert.equal((await newsletterRequest(submitNewsletter, { email, consent: true })).statusCode, 503);
  assert.deepEqual(warnings.mock.calls.map(({ arguments: args }) => args), [
    ["[newsletter] confirmation email failed", { reason: "provider_rejected", status: 429 }],
    ["[newsletter] confirmation email failed", { reason: "invalid_provider_response" }],
    ["[newsletter] confirmation email failed", { reason: "provider_unreachable" }],
  ]);
  assert.equal((await newsletterRequest(confirmNewsletter, { token: emails[3].token })).statusCode, 410);
  assert.equal((await newsletterRequest(confirmNewsletter, { token: emails[2].token })).statusCode, 200);
});

test("Brevo access rejections log only fixed diagnostic labels", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const cases = [
    [401, "Unrecognized IP address 192.0.2.42", "ip_not_authorized"],
    [401, "Invalid API key fixture-secret", "invalid_api_key"],
    [403, 'Access denied for resource "transactionalEmail". The API key does not include the required permission.', "key_permission_denied"],
    [403, "Your sending platform is currently disabled.", "sending_platform_unavailable"],
    [403, "The sender private@sender.test is not valid.", "sender_not_allowed"],
    [403, "Unrecognized response mentioning private@sender.test and fixture-secret", "unclassified"],
  ];
  const emails = mockBrevo(t, (attempt) => {
    const [status, message] = cases[attempt - 1];
    return Response.json({ message }, { status });
  });
  for (const [index, [status, , providerReason]] of cases.entries()) {
    const email = `brevo_access_${index}@evermore.test`;
    const failed = await newsletterRequest(submitNewsletter, { email, consent: true });
    assert.equal(failed.statusCode, 503);
    assert.match(failed.body.message, /try again/i);
    assert.doesNotMatch(JSON.stringify(failed.body), new RegExp(providerReason));
    assert.deepEqual(warnings.mock.calls[index].arguments, [
      "[newsletter] confirmation email failed",
      { reason: "provider_rejected", status, providerReason },
    ]);
    const saved = await Newsletter.findOne({ email }).select("+confirmationTokenHash");
    assert.equal(saved.status, "pending");
    assert.equal(saved.confirmationTokenHash, undefined);
  }
  assert.equal(emails.length, cases.length);
});

test("Part C.1 — Product pagination with more records than one page", async () => {
  // Clear any products and insert 15 products
  await Product.deleteMany({});

  const productDocs = [];
  for (let i = 1; i <= 15; i++) {
    productDocs.push({
      name: `Pagination Test Jacket ${i}`,
      category: "Outerwear",
      type: "jacket",
      price: 100 + i,
      sizes: ["M"],
      stock: { M: 5 },
      isActive: true,
    });
  }
  await Product.insertMany(productDocs);

  // Fetch Page 1 (limit 10)
  const reqP1 = { query: { page: "1", limit: "10" } };
  const resP1 = createMockRes();
  await getProducts(reqP1, resP1);

  assert.equal(resP1.statusCode, 200);
  assert.equal(resP1.body.data.length, 10, "Page 1 must contain exactly 10 products");
  assert.equal(resP1.body.pagination.total, 15, "Total products must be 15");
  assert.equal(resP1.body.pagination.page, 1);
  assert.equal(resP1.body.pagination.pages, 2, "15 items with limit 10 must span 2 pages");

  // Fetch Page 2 (limit 10)
  const reqP2 = { query: { page: "2", limit: "10" } };
  const resP2 = createMockRes();
  await getProducts(reqP2, resP2);

  assert.equal(resP2.statusCode, 200);
  assert.equal(resP2.body.data.length, 5, "Page 2 must contain remaining 5 products");
  assert.equal(resP2.body.pagination.page, 2);
});

test("Part C.2 — Order pagination with more records than one page", async () => {
  await Order.deleteMany({});

  const orderDocs = [];
  for (let i = 1; i <= 15; i++) {
    orderDocs.push({
      orderNumber: `ORD-PAG-${1000 + i}`,
      customer: { name: `Customer ${i}`, email: `c${i}@test.com`, phone: "+94770000000" },
      shippingAddress: { address: `${i} High St`, city: "Colombo", postalCode: "00100" },
      items: [{ product: new mongoose.Types.ObjectId(), name: "Garment", size: "M", price: 50, qty: 1 }],
      subtotal: 50,
      shipping: 6,
      total: 56,
      paymentMethod: "cod",
      paymentStatus: "pending",
      status: "pending",
    });
  }
  await Order.insertMany(orderDocs);

  // Fetch Page 1 (limit 10)
  const reqO1 = { query: { page: "1", limit: "10" } };
  const resO1 = createMockRes();
  await getAllOrders(reqO1, resO1);

  assert.equal(resO1.statusCode, 200);
  assert.equal(resO1.body.data.orders.length, 10, "Page 1 must contain exactly 10 orders");
  assert.equal(resO1.body.data.pagination.total, 15, "Total orders must be 15");
  assert.equal(resO1.body.data.pagination.pages, 2);

  // Fetch Page 2 (limit 10)
  const reqO2 = { query: { page: "2", limit: "10" } };
  const resO2 = createMockRes();
  await getAllOrders(reqO2, resO2);

  assert.equal(resO2.statusCode, 200);
  assert.equal(resO2.body.data.orders.length, 5, "Page 2 must contain remaining 5 orders");
  assert.equal(resO2.body.data.pagination.page, 2);
});

test("Cleanup Inquiries and Pagination Test Replica Set", async () => {
  await mongoose.disconnect();
  if (mongod) {
    await mongod.stop();
  }
});
