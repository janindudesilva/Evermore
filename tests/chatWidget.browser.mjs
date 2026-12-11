import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
const items = [
  { id: 'oxford-shirt', name: 'Oxford Shirt', price: 78, sizes: ['M', 'XL'], stock: { M: 2, XL: 0 },
    image: '/assets/field-jacket-frames/frame_001.jpg', url: '/product/wrong-slug' },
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
  const product = { route: 'PRODUCT', verified: true, action: 'FOUND' };
  switch (message) {
    case 'What items do you have in stock?':
      return { ...product, reply: 'Here are the matching products.', products: [items[0], items[0], { id: '../contact', name: 'Invalid product' }] };
    case 'Compare them':
      return { ...product, reply: 'Here is the comparison.', intent: 'comparison', products: items };
    case 'And in XL?':
      return attempt === 1
        ? { ...product, reply: 'Inventory is temporarily unavailable.', action: 'STOCK_UNCONFIRMED', verified: false, products: items }
        : { ...product, reply: 'The Oxford Shirt is out of stock in XL.', action: 'OUT_OF_STOCK' };
    case 'Good':
      return { reply: 'You’re welcome!', route: 'CONVERSATION', products: items, verified: false };
    case 'What is your return policy?':
      return { reply: 'You have 30 days to request a return.', route: 'POLICY', verified: true };
    case 'Track my order':
      return { reply: 'Please sign in to view your orders.', route: 'ACCOUNT_ORDER', requiresAuth: true, verified: true };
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
          if (request.url.startsWith('/api/products/')) {
            const id = request.url.split('/').at(-1);
            details.push(id);
            const item = items.find((product) => product.id === id);
            return json(response, item ? 200 : 404, { success: Boolean(item), data: item && { ...item, _id: item.id, images: [item.image] } });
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
  const assertFits = async () => {
    await wait(`(() => {
      const dialog = document.querySelector('dialog');
      const bounds = dialog.getBoundingClientRect();
      const log = ${log};
      return dialog.open && bounds.width > 0 && bounds.height > 0 &&
        bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1 &&
        dialog.scrollWidth <= dialog.clientWidth && log.scrollWidth <= log.clientWidth;
    })()`);
  };

  await metrics(320, 570, true);
  await cdp('Runtime.enable');
  const navigation = await cdp('Page.navigate', { url: `${origin}/contact` });
  assert.equal(navigation.errorText, undefined);
  await wait('!!document.querySelector("button[aria-controls=evermore-chat]")');
  await click('Ask Assistant');
  await assertFits();
  assert.equal(await evaluate('document.activeElement.tagName'), 'INPUT');
  await key('Tab', 'Tab');
  assert.equal(await evaluate('!!document.activeElement.closest("dialog")'), true);
  await key('Escape', 'Escape');
  await wait('!document.querySelector("dialog").open && document.activeElement.getAttribute("aria-controls") === "evermore-chat"');
  await key('Enter', 'Enter');
  await click('Check stock');
  await has('Assistant is typing');
  await has('Catalogue Verified');
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href="/product/oxford-shirt"]').length`), 1);
  assert.equal(await evaluate(`${log}.querySelectorAll('a[href^="/product/"]').length`), 1);
  await wait(`${log}.querySelector('img')?.naturalWidth > 0`);
  await send('Compare them');
  await has('Compare products');
  await has('In stock in M');
  await has('Out of stock');
  await wait(`!${log}.querySelector('a[href="/product/field-jacket"] img')`);
  await assertFits();
  assert.equal(await evaluate(`${log}.scrollHeight > ${log}.clientHeight && ${log}.scrollTop > 0`), true);
  await evaluate(`${log}.scrollTop = 0`);
  await wait(`${log}.scrollTop === 0`);
  await metrics(1366, 768);
  await assertFits();
  await wait(`getComputedStyle([...${log}.querySelectorAll('ul')].at(-1)).gridTemplateColumns.split(' ').length === 2`);
  await send('And in XL?');
  await has('Inventory is temporarily unavailable.');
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
  await click('Check stock');
  await has('Catalogue Verified');
  assert.equal(requests[0].sessionId, undefined);
  assert.ok(requests.slice(1, -1).every((request) => request.sessionId === 'original'));
  assert.equal(requests.at(-1).sessionId, 'rotated');
  await evaluate(`${log}.querySelector('a[href="/product/oxford-shirt"]').click()`);
  await wait('location.pathname === "/product/oxford-shirt" && !document.querySelector("dialog").open');
  await waitFor(() => details.includes('oxford-shirt'), 'product detail API request');
  console.log('Chat widget passed in headless Chrome at 320 × 570 and 1366 × 768.');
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
