import { OxygenError, TransientError, ConfigError, scrubForPersistence, type Logger } from '@rigo/core';
import type {
  OxygenContact,
  OxygenContactRequest,
  OxygenCreditNoteRequest,
  OxygenCreditNoteResponse,
  OxygenInvoiceRequest,
  OxygenInvoiceResponse,
  OxygenListResponse,
} from './types.js';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface OxygenClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  timeoutMs?: number;
  logger?: Logger;
}

export const CREATE_UNCERTAIN = 'OXYGEN_CREATE_UNCERTAIN';

export class OxygenClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetch: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly logger?: Logger;

  constructor(opts: OxygenClientOptions) {
    if (!opts.apiKey) throw new ConfigError('Oxygen client requires an API key', 'OXYGEN_CONFIG');
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.apiKey = opts.apiKey;
    this.fetch = opts.fetch ?? (globalThis.fetch as FetchLike);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 3;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.logger = opts.logger;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.apiKey}`, accept: 'application/json', ...extra };
  }

  private async rawFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetch(`${this.baseUrl}${path}`, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Safe (idempotent) GET/PUT with retry on transient. NEVER used for POST /invoices (ADR-007). */
  private async safeJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    let attempt = 0;
    for (;;) {
      try {
        const res = await this.rawFetch(path, { ...init, headers: this.headers(init.headers as Record<string, string>) });
        if (res.ok) return (await res.json()) as T;
        if (res.status >= 500) throw new TransientError(`Oxygen server error (${res.status})`, 'OXYGEN_SERVER', { status: res.status });
        throw await this.mapHttpError(res);
      } catch (err) {
        attempt++;
        const retryable = err instanceof TransientError || isNetworkError(err);
        if (!retryable || attempt > this.maxRetries) throw err;
        await this.sleep(Math.min(2000, 200 * 2 ** (attempt - 1)));
      }
    }
  }

  private async mapHttpError(res: Response): Promise<OxygenError> {
    const body = await safeJson(res);
    if (res.status === 401) return new OxygenError('Oxygen auth rejected', { code: 'OXYGEN_AUTH', httpStatus: 401, retryable: false, category: 'config' });
    if (res.status === 404) return new OxygenError('Oxygen resource not found', { code: 'OXYGEN_NOT_FOUND', httpStatus: 404, retryable: false });
    if (res.status === 422)
      return new OxygenError('Oxygen validation failed', {
        code: 'OXYGEN_VALIDATION',
        httpStatus: 422,
        retryable: false,
        category: 'validation',
        context: scrubForPersistence({ errors: (body as { errors?: unknown })?.errors }),
      });
    return new OxygenError(`Oxygen request failed (${res.status})`, { code: 'OXYGEN_HTTP', httpStatus: res.status, retryable: false });
  }

  // ── contacts ────────────────────────────────────────────────────────────
  async findContact(by: { vat?: string; email?: string }): Promise<OxygenContact | null> {
    const params = new URLSearchParams();
    if (by.vat) params.set('vat', by.vat);
    if (by.email) params.set('email', by.email);
    const res = await this.safeJson<OxygenListResponse<OxygenContact>>(`/contacts?${params.toString()}`);
    return res.data?.[0] ?? null;
  }

  async createContact(req: OxygenContactRequest): Promise<OxygenContact> {
    return this.safeJson<OxygenContact>('/contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) });
  }

  /** Dedup: look up by VAT then email before creating (mirrors Oxygen's own behavior). */
  async findOrCreateContact(req: OxygenContactRequest): Promise<OxygenContact> {
    const existing = await this.findContact({
      ...(req.vat_number ? { vat: req.vat_number } : {}),
      ...(req.email ? { email: req.email } : {}),
    });
    if (existing) return existing;
    return this.createContact(req);
  }

  async vatCheck(vat: string): Promise<unknown> {
    return this.safeJson(`/vat-check?vat=${encodeURIComponent(vat)}`);
  }

  async vies(vat: string, countryCode: string): Promise<unknown> {
    return this.safeJson(`/vies?vat=${encodeURIComponent(vat)}&country_code=${encodeURIComponent(countryCode)}`);
  }

  // ── the dangerous one — NO RETRY, NO RE-ISSUE (ADR-007) ──────────────────
  /**
   * Issue a legal document. Excluded from every retry/timeout retry. On a network failure or
   * timeout the outcome is UNCERTAIN (the MARK may have been issued) — we throw a distinct error
   * so the orchestrator routes the order to NEEDS_REVIEW and never re-issues automatically.
   */
  async createInvoice(payload: OxygenInvoiceRequest): Promise<OxygenInvoiceResponse> {
    let res: Response;
    try {
      res = await this.rawFetch('/invoices', {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new OxygenError('Oxygen create-invoice outcome uncertain (no response)', {
        code: CREATE_UNCERTAIN,
        httpStatus: 504,
        retryable: false,
        category: 'upstream',
        context: { reason: isAbortError(err) ? 'timeout' : 'network' },
      });
    }
    if (res.ok) return (await res.json()) as OxygenInvoiceResponse;
    if (res.status === 422 || res.status === 401 || res.status === 404) throw await this.mapHttpError(res);
    // 5xx after the request reached the server — the document may have been created. Uncertain.
    throw new OxygenError(`Oxygen create-invoice outcome uncertain (HTTP ${res.status})`, {
      code: CREATE_UNCERTAIN,
      httpStatus: res.status,
      retryable: false,
      category: 'upstream',
      context: { reason: `http-${res.status}` },
    });
  }

  /**
   * Issue a credit note (return). SAME no-retry / UNCERTAIN discipline as createInvoice (ADR-007):
   * a credit note is an irreversible legal write, so a network failure, timeout, or 5xx leaves the
   * outcome UNCERTAIN (the document may have been issued) — we throw CREATE_UNCERTAIN and NEVER
   * auto-retry. Only a clean 401/404/422 is a definite non-issue.
   */
  async issueCreditNote(payload: OxygenCreditNoteRequest): Promise<OxygenCreditNoteResponse> {
    let res: Response;
    try {
      res = await this.rawFetch('/credit-notes', {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new OxygenError('Oxygen create-credit-note outcome uncertain (no response)', {
        code: CREATE_UNCERTAIN,
        httpStatus: 504,
        retryable: false,
        category: 'upstream',
        context: { reason: isAbortError(err) ? 'timeout' : 'network' },
      });
    }
    if (res.ok) return (await res.json()) as OxygenCreditNoteResponse;
    if (res.status === 422 || res.status === 401 || res.status === 404) throw await this.mapHttpError(res);
    // 5xx after the request reached the server — the credit note may have been created. Uncertain.
    throw new OxygenError(`Oxygen create-credit-note outcome uncertain (HTTP ${res.status})`, {
      code: CREATE_UNCERTAIN,
      httpStatus: res.status,
      retryable: false,
      category: 'upstream',
      context: { reason: `http-${res.status}` },
    });
  }

  async getInvoicePdf(invoiceId: string, template: 'a4' | 'a4_landscape' | '80mm' = 'a4'): Promise<Uint8Array> {
    let attempt = 0;
    for (;;) {
      try {
        const res = await this.rawFetch(`/invoices/${invoiceId}/pdf?template=${template}`, { headers: this.headers({ accept: 'application/pdf' }) });
        if (res.ok) return new Uint8Array(await res.arrayBuffer());
        if (res.status >= 500) throw new TransientError(`Oxygen PDF server error (${res.status})`, 'OXYGEN_PDF_SERVER', { status: res.status });
        throw await this.mapHttpError(res);
      } catch (err) {
        attempt++;
        if (!(err instanceof TransientError || isNetworkError(err)) || attempt > this.maxRetries) throw err;
        await this.sleep(Math.min(2000, 200 * 2 ** (attempt - 1)));
      }
    }
  }

  // expose the safe getter for the catalog bootstrap
  getList<T>(path: string): Promise<OxygenListResponse<T>> {
    return this.safeJson<OxygenListResponse<T>>(path);
  }

  logActive(): void {
    this.logger?.info({ baseUrl: this.baseUrl }, 'oxygen client ready');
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

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
}
