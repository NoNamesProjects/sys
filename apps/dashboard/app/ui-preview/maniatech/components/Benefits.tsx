import './benefits.css';
import { BENEFITS } from '../data';

/* ==========================================================================
   Benefits.tsx — trust strip under the hero (server component).
   A var(--mt-paper2) band with a responsive grid (3 -> 2 -> 1) of the
   BENEFITS from data.ts. Each cell: a 24px inline SVG icon (stroke
   currentColor / ink) inside a soft circle, a bold title and a muted line.
   Icons are decorative — the title text carries the meaning — so they are
   aria-hidden. Greek copy throughout.
   ========================================================================== */

/* Decorative 24px line icons, stroke currentColor so they inherit the ink. */
const ICONS: React.ReactNode[] = [
  /* 0 — Δωρεάν αποστολή (delivery van) */
  (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 6.5h10v9H3z" />
      <path d="M13 9.5h4l3 3v3h-7z" />
      <circle cx="7" cy="17.5" r="1.6" />
      <circle cx="17" cy="17.5" r="1.6" />
    </svg>
  ),
  /* 1 — Αντικαταβολή (banknote / pay on delivery) */
  (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="6.5" width="18" height="11" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5h.01M18 14.5h.01" />
    </svg>
  ),
  /* 2 — Άμεση παράδοση (clock) */
  (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  ),
];

/* Generic fallback icon (check inside circle) for any extra benefit. */
const FALLBACK_ICON: React.ReactNode = (
  <svg
    viewBox="0 0 24 24"
    width="24"
    height="24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <circle cx="12" cy="12" r="8.5" />
    <path d="m8.5 12 2.4 2.4 4.6-4.8" />
  </svg>
);

export function Benefits() {
  return (
    <section className="mt-benefits" aria-label="Γιατί να μας επιλέξετε">
      <div className="mt-container">
        <ul className="mt-benefits__grid">
          {BENEFITS.map((benefit, i) => (
            <li className="mt-benefit" key={benefit.title}>
              <span className="mt-benefit__icon">
                {ICONS[i] ?? FALLBACK_ICON}
              </span>
              <div className="mt-benefit__text">
                <h3 className="mt-benefit__title">{benefit.title}</h3>
                <p className="mt-benefit__line">{benefit.line}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
