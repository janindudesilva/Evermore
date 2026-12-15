import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import chatRoutes from '../routes/chatRoutes.js';
import { runAssistantTurn } from '../../../Evermore-AI-Assistant/evermore-assistant/eval/legacyAssistant.js';
import { createConversationSession } from '../../../Evermore-AI-Assistant/evermore-assistant/src/sessions.js';
import { verifyChatShopping } from '../services/verifyChatShopping.js';
import { semanticGeneralizationCases } from '../../../Evermore-AI-Assistant/evermore-assistant/eval/semanticGeneralizationCases.js';

const catalogue = [32, 78, 89, 96, 118, 128].map((price, index) => ({
  id: 'audit-' + index, name: 'Studio ' + String.fromCharCode(65 + index), category: 'shirt',
  color: 'navy', price, sizes: ['M'], stock: { M: 3 }, url: '/product/audit-' + index,
}));

test('Express independently rejects price, stock and constraint changes to a verified assistant result', async (t) => {
  const nativeFetch = globalThis.fetch;
  const previous = process.env.ASSISTANT_CHAT_URL;
  process.env.ASSISTANT_CHAT_URL = 'http://constraint.test/chat';
  t.after(() => {
    if (previous === undefined) delete process.env.ASSISTANT_CHAT_URL;
    else process.env.ASSISTANT_CHAT_URL = previous;
  });
  let tamper = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'http://constraint.test/chat') {
      assert.equal(new URL(url).hostname, '127.0.0.1');
      return nativeFetch(url, options);
    }
    const { message } = JSON.parse(options.body);
    assert.match(options.headers['x-evermore-request-id'], /^[a-f0-9-]{36}$/);
    const result = await runAssistantTurn({
      session: createConversationSession({ id: 'proxy-test' }), message,
      catalogue: message.includes('dresses') ? catalogue.map((item, index) => index === 4 ? { ...item, category: 'dress' } : item) : catalogue,
      generateContent: async () => assert.fail('Deterministic request should never call a provider'),
    });
    tamper?.(result);
    return Response.json(result);
  });
  const app = express();
  app.use(express.json());
  app.use('/api/chat', chatRoutes);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const ask = async (message = 'nothing over 50 dollars tho') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const correct = await ask();
  assert.equal(correct.verified, true);
  assert.deepEqual(correct.products.map(({ price }) => price), [32]);
  for (const mutation of [
    (r) => { r.products[0].price = 78; },
    (r) => { r.products[0].stock = { ...r.products[0].stock, M: 30 }; },
    (r) => { r.products[0].price = 78; if (r.verification) r.verification.facts[0].price = 78; },
    (r) => { r.reply = 'The item has 99 left.'; },
    (r) => { delete r.verification; },
  ]) {
    tamper = mutation;
    const rejected = await ask();
    assert.equal(rejected.verified, false);
    assert.deepEqual(rejected.products, []);
  }
  tamper = null;
  const mixed = 'Show me shirts under $50 and can you show me dresses over $100?';
  const scoped = await ask(mixed);
  assert.equal(scoped.verified, true);
  assert.deepEqual(scoped.products.map(({ price }) => price), [32, 118]);
  assert.equal(scoped.shoppingSections, undefined);
  tamper = (result) => { result.shoppingSections[1].reply += ' There are 97 left.'; };
  const rejected = await ask(mixed);
  assert.equal(rejected.verified, false);
  assert.deepEqual(rejected.products, []);
  assert.match(rejected.reply, /Studio A/);
  assert.doesNotMatch(rejected.reply, /97 left/);
});

test('the backend certifies independently scored paraphrases and rejects consistent but incomplete upstream proofs', async () => {
  for (const { id, catalogue, message, expectedIds } of semanticGeneralizationCases()) {
    const ask = (input, items = catalogue) => runAssistantTurn({
      session: createConversationSession({ id }), message: input, catalogue: items,
      generateContent: async () => assert.fail('The benchmark must not supply an interpretation'),
    });
    const verify = (result) => verifyChatShopping(result, message, new Set(result.evidenceRecords.map(({ referenceId }) => referenceId)));
    const valid = await ask(message);
    assert.deepEqual(valid.products.map(({ id: productId }) => productId).sort(), [...expectedIds].sort(), id);
    assert.equal(verify(valid).eligible, true, id);

    const omitted = await ask('Show all products under $70');
    assert.equal(omitted.verification.eligible, true, id);
    assert.equal(verify(omitted).reason, 'UNCONFIRMED_EXCLUSION_SCOPE', id);

    const accidentallyMatching = await ask('Show all products under $70', catalogue.filter(({ id: productId }) => expectedIds.includes(productId)));
    assert.equal(accidentallyMatching.verification.eligible, true, id);
    assert.equal(verify(accidentallyMatching).reason, 'UNCONFIRMED_EXCLUSION_SCOPE', id);

    const completeEmpty = await ask(message, catalogue.filter(({ id: productId }) => !expectedIds.includes(productId)));
    assert.equal(completeEmpty.verification.eligible, true, id);
    assert.equal(verify(completeEmpty).eligible, true, id);
    delete completeEmpty.toolCalls.at(-1).args.excludeTerms;
    delete completeEmpty.toolCalls.at(-1).args.excludeColors;
    assert.equal(verify(completeEmpty).reason, 'UNCONFIRMED_ABSENCE', id);
  }
});
