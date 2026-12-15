import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

// Run from the storefront root with Node 24. CHROME_BIN can override the Chrome executable.
const chrome = process.env.CHROME_BIN || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'google-chrome');
const tempRoot = resolve('node_modules');
const profile = await mkdtemp(join(tempRoot, 'chat-widget-chrome-'));
const requests = [];
const details = [];
const detailPlan = [];
const apiWrites = [];
const healthRequests = [];
const healthPlan = [];
const screenshots = process.env.CHAT_WIDGET_SCREENSHOTS;
const items = [
  { id: 'oxford-shirt', name: 'Oxford Shirt', price: 78, sizes: ['M', 'XL'], stock: { M: 2, XL: 0 },
    color: 'CREAM', image: 'assets/field-jacket-frames/frame_001.jpg', url: '/product/wrong-slug' },
  { id: 'field-jacket', name: 'Field Jacket', price: 120, sizes: ['M'], stock: { M: 0 },
    image: '/assets/image-not-found.jpg' },
];

process.env.VITE_API_URL = '';
let vite;
let browser;
let socket;

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

function fixture(message, attempt) {
  const product = { route: 'PRODUCT', verified: true, action: 'FOUND', verification: {
    version: 1, eligible: true, catalogueFactsVerified: true, hardConstraints: 'PASS',
    operationComplete: true, evidenceAvailable: true,
  } };
  const v2 = (state, extras = {}) => ({ ...product, presentation: { version: 2, state, ...extras } });
  switch (message) {
    case 'Show the verified V2 shirt':
      return { ...v2('MATCHES'), reply: 'Verified catalogue match.', products: [{ ...items[0], url: '/product/oxford-shirt' }] };
    case 'Show a card with the wrong V2 link':
      return { ...v2('MATCHES'), reply: 'This card has the wrong link.', products: [items[0]] };
    case 'Show an unknown V2 presentation':
      return { ...v2('MATCHES'), presentation: { version: 3, state: 'MATCHES' }, reply: 'This format is unknown.',
        products: [{ ...items[0], url: '/product/oxford-shirt' }] };
    case 'Show the partial V2 reply':
      return { ...v2('PARTIAL', { retryable: true, policyVerified: true }), verified: false, reply: 'You have 30 days to request a return. The catalogue check is incomplete.', products: items };
    case 'Show the empty V2 reply':
      return { ...v2('EMPTY'), action: 'NO_MATCHES', reply: 'No catalogue matches.', products: [] };
    case 'Show me the rejected result':
      return { ...product, verification: { ...product.verification, hardConstraints: 'FAIL', eligible: false },
        reply: 'These results did not satisfy the constraints.', products: [items[0]] };
    case 'What items do you have in stock?':
    case 'Show me T-shirts':
      return { ...product, reply: 'Here are the matching products.', products: [items[0], items[0], { id: '../contact', name: 'Invalid product' }] };
    case 'Can I exchange a size?':
      return { reply: 'Size exchanges use the store exchange policy.', route: 'POLICY', verified: true };
    case 'How long does delivery take?':
      return { reply: 'Here is the store delivery estimate.', route: 'POLICY', verified: true };
    case 'Compare them':
      return { ...product, reply: 'Here is the comparison.', intent: 'comparison', products: items };
    case 'And in XL?':
      return attempt === 1
        ? { ...product, reply: 'Inventory is temporarily unavailable.', action: 'BACKEND_UNAVAILABLE', verified: false, products: items }
        : { ...product, reply: 'The Oxford Shirt is out of stock in XL.', action: 'OUT_OF_STOCK' };
    case 'Good':
      return { reply: 'You’re welcome!', route: 'CONVERSATION', products: items, verified: false };
    case 'What is your return policy?':
      return { reply: 'You have 30 days to request a return.', route: 'POLICY', verified: true };
    case 'What is your name?':
      return { reply: 'I am the Evermore Shopping Assistant.', route: 'CONVERSATION', verified: false };
    case 'Check the product without a recorded quantity':
      return { ...product, reply: 'The quantity has not been recorded.', action: 'STOCK_UNCONFIRMED', verified: false };
    case 'Do you sell this unclear product?':
      return { ...product, reply: 'Which Evermore product would you like me to check?', action: 'CLARIFICATION_NEEDED', verified: false };
    case 'Do you ship to the moon?':
      return { route: 'POLICY', reply: 'I don’t have confirmed shipping information for that destination.', verified: false };
    case 'Track my order':
      return { reply: 'Please sign in to view your orders.', route: 'ACCOUNT_ORDER', intent: 'order_tracking', requiresAuth: true, verified: true };
    case 'Check the Field Jacket':
      return attempt === 1
        ? { reply: 'Assistant fallback response.', route: 'UNCLEAR', intent: 'service_offline', action: 'BACKEND_UNAVAILABLE', verified: false }
        : { ...product, decisionSource: 'evermore_assistant', reply: 'Here is the Field Jacket.', products: [items[1]] };
    default:
      return { ...product, reply: 'The Oxford Shirt is in stock in M.', action: 'IN_STOCK', products: [items[0]] };
  }
}

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

try {
  vite = await createServer({
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'offline-chat-fixture',
      configureServer(server) {
        server.middlewares.use(async (request, response, next) => {
          if (!request.url.startsWith('/api/')) return next();
          if (request.method !== 'GET' && !['/api/chat', '/api/chat/rotate'].includes(request.url)) apiWrites.push(request.url);
          if (request.url === '/api/chat/health') {
            const probe = { closed: false };
            healthRequests.push(probe);
            response.on('close', () => { probe.closed = true; });
            const healthy = await (healthPlan.shift() ?? true);
            if (!response.destroyed) json(response, healthy ? 200 : 503, { status: healthy ? 'ok' : 'unavailable' });
            return;
          }
          if (request.url.startsWith('/api/products/')) {
            const id = request.url.split('/').at(-1);
            details.push(id);
            const item = items.find((product) => product.id === id);
            const overrides = await detailPlan.shift();
            if (!response.destroyed) json(response, item ? 200 : 404, { success: Boolean(item), data: item && { ...item, _id: item.id, images: [`/${item.image.replace(/^\//, '')}`], ...overrides } });
            return;
          }
          if (!['/api/chat', '/api/chat/rotate'].includes(request.url)) return json(response, 200, { success: true, data: [] });
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString());
          requests.push({ path: request.url, ...body });
          const attempt = requests.filter(({ path, message }) => path === request.url && message === body.message).length;
          await delay(350);
          if (request.url.endsWith('/rotate')) {
            return attempt === 1 ? json(response, 503, { success: false }) : json(response, 200, { success: true, data: { sessionId: 'rotated' } });
          }
          if (body.message === 'Try stock again' && attempt === 1) return json(response, 429, { success: false });
          if (body.message === 'Check the Oxford Shirt' && attempt === 1) return json(response, 502, { success: false });
          const data = fixture(body.message, attempt);
          return json(response, 200, { success: true, data: { sessionId: body.sessionId || 'original', ...data } });
        });
      },
    }],
  });
  await vite.listen();
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  browser = spawn(chrome, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--disable-background-networking', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let launchError;
  browser.on('error', (error) => { launchError = error; });
  const port = await waitFor(async () => {
    if (launchError) throw launchError;
    return readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((value) => value.split('\n')[0]).catch(() => null);
  }, 'Chrome debugging port');
  const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
  socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((ready, fail) => { socket.addEventListener('open', ready, { once: true }); socket.addEventListener('error', fail, { once: true }); });

  let nextId = 0;
  const commands = new Map();
  const browserErrors = [];
  socket.addEventListener('message', ({ data }) => {
    const answer = JSON.parse(data);
    if (answer.method === 'Runtime.exceptionThrown') browserErrors.push(answer.params.exceptionDetails.exception?.description);
    commands.get(answer.id)?.(answer);
  });
  const cdp = (method, params = {}) => new Promise((ready, fail) => {
    const id = ++nextId;
    const timeout = setTimeout(() => { commands.delete(id); fail(new Error(`Chrome did not answer ${method}`)); }, 5_000);
    commands.set(id, (answer) => {
      clearTimeout(timeout);
      commands.delete(id);
      if (answer.error) fail(new Error(JSON.stringify(answer.error)));
      else ready(answer.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const response = await cdp('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception.description);
    return response.result.value;
  };
  const wait = (expression) => waitFor(() => evaluate(expression), expression).catch(async (error) => {
    throw new Error(`${error.message}\nPage: ${await evaluate('location.href')}\n${browserErrors.join('\n')}`, { cause: error });
  });
  const click = (label) => wait(`(() => {
    const button = [...document.querySelectorAll('button')].find(el => (el.getAttribute('aria-label') || el.textContent.trim()) === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`);
  const log = `document.querySelector('[role="log"]')`;
  const has = (text) => wait(`${log}?.innerText.includes(${JSON.stringify(text)})`);
  const replyHasBadge = (text, badge) => evaluate(`(() => {
    const reply = [...${log}.querySelectorAll('p')].find(p => p.textContent === ${JSON.stringify(text)});
    return reply.parentElement.nextElementSibling.innerText.includes(${JSON.stringify(badge)});
  })()`);
  const key = async (name, code) => {
    const windowsVirtualKeyCode = { Enter: 13, Escape: 27, Tab: 9 }[name];
    const event = { key: name, code, windowsVirtualKeyCode };
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(name === 'Enter' ? { text: '\r', unmodifiedText: '\r' } : {}) });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const send = async (message) => {
    await evaluate('document.querySelector("dialog input").focus()');
    await cdp('Input.insertText', { text: message });
    await key('Enter', 'Enter');
  };
  const metrics = (width, height, mobile = false) => cdp('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
  const healthStatus = (label) => wait(`document.querySelector('dialog header [role="status"]')?.textContent.trim() === ${JSON.stringify(label)}`);
  const advance = (ms) => evaluate(`window.advanceAvailabilityClock(${ms})`);
  const shot = async (name) => {
    if (!screenshots) return;
    await mkdir(screenshots, { recursive: true });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(screenshots, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const assertFits = async () => {
    await wait(`(() => {
      const dialog = document.querySelector('dialog');
      const bounds = dialog.getBoundingClientRect();
      const log = ${log};
      const header = dialog.querySelector('header');
      const title = header.querySelector('h2').getBoundingClientRect();
      const controls = header.lastElementChild.getBoundingClientRect();
      const input = dialog.querySelector('input').getBoundingClientRect();
      return dialog.open && bounds.width > 0 && bounds.height > 0 &&
        bounds.right <= (visualViewport?.width ?? innerWidth) + (visualViewport?.offsetLeft ?? 0) + 1 &&
        bounds.bottom <= (visualViewport?.height ?? innerHeight) + (visualViewport?.offsetTop ?? 0) + 1 &&
        dialog.scrollWidth <= dialog.clientWidth && log.scrollWidth <= log.clientWidth &&
        title.right <= controls.left && header.scrollWidth <= header.clientWidth &&
        input.width > 0 && input.bottom <= bounds.bottom;
    })()`);
  };

  const availabilityClock = `(() => {
    const nativeTimeout = window.setTimeout.bind(window);
    const nativeClear = window.clearTimeout.bind(window);
    const realNow = Date.now.bind(Date);
    const timers = new Map();
    let offset = 0, id = 0;
    Date.now = () => realNow() + offset;
    window.setTimeout = (fn, ms, ...args) => {
      if (!(ms >= 1900 && ms <= 60000)) return nativeTimeout(fn, ms, ...args);
      timers.set(--id, { run: () => fn(...args), at: Date.now() + ms });
      return id;
    };
    window.clearTimeout = (key) => key < 0 ? timers.delete(key) : nativeClear(key);
    window.advanceAvailabilityClock = (ms) => {
      offset += ms;
      for (const [key, timer] of Array.from(timers)) {
        if (timer.at <= Date.now() && timers.delete(key)) timer.run();
      }
    };
  })()`;
  await metrics(320, 570, true);
  await cdp('Runtime.enable');
  const navigation = await cdp('Page.navigate', { url: `${origin}/contact` });
  assert.equal(navigation.errorText, undefined);
  await wait('!!document.querySelector("button[aria-controls=evermore-chat]:not(footer button)")');
  await evaluate(availabilityClock);
  assert.equal(healthRequests.length, 0);
  assert.equal(await evaluate('Boolean(document.querySelector("button[aria-controls=evermore-chat]:not(footer button) [role=img]"))'), false);
  const firstProbe = Promise.withResolvers();
  healthPlan.push(firstProbe.promise);
  await click('Ask Evermore AI');
  await healthStatus('Connecting...');
  await assertFits();
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate('getComputedStyle(document.querySelector("header [role=status] span")).animationName'), 'none');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await shot('mobile-connecting');
  await waitFor(() => healthRequests.length === 1, 'initial health request');
  await advance(61_000);
  assert.equal(healthRequests.length, 1);
  firstProbe.resolve(true);
  await healthStatus('Online');
  await shot('mobile-online');
  await has('Hi! I can help you find an item, check your size, or answer questions about delivery and returns.');
  assert.deepEqual(await evaluate(`[...${log}.querySelectorAll('[aria-label="Suggested topics"] button')].map(button => button.textContent.trim())`),
    ['Show me T-shirts', 'Can I exchange a size?', 'How long does delivery take?']);
  assert.equal(await evaluate('document.activeElement.tagName'), 'INPUT');
  await key('Tab', 'Tab');
  assert.equal(await evaluate('!!document.activeElement.closest("dialog")'), true);
  await key('Escape', 'Escape');
  await wait('!document.querySelector("dialog").open && document.activeElement.getAttribute("aria-controls") === "evermore-chat"');
  await key('Enter', 'Enter');
  await click('Show me T-shirts');
  await has('Assistant is typing');
  assert.equal(await evaluate(`!!${log}.querySelector('[aria-label="Suggested topics"]')`), false);
  assert.equal(await evaluate('document.activeElement.tagName'), 'INPUT');
  await has('Catalogue Verified');
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href="/product/oxford-shirt"]').length`), 1);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 1);
  await wait(`${log}.querySelector('img')?.naturalWidth > 0`);
  assert.equal(await evaluate(`${log}.innerText.includes('Cream · $78.00')`), true);
  await send('Compare them');
  await has('Compare products');
  await has('In stock in M');
  await has('Out of stock');
  await wait(`!${log}.querySelector('a[href="/product/field-jacket"] img')`);
  assert.equal(await evaluate(`Boolean(${log}.querySelector('a[href="/product/field-jacket"] [aria-label="Product image unavailable"]'))`), true);
  await assertFits();
  assert.equal(await evaluate(`${log}.scrollHeight > ${log}.clientHeight && ${log}.scrollTop > 0`), true);
  await evaluate(`${log}.scrollTop = 0`);
  await wait(`${log}.scrollTop === 0`);
  await metrics(1366, 768);
  await assertFits();
  await wait(`getComputedStyle([...${log}.querySelectorAll('ul')].at(-1)).gridTemplateColumns.split(' ').length === 2`);
  await send('Show me the rejected result');
  await has('These results did not satisfy the constraints.');
  assert.equal(await replyHasBadge('These results did not satisfy the constraints.', 'Catalogue Verified'), false);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 3);
  await send('And in XL?');
  await has('Inventory is temporarily unavailable.');
  await healthStatus('Online');
  assert.equal(await replyHasBadge('Inventory is temporarily unavailable.', 'Catalogue Verified'), false);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 3);
  await click('Retry');
  await has('The Oxford Shirt is out of stock in XL.');
  assert.equal(await replyHasBadge('The Oxford Shirt is out of stock in XL.', 'Out of Stock'), true);
  assert.equal(await evaluate(`[...${log}.querySelectorAll('p')].filter(p => p.textContent === 'And in XL?').length`), 1);
  assert.equal(await evaluate(`${log}.innerText.includes('Inventory is temporarily unavailable.')`), false);
  await send('Good');
  await has('You’re welcome!');
  assert.equal(await replyHasBadge('You’re welcome!', 'Catalogue Verified'), false);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 3);
  await send('What is your name?');
  await has('I am the Evermore AI Assistant.');
  assert.equal(await evaluate(`${log}.innerText.includes('Evermore Shopping Assistant')`), false);
  for (const [question, reply] of [
    ['Check the product without a recorded quantity', 'The quantity has not been recorded.'],
    ['Do you sell this unclear product?', 'Which Evermore product would you like me to check?'],
    ['Do you ship to the moon?', 'I don’t have confirmed shipping information for that destination.'],
  ]) {
    await send(question);
    await has(reply);
    await healthStatus('Online');
    assert.equal(await evaluate(`[...document.querySelectorAll('dialog button')].some(button => button.textContent.trim() === 'Retry')`), false);
  }
  await send('What is your return policy?');
  await has('Store Information');
  await send('Track my order');
  await has('Sign in to your account');
  assert.equal(await replyHasBadge('Please sign in to view your orders.', 'Store Information'), false);
  assert.equal(await evaluate(`[...${log}.querySelectorAll('a')].find(a => a.textContent === 'Sign in to your account').getAttribute('href')`), '/sign-in');
  await send('Try stock again');
  await has('Too many messages');
  await click('Retry');
  await has('In Stock');
  await click('Reset conversation');
  await has('Resetting conversation');
  await has('Your messages are still here.');
  await click('Retry reset');
  await has('Conversation reset.');
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 0);
  await click('Show me T-shirts');
  await has('Catalogue Verified');
  assert.equal(requests[0].message, 'Show me T-shirts');
  assert.equal(requests[0].sessionId, undefined);
  assert.ok(requests.slice(1, -1).every((request) => request.sessionId === 'original'));
  assert.equal(requests.at(-1).sessionId, 'rotated');
  await evaluate(`${log}.querySelector('a[href="/product/oxford-shirt"]').click()`);
  await wait('location.pathname === "/product/oxford-shirt" && !document.querySelector("dialog").open');
  await waitFor(() => details.includes('oxford-shirt'), 'product detail API request');

  const productCart = `[...document.querySelectorAll('main button')].find(button => button.textContent.startsWith('Add to Cart'))`;
  for (const [width, height] of [[320, 570], [1366, 768]]) {
    await metrics(width, height, width < 640);
    await wait(`!!${productCart}`);
    await evaluate(`(() => {
      const rect = (${productCart}).getBoundingClientRect();
      window.scrollBy(0, rect.top + rect.height / 2 - (innerHeight - 38));
    })()`);
    await wait(`(() => {
      const button = ${productCart};
      const control = button.getBoundingClientRect();
      const launcher = document.querySelector('button[aria-controls=evermore-chat]:not(footer button)').getBoundingClientRect();
      const clear = launcher.right <= control.left || launcher.left >= control.right ||
        launcher.bottom <= control.top || launcher.top >= control.bottom;
      return clear && launcher.height >= 44 && launcher.top >= 0 && launcher.right <= innerWidth &&
        button.contains(document.elementFromPoint(control.left + control.width / 2, control.top + control.height / 2));
    })()`);
  }

  const beforeClosePoll = healthRequests.length;
  await advance(61_000);
  await delay(80);
  assert.equal(healthRequests.length, beforeClosePoll);
  assert.equal(await evaluate('Boolean(document.querySelector("button[aria-controls=evermore-chat]:not(footer button) [role=img]"))'), false);

  function runBackoff(outcomes) {
    const start = healthRequests.length;
    healthPlan.push(...outcomes);
    return async () => {
      await waitFor(() => healthRequests[start]?.closed, 'first probe');
      await delay(120);
      await healthStatus('Connecting...');
      await advance(2_100);
      await waitFor(() => healthRequests[start + 1]?.closed, 'second probe');
      await delay(120);
      await healthStatus('Connecting...');
      await advance(6_100);
      await waitFor(() => healthRequests[start + 2]?.closed, 'third probe');
    };
  }

  const coldStart = runBackoff([false, false, true]);
  await click('Ask Evermore AI');
  await healthStatus('Connecting...');
  await shot('desktop-connecting');
  await coldStart();
  await healthStatus('Online');
  await shot('desktop-online');
  await has('Here are the matching products.');

  await evaluate(`Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'))`);
  const beforeHidden = healthRequests.length;
  await advance(61_000);
  await delay(80);
  assert.equal(healthRequests.length, beforeHidden);

  const outage = runBackoff([false, false, false]);
  await evaluate(`Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'))`);
  await outage();
  await healthStatus('Temporarily unavailable');
  await wait(`document.querySelector('dialog').innerText.includes('Please try again in a moment.')`);
  assert.equal(await evaluate(`Boolean(document.querySelector('dialog a[href="/contact"]:not([aria-label])'))`), true);
  await shot('desktop-offline');
  const probeCount = healthRequests.length;
  const retryGate = Promise.withResolvers();
  healthPlan.push(retryGate.promise);
  await evaluate(`(() => {
    const retry = [...document.querySelectorAll('dialog button')].find(button => button.textContent.trim() === 'Retry');
    retry.click(); retry.click();
  })()`);
  await waitFor(() => healthRequests.length === probeCount + 1, 'manual retry probe');
  await advance(61_000);
  await delay(100);
  assert.equal(healthRequests.length, probeCount + 1);
  retryGate.resolve(true);
  await healthStatus('Online');
  await wait(`!document.querySelector('dialog').innerText.includes('Please try again in a moment.')`);

  for (const [width, height] of [[320, 570], [375, 667], [390, 844], [768, 1024], [1366, 768], [1920, 1080]]) {
    await metrics(width, height, width < 640);
    await assertFits();
  }
  await metrics(390, 844, true);
  await evaluate('document.querySelector("dialog input").focus()');
  await cdp('Input.insertText', { text: 'Keep this draft' });
  await metrics(390, 433, true);
  await assertFits();
  const browserProbeCount = healthRequests.length;
  await evaluate(`Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }); window.dispatchEvent(new Event('offline'));`);
  await healthStatus('Temporarily unavailable');
  await assertFits();
  await advance(61_000);
  await delay(80);
  assert.equal(healthRequests.length, browserProbeCount);
  assert.equal(await evaluate('document.querySelector("dialog input").value'), 'Keep this draft');
  await metrics(390, 844, true);
  await shot('mobile-offline');
  await evaluate(`delete navigator.onLine; window.dispatchEvent(new Event('online'));`);
  await healthStatus('Online');
  assert.equal(await evaluate('document.querySelector("dialog input").value'), 'Keep this draft');
  await evaluate(`(() => {
    const input = document.querySelector('dialog input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  const staleResult = Promise.withResolvers();
  const staleIndex = healthRequests.length;
  healthPlan.push(staleResult.promise);
  await evaluate(`(() => {
    const realFetch = window.fetch;
    window.fetch = (url, options) => {
      if (!window.staleSignal && String(url).endsWith('/api/chat/health')) {
        window.staleSignal = options.signal;
        return realFetch(url, { ...options, signal: undefined });
      }
      return realFetch(url, options);
    };
  })()`);
  await advance(61_000);
  await waitFor(() => healthRequests.length === staleIndex + 1, 'in-flight periodic probe');
  await send('Check the Field Jacket');
  await healthStatus('Temporarily unavailable');
  assert.equal(await evaluate('window.staleSignal.aborted'), true);
  staleResult.resolve(true);
  await waitFor(() => healthRequests[staleIndex].closed, 'stale successful probe');
  await delay(120);
  await healthStatus('Temporarily unavailable');
  await has('Here are the matching products.');
  await evaluate('window.dispatchEvent(new Event("online"))');
  await waitFor(() => healthRequests[staleIndex + 1]?.closed, 'fresh shallow probe after chat failure');
  await delay(120);
  await healthStatus('Temporarily unavailable');
  await advance(30_100);
  await healthStatus('Online');
  await click('Retry');
  await has('Here is the Field Jacket.');
  assert.equal(await evaluate(`[...${log}.querySelectorAll('p')].filter(p => p.textContent === 'Check the Field Jacket').length`), 1);
  await send('Check the Oxford Shirt');
  await healthStatus('Temporarily unavailable');
  await advance(30_100);
  await healthStatus('Online');
  const beforeIdle = healthRequests.length;
  await advance(301_000);
  await delay(120);
  assert.equal(healthRequests.length, beforeIdle);
  await key('Tab', 'Tab');
  await waitFor(() => healthRequests.length === beforeIdle + 1, 'polling to resume on widget interaction');
  await healthStatus('Online');
  const priorCards = await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`);
  assert.equal(await evaluate(`${log}.innerText.includes('Add to cart')`), false);
  await send('Show the verified V2 shirt');
  await has('Verified catalogue match.');
  assert.equal(await replyHasBadge('Verified catalogue match.', 'Catalogue Verified'), true);
  for (const [message, reply] of [['Show a card with the wrong V2 link', 'This card has the wrong link.'],
    ['Show an unknown V2 presentation', 'This format is unknown.']]) {
    await send(message);
    await has(reply);
    assert.equal(await replyHasBadge(reply, 'Catalogue Verified'), false);
  }
  await send('Show the partial V2 reply');
  await has('Catalogue check incomplete');
  await healthStatus('Online');
  assert.equal(await replyHasBadge('You have 30 days to request a return. The catalogue check is incomplete.', 'Store Information'), true);
  await send('Show the empty V2 reply');
  await has('No catalogue matches.');
  assert.equal(await replyHasBadge('No catalogue matches.', 'Catalogue Verified'), true);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), priorCards + 1);
  const cart = 'JSON.parse(localStorage.getItem("evermore_cart") || "[]")';
  const selectSize = (size) => evaluate(`(() => {
    const select = ${log}.querySelector('select');
    select.value = ${JSON.stringify(size)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const noCartWrites = async () => assert.deepEqual(await evaluate(cart), []);
  const chatCount = requests.length;
  await noCartWrites();
  await metrics(320, 570, true);
  await click('Add to cart');
  await has('Choose a size');
  await assertFits();
  assert.deepEqual(await evaluate(`[...${log}.querySelector('select').options].map(o => o.value)`), ['', 'M']);
  assert.equal(await evaluate(`[...${log}.querySelectorAll('button')].find(b => b.textContent === 'Confirm add to cart').disabled`), true);
  await selectSize('M');
  await click('Cancel');
  await noCartWrites();

  await click('Add to cart');
  await has('Choose a size');
  await selectSize('M');
  detailPlan.push({ stock: { M: 0, XL: 0 } });
  await click('Confirm add to cart');
  await has('This item has no sizes available');
  await noCartWrites();

  await click('Add to cart');
  await has('Choose a size');
  await selectSize('M');
  detailPlan.push({ _id: 'different-product' });
  await click('Confirm add to cart');
  await has('details couldn’t be verified');
  await noCartWrites();

  await click('Add to cart');
  await has('Choose a size');
  await selectSize('M');
  const pendingConfirmation = Promise.withResolvers();
  detailPlan.push(pendingConfirmation.promise);
  const beforeCancelled = details.length;
  await click('Confirm add to cart');
  await waitFor(() => details.length === beforeCancelled + 1, 'pending cart confirmation');
  await click('Close assistant');
  pendingConfirmation.resolve({});
  await wait('!document.querySelector("dialog").open');
  await click('Ask Evermore AI');
  await noCartWrites();

  await click('Add to cart');
  await has('Choose a size');
  await selectSize('M');
  detailPlan.push({ price: 82, stock: { M: 1, XL: 0 } });
  await click('Confirm add to cart');
  await has('Review the item before confirming again');
  await has('$82.00');
  await noCartWrites();
  detailPlan.push({ price: 82, stock: { M: 1, XL: 0 } });
  const beforeAdd = details.length;
  await evaluate(`(() => {
    const button = [...${log}.querySelectorAll('button')].find(b => b.textContent === 'Confirm add to cart');
    button.click();
    button.click();
  })()`);
  await has('Added 1 Oxford Shirt, size M, to your cart.');
  await wait(`${cart}.length === 1`);
  assert.equal(details.length, beforeAdd + 1);
  assert.deepEqual(await evaluate(`${cart}.map(({ id, size, qty, price }) => ({ id, size, qty, price }))`),
    [{ id: 'oxford-shirt', size: 'M', qty: 1, price: 82 }]);

  detailPlan.push({ price: 82 }, { price: 82, stock: { M: 1, XL: 0 } });
  await click('Add to cart');
  await has('Choose a size');
  await selectSize('M');
  await click('Confirm add to cart');
  await has('Your cart already contains the available quantity');
  assert.equal(await evaluate(`${cart}[0].qty`), 1);
  assert.equal(requests.length, chatCount);
  assert.deepEqual(apiWrites, []);
  await evaluate(`${log}.querySelector('a[href="/cart"]').click()`);
  await wait('location.pathname === "/cart" && !document.querySelector("dialog").open');
  for (const [starter, reply] of [
    ['Can I exchange a size?', 'Size exchanges use the store exchange policy.'],
    ['How long does delivery take?', 'Here is the store delivery estimate.'],
  ]) {
    await cdp('Page.navigate', { url: `${origin}/contact` });
    await wait('location.pathname === "/contact" && !!document.querySelector("button[aria-controls=evermore-chat]:not(footer button)")');
    await click('Ask Evermore AI');
    await healthStatus('Online');
    await click(starter);
    await has(reply);
    assert.equal(requests.at(-1).message, starter);
    assert.equal(await evaluate(`!!${log}.querySelector('[aria-label="Suggested topics"]')`), false);
  }
  console.log('Chat widget passed in headless Chrome at 320, 375, 390, 768, 1366, and 1920px. Availability, recovery, and stale-response checks passed.');
  console.log('Confirmed cart actions passed with mocked product details, including cancellation, repricing, duplicate clicks, and changed stock.');
} finally {
  socket?.close();
  if (browser?.pid && browser.exitCode === null) {
    await new Promise((done) => { browser.once('exit', done); browser.kill(); });
  }
  await vite?.close();
  if (profile.startsWith(`${tempRoot}${sep}chat-widget-chrome-`)) {
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
