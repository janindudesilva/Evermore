import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp as createAssistantApp } from '../../../Evermore-AI-Assistant/evermore-assistant/src/server.js';
import chatRoutes from '../routes/chatRoutes.js';
import { createMongoChatSessionStore } from '../services/chatSessionStore.js';
import { getProductById, getProducts } from '../controllers/productController.js';
import Product from '../models/Product.js';

const catalogue = [
  ['everyday-tee', 'Everyday Tee', 'tee', 'black', 32],
  ['bias-slip', 'Bias Slip Dress', 'dress', 'navy', 118],
  ['column-dress', 'Column Dress', 'dress', 'black', 130],
].map(([id, name, category, color, price]) => ({ id, name, category, color, price,
  sizes: ['M', 'L'], stock: { M: 4, L: 2 } }));

let mongo;
before(async () => { mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } }); });
after(async () => { await mongo?.stop(); });

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, dbName, items = catalogue) {
  const store = createMongoChatSessionStore({ uri: mongo.getUri(), dbName });
  t.after(() => store.close());
  const key = 'v2-followup-fixture-key';
  const mock = t.mock.fn(async ({ contents }) => ({ text: JSON.stringify(contents[0].parts[0].text === 'tee'
    ? { action: 'search', filters: { category: 'tee' } } : { action: 'clarify' }) }));
  const assistant = `${await listen(t, createAssistantApp({ sessionMode: 'backend', internalApiKey: key, catalogue: items,
    generateContent: mock, logger: {} }))}/chat`;
  for (const [name, value] of [['ASSISTANT_CHAT_URL', assistant], ['EVERMORE_INTERNAL_API_KEY', key]]) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const app = express();
  app.locals.chatSessionStore = store;
  app.use(express.json());
  app.use('/api/chat', chatRoutes);
  const url = `${await listen(t, app)}/api/chat`;
  const nativeFetch = globalThis.fetch;
  let trace;
  let adjust;
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    const response = await nativeFetch(target, options);
    if (target !== assistant) return response;
    const input = JSON.parse(options.body);
    assert.equal(input.sessionManaged, true);
    const upstream = await response.clone().json();
    trace = { inputSlots: input.sessionState?.v2Memory?.slots, upstream };
    if (adjust) { adjust(upstream); return Response.json(upstream); }
    return response;
  });
  return { mock, post: async (message, sessionId, mutate) => {
    trace = undefined;
    adjust = mutate;
    const res = await nativeFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, sessionId }) });
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.ok(trace);
    t.diagnostic(JSON.stringify({ message, inputSlots: trace.inputSlots, patch: trace.upstream.conversation?.memoryPatch?.slots,
      tools: trace.upstream.toolCalls, upstreamVerified: trace.upstream.verified,
      express: { route: data.route, state: data.presentation?.state, verified: data.verified, reply: data.reply } }));
    return { data, ...trace };
  } };
}

test('managed browse then Medium checks the selected tee with the saved browse constraints', async (t) => {
  const { post, mock } = await fixture(t, 'v2_followup_medium');
  const first = await post('Show me black T-shirts for $50 or less');
  assert.equal(first.data.verified, true);
  const second = await post('Medium', first.data.sessionId);
  assert.deepEqual(second.inputSlots, { topic: 'shopping', selectedProductId: 'everyday-tee', shownProductIds: ['everyday-tee'],
    filters: { category: 'tee', color: 'black', maxPrice: 50, maxPriceExclusive: false } });
  assert.deepEqual(second.upstream.toolCalls, [{ name: 'check_variant_stock', args: { productId: 'everyday-tee', size: 'M' }, status: 'IN_STOCK' }]);
  assert.equal(second.data.verified, true);
  assert.match(second.data.reply, /Everyday Tee.*size M.*4 left/);
  assert.equal(second.upstream.conversation.memoryPatch.slots.filters.size, 'M');
  assert.equal(mock.mock.callCount(), 0);
});

test('default local chat verifies API-format stock and subtotal follow-ups with backend-owned context', async (t) => {
  await mongoose.connect(mongo.getUri('local_widget_catalogue'));
  t.after(() => mongoose.disconnect());
  const product = await Product.create({ name: 'Everyday Tee', category: 'Essentials', type: 'tee', color: '#14140f',
    price: 32, sizes: ['S', 'M', 'L'], stock: { S: 3, M: 4, L: 2 } });
  const id = String(product._id);
  const setEnv = (name, value) => {
    const previous = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  };
  const key = 'v2-default-local-fixture-key';
  setEnv('CHAT_SESSION_MONGO_URI', undefined);
  setEnv('EVERMORE_INTERNAL_API_KEY', key);
  const store = express();
  store.use(express.json());
  store.get('/api/products', getProducts);
  store.get('/api/products/:id', getProductById);
  store.use('/api/chat', chatRoutes);
  const backendUrl = await listen(t, store);
  const assistantLogs = [];
  const assistant = `${await listen(t, createAssistantApp({ catalogueSource: 'api', backendUrl, sessionMode: 'memory',
    internalApiKey: key, generateContent: () => assert.fail('These turns must remain local'),
    logger: { info: (line) => assistantLogs.push(JSON.parse(line)) } }))}/chat`;
  setEnv('ASSISTANT_CHAT_URL', assistant);
  const backendLogs = [];
  t.mock.method(console, 'info', (line) => { if (line.startsWith('{')) backendLogs.push(JSON.parse(line)); });
  const nativeFetch = globalThis.fetch;
  let trace;
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    const response = await nativeFetch(target, options);
    if (target === assistant) trace = { requestId: options.headers['x-evermore-request-id'],
      input: JSON.parse(options.body), output: await response.clone().json() };
    return response;
  });
  const post = async (message, sessionId) => {
    trace = undefined;
    const response = await nativeFetch(`${backendUrl}/api/chat`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, sessionId }) });
    assert.equal(response.status, 200);
    const { data } = await response.json();
    assert.ok(trace);
    const backend = backendLogs.find(({ requestId }) => requestId === trace.requestId);
    const service = assistantLogs.find(({ requestId, event }) => requestId === trace.requestId && event === 'assistant.turn_completed');
    assert.ok(backend?.assistantForwarded);
    assert.ok(service);
    t.diagnostic(JSON.stringify({
      assistant: { event: service.event, requestId: service.requestId, route: service.finalRoute,
        modelCalls: service.llmCalls, grounding: service.groundingResult },
      backend: { event: backend.event, requestId: backend.requestId, verified: backend.catalogueVerified,
        state: backend.catalogueProofState, rejection: backend.catalogueProofRejection },
      managed: trace.input.sessionManaged === true, slots: trace.input.sessionState?.v2Memory?.slots,
      tools: trace.output.toolCalls, proofEligible: trace.output.verification?.eligible,
    }));
    return { data, ...trace };
  };
  const first = await post('Show me black T-shirts for $50 or less');
  assert.equal(first.data.verified, true);
  const size = await post('Medium', first.data.sessionId);
  const subtotal = await post('How much for two?', first.data.sessionId);
  for (const { input, data } of [size, subtotal]) {
    assert.equal(input.sessionManaged, true);
    assert.equal(input.sessionState.v2Memory.slots.selectedProductId, id);
    assert.equal(input.sessionState.v2Memory.slots.filters.maxPrice, 50);
    assert.equal(data.verified, true);
  }
  assert.deepEqual(size.output.toolCalls, [{ name: 'check_variant_stock', args: { productId: id, size: 'M' }, status: 'IN_STOCK' }]);
  assert.match(size.data.reply, /size M.*4 left/);
  assert.deepEqual(subtotal.output.toolCalls, [{ name: 'calculate_subtotal', args: { productId: id, quantity: 2 }, status: 'CALCULATED' }]);
  assert.match(subtotal.data.reply, /\$64\.00/);
});

test('managed tee then price for two verifies exactly $64 and rejects forged quote bindings', async (t) => {
  const { post, mock } = await fixture(t, 'v2_followup_subtotal');
  const first = await post('tee');
  assert.equal(first.data.verified, true);
  const second = await post('How much for two?', first.data.sessionId);
  assert.equal(second.inputSlots.selectedProductId, 'everyday-tee');
  assert.deepEqual(second.upstream.toolCalls, [{ name: 'calculate_subtotal', args: { productId: 'everyday-tee', quantity: 2 }, status: 'CALCULATED' }]);
  assert.equal(second.data.verified, true);
  assert.match(second.data.reply, /2.*Everyday Tee.*\$64\.00.*before shipping/i);
  for (const change of [
    (result) => { result.verification.binding.subtotalMinor += 100; },
    (result) => {
      result.verification.binding.quantity = result.verification.quote.quantity = result.toolCalls[0].args.quantity = 3;
      result.verification.binding.subtotalMinor = 9600;
    },
    (result) => {
      const id = 'bias-slip';
      result.verification.binding.productId = result.verification.quote.productId = result.toolCalls[0].args.productId = id;
      result.verification.scope.hard.includeProductIds = [id];
      result.evidenceRecords[0].referenceId = id;
      Object.assign(result.verification.facts[0], { ...catalogue[1], priceMinor: 11800, url: `/product/${id}` });
      Object.assign(result.products[0], { ...catalogue[1], url: `/product/${id}` });
      result.verification.binding.subtotalMinor = 23600;
    },
  ]) {
    const forged = await post('How much for two?', first.data.sessionId, change);
    assert.equal(forged.data.verified, false);
    assert.deepEqual(forged.data.products, []);
  }
  const stock = await post('Medium', first.data.sessionId);
  assert.deepEqual(stock.inputSlots, second.inputSlots);
  assert.equal(stock.data.verified, true);
  assert.equal(mock.mock.callCount(), 0);
});

test('managed size and subtotal follow-ups do not guess when two tees are shown', async (t) => {
  const items = [...catalogue, { ...catalogue[0], id: 'studio-tee', name: 'Studio Tee', price: 45 }];
  const { post, mock } = await fixture(t, 'v2_followup_ambiguous', items);
  const first = await post('Show me black T-shirts for $50 or less');
  assert.equal(first.data.verified, true);
  for (const message of ['Medium', 'How much for two?']) {
    const result = await post(message, first.data.sessionId);
    assert.deepEqual(result.inputSlots.shownProductIds, ['everyday-tee', 'studio-tee']);
    assert.equal(result.inputSlots.selectedProductId, null);
    assert.equal(result.data.route, 'CLARIFY');
    assert.equal(result.data.verified, false);
    assert.deepEqual(result.upstream.toolCalls, []);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test('managed explicit dress switch replaces the tee selection and its old price and colour', async (t) => {
  const { post, mock } = await fixture(t, 'v2_followup_switch');
  const first = await post('Show me black T-shirts for $50 or less');
  assert.equal(first.data.verified, true);
  const second = await post('Actually, show me dresses under $130 instead', first.data.sessionId);
  assert.equal(second.inputSlots.selectedProductId, 'everyday-tee');
  assert.deepEqual(second.upstream.toolCalls, [{ name: 'search_products', args: { category: 'dress', maxPrice: 130,
    maxPriceExclusive: true, limit: 6 }, status: 'FOUND' }]);
  assert.equal(second.data.verified, true);
  assert.deepEqual(second.data.products.map(({ id, price }) => [id, price]), [['bias-slip', 118]]);
  const third = await post('Medium', second.data.sessionId);
  assert.equal(third.inputSlots.selectedProductId, 'bias-slip');
  assert.deepEqual(third.inputSlots.filters, { category: 'dress', maxPrice: 130, maxPriceExclusive: true });
  assert.equal(third.data.verified, true);
  assert.match(third.data.reply, /Bias Slip Dress.*size M/);
  assert.equal(mock.mock.callCount(), 0);
});
