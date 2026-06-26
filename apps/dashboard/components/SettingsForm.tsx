'use client';
import { useState } from 'react';
import type { SettingsResponse } from '@/lib/types';

/** Edit the non-secret operational settings. Secrets + env stay in .env (ADR). */
export function SettingsForm({ initial }: { initial: SettingsResponse }) {
  const [retention, setRetention] = useState(String(initial.effective.pdfRetentionDays));
  const [lockerKey, setLockerKey] = useState(initial.effective.shopifyLockerKey);
  const [notify, setNotify] = useState(initial.effective.shopifyNotifyCustomer);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pdfRetentionDays: Number(retention), shopifyLockerKey: lockerKey, shopifyNotifyCustomer: notify }),
      });
      const body = await res.json();
      if (!res.ok || body.ok === false) throw new Error(body.error?.message ?? body.error ?? 'failed');
      setMsg('Αποθηκεύτηκε.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="uploadbox" style={{ maxWidth: 520 }}>
      <div className="field">Ημέρες διατήρησης PDF / αρχείου (retention)</div>
      <input className="input" type="number" min={0} max={3650} value={retention} onChange={(e) => setRetention(e.target.value)} />
      <div className="field">Κλειδί locker (Shopify Note Attribute)</div>
      <input className="input" value={lockerKey} onChange={(e) => setLockerKey(e.target.value)} placeholder="π.χ. BOX NOW Locker" />
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        Ειδοποίηση πελάτη από το Shopify κατά την αποστολή
      </label>
      {err ? <div className="err">{err}</div> : null}
      {msg ? <div style={{ color: 'var(--green)', fontSize: 13 }}>{msg}</div> : null}
      <button className="btn prim" disabled={busy} onClick={save}>
        {busy ? 'Αποθήκευση…' : 'Αποθήκευση'}
      </button>
    </div>
  );
}
