import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorefrontClient, StorefrontApiError } from 'hasty-sdk';

test('catalog, checkout replay and status use the public contract', async () => {
  const calls = [];
  const orderId = 'b98dd068-25f6-4e23-ac87-9f152864f171';
  const results = [{ products: [] }, { orderId }, { orderId }, { inInventory: true }];
  const client = createStorefrontClient({
    apiKey: 'test-credential',
    apiBase: 'https://example.test/v1/',
    fetch: async (url, init) => {
      calls.push(new Request(url, init));
      return Response.json(results[calls.length - 1], { status: calls.length === 2 ? 201 : 200 });
    },
  });
  const input = { playerName: 'Alex', items: [{ productId: crypto.randomUUID(), quantity: 1 }] };
  assert.deepEqual(await client.getCatalog(), results[0]);
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await client.checkout(input, 'same-cart')).orderId, orderId);
  }
  assert.equal((await client.getOrderStatus(orderId)).inInventory, true);
  assert.deepEqual(calls.map(call => call.url), ['catalog', 'checkout', 'checkout', 'orders/' + orderId]
    .map(path => 'https://example.test/v1/sdk/storefront/' + path));
  assert.ok(calls.every(call => call.headers.get('authorization') === 'Bearer test-credential'));
  for (const call of calls.slice(1, 3)) {
    assert.equal(call.method, 'POST');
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

test('coupon and payment operations send scoped routes and provider return data', async () => {
  const calls = [];
  const client = createStorefrontClient({
    apiKey: 'credential',
    fetch: async (url, init) => {
      calls.push([url.pathname, init.method || 'GET', init.body && JSON.parse(init.body)]);
      return Response.json({});
    },
  });
  const orderId = crypto.randomUUID();
  const token = 'a'.repeat(43);
  const coupon = { code: 'SAVE', items: [{ productId: crypto.randomUUID(), quantity: 1 }] };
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
  assert.throws(() => client.getOrderStatus('..'), TypeError);
  assert.throws(() => client.getPaymentPage('../catalog'), TypeError);
  assert.throws(() => client.chooseGateway(token, '../catalog'), TypeError);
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
