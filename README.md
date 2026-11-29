<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://hasty.com.br/brand/symbol-fluxo.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://hasty.com.br/brand/symbol-nucleo.svg">
  <img src="https://hasty.com.br/brand/symbol-nucleo.svg" alt="Hasty" width="60">
</picture>

# hasty-sdk

**SDK oficial da Hasty para vender os produtos do seu servidor Minecraft no seu próprio site.**

<p>
  <a href="https://www.npmjs.com/package/hasty-sdk"><img src="https://img.shields.io/npm/v/hasty-sdk?style=flat-square&color=0a0a10&labelColor=0a0a10" alt="npm"></a>
  <a href="#requisitos"><img src="https://img.shields.io/badge/node-%E2%89%A5%2020.3-0a0a10?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node 20.3+"></a>
  <a href="https://github.com/juliobsz/hasty-sdk/blob/main/src/contracts.ts"><img src="https://img.shields.io/badge/TypeScript-tipado-0a0a10?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="https://github.com/juliobsz/hasty-sdk/blob/main/package.json"><img src="https://img.shields.io/badge/depend%C3%AAncias-0-0a0a10?style=flat-square" alt="Zero dependências"></a>
  <a href="https://github.com/juliobsz/hasty-sdk/blob/main/LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-0a0a10?style=flat-square" alt="Licença MIT"></a>
</p>

<p>
  <a href="#instalação"><img src="https://img.shields.io/badge/npm_install-hasty--sdk-ecc30d?style=for-the-badge&labelColor=0a0a10&logo=npm&logoColor=white" alt="npm install hasty-sdk"></a>
</p>

[Instalação](#instalação) · [Uso rápido](#uso-rápido) · [Métodos](#métodos) · [Erros](#erros) · [Segurança](#segurança) · [Documentação](#documentação)

</div>

Seu site cuida das páginas, do carrinho e da sessão do comprador. A Hasty cuida dos preços, cupons, pagamentos e da entrega automática no inventário do jogador.

## Requisitos

- **Node.js 20.3+** (ESM)
- Chave criada em **Configurações → Chaves de API** no painel da Hasty
- Mercado Pago conectado no servidor

## Instalação

```bash
npm install hasty-sdk
# ou: pnpm add hasty-sdk | bun add hasty-sdk
```

## Uso rápido

### 1. Crie o cliente no servidor

```ts
import { createStorefrontClient } from 'hasty-sdk';

export const shop = createStorefrontClient({
  apiKey: process.env.HASTY_STOREFRONT_API_KEY!,
});
```

### 2. Leia o catálogo

Preços vêm em centavos de BRL (`4990` = R$ 49,90).

```ts
const catalog = await shop.getCatalog();

for (const product of catalog.products) {
  console.log(product.name, product.priceCents);
}
```

### 3. Crie um pedido

Envie uma chave de idempotência para evitar cobranças duplicadas em reenvios:

```ts
import { createHash } from 'node:crypto';

const input = {
  playerName: 'Alex',
  items: [{ productId: catalog.products[0]!.id, quantity: 1 }],
  paymentMethod: 'provider_checkout' as const,
};

const idempotencyKey = createHash('sha256')
  .update(JSON.stringify([sessionId, attemptId, input]))
  .digest('hex');

const order = await shop.checkout(input, idempotencyKey);

const destino =
  order.status === 'pending_payment' && order.paymentUrl
    ? order.paymentUrl
    : `/pedidos/${order.orderId}`;
```

Pedidos de total zero já voltam pagos e sem `paymentUrl`, indo direto para o recibo.

### 4. Consulte o pedido

```ts
const status = await shop.getOrderStatus(order.orderId);

if (status.inInventory) {
  console.log('Compra entregue no inventário do jogador.');
}
```

## Métodos

Todos os métodos aceitam um `AbortSignal` opcional como último argumento.

| Método | O que faz |
|---|---|
| `getCatalog(signal?)` | Retorna dados do servidor, categorias e produtos ativos. |
| `quoteCoupon(input, signal?)` | Simula um cupom para os itens informados. |
| `checkout(input, idempotencyKey, signal?)` | Cria ou reaproveita um pedido e devolve o link de pagamento. |
| `getOrderStatus(orderId, signal?)` | Consulta estado, total, link de pagamento e entrega (`inInventory`). |
| `retryPayment(orderId, signal?)` | Gera um novo link Pix para um pedido pendente. |
| `getPaymentPage(token, signal?)` | Lê os dados da página de pagamento e os gateways disponíveis. |
| `getAvailableGateways(token, signal?)` | Lista os gateways disponíveis para o pedido. |
| `chooseGateway(token, gateway, options?, signal?)` | Inicia o pagamento no gateway escolhido e devolve `{ redirectUrl }`. |
| `capturePayPal(token, paypalOrderId, signal?)` | Captura a aprovação do PayPal no retorno ao seu site. |

## Configuração

```ts
const shop = createStorefrontClient({
  apiKey: process.env.HASTY_STOREFRONT_API_KEY!,
  apiBase: 'https://api.hasty.com.br/v1',
  timeoutMs: 30_000,
  fetch: globalThis.fetch,
});
```

| Opção | Padrão | Descrição |
|---|---|---|
| `apiKey` | *(obrigatória)* | Chave `hsf_...` do servidor. |
| `apiBase` | `https://api.hasty.com.br/v1` | URL base da API (HTTPS ou `localhost`). |
| `timeoutMs` | `30000` | Timeout da requisição em ms. |
| `fetch` | `globalThis.fetch` | Implementação customizada de `fetch`. |

## Erros

Erros da API lançam `StorefrontApiError`:

```ts
import { StorefrontApiError } from 'hasty-sdk';

try {
  await shop.quoteCoupon({ code: 'VIP10', items });
} catch (error) {
  if (error instanceof StorefrontApiError) {
    console.error(error.status, error.code, error.message);
  }
  throw error;
}
```

| Erro | Quando acontece |
|---|---|
| `StorefrontApiError` | Resposta de erro da API (`status`, `code`, `message`, `retryAfter`). |
| `TimeoutError` | A requisição excedeu `timeoutMs`. |
| `TypeError` | Argumento inválido antes do envio. |

O SDK não faz retry automático. Em timeout de checkout, repita com a mesma `idempotencyKey`.

## Segurança

- Use o SDK apenas no servidor. Nunca exponha a chave `hsf_...` no navegador ou em repositórios públicos.
- O cliente não envia cookies nem usa cache, recusa redirecionamentos e exige HTTPS fora de `localhost`.

## Documentação

- [Crie sua própria loja](https://docs.hasty.com.br/sdk-da-loja) · guia passo a passo
- [Referência da API da loja](https://docs.hasty.com.br/sdk-referencia) · rotas, campos e estados do pedido
- [Pagamentos e entrega](https://docs.hasty.com.br/sdk-pagamentos) · página hospedada, gateways no seu site, PayPal e Pix
- [Chaves, limites e erros](https://docs.hasty.com.br/sdk-operacao) · rotação de chaves, rate limits e códigos de erro
- [Documentation in English](https://docs.hasty.com.br/en/storefront-sdk) · [Discord da Hasty](https://discord.gg/8cUh5X4Vkn)

<details>
<summary>Loja de exemplo (repositório)</summary>

O repositório inclui um servidor Node mínimo de referência em [examples/storefront.mjs](https://github.com/juliobsz/hasty-sdk/blob/main/examples/storefront.mjs).

```bash
git clone https://github.com/juliobsz/hasty-sdk.git
cd hasty-sdk
npm ci
HASTY_STOREFRONT_API_KEY="hsf_sua_chave" npm run example
```

Abra `http://localhost:8080`. Variáveis opcionais:

| Variável | Padrão | Uso |
|---|---|---|
| `HASTY_STOREFRONT_API_KEY` | *(obrigatória)* | Chave de API do servidor. |
| `HASTY_API_BASE` | `https://api.hasty.com.br/v1` | Base local (ex.: `http://localhost:3001/v1`). |
| `PORT` | `8080` | Porta local. |
| `SHOP_ORIGIN` | `http://localhost:<PORT>` | Origem para CSRF e retorno. |
| `HASTY_PAYMENT_MODE` | hospedada | Defina `merchant` para escolher gateway no site. |
| `HASTY_RETURN_ORIGIN` | *(vazia)* | Origem de retorno em HTTP local. |

</details>

<details>
<summary>Desenvolvimento e testes</summary>

```bash
npm ci
npm run build
npm test
```

Teste E2E contra uma loja real (cria um pedido real):

```bash
HASTY_E2E_API_BASE="http://localhost:3001/v1" \
HASTY_E2E_API_KEY="hsf_sua_chave_de_teste" \
npm run test:e2e
```

Variáveis opcionais: `HASTY_E2E_PLAYER` (padrão `Steve`), `HASTY_E2E_COUPON` e `HASTY_E2E_CHOOSE=1`.

</details>

## Licença

[MIT](https://github.com/juliobsz/hasty-sdk/blob/main/LICENSE) © Astra Labs Ltda
