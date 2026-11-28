# Hasty Storefront SDK

Server-side JavaScript/TypeScript client for building custom web storefronts on top of Hasty. Your web server owns the storefront pages, cart and buyer sessions; Hasty owns catalog pricing, payments and in-game Minecraft delivery.

- **Runtime:** Node **20.3+** (ES modules only)
- **Scope:** server-side only — never bundle or expose your API key in browser code
- **Tenancy:** each API key (`hsf_…`) identifies one eligible Minecraft server

## Install

During private access, install the `.tgz` archive provided by Hasty in your storefront project:

```sh
npm install ./hasty-sdk-0.1.1.tgz
```

If you have access to this repository, you can build the tarball locally from its root:

```sh
npm ci
npm pack
```

## Quickstart

Create one client instance on your server and read your catalog:

```js
import { createStorefrontClient } from 'hasty-sdk';

const apiKey = process.env.HASTY_STOREFRONT_API_KEY;
if (!apiKey) {
  throw new Error('Set HASTY_STOREFRONT_API_KEY');
}

const shop = createStorefrontClient({ apiKey });
const catalog = await shop.getCatalog();

console.log(catalog.server.name, catalog.products.length, 'products');
```

### Create an idempotent checkout

Bind each `Idempotency-Key` to a checkout attempt and its exact payload so resubmitting the same form replays the original order instead of duplicating it, while editing the cart automatically produces a new key:

```js
import { createHash } from 'node:crypto';

const firstProduct = catalog.products[0];
if (!firstProduct) {
  throw new Error('Catalog has no active products');
}

const input = {
  playerName: 'Alex',
  items: [{ productId: firstProduct.id, quantity: 1 }],
  paymentMethod: 'provider_checkout',
};

// `session.id` is your buyer session ID; `attemptId` is a UUID generated
// when the cart form was rendered.
const idempotencyKey = createHash('sha256')
  .update(JSON.stringify([session.id, attemptId, input]))
  .digest('hex');

const order = await shop.checkout(input, idempotencyKey);

// Save order.orderId and order.paymentPageToken to the buyer's session,
// then redirect (HTTP 303) to:
const destination =
  order.status === 'pending_payment' && order.paymentUrl
    ? order.paymentUrl
    : `/orders/${order.orderId}`;
```

See [docs/integration.md](docs/integration.md) for complete server route handlers (hosted checkout, custom gateway chooser, PayPal capture, receipt polling and error handling).

## Client configuration

```js
const shop = createStorefrontClient({
  apiKey: process.env.HASTY_STOREFRONT_API_KEY,
  apiBase: 'https://api.hasty.com.br/v1', // default
  timeoutMs: 30_000,                      // default (1..2147483647)
  fetch: globalThis.fetch,                // optional custom transport
});
```

| Option | Required | Default | Notes |
|---|---|---|---|
| `apiKey` | Yes | — | Non-empty string without whitespace. Throws `TypeError` if invalid. |
| `apiBase` | No | `https://api.hasty.com.br/v1` | Must be `https://` or loopback `http://` (`localhost`, `127.0.0.1`, `[::1]`). `/sdk/storefront/` is appended automatically. |
| `timeoutMs` | No | `30000` | Whole milliseconds (`1`–`2147483647`). Bounds the request and body read; rejects with `TimeoutError` before headers or on `2xx` body timeout (non-2xx headers still surface `StorefrontApiError`). |
| `fetch` | No | `globalThis.fetch` | Custom `fetch` implementation for testing or instrumentation. |

Every method accepts an optional final `AbortSignal`. The client omits cookies, disables caching, rejects HTTP redirects and performs **no automatic retries** — replay timed-out checkouts with the same payload and `Idempotency-Key`.

## Run the reference storefront

The repository includes a complete runnable storefront in [examples/storefront.mjs](examples/storefront.mjs). From the repository root:

```sh
export HASTY_STOREFRONT_API_KEY="hsf_your_key_here"
npm ci
npm run example
```

Visit `http://localhost:8080` to browse products, quote coupons, place orders and watch receipt status updates.

### Example environment variables

| Variable | Default | Purpose |
|---|---|---|
| `HASTY_STOREFRONT_API_KEY` | *(required)* | Storefront API key created in **Settings → API Keys**. |
| `HASTY_API_BASE` | `https://api.hasty.com.br/v1` | Override for local API development (e.g. `http://localhost:3001/v1`). |
| `PORT` | `8080` | Local HTTP port (`127.0.0.1` loopback binding). |
| `SHOP_ORIGIN` | `http://localhost:<PORT>` | Public shop origin used for CSRF checks and return URLs. |
| `HASTY_PAYMENT_MODE` | hosted | Set to `merchant` to render a custom gateway chooser on `/orders/:id`. |
| `HASTY_RETURN_ORIGIN` | *(unset)* | For local HTTP testing with a custom return, set equal to `SHOP_ORIGIN` and register the same origin on the key in a development backend. |

> **Reference-only boundaries:** the example binds to `127.0.0.1`, keeps buyer sessions in memory for 24 hours (cleared on restart), caches the catalog for 60 seconds and polls `/orders/:id/status` every 5 seconds with `429` backoff. Put a production storefront behind HTTPS with durable session storage.

## Documentation

- [Integration guide (bundled)](docs/integration.md) — full HTTP & SDK reference, payment flows, error codes and launch checklist.
- Hosted docs: [English](https://docs.hasty.com.br/en/storefront-sdk) · [Português](https://docs.hasty.com.br/sdk-da-loja)
- Runnable companion: [examples/storefront.mjs](examples/storefront.mjs)

## Development & testing

From a clone of this repository:

```sh
npm ci
npm run build
npm test
```

### Live end-to-end test (creates real orders)

`npm run test:e2e` talks to a live or local Hasty store and **creates a real order** when the catalog has at least one active product:

```sh
HASTY_E2E_API_BASE="http://localhost:3001/v1" \
HASTY_E2E_API_KEY="hsf_your_test_key" \
npm run test:e2e
```

Optional E2E variables:
- `HASTY_E2E_PLAYER` — Minecraft player name (defaults to `Steve`).
- `HASTY_E2E_COUPON` — coupon code to exercise quoting and checkout.
- `HASTY_E2E_CHOOSE=1` — also opens a payment attempt on the first eligible gateway.
