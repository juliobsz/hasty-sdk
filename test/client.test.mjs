import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createStorefrontClient, StorefrontApiError } from 'hasty-sdk';

test('catalog, checkout replay and status use the public contract', async () => {
  const calls = [];
  const orderId = 'b98dd068-25f6-4e23-ac87-9f152864f171';
  const results = [{ products: [] }, { orderId }, { orderId }, { inInventory: true }];
  const client = createStorefrontClient({
    apiKey: 'test-credential',
    apiBase: 'https://example.test/v1/?ignored=yes#ignored',
    fetch: async (url, init) => {
      calls.push(new Request(url, init));
      return Response.json(results[calls.length - 1], { status: calls.length === 2 ? 201 : 200 });
    },
  });
  const input = { playerName: 'Alex', items: [{ productId: randomUUID(), quantity: 1 }] };
  assert.deepEqual(await client.getCatalog(), results[0]);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await client.checkout(input, 'same-cart')).orderId, orderId);
  }
  assert.equal((await client.getOrderStatus(orderId)).inInventory, true);
  assert.deepEqual(calls.map(call => call.url), ['catalog', 'checkout', 'checkout', 'orders/' + orderId]
    .map(path => 'https://example.test/v1/sdk/storefront/' + path));
  assert.ok(calls.every(call => call.headers.get('authorization') === 'Bearer test-credential'));
  assert.ok(calls.every(call => call.redirect === 'error'));
  for (const call of calls.slice(1, 3)) {
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.get('content-type'), 'application/json');
    assert.equal(call.headers.get('idempotency-key'), 'same-cart');
    assert.deepEqual(await call.json(), input);
  }
});

test('preserves rate-limit information for callers', async () => {
  const client = createStorefrontClient({
    apiKey: 'test-credential',
    fetch: async () => Response.json({ code: 'rate_limited' }, { status: 429, headers: { 'retry-after': '30' } }),
  });
  await assert.rejects(client.getCatalog(), error =>
    error instanceof StorefrontApiError && error.status === 429 && error.code === 'rate_limited' && error.retryAfter === '30');
});

test('keeps the HTTP status when an error has no JSON body', async () => {
  const client = createStorefrontClient({
    apiKey: 'test-credential',
    fetch: async () => new Response('<h1>Rate limited</h1>', { status: 429 }),
  });
  await assert.rejects(client.getCatalog(), {
    name: 'StorefrontApiError', status: 429, code: undefined, message: 'Storefront request failed (HTTP 429)', retryAfter: null,
  });
});

test('rejects a successful response that is not JSON', async () => {
  const client = createStorefrontClient({
    apiKey: 'test-credential',
    fetch: async () => new Response('<h1>Unexpected HTML</h1>', { status: 200 }),
  });
  await assert.rejects(client.getCatalog(), {
    name: 'StorefrontApiError', status: 200, code: 'invalid_response', retryAfter: null,
  });
});

test('coupon and payment operations send scoped routes and provider return data', async () => {
  const calls = [];
  const client = createStorefrontClient({
    apiKey: 'credential',
    fetch: async (url, init) => {
      if (init.method === 'POST') assert.equal(init.headers.get('content-type'), 'application/json');
      calls.push([url.pathname, init.method || 'GET', init.body && JSON.parse(init.body)]);
      return Response.json({});
    },
  });
  const orderId = randomUUID();
  const token = 'a'.repeat(43);
  const coupon = { code: 'SAVE', items: [{ productId: randomUUID(), quantity: 1 }] };
  const returnPath = '/orders/' + orderId;
  await client.quoteCoupon(coupon);
  await client.retryPayment(orderId);
  await client.getPaymentPage(token);
  await client.chooseGateway(token, 'paypal', { returnPath });
  await client.capturePayPal(token, 'PAYPAL123');
  assert.deepEqual(calls, [
    ['/v1/sdk/storefront/coupon', 'POST', coupon],
    ['/v1/sdk/storefront/orders/' + orderId + '/payment', 'POST', undefined],
    ['/v1/sdk/storefront/pagar/' + token, 'GET', undefined],
    ['/v1/sdk/storefront/pagar/' + token + '/paypal', 'POST', { returnPath }],
    ['/v1/sdk/storefront/pagar/' + token + '/paypal/capture', 'POST', { paypalOrderId: 'PAYPAL123' }],
  ]);
});

test('invalid request arguments reject without using the transport', async () => {
  const fetch = () => assert.fail('Invalid input reached the transport');
  const client = createStorefrontClient({ apiKey: 'credential', fetch });
  const token = 'a'.repeat(43);
  const input = { playerName: 'Alex', items: [{ productId: randomUUID(), quantity: 1 }] };
  await assert.rejects(client.getOrderStatus('..'), TypeError);
  await assert.rejects(client.retryPayment('..'), TypeError);
  await assert.rejects(client.getPaymentPage('../catalog'), TypeError);
  await assert.rejects(client.getAvailableGateways('../catalog'), TypeError);
  for (const gateway of ['../catalog', null, ['paypal']]) {
    await assert.rejects(client.chooseGateway(token, gateway), TypeError);
  }
  for (const paypalOrderId of ['lowercase', 'ABCD', 'X'.repeat(65), null, ['PAYPAL123']]) {
    await assert.rejects(client.capturePayPal(token, paypalOrderId), TypeError);
  }
  for (const idempotencyKey of ['', ' \t\n', undefined]) {
    await assert.rejects(client.checkout(input, idempotencyKey), TypeError);
  }
  for (const apiKey of [undefined, '', ' \t\n', 'key with space']) {
    assert.throws(() => createStorefrontClient({ apiKey, fetch }), TypeError);
  }
  for (const timeoutMs of [0, -1, 0.5, 2_147_483_648, Number.NaN, Infinity]) {
    assert.throws(() => createStorefrontClient({ apiKey: 'credential', timeoutMs, fetch }), TypeError);
  }
});

test('forwards the per-call abort reason to the transport', async () => {
  const controller = new AbortController();
  const reason = new Error('Caller cancelled');
  let transportSignal;
  const client = createStorefrontClient({
    apiKey: 'credential',
    fetch: (_url, { signal }) => new Promise((_resolve, reject) => {
      transportSignal = signal;
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const result = client.getCatalog(controller.signal);
  controller.abort(reason);
  assert.equal(transportSignal.reason, reason);
  await assert.rejects(result, error => error === reason);
});

test('request timeout aborts with TimeoutError even when a caller signal is supplied', async () => {
  const client = createStorefrontClient({
    apiKey: 'credential',
    timeoutMs: 10,
    fetch: (_url, { signal }) => new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Request was not aborted')), 1000);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    }),
  });
  await assert.rejects(client.getCatalog(new AbortController().signal), { name: 'TimeoutError' });
});

test('rejects remote cleartext transport and surfaces authentication failures', async () => {
  assert.throws(() => createStorefrontClient({ apiKey: 'secret', apiBase: 'http://remote.example/v1' }), TypeError);
  const client = createStorefrontClient({
    apiKey: 'secret',
    fetch: async () => Response.json({ code: 'invalid_storefront_key' }, { status: 401 }),
  });
  await assert.rejects(client.getCatalog(), { name: 'StorefrontApiError', status: 401, code: 'invalid_storefront_key' });
});

test('the chooser exposes only gateways for an order that can accept payment', async () => {
  const token = 'a'.repeat(43);
  for (const [payable, inReview] of [[true, false], [true, true], [false, false]]) {
    const gateways = [{ id: 'paypal', name: 'PayPal' }];
    const client = createStorefrontClient({
      apiKey: 'test-key',
      fetch: async (url) => {
        assert.equal(url.pathname, '/v1/sdk/storefront/pagar/' + token);
        return Response.json({ payable, inReview, gateways });
      },
    });
    assert.deepEqual(await client.getAvailableGateways(token), payable && !inReview ? gateways : []);
  }
});

test('keeps a body that stops arriving a network failure, not a malformed answer', async () => {
  const failure = new TypeError('terminated');
  const body = new ReadableStream({ pull(controller) { controller.error(failure); } });
  const fetch = async () => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  const client = createStorefrontClient({ apiKey: 'credential', fetch });
  await assert.rejects(client.getCatalog(), error => error === failure);
});
