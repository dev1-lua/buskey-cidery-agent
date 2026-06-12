import { env } from 'lua-cli';

/**
 * Shopify deposit payment links.
 *
 * Buskey keeps ALL event deposits under one product ("Private Event Reservation
 * Fee", id 7062837297313) with one variant per price point ($25/$50/$100/$250/$500).
 * Cart permalinks (https://store/cart/id:qty,id:qty) go straight to checkout and
 * can combine price points, so any multiple-of-$25 deposit works with NO API access.
 *
 * Modes, best first:
 * 1. 'admin-api'  — SHOPIFY_ADMIN_TOKEN set: find or create the exact variant.
 * 2. 'storefront' — no token: read the PUBLIC variant list from the storefront
 *    and compose the amount from existing price points (greedy, largest first).
 * 3. 'fallback'   — amount not composable: link the product page so the customer
 *    can pick the price points manually (Will's current process).
 */

const API_VERSION = '2024-10';
const PRODUCT_HANDLE = 'private-event-custom-quote';
const STORE_PUBLIC_URL = 'https://www.buskeycider.com';

function storeDomain(): string {
  return env('SHOPIFY_STORE_DOMAIN') || 'buskeycider.myshopify.com';
}

function depositProductGid(): string {
  const id = env('SHOPIFY_DEPOSIT_PRODUCT_ID') || '7062837297313';
  return `gid://shopify/Product/${id}`;
}

function productPageUrl(): string {
  return `${STORE_PUBLIC_URL}/products/${PRODUCT_HANDLE}`;
}

/**
 * Static token (SHOPIFY_ADMIN_TOKEN) wins; otherwise mint a short-lived token
 * from the app's client credentials (SHOPIFY_CLIENT_ID/SECRET). Returns null
 * when no admin access is available — callers fall back to storefront mode.
 */
async function getAdminToken(): Promise<string | null> {
  const staticToken = env('SHOPIFY_ADMIN_TOKEN');
  if (staticToken) return staticToken;

  const clientId = env('SHOPIFY_CLIENT_ID');
  const clientSecret = env('SHOPIFY_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;

  const res = await fetch(`https://${storeDomain()}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return json?.access_token || null;
}

async function gql(token: string, query: string, variables: Record<string, any>): Promise<any> {
  const res = await fetch(`https://${storeDomain()}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`Shopify API error (${res.status}): ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

export interface PaymentLinkResult {
  paymentLink: string;
  amount: string;
  mode: 'admin-api' | 'storefront' | 'fallback';
  demoMode: boolean;
  roundedFrom?: string;
  note?: string;
}

interface PublicVariant {
  id: number;
  cents: number;
  title: string;
}

async function fetchPublicVariants(): Promise<PublicVariant[]> {
  const res = await fetch(`${productPageUrl()}.js`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Could not read public product data (${res.status})`);
  }
  const product = await res.json();
  return (product.variants || [])
    .filter((v: any) => v.available !== false)
    .map((v: any) => ({ id: v.id, cents: v.price, title: v.title }));
}

/** Greedy composition of `cents` from available price points, largest first. */
function composeCart(cents: number, variants: PublicVariant[]): Map<number, number> | null {
  const sorted = [...variants].sort((a, b) => b.cents - a.cents);
  const cart = new Map<number, number>();
  let remaining = cents;
  for (const v of sorted) {
    if (v.cents <= 0) continue;
    const qty = Math.floor(remaining / v.cents);
    if (qty > 0) {
      cart.set(v.id, qty);
      remaining -= qty * v.cents;
    }
  }
  return remaining === 0 ? cart : null;
}

function cartUrl(items: string, orderNote?: string): string {
  const note = orderNote ? `?note=${encodeURIComponent(orderNote)}` : '';
  return `${STORE_PUBLIC_URL}/cart/${items}${note}`;
}

async function storefrontLink(amount: number, orderNote?: string): Promise<PaymentLinkResult> {
  const cents = Math.round(amount * 100);
  const variants = await fetchPublicVariants();

  let cart = composeCart(cents, variants);
  let charged = cents;

  // Business rule (per Will): amounts that don't match existing price points
  // round DOWN to the nearest composable amount — in the customer's favour.
  if (!cart) {
    const smallest = Math.min(...variants.map((v) => v.cents).filter((c) => c > 0));
    charged = Math.floor(cents / smallest) * smallest;
    if (charged > 0) cart = composeCart(charged, variants);
  }

  if (cart) {
    const items = [...cart.entries()].map(([id, qty]) => `${id}:${qty}`).join(',');
    const rounded = charged !== cents;
    return {
      paymentLink: cartUrl(items, orderNote),
      amount: (charged / 100).toFixed(2),
      mode: 'storefront',
      demoMode: false,
      roundedFrom: rounded ? (cents / 100).toFixed(2) : undefined,
      note: rounded
        ? `Deposit rounded down from $${(cents / 100).toFixed(2)} to $${(charged / 100).toFixed(2)} (customer's favour) to match existing price points. Quote the customer the rounded amount.`
        : undefined,
    };
  }

  const points = variants.map((v) => `$${(v.cents / 100).toFixed(0)}`).join(', ');
  return {
    paymentLink: productPageUrl(),
    amount: (cents / 100).toFixed(2),
    mode: 'fallback',
    demoMode: true,
    note: `$${(cents / 100).toFixed(2)} can't be composed from the existing price points (${points}). Linking the product page instead.`,
  };
}

export async function getDepositPaymentLink(amount: number, orderNote?: string): Promise<PaymentLinkResult> {
  const token = await getAdminToken();
  if (!token) {
    return storefrontLink(amount, orderNote);
  }
  try {
    return await adminApiLink(token, amount, orderNote);
  } catch (err: any) {
    // Token lacks scopes (or other admin failure) — storefront mode still works.
    return storefrontLink(amount, orderNote);
  }
}

async function adminApiLink(token: string, amount: number, orderNote?: string): Promise<PaymentLinkResult> {
  const price = amount.toFixed(2);

  const data = await gql(
    token,
    `query($id: ID!) {
      product(id: $id) {
        options { name }
        variants(first: 250) { nodes { id title price } }
      }
    }`,
    { id: depositProductGid() }
  );
  if (!data.product) {
    // null product with no error usually means missing read_products scope
    throw new Error('Deposit product not readable — check API scopes or SHOPIFY_DEPOSIT_PRODUCT_ID.');
  }

  let variant = data.product.variants.nodes.find(
    (v: any) => Math.abs(parseFloat(v.price) - amount) < 0.005
  );

  if (!variant) {
    const optionName = data.product.options?.[0]?.name || 'Title';
    const created = await gql(
      token,
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkCreate(productId: $productId, variants: $variants) {
          productVariants { id price }
          userErrors { field message }
        }
      }`,
      {
        productId: depositProductGid(),
        variants: [{ price, optionValues: [{ optionName, name: `$${price}` }] }],
      }
    );
    const errors = created.productVariantsBulkCreate.userErrors;
    if (errors?.length) {
      throw new Error(`Could not create $${price} price point: ${errors.map((e: any) => e.message).join('; ')}`);
    }
    variant = created.productVariantsBulkCreate.productVariants[0];
  }

  const numericId = variant.id.split('/').pop();
  return {
    paymentLink: cartUrl(`${numericId}:1`, orderNote),
    amount: price,
    mode: 'admin-api',
    demoMode: false,
  };
}
