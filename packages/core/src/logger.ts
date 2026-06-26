import { pino, type Logger, type LoggerOptions } from 'pino';
import { REDACT_PATHS } from './redact.js';

export type { Logger };

/**
 * Project logger. PII redaction (ADR-010) is applied at the pino layer for logs; DB/HTTP use
 * `scrubForPersistence`. Never log full document bodies at info level.
 */
export function createLogger(opts: LoggerOptions = {}): Logger {
  // Pull `name` out so it becomes base.service, not pino's top-level `name` (which the PII
  // redaction would censor since "name" is a customer-PII path).
  const { name, ...rest } = opts;
  return pino({
    level: process.env.LOG_LEVEL ?? 'info',
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { service: name ?? 'rigo' },
    ...rest,
  });
}

export const logger: Logger = createLogger();
