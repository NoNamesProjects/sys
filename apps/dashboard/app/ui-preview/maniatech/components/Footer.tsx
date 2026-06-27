import './footer.css';
import { FOOTER_COLS } from '../data';

/* ==========================================================================
   Footer.tsx — site footer (server component).
   --------------------------------------------------------------------------
   Dark band on var(--mt-ink) with light text. Inside .mt-container:
   a brand block (the "M" chip + "MANIATECH" + a muted-light blurb) and the
   FOOTER_COLS rendered as link columns (uppercase title + vertical list of
   muted-light links that brighten to white on hover/focus). Below a hairline:
   a payment-methods row of small text pills and a copyright line.
   Columns wrap 3 -> 2 -> 1 down to mobile. Greek copy throughout.
   ========================================================================== */

/* Sample payment methods — plain text pills, no logos invented. */
const PAYMENTS: string[] = ['Visa', 'Mastercard', 'Αντικαταβολή', 'PayPal', 'Apple Pay'];

export function Footer() {
  return (
    <footer className="mt-footer" aria-labelledby="mt-footer-heading">
      <h2 id="mt-footer-heading" className="mt-sr-only">
        Υποσέλιδο καταστήματος
      </h2>

      <div className="mt-container">
        {/* Top region — brand + link columns. */}
        <div className="mt-footer__top">
          {/* Brand block */}
          <div className="mt-footer__brand">
            <a className="mt-footer__logo" href="#" aria-label="ManiaTech — αρχική">
              <span className="mt-footer__chip" aria-hidden="true">
                M
              </span>
              <span className="mt-footer__name">MANIATECH</span>
            </a>
            <p className="mt-footer__blurb">
              Τεχνολογία &amp; gadgets στην καλύτερη τιμή.
            </p>
          </div>

          {/* Link columns from FOOTER_COLS */}
          <nav className="mt-footer__cols" aria-label="Σύνδεσμοι υποσέλιδου">
            {FOOTER_COLS.map((col) => (
              <div className="mt-footer__col" key={col.title}>
                <h3 className="mt-footer__col-title">{col.title}</h3>
                <ul className="mt-footer__links">
                  {col.links.map((link) => (
                    <li key={link}>
                      <a className="mt-footer__link" href="#">
                        {link}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        {/* Hairline divider */}
        <hr className="mt-footer__rule" />

        {/* Bottom region — payments + copyright. */}
        <div className="mt-footer__bottom">
          <ul className="mt-footer__pay" aria-label="Τρόποι πληρωμής">
            {PAYMENTS.map((method) => (
              <li className="mt-footer__pay-pill" key={method}>
                {method}
              </li>
            ))}
          </ul>
          <p className="mt-footer__copy">
            © 2026 ManiaTech — Φτιαγμένο στην Ελλάδα.
          </p>
        </div>
      </div>
    </footer>
  );
}
