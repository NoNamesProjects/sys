import { describe, it, expect } from 'vitest';
import { loadConfig, hasCredential } from '../src/config.js';
import { ConfigError } from '../src/errors.js';

describe('config (production interlock)', () => {
  it('defaults to sandbox with the sandbox Oxygen base', () => {
    const c = loadConfig({});
    expect(c.env).toBe('sandbox');
    expect(c.oxygen.baseUrl).toBe('https://sandbox-api.oxygen.gr/v1');
  });

  it('refuses production without the confirmation interlock', () => {
    expect(() => loadConfig({ RIGO_ENV: 'production' })).toThrow(ConfigError);
  });

  it('allows production only when explicitly confirmed', () => {
    const c = loadConfig({ RIGO_ENV: 'production', RIGO_CONFIRM_PRODUCTION: 'yes' });
    expect(c.env).toBe('production');
    expect(c.oxygen.baseUrl).toBe('https://api.oxygen.gr/v1');
  });

  it('reports credential presence (drives contract-test skip)', () => {
    const noKeys = loadConfig({});
    expect(hasCredential(noKeys, 'oxygen')).toBe(false);
    expect(hasCredential(noKeys, 'boxnow')).toBe(false);
    const withKeys = loadConfig({ OXYGEN_API_KEY: 'k', BOXNOW_CLIENT_ID: 'a', BOXNOW_CLIENT_SECRET: 'b' });
    expect(hasCredential(withKeys, 'oxygen')).toBe(true);
    expect(hasCredential(withKeys, 'boxnow')).toBe(true);
  });

  it('rejects an invalid RIGO_ENV', () => {
    expect(() => loadConfig({ RIGO_ENV: 'staging' })).toThrow(ConfigError);
  });
});
