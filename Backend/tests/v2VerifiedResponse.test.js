import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import chatRoutes from '../routes/chatRoutes.js';
import { createConversationSession } from '../../../Evermore-AI-Assistant/evermore-assistant/src/sessions.js';
import { createSampleCatalogue } from '../../../Evermore-AI-Assistant/evermore-assistant/src/tools.js';
import { runAssistantV2Turn } from '../../../Evermore-AI-Assistant/evermore-assistant/src/turn/v2.js';

const catalogue = [{ id: 'ridge-coat', name: 'Ridge Coat', color: 'navy', category: 'jacket', price: 57.25,
  sizes: ['M', 'XL'], stock: { M: 4, XL: 4 }, description: 'Packable shell' }];
let nextFixtureClient = 1;

async function withProxy(t, run) {
  const upstream = 'http://v2-fixture.test/chat';
  const old = process.env.ASSISTANT_CHAT_URL;
  process.env.ASSISTANT_CHAT_URL = upstream;
  t.after(() => { if (old === undefined) delete process.env.ASSISTANT_CHAT_URL; else process.env.ASSISTANT_CHAT_URL = old; });
  const nativeFetch = globalThis.fetch;
  let adjust = () => {};
  let adapter = createSampleCatalogue(catalogue);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url !== upstream) return nativeFetch(url, init);
    const { message } = JSON.parse(init.body);
    const result = await runAssistantV2Turn({ message, session: createConversationSession({ id: 'proof-fixture' }),
      requestId: init.headers['x-evermore-request-id'], catalogueAdapter: adapter, generateContent: async () => ({
        text: JSON.stringify(/\bRidge Coat\b/.test(message) ? { action: 'stock', reference: { kind: 'name', name: 'Ridge Coat' } }
          : /suitcase/.test(message) ? { action: 'search', relatedTerms: ['packable'] }
          : /snow/.test(message) ? { action: 'search', relatedTerms: ['insulated'] } : { action: 'search' }),
      }) });
    adjust(result, init.headers['x-evermore-request-id']);
    return Response.json(result);
  });
  const app = express();
  app.set('trust proxy', 'loopback');
  const fixtureClient = `127.0.0.${++nextFixtureClient}`;
  app.use(express.json());
  app.use('/api/chat', chatRoutes);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const ask = async (message, mutate = () => {}) => {
    adjust = mutate;
    const response = await nativeFetch(`http://127.0.0.1:${server.address().port}/api/chat`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': fixtureClient }, body: JSON.stringify({ message }) });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  await run(ask, (source) => { adapter = source; });
}

test('Express rejects mismatched V2 request, product, variant, amount, currency, evidence and links', async (t) => {
  await withProxy(t, async (ask) => {
    const message = 'Do you have the Ridge Coat in M?';
    const verified = await ask(message);
    assert.equal(verified.verified, true);
    assert.equal(verified.verification.version, 1);
    assert.equal(verified.presentation.state, 'MATCHES');
    assert.match(verified.reply, /Ridge Coat.*size M.*4 left.*\$57\.25/);
    assert.equal(verified.products[0].url, '/product/ridge-coat');
    assert.equal(verified.verification.binding, undefined);
    const unavailable = await ask('Do you have the Ridge Coat in S?');
    assert.equal(unavailable.presentation.state, 'VARIANT_UNAVAILABLE');
    assert.equal(unavailable.verified, true);
    assert.deepEqual(unavailable.products, []);
    const rewritten = await ask(message, (result) => { result.reply = 'Wrong size XL, $999, with 82 left.'; });
    assert.equal(rewritten.reply, verified.reply);
    for (const mutate of [
      (r) => { r.verification.binding.requestId = 'd18b1ad4-6d6c-4376-8523-7d3fb7c344a0'; },
      (r) => { r.verification.binding.size = 'XL'; r.toolCalls[0].args.size = 'XL'; },
      (r) => { r.verification.binding.quantity = 5; },
      (r) => { r.verification.facts[0].priceMinor = 5726; },
      (r) => { r.verification.scope.currency = 'EUR'; },
      (r) => { r.products[0].id = 'other-coat'; },
      (r) => { r.products[0].url = '/product/other-coat'; r.verification.facts[0].url = '/product/other-coat'; },
      (r) => { r.evidenceRecords[0].timestamp = new Date(Date.now() - 120_000).toISOString(); },
      (r) => { r.evidenceRecords[0].turnId = 'd18b1ad4-6d6c-4376-8523-7d3fb7c344a0'; },
      (r) => { r.verification.version = 3; },
    ]) {
      const rejected = await ask(message, mutate);
      assert.equal(rejected.verified, false);
      assert.equal(rejected.presentation.state, 'UNCONFIRMED');
      assert.deepEqual(rejected.products, []);
    }
  });
});

test('the proxy checks semantic evidence and keeps a relevance miss separate from catalogue absence', async (t) => {
  await withProxy(t, async (ask) => {
    const message = 'Can I find a jacket to tuck into my suitcase for under $70?';
    const good = await ask(message);
    assert.equal(good.verified, true);
    assert.match(good.reply, /related catalogue listings.*Ridge Coat/);
    assert.equal(good.products[0].relatedEvidence, undefined);
    const bad = await ask(message, (result) => { result.verification.facts[0].relatedEvidence = ['generic shell']; });
    assert.equal(bad.verified, false);
    assert.deepEqual(bad.products, []);
    const negated = await ask(message, (result) => { result.verification.facts[0].relatedEvidence = ['not packable']; });
    assert.equal(negated.verified, false);
    const missed = await ask('Is there something for a walk in the snow?');
    assert.equal(missed.presentation.state, 'NO_RELEVANT_MATCHES');
    assert.equal(missed.verified, false);
    assert.match(missed.reply, /confirm a related listing/);
  });
});

test('Express verifies a deterministic dress search with an exclusive USD cap', async (t) => {
  await withProxy(t, async (ask, setAdapter) => {
    setAdapter(createSampleCatalogue([
      { ...catalogue[0], id: 'bias-slip', name: 'Bias Slip Dress', category: 'dress', price: 118 },
      { ...catalogue[0], id: 'mistral-dress', name: 'Mistral Dress', category: 'dress', price: 130 },
      { ...catalogue[0], id: 'reed-skirt', name: 'Reed Skirt', category: 'skirt', price: 95 },
    ]));
    let usdEvidence;
    const reply = await ask('Show me dresses under $130.', (result) => {
      usdEvidence = structuredClone(result);
      assert.equal(result.usage.modelCalls, 0);
      assert.deepEqual(result.toolCalls, [{ name: 'search_products', args: { category: 'dress', maxPrice: 130,
        maxPriceExclusive: true, limit: 6 }, status: 'FOUND' }]);
    });
    assert.equal(reply.verified, true);
    assert.equal(reply.presentation.state, 'MATCHES');
    assert.deepEqual(reply.products.map(({ id, price }) => [id, price]), [['bias-slip', 118]]);
    assert.match(reply.reply, /Bias Slip Dress.*\$118/);

    const rupees = await ask('Show me dresses for Rs. 130', (result) => {
      assert.equal(result.usage.modelCalls, 0);
      assert.deepEqual(result.toolCalls, []);
    });
    assert.equal(rupees.presentation.state, 'CLARIFICATION');
    assert.equal(rupees.verified, false);
    assert.deepEqual(rupees.products, []);
    assert.match(rupees.reply, /budget.*US dollars/i);

    const forged = await ask('Show me dresses for Rs. 130', (result, requestId) => {
      Object.assign(result, usdEvidence);
      result.verification.binding.requestId = requestId;
    });
    assert.equal(forged.verified, false);
    assert.deepEqual(forged.products, []);
  });
});

test('Express requires the original garment exclusion in the V2 proof', async (t) => {
  await withProxy(t, async (ask, setAdapter) => {
    setAdapter(createSampleCatalogue([
      { ...catalogue[0], description: 'Packable shell to wear over shirts' },
      { ...catalogue[0], id: 'ash-collar', name: 'Ash Collar', category: 'shirt' },
    ]));
    for (const wording of ['Show me everything apart from shirts', 'Exclude shirts', 'Everything but shirts']) {
      const result = await ask(wording, (upstream) => {
        assert.equal(upstream.usage.modelCalls, 0);
        assert.deepEqual(upstream.toolCalls[0].args, { excludeTerms: ['shirts'], limit: 6 });
      });
      assert.equal(result.verified, true);
      assert.deepEqual(result.products.map(({ id }) => id), ['ridge-coat']);
      const dropped = await ask(wording, (upstream) => { delete upstream.verification.scope.hard.excludeTerms; });
      assert.equal(dropped.verified, false);
      assert.deepEqual(dropped.products, []);
    }
  });
});

test('Express distinguishes complete misses, partial data, and a verified policy beside an unconfirmed lookup', async (t) => {
  await withProxy(t, async (ask, setAdapter) => {
    const missing = await ask('Show jackets under $40');
    assert.equal(missing.presentation.state, 'EMPTY');
    assert.equal(missing.verified, true);
    assert.deepEqual(missing.products, []);
    const falseAbsence = await ask('Show jackets under $40', (r) => { r.verification.binding.applied.maxPrice = 20; });
    assert.equal(falseAbsence.presentation.state, 'UNCONFIRMED');
    assert.equal(falseAbsence.verified, false);
    const mixed = await ask('Show coats and what is your return policy?');
    assert.equal(mixed.verified, true);
    assert.equal(mixed.presentation.policyVerified, true);
    assert.match(mixed.reply, /30-day[\s\S]*Ridge Coat/);
    setAdapter({ async searchProducts() { return { status: 'BACKEND_UNAVAILABLE', lookupIssue: 'incomplete_catalogue' }; } });
    const partial = await ask('Show coats and what is your return policy?');
    assert.equal(partial.presentation.state, 'PARTIAL');
    assert.equal(partial.presentation.retryable, true);
    assert.equal(partial.presentation.policyVerified, true);
    assert.match(partial.reply, /30-day[\s\S]*couldn’t check the full catalogue/i);
    assert.equal(partial.verified, false);
    assert.deepEqual(partial.products, []);
    const forgedPolicy = await ask('Show coats and what is your return policy?', (r) => { r.v2Sections.requestId = 'd18b1ad4-6d6c-4376-8523-7d3fb7c344a0'; });
    assert.equal(forgedPolicy.presentation.policyVerified, undefined);
    assert.doesNotMatch(forgedPolicy.reply, /30-day/);
    setAdapter({ async searchProducts() { return { status: 'BACKEND_UNAVAILABLE', lookupIssue: 'timeout' }; } });
    const timeout = await ask('Show coats');
    assert.equal(timeout.presentation.state, 'INVENTORY_UNAVAILABLE');
    assert.equal(timeout.presentation.retryable, true);
    assert.equal(timeout.verified, false);
  });
});
