'use client';

/* ==========================================================================
   Newsletter.tsx — dark "κέρδισε 5% έκπτωση" signup band.
   Preview-only: the submit is faked (no network call). On submit we swap the
   form for an accessible success message. Greek UI copy throughout.
   ========================================================================== */

import { useId, useState } from 'react';
import './newsletter.css';

export function Newsletter() {
  const [done, setDone] = useState(false);
  const emailId = useId();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // No real backend in this preview — just acknowledge gracefully.
    setDone(true);
  }

  return (
    <section className="mt-news" aria-labelledby={`${emailId}-title`}>
      <div className="mt-container mt-news__inner">
        <p className="mt-news__eyebrow">Κάνε εγγραφή και κέρδισε</p>

        <h2 id={`${emailId}-title`} className="mt-news__title">
          <span className="mt-news__accent">5%</span> ΕΚΠΤΩΣΗ
        </h2>

        <p className="mt-news__sub">
          Μπες στο newsletter για προσφορές &amp; νέες αφίξεις.
        </p>

        {done ? (
          <div className="mt-news__success" role="status" aria-live="polite">
            <span className="mt-news__check" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
                <path
                  d="M5 12.5l4.2 4.2L19 7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <p className="mt-news__success-text">
              Σ&apos; ευχαριστούμε! Έλεγξε το email σου.
            </p>
          </div>
        ) : (
          <form className="mt-news__form" onSubmit={handleSubmit} noValidate={false}>
            <label className="mt-sr-only" htmlFor={emailId}>
              Email
            </label>
            <input
              id={emailId}
              className="mt-news__field"
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              placeholder="Το email σου"
              aria-label="Email"
            />
            <button
              type="submit"
              className="mt-btn mt-btn--primary mt-btn--oncta mt-news__submit"
            >
              ΚΕΡΔΙΣΕ 5% ΕΚΠΤΩΣΗ
            </button>
          </form>
        )}

        {!done && (
          <p className="mt-news__note">
            Χωρίς spam. Μπορείς να διαγραφείς όποτε θέλεις.
          </p>
        )}
      </div>
    </section>
  );
}
