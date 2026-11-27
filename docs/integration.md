# Build your own storefront

Your shop can sell from the same catalog as the hosted storefront and Minecraft plugin. Your application owns the page, cart and buyer session. Hasty calculates prices, observes payment and places the purchase in the player's in-game inventory.

## Connect your web server
1. Select the Minecraft server in the merchant console and open **Settings → Storefront API keys**. If access is disabled, request access from Hasty.
2. Create a key named for your deployment. To use your own payment return page, enter your shop's HTTPS origin, such as `https://shop.example.com`.
3. Copy the key at creation and store it in the web server's `HASTY_STOREFRONT_API_KEY` environment variable. The buyer's browser calls your routes. Your server calls Hasty.

Test the catalog from the server:

```sh
curl --fail-with-body https://api.hasty.com.br/v1/sdk/storefront/catalog \
  -H "Authorization: Bearer $HASTY_STOREFRONT_API_KEY"
```

The key identifies one store. Each product has an ID and an integer BRL price in cents. Group products by category, use their gallery images and display the Hasty credit when the catalog sets `showHastyAttribution`.

## First checkout
During private access install the distribution archive supplied by Hasty with `npm install ./hasty-storefront-sdk-0.1.0.tgz`. Developers with SDK repository access can build the archive by running `npm ci` and `npm pack` from its root. The client uses ES modules.

```js
import { createStorefrontClient } from '@hasty/storefront-sdk';

const shop = createStorefrontClient({
  apiKey: process.env.HASTY_STOREFRONT_API_KEY,
});

export async function buy(cart, playerName, attemptKey) {
  return shop.checkout({
    playerName,
    items: cart,
    paymentMethod: 'provider_checkout',
  }, attemptKey);
}
```

Generate the first attempt key with `crypto.randomUUID()` and keep it with the cart in the buyer's session. Each item carries a `productId` and `quantity`. Save the returned `orderId` in that session before redirecting to `paymentUrl`. If the total is zero, proceed to order tracking. For your own gateway selection page see [Payments and returns](#payments-returns-and-delivery).

A working shop ships in the SDK repository at `examples/storefront.mjs`. With Node 24 and the environment variable set, run `npm ci`, then `npm run example` and open `http://localhost:8080`. Try a multi-item cart, coupon preview, gateway selection and receipt refresh. The example keeps buyer sessions in memory for 24 hours. Persist buyer-to-order ownership in a production application.

[API reference](#storefront-api-reference) · [Errors and operations](#credentials-errors-and-recovery)

# Storefront API reference

Base URL: `https://api.hasty.com.br/v1/sdk/storefront`. Every request includes `Authorization: Bearer <storefront key>`. For POST requests with a body, send JSON with `Content-Type: application/json`. In the table, paths are relative to the base URL. All SDK methods accept an optional final `AbortSignal`.

| HTTP | JavaScript | Body fields | Result fields |
|---|---|---|---|
| GET `/catalog` | `getCatalog()` | — | `server, categories, products, theme, showHastyAttribution, updatedAt` |
| POST `/coupon` | `quoteCoupon(input)` | `code, items` | `subtotalCents, discountAppliedCents, totalCents` |
| POST `/checkout` | `checkout(input, key)` | `playerName, items, paymentMethod?, couponCode?` | `orderId, status, totalCents, currency, items, paymentUrl, paymentPageToken, createdAt` |
| GET `/orders/:id` | `getOrderStatus(id)` | — | `orderId, status, totalCents, paymentUrl, inInventory` |
| POST `/orders/:id/payment` | `retryPayment(id)` | — | `orderId, status, totalCents, paymentUrl, inInventory` |
| GET `/pagar/:token` | `getPaymentPage(token)` | — | `server, order, payable, inReview, gateways` |
| POST `/pagar/:token/:gateway` | `chooseGateway(token, gateway, options)` | `{ returnPath? }` | `redirectUrl` |
| POST `/pagar/:token/paypal/capture` | `capturePayPal(token, paypalOrderId)` | `paypalOrderId` | `status` |

## Cart and coupon
Use UUIDs from the catalog and whole quantities from 1 to 100. Send 1–50 cart lines. A player name is 2–16 ASCII letters, digits or underscores. The API resolves the player and calculates prices from its own catalog. Catalog products can have a null category, an optional image gallery, or no pictures. Display a fallback image for those products.

A coupon quote previews the cart before the player pays. Display `discountAppliedCents` and `totalCents`. Include the accepted code again at checkout. Checkout rechecks product availability, the coupon and its limits for this player.

## Create and replay an order
Use the actual product UUID from your catalog and a saved attempt key in this example:

```sh
curl --fail-with-body https://api.hasty.com.br/v1/sdk/storefront/checkout \
  -H "Authorization: Bearer $HASTY_STOREFRONT_API_KEY" \
  -H "Idempotency-Key: $ATTEMPT_KEY" -H 'Content-Type: application/json' \
  --data '{"playerName":"Alex","items":[{"productId":"11111111-2222-4333-8444-555555555555","quantity":1}],"paymentMethod":"provider_checkout"}'
```

A new order returns HTTP 201. A replay with the same input returns HTTP 200 and the original order ID. Send a fresh key after a material change to the cart, coupon, player or method. Keys must be nonempty, at most 128 characters and free of control characters. The optional payment method is `pix` by default, or `provider_checkout` for gateway selection.

`paymentUrl` and `paymentPageToken` can be null. Save the order before acting on either. The token is for this order's payment page. Keep it in the buyer's server-side session. Use the order UUID to track inventory delivery.

# Payments, returns and delivery

## Hosted and merchant payment pages
At checkout, `pix` requests PIX payment. `provider_checkout` opens Hasty's gateway-selection flow. For the hosted flow, redirect the browser to the order's `paymentUrl`. Keep a link to your own receipt so the player can revisit it.

For a merchant-built payment page, save the returned Hasty `paymentPageToken` with the order in the buyer's session. On every visit verify the buyer owns that receipt. Read `getPaymentPage` and render the available gateways. Eligibility can change while a player is choosing. When the player submits their choice, pass the gateway ID supplied by this response.

```js
const page = await shop.getPaymentPage(order.paymentPageToken);
if (page.payable && !page.inReview && page.gateways.some(g => g.id === choice)) {
  const { redirectUrl } = await shop.chooseGateway(order.paymentPageToken, choice, {
    returnPath: '/orders/' + order.orderId,
  });
  // HTTP 303 → redirectUrl
}
```

Register the HTTPS origin for this key in the console at key creation. Pass a path starting with a single slash and ordinary path segments. For example, `/orders/<uuid>` works. Queries, fragments, dot segments, encoded characters and absolute URLs are rejected. Omitting `returnPath` uses Hasty's hosted return page. Keep the same path when retrying an attempt because the provider can reuse its original checkout. Test custom returns on an HTTPS deployment; for local development the hosted flow works without registering an origin.

## When the provider returns
- **Mercado Pago and Asaas.** Load the receipt from the buyer session, fetch the payment page again and show the API's current order status. A success parameter in the browser URL is only a navigation signal.
- **PayPal.** On an approval return with both `PayerID` and `token`, call `capturePayPal(savedHastyPageToken, returnedPayPalToken)` on your server. Redirect to the clean receipt path after capture. Refresh the page state before offering another payment.
- **Cancelled or interrupted payment.** Reload the order and payment page. Offer the available gateways when `payable` is true and `inReview` is false. If a pending PIX order is missing a payment URL, `retryPayment(orderId)` can recover the payment for that order.

## Reading the receipt
Show the total and reference from Hasty. While payment is pending, poll every few seconds, pause when the tab is hidden and obey `Retry-After`. For a payment-page checkout, refreshing the page also gives Hasty a chance to reconcile a pending attempt with the gateway.

`paid` and `fulfillment_pending` mean payment has been recognized. Show the purchase as available in Minecraft when `inInventory` is true. The player can redeem it in the game. Stop polling when delivery completes, fails, or the order becomes `cancelled`, `expired`, `refunded` or `charged_back`. For `fulfillment_failed`, show the merchant's support link and the order reference.

# Credentials, errors and recovery

## Credentials and access
The merchant stores the secret in a server-side deployment variable. Keep it out of browser bundles, source control, analytics, error reports and request logs. Scope each environment to its own named key. The console shows the prefix and last use for identification. To rotate, create a second key with the same return origin, deploy it, check catalog access, then revoke the old key. A revoked key cannot authenticate again.

Hasty sets SDK eligibility per server. An explicit allow or deny takes precedence over the platform's Pro default. Disabling access takes effect on the next authenticated request. An API key authorizes requests for the whole server. Your own receipt route must still check which buyer may view that order.

## Handling failures
Catch `StorefrontApiError` and use its numeric `status`, optional `code` and raw `retryAfter` header. A network error or abort is a fetch error. For a timeout after checkout, retry the exact payload with its original key.

| Response | Action |
|---|---|
| 400 | Check field formats, quantities and the idempotency header. For a custom return, verify the registered origin and path. |
| 401 `invalid_storefront_key` | Check the server secret and whether the key was revoked. |
| 403 `storefront_sdk_disabled` | Check that this Minecraft server has SDK access. |
| 404 | Check the order or payment token and that the key belongs to its store. |
| 409 `idempotency_key_reuse` | A different checkout used that key. Recover the saved attempt or start a new cart. |
| 409 `payment_in_review` | Wait for reconciliation and reload the receipt. |
| 422 | Refresh the product or coupon, check the player's identity and the merchant's payment setup. Show the returned business error. |
| 429 | Honor `Retry-After` in seconds, then resume. Authenticated budgets are shared across keys for one server. |
| 502 or 503 | Retry reads with backoff. For a payment, recover the existing order before starting another attempt. |

## Before launch
Run a complete test with your payment provider's test environment where supported. Verify a duplicate submit produces one order ID, a changed cart gets a new attempt key, a declined coupon leaves the cart editable, a provider return survives refresh, and a buyer cannot open another buyer's receipt. Confirm delivery from Hasty's order status. Store the order reference for support and redact keys, payment tokens and payer details from diagnostics.
