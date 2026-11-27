# Hasty storefront SDK

Use this ESM client from the server side of a custom storefront. Configure the registered Hasty server slug when deploying your shop. Your browser UI can then call your own same-origin routes. The client uses the public v1 API and requires no credentials.

## Install from this repository

From the SDK repository root, run `npm ci`, `npm test`, and `npm pack`. In your storefront project, run `npm install /path/to/hasty-storefront-sdk-0.1.0.tgz`. The archive includes JavaScript and TypeScript declarations and has no runtime dependencies.

## Catalog, checkout and delivery

```ts
import { createStorefrontClient } from '@hasty/storefront-sdk';

const store = createStorefrontClient({ slug: 'example' });
const catalog = await store.getCatalog();
// Render catalog.products. Prices are integer BRL cents.

export function buy(playerName: string, productId: string, checkoutKey: string) {
  return store.checkout({
    playerName,
    items: [{ productId, quantity: 1 }],
    paymentMethod: 'pix',
  }, checkoutKey);
}

export function track(orderId: string, signal?: AbortSignal) {
  return store.getOrderStatus(orderId, signal);
}
```

Generate a key with `crypto.randomUUID()` once when the player submits the cart. Keep the key and payload together across double submissions, network failures and retries. Start a new key when the player or cart changes. Checkout accepts an optional `couponCode`. The API calculates the final total.

Save the returned `orderId` and direct the player to `paymentUrl` when present. To offer Hasty's hosted gateway selection, set `paymentMethod` to `provider_checkout`. You can read the order status even when the payment URL is null. The `inInventory` flag means the purchase reached the player's in-game inventory.

HTTP failures throw `StorefrontApiError` with the HTTP `status`, API `code` when supplied, and raw `retryAfter` header. On HTTP 429, wait the indicated number of seconds before polling again. Transport and abort errors propagate from fetch.

For local development, pass `apiBase: 'http://localhost:3001/v1'`. All three methods accept an optional final `AbortSignal`. Pass a custom `fetch` in the client options to use a framework transport or test fixture.
