'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface DryRun {
  valid: number;
  invalid: number;
  errors: Array<{ orderNumber?: string; issues?: Array<{ path: string; message: string }> }>;
}

export function UploadForm() {
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [dry, setDry] = useState<DryRun | null>(null);
  const [busy, setBusy] = useState<'' | 'dry' | 'process'>('');
  const [err, setErr] = useState<string | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setCsv(await f.text());
    setDry(null);
  }

  async function send(mode: 'dry-run' | 'process') {
    setBusy(mode === 'dry-run' ? 'dry' : 'process');
    setErr(null);
    try {
      const res = await fetch('/api/batch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv, mode }) });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'failed');
      if (mode === 'dry-run') setDry(body.result as DryRun);
      else router.push('/');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="uploadbox">
      <div className="field">Επίλεξε αρχείο CSV παραγγελιών</div>
      <input className="input" type="file" accept=".csv,text/csv" onChange={onFile} />
      {fileName ? (
        <div className="psub">
          {fileName} · {csv.split('\n').filter((l) => l.trim()).length - 1} γραμμές
        </div>
      ) : null}
      {err ? <div className="err">{err}</div> : null}

      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn" disabled={!csv || busy !== ''} onClick={() => send('dry-run')}>
          {busy === 'dry' ? '…' : 'Δοκιμή (dry-run)'}
        </button>
        <button className="btn prim" disabled={!csv || busy !== ''} onClick={() => send('process')}>
          {busy === 'process' ? 'Επεξεργασία…' : 'Επεξεργασία παρτίδας'}
        </button>
      </div>

      {dry ? (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>
            Δοκιμή: <span className="mono">{dry.valid}</span> έγκυρες · <span className="mono">{dry.invalid}</span> με σφάλμα
          </div>
          <div className="psub">Δεν εκδόθηκε κανένα παραστατικό. Έλεγξε και πάτησε «Επεξεργασία παρτίδας».</div>
          {dry.errors?.length ? (
            <ul style={{ fontSize: 13, color: 'var(--terra)' }}>
              {dry.errors.slice(0, 10).map((e, i) => (
                <li key={i}>
                  #{e.orderNumber ?? '?'}: {e.issues?.map((x) => `${x.path} — ${x.message}`).join('; ')}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
