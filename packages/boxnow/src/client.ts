import { BoxNowError, ConfigError, TransientError, isRetryable, type Logger } from '@rigo/core';
import { mapBoxNowError, isOrderNumberConflict } from './errors.js';
import type {
  BoxNowAuthResponse,
  CheckAddressInput,
  CreateDeliveryRequestInput,
  CreateDeliveryResult,
  DeliveryRequestResponse,
  LockerDestination,
  ParcelInfo,
} from './types.js';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface BoxNowClientOptions {
  apiUrl: string;
  locationApiUrl?: string;
  clientId: string;
  clientSecret: string;
  originLocationId?: string;
  trackingUrlTemplate?: string;
  fetch?: FetchLike;
  /** Injected for tests; defaults to a real backoff sleep. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  maxRetries?: number;
  logger?: Logger;
}

const TOKEN_SKEW_MS = 60_000;

export class BoxNowClient {
  private readonly opts: Required<Omit<BoxNowClientOptions, 'logger' | 'locationApiUrl' | 'originLocationId' | 'trackingUrlTemplate'>> &
    Pick<BoxNowClientOptions, 'logger' | 'locationApiUrl' | 'originLocationId' | 'trackingUrlTemplate'>;
  private token: string | null = null;
  private tokenExpiresAt = 0;
  /** Single-flight auth: concurrent callers share one in-flight token request. */
  private inflightAuth: Promise<string> | null = null;

  constructor(options: BoxNowClientOptions) {
    if (!options.clientId || !options.clientSecret) {
      throw new ConfigError('BOX NOW client requires clientId and clientSecret', 'BOXNOW_CONFIG');
    }
    this.opts = {
      apiUrl: options.apiUrl.replace(/\/$/, ''),
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      fetch: options.fetch ?? (globalThis.fetch as FetchLike),
      sleep: options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
      now: options.now ?? (() => Date.now()),
      maxRetries: options.maxRetries ?? 3,
      logger: options.logger,
      locationApiUrl: options.locationApiUrl?.replace(/\/$/, ''),
      originLocationId: options.originLocationId,
      trackingUrlTemplate: options.trackingUrlTemplate ?? 'https://boxnow.gr/track/{voucher}',
    };
  }

  // ── auth (single-flight, cached) ────────────────────────────────────────
  private async ensureToken(): Promise<string> {
    if (this.token && this.opts.now() < this.tokenExpiresAt - TOKEN_SKEW_MS) return this.token;
    if (this.inflightAuth) return this.inflightAuth;
    this.inflightAuth = this.authenticate().finally(() => {
      this.inflightAuth = null;
    });
    return this.inflightAuth;
  }

  private async authenticate(): Promise<string> {
    const res = await this.withRetry(() =>
      this.opts.fetch(`${this.opts.apiUrl}/api/v1/auth-sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          grant_type: 'client_credentials',
          client_id: this.opts.clientId,
          client_secret: this.opts.clientSecret,
        }),
      }),
    );
    if (!res.ok) {
      throw new BoxNowError('BOX NOW authentication failed', {
        code: 'BOXNOW_AUTH',
        httpStatus: res.status,
        retryable: false,
        category: 'config',
      });
    }
    const data = (await res.json()) as BoxNowAuthResponse;
    this.token = data.access_token;
    this.tokenExpiresAt = this.opts.now() + data.expires_in * 1000;
    return this.token;
  }

  // ── retry wrapper (idempotent calls only) ───────────────────────────────
  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (err) {
        attempt++;
        const retryable = err instanceof TransientError || isNetworkError(err) || isRetryable(err);
        if (!retryable || attempt > this.opts.maxRetries) throw err;
        const backoff = Math.min(2000, 200 * 2 ** (attempt - 1));
        this.opts.logger?.warn({ attempt, backoff }, 'box now transient failure, retrying');
        await this.opts.sleep(backoff);
      }
    }
  }

  private async authedJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const doFetch = async (): Promise<T> => {
      const token = await this.ensureToken();
      const res = await this.opts.fetch(`${this.opts.apiUrl}${path}`, {
        ...init,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${token}`,
          ...(init.headers ?? {}),
        },
      });
      if (res.status === 401) {
        // token rejected — drop cache and let withRetry try again
        this.token = null;
        this.tokenExpiresAt = 0;
        throw new TransientError('BOX NOW token rejected (401)', 'BOXNOW_AUTH_RETRY', { status: 401 });
      }
      if (!res.ok) {
        const body = await safeJson(res);
        throw mapBoxNowError(res.status, body);
      }
      return (await res.json()) as T;
    };
    return this.withRetry(doFetch);
  }

  // ── delivery requests ───────────────────────────────────────────────────
  /**
   * Create a shipment. Idempotent on orderNumber: a P410 conflict (the order already exists) is
   * recovered by looking the parcel up, so a retried/duplicated call never creates a second voucher.
   */
  async createDeliveryRequest(input: CreateDeliveryRequestInput): Promise<CreateDeliveryResult> {
    try {
      const res = await this.authedJson<DeliveryRequestResponse>('/api/v1/delivery-requests', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      const parcels = res.parcels.map((p) => p.id);
      return { deliveryRequestId: res.id, voucher: parcels[0] ?? '', parcels, recovered: false };
    } catch (err) {
      if (isOrderNumberConflict(err)) {
        const recovered = await this.getByOrderNumber(input.orderNumber);
        if (recovered) return { ...recovered, recovered: true };
      }
      throw err;
    }
  }

  /** Recover an existing shipment by orderNumber (P410 path). */
  async getByOrderNumber(orderNumber: string): Promise<CreateDeliveryResult | null> {
    const res = await this.authedJson<{ data?: ParcelInfo[] }>(
      `/api/v1/parcels?orderNumber=${encodeURIComponent(orderNumber)}&limit=100`,
    );
    const parcels = (res.data ?? []).map((p) => p.id).filter(Boolean);
    if (!parcels.length) return null;
    return { deliveryRequestId: '', voucher: parcels[0]!, parcels, recovered: true };
  }

  async getParcelLabelPdf(parcelId: string): Promise<Uint8Array> {
    const fetchLabel = async (): Promise<Uint8Array> => {
      const token = await this.ensureToken();
      const res = await this.opts.fetch(`${this.opts.apiUrl}/api/v1/parcels/${parcelId}/label.pdf`, {
        headers: { accept: 'application/pdf', authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        this.token = null;
        throw new TransientError('BOX NOW token rejected (401)', 'BOXNOW_AUTH_RETRY', { status: 401 });
      }
      if (!res.ok) throw mapBoxNowError(res.status, await safeJson(res));
      return new Uint8Array(await res.arrayBuffer());
    };
    return this.withRetry(fetchLabel);
  }

  /** Resolve the closest locker from an address (v2; v1 deprecated). */
  async checkAddressDelivery(input: CheckAddressInput): Promise<LockerDestination> {
    return this.authedJson<LockerDestination>('/api/v2/delivery-requests:checkAddressDelivery', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Cancel a parcel — only valid while its state is "New". */
  async cancel(parcelId: string): Promise<void> {
    await this.authedJson<unknown>(`/api/v1/parcels/${parcelId}:cancel`, { method: 'POST' });
  }

  async listParcels(filter: { orderNumber?: string; limit?: number } = {}): Promise<ParcelInfo[]> {
    const params = new URLSearchParams();
    if (filter.orderNumber) params.set('orderNumber', filter.orderNumber);
    params.set('limit', String(Math.min(filter.limit ?? 50, 100))); // P442 cap
    const res = await this.authedJson<{ data?: ParcelInfo[] }>(`/api/v1/parcels?${params.toString()}`);
    return res.data ?? [];
  }

  buildTrackingUrl(voucher: string): string {
    return (this.opts.trackingUrlTemplate ?? 'https://boxnow.gr/track/{voucher}').replace('{voucher}', voucher);
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

function isNetworkError(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof Error && /fetch failed|network|ECONN|ETIMEDOUT/i.test(err.message));
}
