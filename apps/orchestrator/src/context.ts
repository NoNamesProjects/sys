import { loadConfig, hasCredential, ConfigError, IdempotencyStore, idempotencyDbPath, createLogger, type RigoConfig, type Logger } from '@rigo/core';
import { BoxNowClient } from '@rigo/boxnow';
import { OxygenClient, buildCatalog } from '@rigo/oxygen';
import { FilePdfStore } from './pdf-store.js';
import { OrderRepo } from './repo.js';
import { ShopifyAdminClient } from './shopify-client.js';
import { shopifyMapConfigFromEnv, type ShopifyMapConfig } from './shopify.js';
import { BoxNowLabelAdapter, OxygenReceiptAdapter, SmtpEmailAdapter, type MerchantOrigin, type NodemailerTransport } from './adapters.js';
import { EmailNotifier, TelegramNotifier } from './notifiers.js';
import { MockLabelAdapter, MockReceiptAdapter, MockEmailAdapter, MockNotifier, MOCK_CATALOG } from './mocks.js';
import type { NotifierPort } from './ports.js';
import type { ProcessDeps } from './process-order.js';

export interface OrchestratorContext {
  core: RigoConfig;
  port: number;
  sharedSecret: string | undefined;
  shopifyWebhookSecret: string | undefined;
  boxnowWebhookSecret: string | undefined;
  store: IdempotencyStore;
  pdfStore: FilePdfStore;
  repo: OrderRepo;
  shopify: ShopifyAdminClient | undefined;
  shopifyMapConfig: ShopifyMapConfig;
  shopifyNotifyCustomer: boolean;
  notifier: NotifierPort;
  deps: ProcessDeps;
  logger: Logger;
  mode: { boxnow: 'live' | 'mock'; oxygen: 'live' | 'mock'; email: 'live' | 'mock'; alerts: 'email' | 'telegram' | 'mock' };
}

/** Editable non-secret operational settings (DB override → env default). */
export interface EffectiveSettings {
  pdfRetentionDays: number;
  shopifyLockerKeys: string[];
  shopifyAfmKeys: string[];
  shopifyNotifyCustomer: boolean;
}

/** Merge stored overrides over the env-derived defaults. Read at use-time so edits take effect live. */
export function getEffectiveSettings(ctx: OrchestratorContext): EffectiveSettings {
  const s = ctx.repo.getSettings();
  const lockerKey = s.shopifyLockerKey?.trim();
  const has = (k: string) => s[k] != null && s[k] !== '';
  return {
    pdfRetentionDays: has('pdfRetentionDays') ? Number(s.pdfRetentionDays) : ctx.core.pdfRetentionDays,
    shopifyLockerKeys: lockerKey ? [lockerKey] : ctx.shopifyMapConfig.lockerKeys,
    shopifyAfmKeys: ctx.shopifyMapConfig.afmKeys,
    shopifyNotifyCustomer: has('shopifyNotifyCustomer') ? s.shopifyNotifyCustomer === 'true' : ctx.shopifyNotifyCustomer,
  };
}

/** ADR-010 retention purge: drop expired PDFs, order-log rows, and order payloads (all PII-bearing). */
export function purgeExpired(ctx: OrchestratorContext, ref: Date = new Date()): { pdfs: number; orders: number; payloads: number } {
  const days = getEffectiveSettings(ctx).pdfRetentionDays;
  const pdfs = ctx.pdfStore.purge(days, ref);
  const orders = ctx.store.purgeOlderThan(days, ref);
  const payloads = ctx.repo.purgeOlderThan(days, ref);
  ctx.logger.info({ pdfs, orders, payloads, days }, 'retention purge');
  return { pdfs, orders, payloads };
}

function merchantOrigin(env: NodeJS.ProcessEnv, core: RigoConfig): MerchantOrigin {
  return {
    contactName: env.MERCHANT_NAME ?? 'Κατάστημα',
    contactNumber: env.MERCHANT_PHONE ?? '+302100000000',
    contactEmail: env.MERCHANT_EMAIL ?? env.SMTP_FROM ?? 'shop@example.gr',
    locationId: core.boxnow.originLocationId ?? '2',
  };
}

/**
 * Assemble the runtime. Live adapters when a credential is present; deterministic mocks otherwise.
 * Production refuses to run any mock adapter (test-mode interlock).
 */
export async function buildContext(env: NodeJS.ProcessEnv = process.env): Promise<OrchestratorContext> {
  const core = loadConfig(env);
  const logger = createLogger({ name: 'orchestrator' });
  const store = new IdempotencyStore({ dbPath: idempotencyDbPath(core.dataDir, core.env), env: core.env });
  const pdfStore = new FilePdfStore(core.dataDir, core.env);
  const repo = new OrderRepo(core.dataDir, core.env);
  const mode = { boxnow: 'mock', oxygen: 'mock', email: 'mock', alerts: 'mock' } as OrchestratorContext['mode'];

  // Shopify Admin client (fulfillment write-back) — only when a token + shop are configured.
  const shopify =
    env.SHOPIFY_SHOP_DOMAIN && env.SHOPIFY_ADMIN_TOKEN
      ? new ShopifyAdminClient({ shop: env.SHOPIFY_SHOP_DOMAIN, token: env.SHOPIFY_ADMIN_TOKEN, logger })
      : undefined;

  // BOX NOW
  let label;
  if (hasCredential(core, 'boxnow')) {
    const client = new BoxNowClient({
      apiUrl: core.boxnow.apiUrl,
      clientId: core.boxnow.clientId!,
      clientSecret: core.boxnow.clientSecret!,
      ...(core.boxnow.originLocationId ? { originLocationId: core.boxnow.originLocationId } : {}),
      trackingUrlTemplate: core.boxnow.trackingUrlTemplate,
      logger,
    });
    label = new BoxNowLabelAdapter(client, merchantOrigin(env, core));
    mode.boxnow = 'live';
  } else {
    label = new MockLabelAdapter();
  }

  // Oxygen
  let receipt;
  if (hasCredential(core, 'oxygen')) {
    const client = new OxygenClient({ baseUrl: core.oxygen.baseUrl, apiKey: core.oxygen.apiKey!, logger });
    const catalog = await buildCatalog(client, logger);
    receipt = new OxygenReceiptAdapter(client, catalog);
    mode.oxygen = 'live';
  } else {
    receipt = new MockReceiptAdapter(MOCK_CATALOG);
  }

  // Email — keep a handle on the SMTP transport so the failure-alert EmailNotifier can reuse it.
  const smtpFrom = env.SMTP_FROM ?? 'no-reply@example.gr';
  let smtpTransport: NodemailerTransport | undefined;
  let email;
  if (env.SMTP_HOST) {
    const nodemailer = (await import('nodemailer')).default;
    smtpTransport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: Number(env.SMTP_PORT ?? '587'),
      secure: env.SMTP_SECURE === 'true',
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    }) as unknown as NodemailerTransport;
    email = new SmtpEmailAdapter(smtpTransport, smtpFrom);
    mode.email = 'live';
  } else {
    email = new MockEmailAdapter();
  }

  // Failure alerts (Phase B). Channel priority: Telegram > Email(SMTP) > Mock. Alerts NEVER gate the
  // pipeline and MAY remain mock in production (excluded from the interlock below).
  let notifier: NotifierPort;
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    notifier = new TelegramNotifier(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID);
    mode.alerts = 'telegram';
  } else if (env.ALERT_EMAIL_TO && smtpTransport) {
    notifier = new EmailNotifier(smtpTransport, smtpFrom, env.ALERT_EMAIL_TO);
    mode.alerts = 'email';
  } else {
    notifier = new MockNotifier();
    mode.alerts = 'mock';
  }

  // Test-mode interlock: production must never run a mock ISSUING adapter (boxnow/oxygen/email).
  // Alerts are intentionally excluded — a mock notifier must not block a real production boot.
  if (core.env === 'production') {
    const mocked = (['boxnow', 'oxygen', 'email'] as const).filter((k) => mode[k] === 'mock');
    if (mocked.length) {
      throw new ConfigError(`refusing to run PRODUCTION with mock adapter(s): ${mocked.join(', ')} — provide live credentials`, 'RIGO_PRODUCTION_MOCK');
    }
  }

  return {
    core,
    port: Number(env.ORCHESTRATOR_PORT ?? '8080'),
    sharedSecret: env.RIGO_SHARED_SECRET || undefined,
    shopifyWebhookSecret: env.SHOPIFY_WEBHOOK_SECRET || undefined,
    boxnowWebhookSecret: env.BOXNOW_WEBHOOK_SECRET || undefined,
    store,
    pdfStore,
    repo,
    shopify,
    shopifyMapConfig: shopifyMapConfigFromEnv(env),
    shopifyNotifyCustomer: env.SHOPIFY_NOTIFY_CUSTOMER === 'true',
    notifier,
    deps: { store, label, receipt, email, pdfStore, notifier, logger },
    logger,
    mode,
  };
}
