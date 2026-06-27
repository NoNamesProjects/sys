'use client';

/* ==========================================================================
   ProductGrid.tsx — "Δημοφιλή προϊόντα" section for the maniatech.gr preview.
   Responsive card grid (4 -> 2 -> 1) from sample PRODUCTS. Adding to cart
   fires a brief, auto-dismissing toast announced via an aria-live region.
   Scoped entirely under .mt-root; every class name starts with "mt-".
   ========================================================================== */

import { useCallback, useEffect, useRef, useState } from 'react';
import { PRODUCTS } from '../data';
import './product.css';

const TOAST_MS = 1600;

export function ProductGrid() {
  const [toast, setToast] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* Clear any pending dismiss on unmount. */
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const addToCart = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setToast(true);
    timer.current = setTimeout(() => setToast(false), TOAST_MS);
  }, []);

  return (
    <section className="mt-prod" aria-labelledby="mt-prod-title">
      <div className="mt-container">
        <header className="mt-prod__head">
          <h2 id="mt-prod-title" className="mt-prod__title">
            Δημοφιλή προϊόντα
          </h2>
          <a className="mt-prod__all" href="#">
            Δες όλα <span aria-hidden="true">→</span>
          </a>
        </header>

        <ul className="mt-prod__grid">
          {PRODUCTS.map((product) => {
            const onSale = Boolean(product.compareAt);
            return (
              <li key={product.id} className="mt-prod__card">
                <div className="mt-prod__media">
                  <div className="mt-slot mt-prod__slot">{product.slot}</div>
                  {onSale && (
                    <span className="mt-badge mt-prod__badge">Έκπτωση</span>
                  )}
                </div>

                <div className="mt-prod__body">
                  <h3 className="mt-prod__name">{product.title}</h3>

                  <p className="mt-prod__prices">
                    <span className="mt-prod__price">{product.price}</span>
                    {onSale && (
                      <span className="mt-prod__was">{product.compareAt}</span>
                    )}
                  </p>

                  <button
                    type="button"
                    className="mt-btn mt-btn--primary mt-prod__add"
                    onClick={addToCart}
                    aria-label={`Προσθήκη «${product.title}» στο καλάθι`}
                  >
                    Προσθήκη
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Screen-reader + visual toast. The region is always present so the
          assistive-tech announcement fires when its content changes. */}
      <div className="mt-prod__live" aria-live="polite" role="status">
        {toast && (
          <span className="mt-prod__toast">Προστέθηκε στο καλάθι ✓</span>
        )}
      </div>
    </section>
  );
}
