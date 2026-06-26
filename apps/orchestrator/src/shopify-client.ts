import { type Logger } from '@rigo/core';

/**
 * Shopify Admin GraphQL client for writing the BOX NOW tracking number back as a fulfillment.
 * Uses the current `fulfillmentCreate` mutation (V2 deprecated) + scope
 * write_merchant_managed_fulfillment_orders. The 2024-10 rule means we can only fulfill orders at a
 * merchant-managed location (or a fulfillment service we own) — `preflight` reports whether that holds.
 */

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const API_VERSION = '2025-01';

export interface FulfillmentPreflight {
  canCreate: boolean;
  fulfillmentOrders: Array<{ id: string; status: string; assignedLocation: string | null; supportedActions: string[] }>;
}

export interface ShopifyAdminOptions {
  shop: string; // myshop.myshopify.com
  token: string;
  fetch?: FetchLike;
  logger?: Logger;
}

export class ShopifyAdminClient {
  private readonly url: string;
  private readonly token: string;
  private readonly fetch: FetchLike;
  private readonly logger?: Logger;

  constructor(opts: ShopifyAdminOptions) {
    this.url = `https://${opts.shop.replace(/^https?:\/\//, '')}/admin/api/${API_VERSION}/graphql.json`;
    this.token = opts.token;
    this.fetch = opts.fetch ?? (globalThis.fetch as FetchLike);
    this.logger = opts.logger;
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const res = await this.fetch(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shopify-access-token': this.token },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error(`shopify admin ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: unknown };
    if (body.errors) throw new Error(`shopify graphql errors: ${JSON.stringify(body.errors).slice(0, 300)}`);
    return body.data as T;
  }

  /** Report each fulfillment order's assignment + whether CREATE_FULFILLMENT is supported. */
  async preflight(orderGid: string): Promise<FulfillmentPreflight> {
    const data = await this.graphql<{
      order: { fulfillmentOrders: { nodes: Array<{ id: string; status: string; assignedLocation: { name: string | null } | null; supportedActions: string[] }> } } | null;
    }>(
      `query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 20) { nodes { id status assignedLocation { name } supportedActions } } } }`,
      { id: orderGid },
    );
    const nodes = data.order?.fulfillmentOrders.nodes ?? [];
    const fulfillmentOrders = nodes.map((n) => ({ id: n.id, status: n.status, assignedLocation: n.assignedLocation?.name ?? null, supportedActions: n.supportedActions }));
    return { canCreate: fulfillmentOrders.some((f) => f.supportedActions.includes('CREATE_FULFILLMENT')), fulfillmentOrders };
  }

  /**
   * Create a fulfillment carrying the BOX NOW voucher as the tracking number. Skips fulfillment
   * orders that don't support CREATE_FULFILLMENT (already fulfilled / assigned elsewhere) so a
   * webhook retry never double-fulfills.
   */
  async createFulfillment(
    orderGid: string,
    tracking: { number: string; url: string; company?: string; notifyCustomer?: boolean },
  ): Promise<{ fulfillmentId: string | null; skipped: boolean }> {
    const pf = await this.preflight(orderGid);
    const fulfillable = pf.fulfillmentOrders.filter((f) => f.supportedActions.includes('CREATE_FULFILLMENT'));
    if (!fulfillable.length) {
      this.logger?.warn({ orderGid }, 'no fulfillment order supports CREATE_FULFILLMENT — skipping (already fulfilled or assigned to a fulfillment service)');
      return { fulfillmentId: null, skipped: true };
    }
    const data = await this.graphql<{ fulfillmentCreate: { fulfillment: { id: string } | null; userErrors: Array<{ field: string[]; message: string }> } }>(
      `mutation($f: FulfillmentInput!) {
        fulfillmentCreate(fulfillment: $f) {
          fulfillment { id status }
          userErrors { field message }
        }
      }`,
      {
        f: {
          lineItemsByFulfillmentOrder: fulfillable.map((f) => ({ fulfillmentOrderId: f.id })),
          notifyCustomer: tracking.notifyCustomer ?? false,
          trackingInfo: { number: tracking.number, url: tracking.url, company: tracking.company ?? 'BOX NOW' },
        },
      },
    );
    const errs = data.fulfillmentCreate.userErrors;
    if (errs?.length) throw new Error(`fulfillmentCreate userErrors: ${errs.map((e) => e.message).join('; ')}`);
    return { fulfillmentId: data.fulfillmentCreate.fulfillment?.id ?? null, skipped: false };
  }
}
