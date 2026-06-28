import { requireOperator } from '@/lib/auth';
import { orchestrator } from '@/lib/orchestrator';
import { Sidebar } from '@/components/Sidebar';
import { EnvBar } from '@/components/ui';
import { SettingsForm } from '@/components/SettingsForm';
import type { HealthEnv, SettingsResponse } from '@/lib/types';

const INTEGRATIONS = [
  { key: 'boxnow', name: 'BOX NOW', unlock: 'BOXNOW_CLIENT_ID / SECRET' },
  { key: 'oxygen', name: 'Oxygen myDATA', unlock: 'OXYGEN_API_KEY' },
  { key: 'email', name: 'Email (SMTP)', unlock: 'SMTP_HOST' },
] as const;

export default async function SettingsPage() {
  await requireOperator();
  let health: HealthEnv | null = null;
  let settings: SettingsResponse | null = null;
  let error: string | null = null;
  try {
    health = await orchestrator.health();
    settings = await orchestrator.getSettings();
  } catch (e) {
    error = (e as Error).message;
  }

  // Alerts diagnostic — channel + configured boolean from /health/env. NEVER a recipient/token value.
  const alerts = health?.alerts ?? { channel: 'mock', configured: false };
  const CHANNEL_LABEL: Record<string, string> = { email: 'Email', telegram: 'Telegram', mock: 'Αδρανείς' };
  const channelLabel = CHANNEL_LABEL[alerts.channel] ?? alerts.channel;

  return (
    <div className="app">
      <Sidebar active="settings" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content" style={{ maxWidth: 920 }}>
          <div className="phead">
            <div>
              <div className="peyebrow">Σύστημα</div>
              <h1 className="ptitle">Ρυθμίσεις</h1>
              <div className="psub">Κατάσταση ενσωματώσεων & API + λειτουργικές ρυθμίσεις. Τα μυστικά και το περιβάλλον ορίζονται μόνο στο .env.</div>
            </div>
          </div>

          {error || !health ? (
            <div className="empty">
              <div className="echeck" style={{ background: 'var(--terra-bg)', color: 'var(--terra)' }}>!</div>
              <div className="etitle">Ο orchestrator δεν είναι διαθέσιμος</div>
              <div className="esub">{error}</div>
            </div>
          ) : (
            <>
              <div className="card" style={{ padding: 18, marginBottom: 18 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span className={`badge ${health.env === 'production' ? 'attn' : 'idle'}`}>
                    <span className="bd" />
                    {health.env === 'production' ? 'Ζωντανό (Production)' : 'Δοκιμαστικό (Sandbox)'}
                  </span>
                  <span className="psub" style={{ marginTop: 0 }}>{health.description}</span>
                </div>
                <div className="psub" style={{ marginTop: 8 }}>Το περιβάλλον ορίζεται μόνο από το host (RIGO_ENV) — δεν αλλάζει από εδώ.</div>
              </div>

              <div className="chips" style={{ marginBottom: 24 }}>
                {INTEGRATIONS.map((it) => {
                  const live = health!.mode[it.key] === 'live';
                  return (
                    <div key={it.key} className="chip" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                        <span style={{ fontWeight: 600 }}>{it.name}</span>
                        <span className={`badge ${live ? 'done' : 'idle'}`} style={{ marginLeft: 'auto' }}>
                          <span className="bd" />
                          {live ? 'Live' : 'Mock'}
                        </span>
                      </div>
                      {!live ? (
                        <div className="lab" style={{ fontSize: 12 }}>
                          Ξεκλειδώνει με <span className="mono">{it.unlock}</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                <div className="chip" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
                    <span style={{ fontWeight: 600 }}>Shopify</span>
                    <span className={`badge ${health.shopify?.configured ? 'done' : 'idle'}`} style={{ marginLeft: 'auto' }}>
                      <span className="bd" />
                      {health.shopify?.configured ? 'Συνδεδεμένο' : '—'}
                    </span>
                  </div>
                  <div className="lab" style={{ fontSize: 12 }}>Locker key: {health.shopify?.lockerKeyConfigured ? 'ορισμένο' : '—'}</div>
                </div>
                <div className="chip diag">
                  <div className="diaghead">
                    <span className="diagname">Ειδοποιήσεις</span>
                    <span className={`badge ${alerts.configured ? 'done' : 'idle'}`}>
                      <span className="bd" />
                      {channelLabel}
                    </span>
                  </div>
                  <div className="diagsub">
                    {alerts.configured
                      ? `Κανάλι: ${channelLabel} · ειδοποίηση όταν μια παραγγελία χρειάζεται έλεγχο`
                      : 'Ξεκλειδώνει με ALERT_EMAIL_TO (+ SMTP) ή TELEGRAM_BOT_TOKEN'}
                  </div>
                </div>
              </div>

              <div className="peyebrow" style={{ marginBottom: 10 }}>Λειτουργικές ρυθμίσεις (επεξεργάσιμες)</div>
              {settings ? <SettingsForm initial={settings} /> : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
