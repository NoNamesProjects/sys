import { buildContext, purgeExpired } from './context.js';
import { buildServer } from './server.js';
import { reconcileStranded } from './process-order.js';

/** Bootstrap: load env → build context (logs active env loudly) → serve. */
async function main(): Promise<void> {
  const ctx = await buildContext();
  ctx.logger.info({ env: ctx.core.env, mode: ctx.mode }, ctx.core.env === 'production' ? '🔴 PRODUCTION' : '🟢 SANDBOX');

  const app = buildServer(ctx);

  // Periodic crash-recovery: drain stranded IN_FLIGHT rows every 5 minutes.
  const reconcileTimer = setInterval(() => {
    try {
      const n = reconcileStranded(ctx.store, 10 * 60 * 1000);
      if (n) ctx.logger.warn({ reconciled: n }, 'drained stranded in-flight orders');
    } catch (err) {
      ctx.logger.error({ err: (err as Error).message }, 'reconcile failed');
    }
  }, 5 * 60 * 1000);
  reconcileTimer.unref();

  // Daily ADR-010 retention purge (PDFs + PII order-log rows + payloads).
  const purgeTimer = setInterval(() => {
    try {
      purgeExpired(ctx);
    } catch (err) {
      ctx.logger.error({ err: (err as Error).message }, 'purge failed');
    }
  }, 24 * 60 * 60 * 1000);
  purgeTimer.unref();

  await app.listen({ port: ctx.port, host: '0.0.0.0' });
  ctx.logger.info({ port: ctx.port }, 'orchestrator listening');
}

main().catch((err) => {
  console.error('orchestrator failed to start:', err);
  process.exit(1);
});
