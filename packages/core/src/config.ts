import { ConfigError } from './errors.js';

/**
 * ADR — single config seam. Defaults to sandbox; production is refused unless RIGO_ENV=production
 * AND RIGO_CONFIRM_PRODUCTION=yes (boot interlock). Resolves provider base URLs from the env so
 * flipping sandbox→production is one variable.
 */

export type RigoEnv = 'sandbox' | 'production';

export interface RigoConfig {
  env: RigoEnv;
  dataDir: string;
  pdfRetentionDays: number;
  oxygen: { baseUrl: string; apiKey: string | undefined };
  boxnow: {
    apiUrl: string;
    locationApiUrl: string;
    clientId: string | undefined;
    clientSecret: string | undefined;
    originLocationId: string | undefined;
    trackingUrlTemplate: string;
  };
}

const OXYGEN_BASE = {
  sandbox: 'https://sandbox-api.oxygen.gr/v1',
  production: 'https://api.oxygen.gr/v1',
} as const;

function resolveEnv(raw: string | undefined): RigoEnv {
  const v = (raw ?? 'sandbox').toLowerCase();
  if (v === 'production') return 'production';
  if (v === 'sandbox') return 'sandbox';
  throw new ConfigError(`invalid RIGO_ENV: ${raw} (expected sandbox|production)`, 'RIGO_CONFIG_ENV');
}

/**
 * Load config from env. Calling this with env=production throws unless the interlock is set —
 * so a service literally cannot boot against production by accident.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): RigoConfig {
  const rigoEnv = resolveEnv(env.RIGO_ENV);

  if (rigoEnv === 'production' && env.RIGO_CONFIRM_PRODUCTION !== 'yes') {
    throw new ConfigError(
      'refusing to start in PRODUCTION: set RIGO_CONFIRM_PRODUCTION=yes to confirm real myDATA documents will be issued',
      'RIGO_CONFIG_PRODUCTION_INTERLOCK',
    );
  }

  return {
    env: rigoEnv,
    dataDir: env.RIGO_DATA_DIR ?? './data',
    pdfRetentionDays: Number(env.PDF_RETENTION_DAYS ?? '30'),
    oxygen: {
      baseUrl: env.OXYGEN_BASE_URL ?? OXYGEN_BASE[rigoEnv],
      apiKey: env.OXYGEN_API_KEY || undefined,
    },
    boxnow: {
      apiUrl: env.BOXNOW_API_URL ?? (rigoEnv === 'production' ? 'https://api-production.boxnow.gr' : 'https://api-stage.boxnow.gr'),
      locationApiUrl:
        env.BOXNOW_LOCATION_API_URL ??
        (rigoEnv === 'production' ? 'https://locationapi-production.boxnow.gr' : 'https://locationapi-stage.boxnow.gr'),
      clientId: env.BOXNOW_CLIENT_ID || undefined,
      clientSecret: env.BOXNOW_CLIENT_SECRET || undefined,
      originLocationId: env.BOXNOW_ORIGIN_LOCATION_ID || undefined,
      trackingUrlTemplate: env.BOXNOW_TRACKING_URL_TEMPLATE ?? 'https://boxnow.gr/track/{voucher}',
    },
  };
}

/** True when a named credential is present (drives contract-test skipping and /health/env). */
export function hasCredential(config: RigoConfig, which: 'boxnow' | 'oxygen'): boolean {
  if (which === 'oxygen') return Boolean(config.oxygen.apiKey);
  return Boolean(config.boxnow.clientId && config.boxnow.clientSecret);
}

/** Log loudly which environment is active (call once at boot). */
export function describeEnv(config: RigoConfig): string {
  return config.env === 'production'
    ? '🔴 PRODUCTION — real legal myDATA documents WILL be issued'
    : '🟢 SANDBOX — no real documents are issued';
}
