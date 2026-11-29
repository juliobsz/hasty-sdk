import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createStorefrontClient, StorefrontApiError } from 'hasty-sdk';

// Small single-process reference shop. Use durable, expiring buyer sessions for a deployment.
const port = Number(process.env.PORT || 8080);
const origin = new URL(process.env.SHOP_ORIGIN || 'http://localhost:' + port).origin;
const merchantPayments = process.env.HASTY_PAYMENT_MODE === 'merchant';
const merchantReturns = origin.startsWith('https:') || process.env.HASTY_RETURN_ORIGIN === origin;
const shop = createStorefrontClient({
  apiKey: process.env.HASTY_STOREFRONT_API_KEY,
  apiBase: process.env.HASTY_API_BASE,
});
const sessions = new Map();
const ttl = 24 * 60 * 60 * 1000;
setInterval(() => {
  for (const [id, session] of sessions) if (session.expires <= Date.now()) sessions.delete(id);
}, 60_000).unref();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function buyer(req) {
  const id = /(?:^|; )shop_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const current = sessions.get(id);
  if (current && current.expires > Date.now()) return current;
}

function startCart(res) {
  if (sessions.size >= 10000) fail(503, 'Shop is busy');
  const nextId = randomBytes(32).toString('hex');
  const session = { id: nextId, orders: new Map(), expires: Date.now() + ttl };
  sessions.set(nextId, session);
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  res.setHeader('set-cookie', 'shop_session=' + nextId + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400' + secure);
}

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, c => escapes[c]);
const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

function html(res, title, body) {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title>
<style>body{font:1.1rem system-ui;max-width:46rem;margin:3rem auto;padding:0 1rem}label,li{display:block;margin:1rem 0}input,button{padding:.5rem}button{cursor:pointer}small{display:block}</style>
<main><h1>${escape(title)}</h1>${body}</main></html>`);
}

let cachedCatalog;
let catalogFreshUntil = 0;
let catalogRequest;

async function getCatalog() {
  if (Date.now() < catalogFreshUntil) return cachedCatalog;
  catalogRequest ??= shop.getCatalog().then(catalog => {
    cachedCatalog = catalog;
    catalogFreshUntil = Date.now() + 60_000;
    return catalog;
  }).finally(() => { catalogRequest = undefined; });
  return catalogRequest;
}

async function cart(res, values = new URLSearchParams(), quote) {
  const catalog = await getCatalog();
  const fields = catalog.products.map(product => `<label>${escape(product.name)} · ${money(product.priceCents)}
    <input aria-label="Quantity for ${escape(product.name)}" type="number" min="0" max="100" name="item:${escape(product.id)}" value="${escape(values.get('item:' + product.id) || '0')}">
    <small>${escape(product.description)}</small></label>`).join('');
  html(res, catalog.server.name, `<form method="post" action="/checkout">
    <input type="hidden" name="attempt" value="${escape(values.get('attempt') || randomUUID())}">
    ${fields}<label>Minecraft player <input name="playerName" pattern="[A-Za-z0-9_]{2,16}" required value="${escape(values.get('playerName') || '')}"></label>
    <label>Coupon <input name="coupon" maxlength="64" value="${escape(values.get('coupon') || '')}"></label>
    <button formaction="/quote">Quote coupon</button> <button>Place order</button>
    ${quote ? '<p>Discount: ' + money(quote.discountAppliedCents) + ' · Total: ' + money(quote.totalCents) + '</p>' : ''}
    </form>${catalog.showHastyAttribution ? '<p>Powered by Hasty</p>' : ''}`);
}

async function form(req) {
  if (req.headers.origin !== origin) fail(403, 'Open the form on this shop');
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') fail(415, 'Expected a form');
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 16384) fail(413, 'Cart is too large');
    parts.push(part);
  }
  return new URLSearchParams(Buffer.concat(parts).toString());
}

function redirect(res, to) {
  res.writeHead(303, { location: to });
  res.end();
}

const terminalStatuses = ['fulfilled', 'fulfillment_failed', 'cancelled', 'expired', 'refunded', 'charged_back'];

function receiptPolling(path) {
  return `<script>
    const startDelay = 5000;
    let backoff = startDelay;
    async function poll() {
      let delay = startDelay;
      if (!document.hidden) {
        try {
          const response = await fetch(${JSON.stringify(path + '/status')});
          if (response.status === 429) {
            const retryAfter = response.headers.get('retry-after');
            const wait = /^\\d+$/.test(retryAfter ?? '') ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
            backoff = Math.min(backoff * 2, 60000);
            delay = Number.isFinite(wait) ? Math.max(startDelay, wait) : backoff;
          } else if (response.ok) {
            backoff = startDelay;
            const order = await response.json();
            document.getElementById('order-status').textContent = order.status;
            document.getElementById('order-payment').hidden = order.status !== 'pending_payment';
            document.getElementById('order-delivered').hidden = !order.inInventory;
            if (order.inInventory || ${JSON.stringify(terminalStatuses)}.includes(order.status)) return;
          } else if (response.status === 404) {
            return;
          }
        } catch {
          delay = 10000;
        }
      }
      setTimeout(poll, delay);
    }
    setTimeout(poll, startDelay);
  </script>`;
}

async function serve(req, res) {
  const url = new URL(req.url, origin);
  const session = buyer(req);
  if (req.method === 'GET' && url.pathname === '/') {
    if (session) return cart(res);
    return html(res, 'Shop', '<form method="post" action="/cart"><button>Start a cart</button></form>');
  }
  if (req.method === 'POST' && url.pathname === '/cart') {
    await form(req);
    if (!session) startCart(res);
    return redirect(res, '/');
  }
  if (req.method === 'POST' && ['/quote', '/checkout'].includes(url.pathname)) {
    if (!session) fail(403, 'Start a cart on this shop');
    const values = await form(req);
    const items = Array.from(values)
      .filter(([name, value]) => name.startsWith('item:') && Number(value) > 0)
      .map(([name, value]) => ({ productId: name.slice(5), quantity: Number(value) }));
    if (!items.length) fail(400, 'Select at least one item');
    const couponCode = values.get('coupon')?.trim();
    if (url.pathname === '/quote') return cart(res, values, await shop.quoteCoupon({ code: couponCode, items }));
    const input = { playerName: values.get('playerName'), items, couponCode: couponCode || undefined, paymentMethod: 'provider_checkout' };
    // An unchanged resubmission of this form by this buyer always replays the same order.
    const key = createHash('sha256').update(JSON.stringify([session.id, values.get('attempt'), input])).digest('hex');
    const order = await shop.checkout(input, key);
    session.orders.set(order.orderId, order.paymentPageToken);
    return redirect(res, '/orders/' + order.orderId);
  }
  const receipt = /^(\/orders\/([a-f0-9-]{36}))(\/status)?$/.exec(url.pathname);
  if (!receipt || !session?.orders.has(receipt[2])) fail(404, 'Receipt not found for this buyer');
  const [, path, id, poll] = receipt;
  if (poll) {
    if (req.method !== 'GET') fail(405, 'Method not allowed');
    const { status, inInventory } = await shop.getOrderStatus(id);
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ status, inInventory }));
  }
  const token = session.orders.get(id);
  const useChooser = merchantPayments && Boolean(token);
  if (req.method === 'POST') {
    const values = await form(req);
    if (!useChooser && values.has('retry')) {
      await shop.retryPayment(id);
      return redirect(res, path);
    }
    if (!useChooser) fail(400, 'No gateway selection for this order');
    const gateway = values.get('gateway');
    if (!gateway) fail(400, 'Select a gateway');
    const payment = await shop.chooseGateway(token, gateway, merchantReturns ? { returnPath: path } : {});
    return redirect(res, payment.redirectUrl);
  }
  if (req.method !== 'GET') fail(405, 'Method not allowed');
  if (useChooser && merchantReturns && url.searchParams.has('PayerID') && url.searchParams.has('token')) {
    await shop.capturePayPal(token, url.searchParams.get('token'));
    return redirect(res, path);
  }
  const status = await shop.getOrderStatus(id);
  const paying = status.status === 'pending_payment';
  let payment = '';
  if (paying) {
    if (useChooser) {
      const gateways = await shop.getAvailableGateways(token);
      const buttons = gateways.map(g => `<button name="gateway" value="${escape(g.id)}">${escape(g.name)}</button>`).join(' ');
      if (buttons) payment = `<form method="post" action="${path}">${buttons}</form>`;
    } else if (status.paymentUrl) {
      payment = `<p><a href="${escape(status.paymentUrl)}">Open payment page</a></p>`;
    } else {
      payment = `<form method="post" action="${path}"><button name="retry">Retry payment</button></form>`;
    }
  }
  const watching = !status.inInventory && !terminalStatuses.includes(status.status);
  html(res, 'Order ' + id.slice(0, 8), `<p>${money(status.totalCents)} · <span id="order-status" aria-live="polite">${escape(status.status)}</span></p>
    <p id="order-delivered"${status.inInventory ? '' : ' hidden'}>Your purchase is in your game inventory.</p>
    <div id="order-payment">${payment}</div><p><a href="${path}">Refresh receipt</a> · <a href="/">Shop</a></p>
    ${watching ? receiptPolling(path) : ''}`);
}

createServer(async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'same-origin');
  try { await serve(req, res); }
  catch (error) {
    res.statusCode = error.status >= 400 ? error.status : error.name === 'TimeoutError' ? 504 : 502;
    if (error instanceof StorefrontApiError && error.retryAfter) res.setHeader('retry-after', error.retryAfter);
    html(res, 'Request failed', '<p>' + escape(error.status ? error.message : 'Could not reach the store') + '</p><p>Go back to retry the same cart.</p>');
  }
}).listen(port, '127.0.0.1', () => console.log('Shop ready at ' + origin));
