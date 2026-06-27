'use client';

import { useEffect, useState } from 'react';
import './promo.css';

/** Countdown duration: 2 hours expressed in seconds. */
const COUNTDOWN_SECONDS = 2 * 60 * 60;

/** Zero-pad a number to two digits ("9" -> "09"). */
function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Format a remaining-seconds value as HH:MM:SS. */
function formatHMS(total: number): string {
  const safe = Math.max(0, total);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * PromoBar — slim full-bleed urgency bar (orange→red) for the maniatech preview.
 * Three zones: a sale headline (left), a live decorative countdown (center),
 * and a shop-now pill (right). Left/right zones collapse on narrow screens.
 */
export function PromoBar() {
  const [remaining, setRemaining] = useState<number>(COUNTDOWN_SECONDS);

  useEffect(() => {
    const id = setInterval(() => {
      // Count down to zero, then loop back to keep the urgency alive.
      setRemaining((prev) => (prev <= 0 ? COUNTDOWN_SECONDS : prev - 1));
    }, 1000);

    return () => clearInterval(id);
  }, []);

  return (
    <div className="mt-promo">
      <div className="mt-container mt-promo__row">
        <span className="mt-promo__left">SUMMER SALES ΕΩΣ -60%</span>

        <span className="mt-promo__center">
          <span className="mt-promo__flame" aria-hidden="true">
            🔥
          </span>
          <span className="mt-promo__label">ΛΗΓΕΙ ΣΕ</span>
          {/* Decorative urgency timer — intentionally NOT aria-live. */}
          <span className="mt-promo__time" aria-hidden="true">
            {formatHMS(remaining)}
          </span>
        </span>

        <a href="#products" className="mt-btn mt-btn--promo mt-promo__cta">
          ΨΩΝΙΣΕ ΤΩΡΑ →
        </a>
      </div>
    </div>
  );
}
