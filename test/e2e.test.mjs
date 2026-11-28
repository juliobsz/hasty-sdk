import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createStorefrontClient, StorefrontApiError } from 'hasty-sdk';

const apiBase = process.env.HASTY_E2E_API_BASE;
const apiKey = process.env.HASTY_E2E_API_KEY;
const skip = !(apiBase && apiKey) && 'Set HASTY_E2E_API_BASE and HASTY_E2E_API_KEY to run the live SDK test';

test('the storefront SDK works against a live backend', { skip }, async t => {
  const shop = createStorefrontClient({ apiBase, apiKey });
  const catalog = await shop.getCatalog();
  assert.ok(Array.isArray(catalog.products));
  assert.ok(catalog.server.slug);
  const product = catalog.products.find(product => product.priceCents > 0) ?? catalog.products[0];

  await t.test('checkout, replay and read the order', { skip: !product && 'The catalog has no products' }, async t => {
    const items = [{ productId: product.id, quantity: 1 }];
    const couponCode = process.env.HASTY_E2E_COUPON || undefined;
    if (couponCode) {
      const quote = await shop.quoteCoupon({ code: couponCode, items });
      assert.equal(quote.subtotalCents, product.priceCents);
    }

    const input = { playerName: process.env.HASTY_E2E_PLAYER || 'Steve', items, paymentMethod: 'provider_checkout', couponCode };
    const key = randomUUID();
    const order = await shop.checkout(input, key);
    assert.equal((await shop.checkout(input, key)).orderId, order.orderId);
    assert.equal((await shop.getOrderStatus(order.orderId)).orderId, order.orderId);

    await t.test('read the payment page and its gateways', async t => {
      if (!order.paymentPageToken && order.totalCents === 0) return t.skip('Zero-total orders have no payment page');
      assert.ok(order.paymentPageToken, 'An order with a positive total should have a payment page token');
      const page = await shop.getPaymentPage(order.paymentPageToken);
      assert.equal(page.order.totalCents, order.totalCents);
      const gateways = await shop.getAvailableGateways(order.paymentPageToken);
      assert.ok(Array.isArray(gateways));
      for (const gateway of gateways) {
        assert.equal(typeof gateway.id, 'string');
        assert.equal(typeof gateway.name, 'string');
      }
      if (gateways.length && process.env.HASTY_E2E_CHOOSE === '1') {
        const { redirectUrl } = await shop.chooseGateway(order.paymentPageToken, gateways[0].id);
        assert.match(new URL(redirectUrl).protocol, /^https?:$/);
      }
    });

    assert.equal((await shop.retryPayment(order.orderId)).orderId, order.orderId);
  });

  const wrongKey = createStorefrontClient({ apiBase, apiKey: 'hsf_' + randomBytes(32).toString('base64url') });
  await assert.rejects(wrongKey.getCatalog(), error =>
    error instanceof StorefrontApiError && error.status === 401 && error.code === 'invalid_storefront_key');
});
