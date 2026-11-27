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
  fetch?: typeof globalThis.fetch;
}

function orderPath(orderId: string): string {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
    throw new TypeError('Expected an order UUID');
  }
  return 'orders/' + orderId;
}

function paymentPath(token: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new TypeError('Expected a Hasty payment page token');
  return 'pagar/' + token;
}

/** Construct once on the merchant server. A storefront credential identifies exactly one store. */
export function createStorefrontClient({
  apiKey,
  apiBase = 'https://api.hasty.com.br/v1',
  fetch: transport = globalThis.fetch,
}: StorefrontOptions) {
  if (!apiKey || /\s/.test(apiKey)) throw new TypeError('Expected a storefront API key');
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
    if (init.body !== undefined) headers.set('content-type', 'application/json');
    const response = await transport(new URL(path, root), {
      ...init, headers, credentials: 'omit', cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new StorefrontApiError(
        response.status,
        typeof body?.code === 'string' ? body.code : undefined,
        typeof body?.message === 'string' ? body.message : 'Storefront request failed (HTTP ' + response.status + ')',
        response.headers.get('retry-after'),
      );
    }
    return response.json() as Promise<T>;
  }

  return {
    getCatalog(signal?: AbortSignal) {
      return request<StorefrontCatalogView>('catalog', { signal });
    },

    quoteCoupon(input: StorefrontCouponInput, signal?: AbortSignal) {
      return request<StorefrontCouponQuote>('coupon', { method: 'POST', body: JSON.stringify(input), signal });
    },

    checkout(input: StorefrontCheckoutInput, idempotencyKey: string, signal?: AbortSignal) {
      if (!idempotencyKey?.trim()) throw new TypeError('Checkout requires an idempotency key');
      return request<StorefrontOrderView>('checkout', {
        method: 'POST', headers: { 'idempotency-key': idempotencyKey }, body: JSON.stringify(input), signal,
      });
    },

    getOrderStatus(orderId: string, signal?: AbortSignal) {
      return request<StorefrontOrderStatusView>(orderPath(orderId), { signal });
    },

    retryPayment(orderId: string, signal?: AbortSignal) {
      return request<StorefrontOrderStatusView>(orderPath(orderId) + '/payment', { method: 'POST', signal });
    },

    getPaymentPage(token: string, signal?: AbortSignal) {
      return request<StorefrontPaymentPage>(paymentPath(token), { signal });
    },

    /** Eligible providers for this order, including its amount and current payment state. */
    async getAvailableGateways(token: string, signal?: AbortSignal) {
      const page = await request<StorefrontPaymentPage>(paymentPath(token), { signal });
      return page.payable && !page.inReview ? page.gateways : [];
    },

    chooseGateway(token: string, gateway: string, options: { returnPath?: string } = {}, signal?: AbortSignal) {
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(gateway)) throw new TypeError('Expected a payment gateway ID');
      return request<{ redirectUrl: string }>(paymentPath(token) + '/' + gateway, {
        method: 'POST', body: JSON.stringify(options), signal,
      });
    },

    capturePayPal(token: string, paypalOrderId: string, signal?: AbortSignal) {
      return request<{ status: string | null }>(paymentPath(token) + '/paypal/capture', {
        method: 'POST', body: JSON.stringify({ paypalOrderId }), signal,
      });
    },
  };
}
