# Hasty Storefront Integration Guide

Use the Hasty Storefront API and `hasty-sdk` to sell on your own website from the same catalog as the hosted storefront and the in-game `/loja` menu. Your web server owns the pages, cart and buyer session. Hasty calculates prices, handles payment and delivers the purchase to the player's in-game inventory.

> **Important:** API keys are server-side secrets. Never expose a key in browser JavaScript, mobile bundles or public repositories.

## Table of contents

1. [Getting started](#getting-started)
2. [API & SDK reference](#api--sdk-reference)
3. [Payments, returns and delivery](#payments-returns-and-delivery)
4. [Credentials, errors and recovery](#credentials-errors-and-recovery)

---

## Getting started

### How responsibilities split

| Responsibility | Owner |
|---|---|
| Storefront pages, cart, login and buyer session | Your web server |
| Catalog, coupons, pricing, payments and in-game delivery | Hasty API |
| Payment page and receipt | Hosted by Hasty or built in your site |

### 1. Create an API key

The **Settings → API Keys** panel is visible to owners and admins when SDK access is enabled for the server (or when keys already exist, in which case the panel stays disabled except for revoking keys). If the section does not appear for your server, request access from Hasty.

1. Open the merchant console, select your Minecraft server and open **Settings → API Keys**.
2. Name the key after its deployment environment (for example `Production` or `Staging`).
3. If you want buyers to return directly to a receipt page on your site after paying, set **Payment return origin** to your shop's HTTPS origin (for example `https://shop.example.com`). Leave it blank to use Hasty's hosted return page.
4. Click **Create key**, copy the secret shown once and save it in `HASTY_STOREFRONT_API_KEY` on your web server.

### 2. Verify catalog access

```sh
export HASTY_STOREFRONT_API_KEY="hsf_your_key_here"

curl --fail-with-body \
  https://api.hasty.com.br/v1/sdk/storefront/catalog \
  -H "Authorization: Bearer $HASTY_STOREFRONT_API_KEY"
```

A `200 OK` response returns server details, categories and active products with prices as **integer BRL cents**:

```json
{
  "server": {
    "slug": "rede-aurora",
    "name": "Rede Aurora",
    "canonicalHost": "rede-aurora.hasty.com.br"
  },
  "theme": {
    "themeId": "clean",
    "version": "1.0.0",
    "options": { "scheme": "both", "tagline": "" }
  },
  "showHastyAttribution": true,
  "supportUrl": "https://discord.gg/aurora",
  "iconUrl": null,
  "shareImageUrl": null,
  "shareTitle": null,
  "shareDescription": null,
  "joinAddress": "play.redeaurora.com.br",
  "redirectToCanonical": false,
  "updatedAt": "2026-11-27T18:30:00.000Z",
  "categories": [
    {
      "id": "c7a1f4a0-6c2d-4a9b-9b7e-1a2b3c4d5e6f",
      "slug": "vips",
      "name": "VIPs",
      "description": null,
      "color": "#f59e0b",
      "icon": null,
      "position": 0
    }
  ],
  "products": [
    {
      "id": "8f2b1c4e-9d3a-4b7c-8e1f-2a3b4c5d6e7f",
      "categoryId": "c7a1f4a0-6c2d-4a9b-9b7e-1a2b3c4d5e6f",
      "name": "Gold VIP (30 days)",
      "description": "Gold chat tag and VIP lounge access.",
      "priceCents": 2990,
      "currency": "BRL",
      "featured": true
    }
  ]
}
```

- **Cache the catalog on your server** for 1–5 minutes instead of fetching on every page view.
- **Handle optional fields:** products can have `categoryId: null` and omit `imageUrls` and `images`. Render a fallback image when no pictures exist.
- **Do not rely on `updatedAt` alone to detect deletions:** it is the maximum timestamp across the server, categories and active products returned, so removing a product can leave it unchanged.
- **Honor `showHastyAttribution`:** display the Hasty credit when `true`.

### 3. Install `hasty-sdk` and create a checkout

`hasty-sdk` uses ES modules and requires **Node 20.3+**. Install it from npm with `npm install hasty-sdk`.

Example Express-style `POST /checkout` handler (`attemptId` is a hidden UUID generated when rendering the cart form):

```js
import { createHash } from 'node:crypto';
import { createStorefrontClient } from 'hasty-sdk';

const apiKey = process.env.HASTY_STOREFRONT_API_KEY;
if (!apiKey) {
  throw new Error('Set HASTY_STOREFRONT_API_KEY');
}

export const shop = createStorefrontClient({ apiKey });

const USE_MERCHANT_CHOOSER =
  process.env.HASTY_PAYMENT_MODE === 'merchant';

export async function handleCheckout(req, res, session) {
  const { attemptId, playerName, items, couponCode } = req.body;
  if (!attemptId) {
    return res.status(400).send('Invalid checkout attempt.');
  }

  const input = {
    playerName,
    items, // [{ productId: "<catalog-uuid>", quantity: 1 }]
    couponCode: couponCode || undefined,
    paymentMethod: 'provider_checkout',
  };

  // Same attempt + same cart => same key (no duplicate order).
  // Edited cart or fresh form => new key (no 409 conflict).
  const idempotencyKey = createHash('sha256')
    .update(JSON.stringify([session.id, attemptId, input]))
    .digest('hex');

  const order = await shop.checkout(input, idempotencyKey);

  // Persist buyer-to-order ownership before redirecting.
  session.orders.set(order.orderId, {
    paymentPageToken: order.paymentPageToken,
  });

  if (
    USE_MERCHANT_CHOOSER ||
    order.status !== 'pending_payment' ||
    !order.paymentUrl
  ) {
    return res.redirect(303, `/orders/${order.orderId}`);
  }
  return res.redirect(303, order.paymentUrl);
}
```

See [examples/storefront.mjs](../examples/storefront.mjs) for a full runnable implementation (`npm ci && npm run example` from the SDK repository root).

---

## API & SDK reference

### Authentication and headers

- **Base URL:** `https://api.hasty.com.br/v1/sdk/storefront`
- **Authorization:** `Authorization: Bearer <key>` on every request (`hsf_` + 43 base64url chars).
- **JSON body:** `Content-Type: application/json` on `POST` requests with a body.
- **Idempotency:** `Idempotency-Key` is required on `POST /checkout` (1–128 chars after trimming, no ASCII control characters).
- **Tracing (optional):** `X-Request-Id` (UUIDv4) is echoed back or generated by the API.
- **Caching:** every authenticated response returns `Cache-Control: no-store`.

All amounts are **integer BRL cents**. Timestamps are ISO 8601 UTC strings.

### SDK client behavior

- `createStorefrontClient({ apiKey, apiBase?, timeoutMs?, fetch? })` validates `apiKey` (non-empty, no whitespace), `apiBase` (`https://` or loopback `http://`) and `timeoutMs` (integer `1`–`2147483647`, default `30000`).
- Exceeding `timeoutMs` before headers arrive or on a `2xx` body read rejects with `TimeoutError`; if non-2xx headers already arrived, the client still throws `StorefrontApiError` with the HTTP status.
- Every method accepts an optional final `AbortSignal`.
- The client omits cookies, sets `cache: 'no-store'`, rejects HTTP redirects (`redirect: 'error'`) and does **not** retry automatically.
- Local argument validation rejects with `TypeError` (`fetch` transport errors can also throw `TypeError`).

### Route summary

| HTTP route (relative to base) | SDK method | Success |
|---|---|---|
| `GET /catalog` | `getCatalog()` | `200` |
| `POST /coupon` | `quoteCoupon(input)` | `200` |
| `POST /checkout` | `checkout(input, key)` | `201` (new) or `200` (replay) |
| `GET /orders/:orderId` | `getOrderStatus(orderId)` | `200` |
| `POST /orders/:orderId/payment` | `retryPayment(orderId)` | `201` |
| `GET /pagar/:token` | `getPaymentPage(token)` | `200` |
| `GET /pagar/:token` (filtered) | `getAvailableGateways(token)` | `200` (`gateways` or `[]`) |
| `POST /pagar/:token/:gateway` | `chooseGateway(token, gw, opts)` | `201` |
| `POST /pagar/:token/paypal/capture` | `capturePayPal(token, paypalId)` | `201` |

`getAvailableGateways(token)` performs the same `GET /pagar/:token` request and returns `page.gateways` when `page.payable && !page.inReview`, or `[]` otherwise.

### Catalog — `GET /catalog`

- `joinAddress` is the Minecraft host players type in-game (or `null`).
- `canonicalHost` is the server's active custom domain when configured, otherwise its Hasty hostname (`<slug>.hasty.com.br`).
- Product images use optional `imageUrls` (cover with `source`, `thumbnail`, `card`) and `images` (ordered gallery of `{ imageUrls, pixelated }`).

### Coupon quote — `POST /coupon`

**Request:**

```json
{
  "code": "LAUNCH20",
  "items": [
    {
      "productId": "8f2b1c4e-9d3a-4b7c-8e1f-2a3b4c5d6e7f",
      "quantity": 2
    }
  ]
}
```

**Response (`200 OK`):**

```json
{
  "code": "LAUNCH20",
  "discountType": "percent",
  "discountPercent": 20,
  "discountCents": null,
  "productScope": "all",
  "subtotalCents": 5980,
  "eligibleSubtotalCents": 5980,
  "discountAppliedCents": 1196,
  "totalCents": 4784
}
```

Malformed payloads (including `code` outside 1–64 chars after trimming or extra top-level keys) return `400 invalid_coupon_request`. Schema-valid codes rejected on lookup (including codes outside `^[A-Z0-9_-]{2,32}$`) return `422 coupon_unavailable`. Quoting does not identify the buyer, so per-player limits are enforced at `POST /checkout`.

`productScope` says which products the coupon discounts: `all`, `only` (just the products it names) or `except` (every product but them). `eligibleSubtotalCents` is the part of `subtotalCents` it covers: the discount, the fixed-amount cap and the minimum order count only on those lines, and `totalCents` is still `subtotalCents - discountAppliedCents`.

### Checkout & idempotency — `POST /checkout`

- **`playerName`**: `^[A-Za-z0-9_]{2,16}$` (no trimming). Online-mode servers resolve the official Mojang UUID; offline-mode servers derive the UUID from the name.
- **`items`**: 1–50 lines, each `{ productId: UUID, quantity: 1..100 }`. Line order is part of the replay fingerprint.
- **`paymentMethod`**: `"pix"` (default) or `"provider_checkout"`.
- **`couponCode`**: optional, 1–64 chars (normalized to uppercase).

Replace `PRODUCT_ID` with a UUID from `GET /catalog` and keep `ATTEMPT_KEY` for that attempt:

```sh
PRODUCT_ID="8f2b1c4e-9d3a-4b7c-8e1f-2a3b4c5d6e7f"
ATTEMPT_KEY="${ATTEMPT_KEY:-$(uuidgen)}"

curl -i --fail-with-body \
  https://api.hasty.com.br/v1/sdk/storefront/checkout \
  -H "Authorization: Bearer $HASTY_STOREFRONT_API_KEY" \
  -H "Idempotency-Key: $ATTEMPT_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"playerName\": \"Alex\",
    \"items\": [{\"productId\": \"$PRODUCT_ID\", \"quantity\": 1}],
    \"paymentMethod\": \"provider_checkout\"
  }"
```

**Response (`201 Created` on creation, `200 OK` on replay):**

```json
{
  "orderId": "3a9f7c10-5b2e-4d8a-9c6f-1e2d3c4b5a69",
  "status": "pending_payment",
  "totalCents": 2990,
  "currency": "BRL",
  "paymentUrl": "https://rede-aurora.hasty.com.br/pagar/K7x9...",
  "paymentPageToken": "K7x9mP2vQ8wR4tY6uI1oP3aS5dF7gH9jK2lZ4xC6vB8",
  "createdAt": "2026-11-27T18:35:12.000Z",
  "items": [
    {
      "position": 0,
      "name": "Gold VIP (30 days)",
      "unitPriceCents": 2990,
      "quantity": 1
    }
  ]
}
```

- `Idempotency-Key` is scoped per **Minecraft server** (shared across its API keys).
- Replaying the same key with the same player, ordered items, coupon and method returns `200 OK` with the original order's current state.
- Reusing a key with different inputs returns `409 idempotency_key_reuse`.
- Replaying a key matching a `cancelled` or `expired` order returns `422 order_closed` — mint a new key for a fresh order.
- `paymentUrl` and `paymentPageToken` can be `null`. Always persist `orderId` before acting on either, and keep `paymentPageToken` private to the buyer's server-side session.

### Order status & PIX retry

- `GET /orders/:orderId` → `200 OK`: `{ orderId, status, totalCents, paymentUrl, inInventory }`.
- `POST /orders/:orderId/payment` → `201 Created` (same shape): retries PIX payment initialization if a `pix` order is still `pending_payment` with `paymentUrl: null`; otherwise returns the current projection.

### Payment page, gateway selection & PayPal capture

- `GET /pagar/:token` → `200 OK`: `{ server: { name, joinAddress }, order: { reference, playerName, giftRecipientName, status, inInventory, totalCents, discountCents, couponCode, currency, items }, payable, inReview, gateways }`. Also triggers watched provider reconciliation at most once every 15 seconds per open payment.
- `POST /pagar/:token/:gateway` (optional `{ returnPath?: string }`) → `201 Created`: `{ redirectUrl }`. Your server redirects the browser (`303`) to `redirectUrl`.
- `POST /pagar/:token/paypal/capture` (`{ paypalOrderId }`) → `201 Created`: `{ "status": "approved" }` (or `{ "status": null }` when no actionable attempt matches). Payment-attempt statuses are `pending`, `processing`, `approved`, `rejected`, `cancelled`, `expired`, `refunded`, `charged_back` or `null`. Reload the order from Hasty afterwards to show the official status.

### Order status glossary

| `status` | Meaning | Keep polling? |
|---|---|---|
| `pending_payment` | Waiting for buyer payment. | Yes |
| `paid` | Payment recognized by Hasty. | Yes (until delivered) |
| `fulfillment_pending` | Delivery queued for the plugin / inventory. | Yes |
| `fulfilled` | Order completed and delivered. | No |
| `fulfillment_failed` | Delivery failed; show support link and reference. | No |
| `cancelled` | Order cancelled. | No |
| `expired` | Order or payment window expired. | No |
| `refunded` | Payment refunded. | No |
| `charged_back` | Payment disputed (chargeback). | No |

`inInventory: true` indicates an inventory record exists for this order in the player's in-game purchase inventory (delivery reached the inventory, including items already redeemed or later revoked). Check `fulfillment_failed`, `refunded` and `charged_back` before showing a generic inventory-delivered banner.

---

## Payments, returns and delivery

### Choosing a payment flow

| Flow | `paymentMethod` | Checkout response | Your server's role |
|---|---|---|---|
| **Hosted payment page (recommended)** | `"provider_checkout"` | `paymentUrl` + `paymentPageToken` | Redirect (`303`) to `paymentUrl`. |
| **Custom gateway chooser** | `"provider_checkout"` | `paymentUrl` + `paymentPageToken` | Store `paymentPageToken` in session, redirect to `/orders/<orderId>`, render `gateways` and redirect on pick. |
| **Direct PIX** | `"pix"` (default) | `paymentUrl` (or `null`), `paymentPageToken: null` | Open `paymentUrl` or offer a button calling `retryPayment(orderId)`. |

> Every paid order requires an active Mercado Pago connection on the server, even when PayPal or Asaas are also enabled. Zero-total orders complete without opening an external payment.

### Custom gateway chooser routes

Set `SHOP_HAS_RETURN_ORIGIN=true` on your server only when your API key has a registered return origin. Example Express-style handlers:

```js
import { StorefrontApiError } from 'hasty-sdk';
import { shop } from './hasty.js';

const USE_CUSTOM_RETURN =
  process.env.SHOP_HAS_RETURN_ORIGIN === 'true';

// GET /orders/:orderId — receipt, PayPal capture and gateway list
export async function showReceipt(req, res, session) {
  const { orderId } = req.params;
  const saved = session.orders.get(orderId);
  if (!saved) {
    return res.status(404).send('Receipt not found.');
  }

  const token = saved.paymentPageToken;

  if (token && req.query.PayerID && req.query.token) {
    await shop.capturePayPal(token, String(req.query.token));
    return res.redirect(303, `/orders/${orderId}`);
  }

  if (token) {
    const page = await shop.getPaymentPage(token);
    return res.render('receipt', {
      orderId,
      reference: page.order.reference,
      status: page.order.status,
      inInventory: page.order.inInventory,
      totalCents: page.order.totalCents,
      payable: page.payable,
      inReview: page.inReview,
      gateways: page.payable && !page.inReview ? page.gateways : [],
    });
  }

  const order = await shop.getOrderStatus(orderId);
  return res.render('receipt', {
    orderId,
    reference: order.orderId.slice(0, 8).toUpperCase(),
    status: order.status,
    inInventory: order.inInventory,
    totalCents: order.totalCents,
    paymentUrl: order.paymentUrl,
    payable: order.status === 'pending_payment',
    inReview: false,
    gateways: [],
  });
}

// POST /orders/:orderId/pay — open the chosen gateway
export async function handleChooseGateway(req, res, session) {
  const { orderId } = req.params;
  const gateway = String(req.body.gateway ?? '');
  const saved = session.orders.get(orderId);
  if (!saved?.paymentPageToken) {
    return res.status(404).send('Order not found.');
  }

  const options = USE_CUSTOM_RETURN
    ? { returnPath: `/orders/${orderId}` }
    : {};

  try {
    const { redirectUrl } = await shop.chooseGateway(
      saved.paymentPageToken,
      gateway,
      options,
    );
    return res.redirect(303, redirectUrl);
  } catch (error) {
    if (error instanceof StorefrontApiError && error.status === 409) {
      return res.redirect(303, `/orders/${orderId}`);
    }
    throw error;
  }
}
```

- Picking the **same gateway** with the **same return URL** reuses the open attempt when still eligible.
- Switching gateways or return URLs closes the previous attempt and opens a new one, refusing the switch (`409` or `502`) if the provider may already have taken payment.

### Custom return origin (`returnPath`)

Omit `returnPath` to return buyers to Hasty's hosted page. To return buyers directly to your site:

1. Register your shop's HTTPS origin when creating the key in **Settings → API Keys**.
2. Pass `returnPath` starting with `/`, at most **1,024 characters**, using segments made only of `A-Z`, `a-z`, `0-9`, `.`, `_`, `~` or `-` (such as `/orders/<uuid>`). Queries (`?`), fragments (`#`), `.` or `..` segments, empty interior segments (`//`), percent-encoding (`%`), absolute URLs and extra option keys are rejected with `400 invalid_return_path`. Missing key origin returns `400 return_origin_required`.
3. Keep `returnPath` consistent across retries for the same order.

HTTP return origins are accepted only for loopback addresses (`localhost`, `127.0.0.1`, `[::1]`) on a development backend (`NODE_ENV=development`).

### Provider return handling

Never treat URL query parameters as proof of payment — always read Hasty's API for authoritative state:

| Provider | Example return query | Action |
|---|---|---|
| **Mercado Pago** | `?collection_status=approved&external_reference=<orderId>` or `?collection_status=pending` | Load receipt from session and query Hasty. Treat `approved`, `pending` and `in_process` as a "confirming payment" hint. |
| **Asaas** | `?asaas=success`, `?asaas=cancel` or `?asaas=expired` | Load receipt from session and query Hasty. Re-offer gateways on `cancel`/`expired` when `payable && !inReview`. |
| **PayPal** | `?token=5O190127TN364715T&PayerID=EXAMPLE` (approved) or `?token=...` (cancelled) | Keep PayPal's `token` query param distinct from Hasty's `paymentPageToken`. When both `PayerID` and `token` exist, call `capturePayPal(paymentPageToken, req.query.token)` server-side and `303`-redirect to the clean receipt URL. |

### Receipt polling

Expose a session-checked `GET /orders/:orderId/status` route on your server. Use `getPaymentPage(token)` when a pending order has a saved `paymentPageToken` (to trigger watched provider reconciliation at most once every 15s) and `getOrderStatus(orderId)` otherwise, forwarding upstream `429` and `Retry-After`:

```js
import { StorefrontApiError } from 'hasty-sdk';
import { shop } from './hasty.js';

export async function getReceiptStatus(req, res, session) {
  const { orderId } = req.params;
  const saved = session.orders.get(orderId);
  if (!saved) {
    return res.status(404).json({ error: 'not_found' });
  }

  try {
    if (saved.paymentPageToken) {
      const page = await shop.getPaymentPage(saved.paymentPageToken);
      return res.json({
        status: page.order.status,
        inInventory: page.order.inInventory,
      });
    }
    const order = await shop.getOrderStatus(orderId);
    return res.json({
      status: order.status,
      inInventory: order.inInventory,
    });
  } catch (error) {
    if (error instanceof StorefrontApiError && error.status === 429) {
      if (error.retryAfter) res.set('retry-after', error.retryAfter);
      return res.status(429).end();
    }
    throw error;
  }
}
```

In the browser on your receipt page, poll every 5–10 seconds while the tab is visible and apply backoff on `429` or transient failures:

```js
const TERMINAL = new Set([
  'fulfilled',
  'fulfillment_failed',
  'cancelled',
  'expired',
  'refunded',
  'charged_back',
]);

function retryDelayMs(header, fallbackMs) {
  if (!header) return fallbackMs;
  if (/^\d+$/.test(header)) {
    return Math.max(5000, Number(header) * 1000);
  }
  const at = Date.parse(header);
  return Number.isFinite(at)
    ? Math.max(5000, at - Date.now())
    : fallbackMs;
}

export function startReceiptPolling(orderId, onUpdate) {
  let backoffMs = 5000;

  async function poll() {
    let nextMs = 5000;
    if (!document.hidden) {
      try {
        const res = await fetch(`/orders/${orderId}/status`);
        if (res.status === 429) {
          backoffMs = Math.min(backoffMs * 2, 60000);
          const header = res.headers.get('retry-after');
          nextMs = retryDelayMs(header, backoffMs);
        } else if (res.ok) {
          backoffMs = 5000;
          const order = await res.json();
          onUpdate(order);
          if (order.inInventory || TERMINAL.has(order.status)) return;
        } else if (res.status === 404) {
          return;
        } else {
          backoffMs = Math.min(backoffMs * 2, 60000);
          nextMs = backoffMs;
        }
      } catch {
        backoffMs = Math.min(backoffMs * 2, 60000);
        nextMs = backoffMs;
      }
    }
    setTimeout(poll, nextMs);
  }

  setTimeout(poll, 5000);
}
```

---

## Credentials, errors and recovery

### Key hygiene & zero-downtime rotation

- Store `HASTY_STOREFRONT_API_KEY` in a server environment variable or secrets manager; redact keys, `paymentPageToken` and payer data from logs and error trackers.
- Scope one named key per environment. The console shows the prefix (`hsf_…`) and last-used date.
- An API key covers the entire Minecraft server; your receipt routes must enforce buyer ownership.
- When SDK access is disabled for a server, the next authenticated request returns `403 storefront_sdk_disabled`. Existing keys remain visible in **Settings → API Keys** only so managers can revoke them, and unrevoked keys resume working if access is turned back on.
- **Zero-downtime rotation:** create a second key with the same return origin → deploy it → confirm `GET /catalog` returns `200 OK` → revoke the old key permanently.

### Rate limits

All keys for one Minecraft server share these 1-minute budgets:

| Layer | Limit | Scope |
|---|---|---|
| Authenticated reads (`GET` / `HEAD`) | **1,200 / min** | Per Minecraft server |
| Authenticated writes (`POST`) | **120 / min** | Per Minecraft server |
| Pre-auth API limiter (`sdk_address`) | **3,000 / min** | Per web server IP |
| Edge (nginx) | **100 req/s** (burst 1,000), **300 connections** | Per web server IP |

Durable API responses include `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (seconds) and `Retry-After` on `429`. Pre-auth rejections (`sdk_address`) return `429` or `503` without a JSON `code`, in-process burst-bucket rejections may omit `RateLimit-Reset`, and nginx edge rejections omit API rate-limit headers — always fall back to exponential backoff when `Retry-After` is absent.

### Error handling

Catch `StorefrontApiError` (`status`, `code`, `message`, `retryAfter`), `TimeoutError` (`error?.name === 'TimeoutError'`) and `TypeError` (invalid local arguments or `fetch` transport failures):

| Status / Error | Code (`code`) | Cause and recovery |
|---|---|---|
| `400` | `invalid_idempotency_key`, `invalid_checkout_request`, `invalid_coupon_request`, `invalid_resource_id` | Check field formats, quantities (1–100), UUIDs and `Idempotency-Key`. |
| `400` | `invalid_return_path`, `return_origin_required` | Verify `returnPath` follows the plain-path rules (`/orders/...`) and the key has a registered HTTPS return origin. |
| `401` | `invalid_storefront_key` | Check `HASTY_STOREFRONT_API_KEY` and revocation status. |
| `403` | `storefront_sdk_disabled` | SDK access is disabled for this Minecraft server. |
| `404` | `storefront_not_found`, `order_not_found`, `payment_page_not_found` | Order or token does not exist or belongs to another store. |
| `409` | `idempotency_key_reuse` | Key was reused with different inputs. Recover the saved attempt or generate a new key. |
| `409` | `order_not_payable` | Order is no longer payable. Reload the receipt. |
| `409` | `payment_in_review` | Payment is under provider review. Wait for reconciliation and reload. |
| `409` | `payment_choice_in_progress` | Another gateway pick is still opening. Retry in a few seconds. |
| `409` | `payment_gateway_unavailable` | Gateway not eligible for this order. Reload `getPaymentPage`. |
| `409` | `payment_connection_reauthorization_required` | Merchant must reconnect the payment provider in the console. |
| `422` | `product_not_available`, `player_not_found`, `store_subscription_required`, `payment_setup_required` | Business error. Refresh catalog, check player name or show the returned message. |
| `422` | `order_closed` | Replayed key belongs to a cancelled or expired order. Mint a new key. |
| `422` | `coupon_unavailable` | Coupon rejected (see reasons below). Leave cart editable. |
| `429` | `rate_limited` (authenticated guard) or absent (`sdk_address` / nginx) | Honor `Retry-After` when present and back off exponentially. |
| `500` | `player_identity_unavailable`, `checkout_operation_failed` | Temporary failure. Replay checkout with the same payload and `Idempotency-Key`. |
| `502` | `payment_provider_unavailable` | Upstream gateway failure. Reload the order before retrying. |
| `503` / `504` | `request_protection_unavailable` (authenticated guard) or absent (`sdk_address` / edge) | Temporary outage or edge timeout. Retry reads with backoff and replay checkout with the original `Idempotency-Key`. |
| SDK `TimeoutError` | — | `timeoutMs` elapsed. Replay checkout with the original payload and `Idempotency-Key`. |
| SDK `invalid_response` | `invalid_response` | `2xx` response lacked valid JSON. Replay checkout with the original payload and `Idempotency-Key`. |

#### Coupon rejection reasons (`422 coupon_unavailable`)

Raw HTTP responses include `{ code: "coupon_unavailable", reason, couponCode, message }`:

| `reason` | Meaning |
|---|---|
| `not_found` | Code does not exist or does not match `^[A-Z0-9_-]{2,32}$`. |
| `inactive` | Coupon is disabled in the console. |
| `not_started` | Coupon start date has not arrived yet. |
| `expired` | Coupon has expired. |
| `exhausted` | Total usage cap reached. |
| `player_limit` | Player reached their personal usage cap (enforced at checkout). |
| `below_minimum` | The cart lines the coupon covers are below its minimum order value. |
| `no_eligible_items` | None of the cart's products is covered by the coupon (`only`/`except` coupons). |

### Recovering an interrupted checkout

1. **Timeout before receiving `orderId`:** replay the exact same payload with the original `Idempotency-Key` to recover the committed order (`200 OK`) without duplicates.
2. **Direct-PIX order with `paymentUrl: null`:** save `orderId`, take the buyer to the receipt and call `retryPayment(orderId)`.
3. **Cart edited after failure:** mint a new `Idempotency-Key` (or derive the key from the updated payload) before calling `checkout()`.

### Pre-launch checklist

- [ ] Tested catalog, coupon, checkout, payment and delivery end-to-end in a test environment.
- [ ] Verified duplicate submits with the same cart return one `orderId`.
- [ ] Verified changing items, player name or coupon generates a new `Idempotency-Key`.
- [ ] Verified rejected coupons keep the cart editable.
- [ ] Verified refreshing after provider return (including PayPal) does not re-capture or break the receipt.
- [ ] Verified buyers cannot access another session's `/orders/<id>`.
- [ ] Verified keys, `paymentPageToken` and payer details are redacted from logs and absent from client bundles.
