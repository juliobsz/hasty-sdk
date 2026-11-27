import type {
  StorefrontCatalogView,
  StorefrontCheckoutInput,
  StorefrontOrderStatusView,
  StorefrontOrderView,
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
  slug: string;
  /** Absolute v1 API base, including its version path. */
  apiBase?: string;
  fetch?: typeof globalThis.fetch;
}

export function createStorefrontClient({
  slug,
  apiBase = 'https://api.hasty.com.br/v1',
  fetch: transport = globalThis.fetch,
}: StorefrontOptions) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    throw new TypeError('Expected a registered storefront slug');
  }
  const root = new URL(apiBase.replace(/\/+$/, '') + '/storefront/' + slug + '/');

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    const response = await transport(new URL(path, root), { credentials: 'omit', ...init });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new StorefrontApiError(response.status,
        typeof body?.code === 'string' ? body.code : undefined,
        typeof body?.message === 'string' ? body.message : 'Storefront request failed (HTTP ' + response.status + ')',
        response.headers.get('retry-after'));
    }
    return response.json() as Promise<T>;
  }

  return {
    getCatalog(signal?: AbortSignal) {
      return request<StorefrontCatalogView>('catalog', { signal });
    },

    checkout(input: StorefrontCheckoutInput, idempotencyKey: string, signal?: AbortSignal) {
      if (!idempotencyKey?.trim()) throw new TypeError('Checkout requires an idempotency key');
      return request<StorefrontOrderView>('checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
        body: JSON.stringify(input),
        signal,
      });
    },

    getOrderStatus(orderId: string, signal?: AbortSignal) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
        throw new TypeError('Expected an order UUID');
      }
      return request<StorefrontOrderStatusView>('orders/' + orderId, { signal, cache: 'no-store' });
    },
  };
}
