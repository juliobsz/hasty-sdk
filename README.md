# Hasty Storefront SDK

Build a custom shop on the same catalog, checkout and delivery system as Hasty's hosted Minecraft storefront. This ESM TypeScript client runs on your web server. Each API key identifies one eligible Minecraft server.

## Start the reference shop

Use Node 24. Set `HASTY_STOREFRONT_API_KEY` in your server environment, then run:

```sh
npm ci
npm run example
```

Visit `http://localhost:8080`. Select items, enter the player's name, preview a coupon and open the receipt. The hosted payment link works with the key alone. For custom gateway returns, put the example behind an HTTPS reverse proxy, set `SHOP_ORIGIN` to its public origin and register that origin when issuing the key. Restarting the example clears its in-memory buyer sessions. Production shops should persist them.

## Use it in another project

Run `npm pack` in this repository. Install the generated tarball from your storefront project with `npm install /path/to/hasty-sdk-0.1.1.tgz`. The archive contains the client, TypeScript declarations, integration guide and sample server. The npm registry release is pending.

```ts
import { createStorefrontClient } from 'hasty-sdk';

const shop = createStorefrontClient({ apiKey: process.env.HASTY_STOREFRONT_API_KEY! });
const catalog = await shop.getCatalog();
```

## Custom gateway chooser

Create the order with `paymentMethod: 'provider_checkout'` and keep its `paymentPageToken` in the buyer's server-side session. If the token is null, show the order status. Otherwise render one choice per gateway returned by the SDK:

```ts
const gateways = await shop.getAvailableGateways(token);
// On the buyer's form submission:
const { redirectUrl } = await shop.chooseGateway(token, selectedGatewayId, {
  returnPath: '/orders/' + orderId,
});
```

Send a 303 to `redirectUrl`. The provider collects payment and returns the buyer to the origin registered on the key. The integration guide covers PayPal capture and receipt updates.

[Read the integration guide](docs/integration.md) for the HTTP reference, checkout idempotency, hosted and merchant payment flows, buyer session handling, key rotation and errors. [Run the reference implementation](examples/storefront.mjs) for a complete purchase and receipt flow.

For local API development, set `apiBase` on the client or `HASTY_API_BASE` in the example to `http://localhost:3001/v1`. Run `npm test` for the client tests.
