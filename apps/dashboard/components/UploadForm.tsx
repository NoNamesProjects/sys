'use client';
import { useState, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';

interface DryRun {
  valid: number;
  invalid: number;
  errors: Array<{ orderNumber?: string; issues?: Array<{ path: string; message: string }> }>;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  return `${(kb / 1024).toFixed(1).replace('.', ',')} MB`;
}

const UploadIcon = () => (
  <svg viewBox="0 0 24 24">
    <path d="M12 15V3m0 0l-4 4m4-4l4 4" />
    <path d="M4 14v4a2 2 0 002 2h12a2 2 0 002-2v-4" />
  </svg>
);
const FileIcon = () => (
  <svg viewBox="0 0 24 24">
    <path d="M14 3v5h5" />
    <path d="M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V8l-6-5z" />
  </svg>
);
const CheckIcon = () => (
  <svg viewBox="0 0 24 24">
    <path d="M20 6L9 17l-5-5" />
  </svg>
);
const ShieldIcon = () => (
  <svg viewBox="0 0 24 24">
    <path d="M12 3l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V6l7-3z" />
    <path d="M9 12l2 2 4-4" />
  </svg>
);
const ClockIcon = () => (
  <svg viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v4l3 2" />
  </svg>
);

/** Static on-brand guidance — fills the second column, grounded in the real BOX NOW + myDATA flow. */
function UploadGuide() {
  return (
    <aside className="upguide">
      <div className="ugtitle">Οδηγός</div>
      <div className="ugsec">
        <div className="ugh">
          <FileIcon /> Τι χρειάζεται το CSV
        </div>
        <div className="ugp">
          Μία γραμμή ανά παραγγελία. Δέχεται και τη native εξαγωγή του Shopify (Παραγγελίες →
          Εξαγωγή).
        </div>
        <div className="ugchips">
          <span className="ugchip">orderNumber</span>
          <span className="ugchip">email</span>
          <span className="ugchip">ΑΦΜ · προαιρ.</span>
          <span className="ugchip">locker BOX NOW</span>
          <span className="ugchip">είδη · ποσότ. · τιμή</span>
        </div>
      </div>
      <div className="ugsec safe">
        <div className="ugh">
          <ShieldIcon /> Ασφαλής ροή
        </div>
        <div className="ugp">
          Η «Δοκιμή» ελέγχει τα δεδομένα <b>χωρίς να εκδώσει κανένα παραστατικό</b>. Μόνο η
          «Επεξεργασία» εκδίδει.
        </div>
      </div>
      <div className="ugsec">
        <div className="ugh">
          <ClockIcon /> Τι γίνεται μετά, ανά παραγγελία
        </div>
        <div className="ugsteps">
          <div className="ugstep s1">
            <span className="gd">1</span>
            <span className="ugslab">
              <b>Ετικέτα BOX NOW</b>
              <span>voucher για το locker</span>
            </span>
          </div>
          <div className="ugstep s2">
            <span className="gd">2</span>
            <span className="ugslab">
              <b>Απόδειξη myDATA</b>
              <span>νόμιμο παραστατικό + ΜΑΡΚ</span>
            </span>
          </div>
          <div className="ugstep s3">
            <span className="gd">3</span>
            <span className="ugslab">
              <b>Email στον πελάτη</b>
              <span>με ετικέτα + απόδειξη</span>
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}

export function UploadForm() {
  const router = useRouter();
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [busy, setBusy] = useState<'' | 'dry' | 'process'>('');
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  async function loadFile(f: File) {
    setFileName(f.name);
    setFileSize(f.size);
    setCsv(await f.text());
    setDry(null);
    setErr(null);
  }

  function clearFile() {
    setCsv('');
    setFileName('');
    setFileSize(0);
    setDry(null);
    setErr(null);
  }

  async function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) await loadFile(f);
  }

  async function send(mode: 'dry-run' | 'process') {
    setBusy(mode === 'dry-run' ? 'dry' : 'process');
    setErr(null);
    try {
      const res = await fetch('/api/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ csv, mode }),
      });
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

  const lines = csv ? csv.split('\n').filter((l) => l.trim()).length - 1 : 0;
  const hasFile = Boolean(csv);
  const tested = dry !== null;
  const clean = tested && dry.invalid === 0;

  return (
    <div className="upwrap">
      {/* progress through the safe flow — mirrors the order pipeline language */}
      <div className="upflow" aria-hidden="true">
        <div className={`upstep ${hasFile ? 'ok' : 'on'}`}>
          <span className="n">{hasFile ? '✓' : '1'}</span>
          <span className="t">Επιλογή</span>
        </div>
        <span className={`upline${hasFile ? ' fill' : ''}`} />
        <div className={`upstep ${tested ? 'ok' : hasFile ? 'on' : ''}`}>
          <span className="n">{tested ? '✓' : '2'}</span>
          <span className="t">Δοκιμή</span>
        </div>
        <span className={`upline${tested ? ' fill' : ''}`} />
        <div className={`upstep ${tested ? 'on' : ''}`}>
          <span className="n">3</span>
          <span className="t">Επεξεργασία</span>
        </div>
      </div>

      <div className="uplayout">
        <div className="upmain">
          {hasFile ? (
            <div className="filecard">
              <span className="glyph">
                <FileIcon />
              </span>
              <div className="fileinfo">
                <div className="fn" title={fileName}>
                  {fileName}
                </div>
                <div className="fm">
                  {formatSize(fileSize)} · {lines} {lines === 1 ? 'γραμμή' : 'γραμμές'}
                </div>
              </div>
              <button
                type="button"
                className="changefile"
                onClick={clearFile}
                disabled={busy !== ''}
              >
                Αλλαγή
              </button>
            </div>
          ) : (
            <label
              className={`dropzone${drag ? ' drag' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={onDrop}
            >
              <input
                className="dz-input"
                type="file"
                accept=".csv,text/csv"
                aria-label="Επίλεξε αρχείο CSV παραγγελιών"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadFile(f);
                }}
              />
              <span className="dz-ico">
                <UploadIcon />
              </span>
              <span className="dz-main">
                Σύρε το αρχείο CSV εδώ ή <b>πάτησε για επιλογή</b>
              </span>
              <span className="dz-sub">
                <span>Μία γραμμή ανά παραγγελία</span>
                <span className="dz-tag">.csv</span>
                <span>δέχεται και εξαγωγή Shopify</span>
              </span>
            </label>
          )}

          {err ? <div className="err">{err}</div> : null}

          {dry ? (
            <div className="dryres">
              <div className="dryhead">
                Αποτέλεσμα δοκιμής
                <span className="drypill ok">{dry.valid} έγκυρες</span>
                {dry.invalid ? <span className="drypill bad">{dry.invalid} με σφάλμα</span> : null}
              </div>
              <div className="psub" style={{ margin: 0 }}>
                Δεν εκδόθηκε κανένα παραστατικό. Έλεγξε και πάτησε «Επεξεργασία παρτίδας».
              </div>
              {dry.errors?.length ? (
                <ul className="dryerrs">
                  {dry.errors.slice(0, 10).map((e, i) => (
                    <li key={i}>
                      #{e.orderNumber ?? '?'}:{' '}
                      {e.issues?.map((x) => `${x.path} — ${x.message}`).join('; ')}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div className="upactions">
            <button className="btn" disabled={!csv || busy !== ''} onClick={() => send('dry-run')}>
              {busy === 'dry' ? '…' : 'Δοκιμή (dry-run)'}
            </button>
            <button
              className="btn prim"
              disabled={!csv || busy !== ''}
              onClick={() => send('process')}
            >
              {busy === 'process' ? 'Επεξεργασία…' : 'Επεξεργασία παρτίδας'}
            </button>
            {!hasFile ? (
              <span className="uphint">Επίλεξε ένα αρχείο για να ξεκινήσεις.</span>
            ) : clean ? (
              <span className="uphint ready">
                <CheckIcon /> Έτοιμο για επεξεργασία
              </span>
            ) : tested ? (
              <span className="uphint warn">Υπάρχουν παραγγελίες με σφάλμα.</span>
            ) : (
              <span className="uphint">Προτείνεται πρώτα «Δοκιμή».</span>
            )}
          </div>
        </div>

        <UploadGuide />
      </div>
    </div>
  );
}
