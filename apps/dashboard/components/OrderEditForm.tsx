'use client';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OrderDetailProjection, OrderEditPatch } from '../lib/types';

/** ADR-005 launch VAT catalog (key → Greek label). Mirrored locally so this client form never
 *  pulls @rigo/core (zod + node) into the browser bundle. */
const VAT_OPTIONS: Array<[string, string]> = [
  ['STANDARD_24', 'ΦΠΑ 24%'],
  ['REDUCED_13', 'ΦΠΑ 13%'],
  ['SUPER_REDUCED_6', 'ΦΠΑ 6%'],
  ['ZERO_0', 'ΦΠΑ 0%'],
  ['EXEMPT', 'Άνευ ΦΠΑ'],
];

const ATTENTION = new Set(['NEEDS_REVIEW', 'ERROR_EMAIL', 'FAILED']);

const ShieldIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3 4 6v5c0 5 3.4 7.7 8 9 4.6-1.3 8-4 8-9V6z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

interface Scalars {
  email: string;
  phone: string;
  vatNumber: string;
  line1: string;
  number: string;
  city: string;
  postalCode: string;
  lockerId: string;
}
interface EditLine {
  _k: number;
  description: string;
  quantity: string;
  unitNetValue: string;
  vatCategory: string;
  sku: string;
  discount: string;
}

function seedScalars(d: OrderDetailProjection): Scalars {
  const c = d.customer;
  const a = c?.address;
  return {
    email: c?.email ?? '',
    phone: c?.phone ?? '',
    vatNumber: c?.vatNumber ?? '',
    line1: a?.line1 ?? '',
    number: a?.number ?? '',
    city: a?.city ?? '',
    postalCode: a?.postalCode ?? '',
    lockerId: d.shipping?.lockerId ?? '',
  };
}
function seedLines(d: OrderDetailProjection): EditLine[] {
  return d.lines.map((l, i) => ({
    _k: i + 1,
    description: l.description,
    quantity: String(l.quantity),
    unitNetValue: l.unitNetValue,
    vatCategory: l.vatCategory,
    sku: l.sku ?? '',
    discount: '',
  }));
}
function normLines(ls: EditLine[]): string {
  return JSON.stringify(ls.map((l) => [l.description, l.quantity, l.unitNetValue, l.vatCategory, l.sku, l.discount]));
}

/** Heuristic: which field does the current failure point at? Highlighted (not errored) on open. */
function reviewFieldFor(d: OrderDetailProjection): string | null {
  if (!ATTENTION.has(d.status)) return null;
  const step = d.review?.step;
  if (d.status === 'ERROR_EMAIL' || step === 'Email') return 'customer.email';
  if (step === 'Ετικέτα') return 'shipping.lockerId';
  if (step === 'Απόδειξη') return d.isInvoice ? 'customer.vatNumber' : null;
  return null;
}

/** PII-free Greek message keyed on the server-returned issue path (codes/messages are not shown). */
function greekForPath(path: string): string {
  const line = /^lines\.\d+\.(\w+)$/.exec(path);
  if (line) {
    const f = line[1];
    const m: Record<string, string> = {
      description: 'Συμπλήρωσε περιγραφή',
      quantity: 'Μη έγκυρη ποσότητα',
      unitNetValue: 'Μη έγκυρη καθαρή αξία',
      vatCategory: 'Επίλεξε κατηγορία ΦΠΑ',
      discount: 'Μη έγκυρη έκπτωση',
      sku: 'Μη έγκυρος κωδικός',
    };
    return m[f] ?? 'Μη έγκυρη τιμή';
  }
  const m: Record<string, string> = {
    'customer.email': 'Μη έγκυρο email',
    'customer.phone': 'Μη έγκυρο τηλέφωνο',
    'customer.vatNumber': 'Μη έγκυρο ΑΦΜ',
    'customer.address.line1': 'Μη έγκυρη οδός',
    'customer.address.number': 'Μη έγκυρος αριθμός',
    'customer.address.city': 'Μη έγκυρη πόλη',
    'customer.address.postalCode': 'Μη έγκυρος Τ.Κ.',
    'shipping.lockerId': 'Μη έγκυρο locker',
  };
  return m[path] ?? 'Μη έγκυρη τιμή';
}

/**
 * Inline EDIT + fix-and-reprocess form on the dossier. Pre-filled from the detail projection;
 * builds a minimal OrderEditPatch (only changed fields; `lines` sent wholesale only when edited),
 * POSTs to /api/order-edit, surfaces 422 field issues in Greek, and refreshes on success so the
 * dossier + ledger reflect the new state. Editing never double-issues — idempotency skips DONE steps.
 */
export function OrderEditForm({ detail }: { detail: OrderDetailProjection }) {
  const router = useRouter();
  const attention = ATTENTION.has(detail.status);
  const reviewField = reviewFieldFor(detail);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Scalars>(() => seedScalars(detail));
  const [lines, setLines] = useState<EditLine[]>(() => seedLines(detail));
  const [reprocess, setReprocess] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [generalErr, setGeneralErr] = useState<string | null>(null);
  const nextK = useRef(detail.lines.length + 1);
  const seedLineSnapshot = useRef(normLines(seedLines(detail)));

  // Reset to a fresh seed whenever the underlying order changes while the form is closed
  // (e.g. after a successful edit → router.refresh()), so the next open shows current values.
  useEffect(() => {
    if (open) return;
    setForm(seedScalars(detail));
    setLines(seedLines(detail));
    nextK.current = detail.lines.length + 1;
    seedLineSnapshot.current = normLines(seedLines(detail));
    setFieldErrors({});
    setGeneralErr(null);
    setReprocess(true);
  }, [detail, open]);

  if (!detail.payloadAvailable) return null;

  const clearErr = (path: string) =>
    setFieldErrors((fe) => {
      if (!fe[path]) return fe;
      const n = { ...fe };
      delete n[path];
      return n;
    });

  function setScalar(key: keyof Scalars, path: string, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
    clearErr(path);
  }
  function updateLine(k: number, field: keyof EditLine, value: string) {
    setLines((prev) => prev.map((l) => (l._k === k ? { ...l, [field]: value } : l)));
    // mirror the scalar fields: clear this line/field's flagged error as soon as it's edited
    const idx = lines.findIndex((l) => l._k === k);
    if (idx >= 0) clearErr(`lines.${idx}.${field}`);
  }
  function addLine() {
    setLines((prev) => [
      ...prev,
      { _k: nextK.current++, description: '', quantity: '1', unitNetValue: '0', vatCategory: prev[prev.length - 1]?.vatCategory ?? 'STANDARD_24', sku: '', discount: '' },
    ]);
  }
  function removeLine(k: number) {
    setLines((prev) => prev.filter((l) => l._k !== k));
  }

  function buildPatch(): OrderEditPatch {
    const s0 = seedScalars(detail);
    const patch: OrderEditPatch = {};
    const cust: NonNullable<OrderEditPatch['customer']> = {};
    if (form.email !== s0.email) cust.email = form.email.trim();
    if (form.phone !== s0.phone) cust.phone = form.phone.trim();
    if (detail.isInvoice && form.vatNumber !== s0.vatNumber) cust.vatNumber = form.vatNumber.trim() === '' ? null : form.vatNumber.trim();
    const addr: NonNullable<NonNullable<OrderEditPatch['customer']>['address']> = {};
    if (form.line1 !== s0.line1) addr.line1 = form.line1.trim();
    if (form.number !== s0.number) addr.number = form.number.trim();
    if (form.city !== s0.city) addr.city = form.city.trim();
    if (form.postalCode !== s0.postalCode) addr.postalCode = form.postalCode.trim();
    if (Object.keys(addr).length) cust.address = addr;
    if (Object.keys(cust).length) patch.customer = cust;
    if (form.lockerId !== s0.lockerId) patch.shipping = { lockerId: form.lockerId.trim() };
    if (normLines(lines) !== seedLineSnapshot.current) {
      patch.lines = lines.map((l) => ({
        description: l.description.trim(),
        quantity: l.quantity.trim(),
        unitNetValue: l.unitNetValue.trim(),
        vatCategory: l.vatCategory,
        ...(l.sku.trim() ? { sku: l.sku.trim() } : {}),
        ...(l.discount.trim() ? { discount: l.discount.trim() } : {}),
      }));
    }
    return patch;
  }

  const patch = buildPatch();
  const dirty = Object.keys(patch).length > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = buildPatch();
    if (Object.keys(body).length === 0) {
      setGeneralErr('Άλλαξε τουλάχιστον ένα πεδίο για αποθήκευση.');
      return;
    }
    setBusy(true);
    setGeneralErr(null);
    setFieldErrors({});
    try {
      const res = await fetch('/api/order-edit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ orderNumber: detail.orderNumber, patch: body, reprocess }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        issues?: Array<{ path?: string }>;
        message?: string | null;
        error?: string;
      };
      if (res.ok && data.ok) {
        setOpen(false);
        router.refresh();
        return;
      }
      if (res.status === 422 && Array.isArray(data.issues)) {
        const fe: Record<string, string> = {};
        for (const it of data.issues) if (it?.path) fe[it.path] = greekForPath(it.path);
        setFieldErrors(fe);
        setGeneralErr(Object.keys(fe).length ? 'Διόρθωσε τα επισημασμένα πεδία και δοκίμασε ξανά.' : data.message ?? 'Μη έγκυρα στοιχεία.');
      } else if (res.status === 409) {
        setGeneralErr(data.message ?? 'Τα στοιχεία διαγράφηκαν — δεν γίνεται επεξεργασία.');
      } else {
        setGeneralErr(data.message ?? data.error ?? 'Κάτι πήγε στραβά. Δοκίμασε ξανά.');
      }
    } catch {
      setGeneralErr('Σφάλμα δικτύου. Δοκίμασε ξανά.');
    } finally {
      setBusy(false);
    }
  }

  function cancel() {
    setOpen(false);
  }

  const renderScalar = (
    key: keyof Scalars,
    path: string,
    label: string,
    opts: { type?: string; inputMode?: 'text' | 'email' | 'tel' | 'numeric'; autoComplete?: string; placeholder?: string; wide?: boolean } = {},
  ) => {
    const err = fieldErrors[path];
    const flag = !err && path === reviewField;
    const id = `ef-${key}`;
    return (
      <div className={`effield${err ? ' err' : flag ? ' flag' : ''}${opts.wide ? ' wide' : ''}`}>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          className="input"
          type={opts.type ?? 'text'}
          value={form[key]}
          placeholder={opts.placeholder}
          inputMode={opts.inputMode}
          autoComplete={opts.autoComplete}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-err` : undefined}
          onChange={(e) => setScalar(key, path, e.target.value)}
        />
        {err ? (
          <span className="eferr" id={`${id}-err`}>
            {err}
          </span>
        ) : flag && detail.review ? (
          <span className="efhint">{detail.review.reason}</span>
        ) : null}
      </div>
    );
  };

  const vatOptionsFor = (current: string) => {
    const known = VAT_OPTIONS.some(([v]) => v === current);
    const opts = known ? VAT_OPTIONS : [[current, current] as [string, string], ...VAT_OPTIONS];
    return opts.map(([v, lab]) => (
      <option key={v} value={v}>
        {lab}
      </option>
    ));
  };

  return (
    <section className={`card editcard${attention ? ' attn' : ''}`}>
      <header className="cdcard">
        <h2>Επεξεργασία &amp; επανάληψη</h2>
        {!open ? (
          <button type="button" className={`btn sm${attention ? ' solvet' : ''}`} onClick={() => setOpen(true)}>
            {attention ? 'Διόρθωσε & ξαναπροσπάθησε' : 'Επεξεργασία στοιχείων'}
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={cancel} disabled={busy}>
            Κλείσιμο
          </button>
        )}
      </header>

      {open ? (
        <form className="editform" onSubmit={submit} noValidate>
          {attention && detail.review ? (
            <div className="efbanner" role="status">
              <span className="efbstep">{detail.review.step}</span>
              <div>
                <div className="efbreason">{detail.review.reason}</div>
                <div className="efbcalm">
                  {ShieldIcon}
                  {detail.review.calm}
                </div>
              </div>
            </div>
          ) : null}

          <fieldset className="efset">
            <legend>Στοιχεία πελάτη</legend>
            <div className="efgrid">
              {renderScalar('email', 'customer.email', 'Email', { type: 'email', inputMode: 'email', autoComplete: 'email', wide: true })}
              {renderScalar('phone', 'customer.phone', 'Τηλέφωνο', { type: 'tel', inputMode: 'tel', autoComplete: 'tel' })}
              {detail.isInvoice ? renderScalar('vatNumber', 'customer.vatNumber', 'ΑΦΜ', { inputMode: 'numeric' }) : null}
            </div>
          </fieldset>

          <fieldset className="efset">
            <legend>Διεύθυνση &amp; αποστολή</legend>
            <div className="efgrid">
              {renderScalar('line1', 'customer.address.line1', 'Οδός', { wide: true })}
              {renderScalar('number', 'customer.address.number', 'Αριθμός')}
              {renderScalar('postalCode', 'customer.address.postalCode', 'Τ.Κ.', { inputMode: 'numeric' })}
              {renderScalar('city', 'customer.address.city', 'Πόλη')}
              {renderScalar('lockerId', 'shipping.lockerId', 'Locker BOX NOW', { placeholder: 'π.χ. ΑΘ-204' })}
            </div>
          </fieldset>

          <fieldset className="efset">
            <legend>Γραμμές παραγγελίας</legend>
            <div className="eflines">
              <div className="eflinehead" aria-hidden="true">
                <span>Περιγραφή</span>
                <span>Ποσότ.</span>
                <span>Καθαρή/τεμ.</span>
                <span>ΦΠΑ</span>
                <span />
              </div>
              {lines.map((l, i) => (
                <div key={l._k} className="eflinerow">
                  <input
                    className={`input${fieldErrors[`lines.${i}.description`] ? ' inerr' : ''}`}
                    aria-label={`Περιγραφή γραμμής ${i + 1}`}
                    aria-invalid={fieldErrors[`lines.${i}.description`] ? true : undefined}
                    value={l.description}
                    onChange={(e) => updateLine(l._k, 'description', e.target.value)}
                  />
                  <input
                    className={`input${fieldErrors[`lines.${i}.quantity`] ? ' inerr' : ''}`}
                    inputMode="decimal"
                    aria-label={`Ποσότητα γραμμής ${i + 1}`}
                    aria-invalid={fieldErrors[`lines.${i}.quantity`] ? true : undefined}
                    value={l.quantity}
                    onChange={(e) => updateLine(l._k, 'quantity', e.target.value)}
                  />
                  <input
                    className={`input${fieldErrors[`lines.${i}.unitNetValue`] ? ' inerr' : ''}`}
                    inputMode="decimal"
                    aria-label={`Καθαρή αξία ανά τεμάχιο γραμμής ${i + 1}`}
                    aria-invalid={fieldErrors[`lines.${i}.unitNetValue`] ? true : undefined}
                    value={l.unitNetValue}
                    onChange={(e) => updateLine(l._k, 'unitNetValue', e.target.value)}
                  />
                  <select
                    className={`fselect${fieldErrors[`lines.${i}.vatCategory`] ? ' inerr' : ''}`}
                    aria-label={`Κατηγορία ΦΠΑ γραμμής ${i + 1}`}
                    aria-invalid={fieldErrors[`lines.${i}.vatCategory`] ? true : undefined}
                    value={l.vatCategory}
                    onChange={(e) => updateLine(l._k, 'vatCategory', e.target.value)}
                  >
                    {vatOptionsFor(l.vatCategory)}
                  </select>
                  <button
                    type="button"
                    className="eflinedel"
                    aria-label={`Αφαίρεση γραμμής ${i + 1}`}
                    onClick={() => removeLine(l._k)}
                    disabled={lines.length <= 1}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            {(() => {
              const lineErrs = Object.keys(fieldErrors).filter((k) => k.startsWith('lines.'));
              if (!lineErrs.length) return null;
              return (
                <ul className="eflineerrs">
                  {lineErrs.map((k) => {
                    const n = Number(/^lines\.(\d+)\./.exec(k)?.[1] ?? 0) + 1;
                    return (
                      <li key={k}>
                        Γραμμή {n}: {fieldErrors[k]}
                      </li>
                    );
                  })}
                </ul>
              );
            })()}
            <button type="button" className="wblink" onClick={addLine}>
              + Προσθήκη γραμμής
            </button>
          </fieldset>

          <div className="efreprocess">
            <label className="efcheck">
              <input type="checkbox" className="ckbox" checked={reprocess} onChange={(e) => setReprocess(e.target.checked)} />
              <span>Επανεπεξεργασία μετά την αποθήκευση</span>
            </label>
            <p className="efnote">
              {ShieldIcon}
              Δεν εκδίδεται ποτέ δεύτερο παραστατικό ή δεύτερη ετικέτα — τα ήδη ολοκληρωμένα βήματα παραλείπονται.
            </p>
          </div>

          {generalErr ? (
            <p className="efgeneral" role="alert">
              {generalErr}
            </p>
          ) : null}

          <div className="effoot">
            <button type="submit" className="btn prim" disabled={busy || !dirty}>
              {busy ? 'Αποθήκευση…' : reprocess ? 'Αποθήκευση & επανάληψη' : 'Αποθήκευση'}
            </button>
            <button type="button" className="btn" onClick={cancel} disabled={busy}>
              Ακύρωση
            </button>
            {!dirty ? <span className="efhintmut">Άλλαξε ένα πεδίο για αποθήκευση</span> : null}
          </div>
        </form>
      ) : (
        <p className="dnote">
          Διόρθωσε email, διεύθυνση, locker ή γραμμές και ξανατρέξε τη ροή.
          {attention && detail.review ? ` ${detail.review.reason}` : ''} Δεν εκδίδεται ποτέ δεύτερο παραστατικό — τα ολοκληρωμένα βήματα παραλείπονται.
        </p>
      )}
    </section>
  );
}
