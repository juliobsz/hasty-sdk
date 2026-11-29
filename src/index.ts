import type {
  StorefrontCatalogView,
  StorefrontCheckoutInput,
  StorefrontCouponInput,
  StorefrontCouponQuote,
  StorefrontOrderStatusView,
  StorefrontOrderView,
  StorefrontPaymentPage,
} from './contracts.js';

export type * from './contracts.js';

export class StorefrontApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    message: string,
    public readonly retryAfter: string | null,
  ) {
    super(message);
    this.name = 'StorefrontApiError';
  }
}

export interface StorefrontOptions {
  apiKey: string;
  /** Absolute v1 API base, including its version path. */
  apiBase?: string;
  /** Request and response-body timeout in milliseconds. Defaults to 30,000. */
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

function orderPath(orderId: string): string {
  if (typeof orderId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
    throw new TypeError('Expected an order UUID');
  }
  return 'orders/' + orderId;
}

function paymentPath(token: string): string {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new TypeError('Expected a Hasty payment page token');
  }
  return 'pagar/' + token;
}

/** Construct once on the merchant server. A storefront credential identifies exactly one store. */
export function createStorefrontClient({
  apiKey,
  apiBase = 'https://api.hasty.com.br/v1',
  timeoutMs = 30_000,
  fetch: transport = globalThis.fetch,
}: StorefrontOptions) {
  // A missing or malformed key is a configuration error: fail where the client is built.
  if (typeof apiKey !== 'string' || !apiKey || /\s/.test(apiKey)) throw new TypeError('Expected a storefront API key');
  // Node's timers take whole milliseconds up to 2^31 - 1; anything else fires at once or fails later.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) throw new TypeError('Expected timeoutMs as whole milliseconds from 1 to 2147483647');
  const root = new URL(apiBase);
  if (root.protocol !== 'https:' && !(root.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(root.hostname))) {
    throw new TypeError('Use HTTPS or a local loopback HTTP address for the API');
  }
  root.pathname = root.pathname.replace(/\/+$/, '') + '/sdk/storefront/';
  root.search = '';
  root.hash = '';

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('authorization', 'Bearer ' + apiKey);
    if (init.method === 'POST') headers.set('content-type', 'application/json');
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    signal.throwIfAborted();
    const response = await transport(new URL(path, root), {
      ...init, headers, signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
    const retryAfter = response.headers.get('retry-after');
    // A body that stops arriving is a network failure (or the timeout), never a malformed answer; on an
    // error status the status alone is still worth reporting.
    let text = '';
    try {
      text = await response.text();
    } catch (error) {
      if (response.ok) throw error;
    }
    let body: { code?: unknown; message?: unknown } | null = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch { /* Reported below for a success; an error status stands on its own. */ }
    if (response.ok && body === null) {
      throw new StorefrontApiError(response.status, 'invalid_response', 'Expected a JSON response from the storefront', retryAfter);
    }
    if (!response.ok) {
      throw new StorefrontApiError(
        response.status,
        typeof body?.code === 'string' ? body.code : undefined,
        typeof body?.message === 'string' ? body.message : 'Storefront request failed (HTTP ' + response.status + ')',
        retryAfter,
      );
    }
    return body as T;
  }

  return {
    async getCatalog(signal?: AbortSignal) {
      return request<StorefrontCatalogView>('catalog', { signal });
    },

    async quoteCoupon(input: StorefrontCouponInput, signal?: AbortSignal) {
      return request<StorefrontCouponQuote>('coupon', { method: 'POST', body: JSON.stringify(input), signal });
    },

    async checkout(input: StorefrontCheckoutInput, idempotencyKey: string, signal?: AbortSignal) {
      if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) throw new TypeError('Checkout requires an idempotency key');
      return request<StorefrontOrderView>('checkout', {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: JSON.stringify(input), signal,
      });
    },

    async getOrderStatus(orderId: string, signal?: AbortSignal) {
      return request<StorefrontOrderStatusView>(orderPath(orderId), { signal });
    },

    async retryPayment(orderId: string, signal?: AbortSignal) {
      return request<StorefrontOrderStatusView>(orderPath(orderId) + '/payment', { method: 'POST', signal });
    },

    async getPaymentPage(token: string, signal?: AbortSignal) {
      return request<StorefrontPaymentPage>(paymentPath(token), { signal });
    },

    /** Gateway IDs and names, or an empty list if the order cannot accept payment or is in review. */
    async getAvailableGateways(token: string, signal?: AbortSignal) {
      const page = await request<StorefrontPaymentPage>(paymentPath(token), { signal });
      return page.payable && !page.inReview ? page.gateways : [];
    },

    async chooseGateway(token: string, gateway: string, options: { returnPath?: string } = {}, signal?: AbortSignal) {
      if (typeof gateway !== 'string' || !/^[a-z][a-z0-9_]{1,63}$/.test(gateway)) {
        throw new TypeError('Expected a payment gateway ID');
      }
      return request<{ redirectUrl: string }>(paymentPath(token) + '/' + gateway, {
        method: 'POST', body: JSON.stringify(options), signal,
      });
    },

    async capturePayPal(token: string, paypalOrderId: string, signal?: AbortSignal) {
      if (typeof paypalOrderId !== 'string' || !/^[A-Z0-9]{5,64}$/.test(paypalOrderId)) {
        throw new TypeError('Expected a PayPal order ID');
      }
      return request<{ status: string | null }>(paymentPath(token) + '/paypal/capture', {
        method: 'POST', body: JSON.stringify({ paypalOrderId }), signal,
      });
    },
  };
}
