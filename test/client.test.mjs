import assert from 'node:assert/strict';
import test from 'node:test';
import { createStorefrontClient, StorefrontApiError } from '@hasty/storefront-sdk';

test('catalog, checkout replay and status use the public contract', async () => {
  const calls = [];
  const orderId = 'b98dd068-25f6-4e23-ac87-9f152864f171';
  const results = [{ products: [] }, { orderId }, { orderId }, { inInventory: true }];
  const client = createStorefrontClient({
    slug: 'example',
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
    .map(path => 'https://example.test/v1/storefront/example/' + path));
  for (const call of calls.slice(1, 3)) {
    assert.equal(call.method, 'POST');
    assert.equal(call.headers.get('idempotency-key'), 'same-cart');
    assert.deepEqual(await call.json(), input);
  }
});

test('preserves rate-limit information for callers', async () => {
  const client = createStorefrontClient({
    slug: 'example',
    fetch: async () => Response.json({ code: 'rate_limited' }, { status: 429, headers: { 'retry-after': '30' } }),
  });
  await assert.rejects(client.getCatalog(), error =>
    error instanceof StorefrontApiError && error.status === 429 && error.code === 'rate_limited' && error.retryAfter === '30');
});
