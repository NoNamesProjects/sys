'use client';

/* ==========================================================================
   Header.tsx — sticky storefront header for the maniatech.gr-inspired preview.
   Transparent-over-hero by default (ink text + hairline); turns solid white
   with a soft shadow once the page is scrolled > 8px. Greek UI throughout.
   All class names are mt-prefixed and scoped under .mt-root.
   ========================================================================== */

import { useCallback, useEffect, useRef, useState } from 'react';
import { NAV } from '../data';
import './header.css';

/* ---- Inline icons (stroke:currentColor so they follow header text colour) ---- */

function IconSearch() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.5" y2="16.5" />
    </svg>
  );
}

function IconAccount() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-3.6 3.6-6 8-6s8 2.4 8 6" />
    </svg>
  );
}

function IconCart() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 7h13l-1.3 8.5a2 2 0 0 1-2 1.7H9.3a2 2 0 0 1-2-1.7L5.5 4H3" />
      <circle cx="9.5" cy="20" r="1.3" />
      <circle cx="16.5" cy="20" r="1.3" />
    </svg>
  );
}

function IconBurger() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </svg>
  );
}

const CART_COUNT = 1;
const CART_LABEL = `Καλάθι, ${CART_COUNT} προϊόν`;

export function Header() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  /* Toggle solid state once the user scrolls past 8px. */
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  /* Drawer: Esc to close, lock body scroll, manage focus. */
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      burgerRef.current?.focus();
    };
  }, [menuOpen, closeMenu]);

  return (
    <header className={`mt-header${scrolled ? ' mt-header--solid' : ''}`}>
      <div className="mt-container mt-header__bar">
        {/* LEFT — logo */}
        <a className="mt-logo" href="#" aria-label="MANIATECH — Αρχική">
          <span className="mt-logo__chip" aria-hidden="true">
            M
          </span>
          <span className="mt-logo__word">MANIATECH</span>
        </a>

        {/* CENTER — primary nav (hidden on small screens) */}
        <nav className="mt-nav" aria-label="Κύρια πλοήγηση">
          <ul className="mt-nav__list">
            {NAV.map((item) => (
              <li key={item}>
                <a className="mt-nav__link" href="#">
                  {item}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {/* RIGHT — actions cluster */}
        <div className="mt-actions">
          <button type="button" className="mt-eur mt-only-desktop" aria-label="Νόμισμα: Ευρώ">
            EUR
          </button>

          <button
            type="button"
            className="mt-iconbtn mt-only-desktop"
            aria-label="Αναζήτηση"
          >
            <IconSearch />
          </button>

          <button
            type="button"
            className="mt-iconbtn mt-only-desktop"
            aria-label="Ο λογαριασμός μου"
          >
            <IconAccount />
          </button>

          <button type="button" className="mt-iconbtn mt-cart" aria-label={CART_LABEL}>
            <IconCart />
            <span className="mt-cart__count" aria-hidden="true">
              {CART_COUNT}
            </span>
          </button>

          <button
            ref={burgerRef}
            type="button"
            className="mt-iconbtn mt-burger"
            aria-label="Μενού"
            aria-expanded={menuOpen}
            aria-controls="mt-mobile-drawer"
            onClick={() => setMenuOpen(true)}
          >
            <IconBurger />
          </button>
        </div>
      </div>

      {/* MOBILE — slide-in drawer */}
      <div
        className={`mt-drawer-overlay${menuOpen ? ' mt-drawer-overlay--open' : ''}`}
        onClick={closeMenu}
        hidden={!menuOpen}
      />
      <aside
        id="mt-mobile-drawer"
        className={`mt-drawer${menuOpen ? ' mt-drawer--open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Μενού πλοήγησης"
        inert={!menuOpen}
      >
        <div className="mt-drawer__head">
          <span className="mt-logo__word mt-drawer__brand">MANIATECH</span>
          <button
            ref={closeRef}
            type="button"
            className="mt-iconbtn"
            aria-label="Κλείσιμο μενού"
            onClick={closeMenu}
          >
            <IconClose />
          </button>
        </div>

        <nav aria-label="Πλοήγηση κινητού">
          <ul className="mt-drawer__nav">
            {NAV.map((item) => (
              <li key={item}>
                <a className="mt-drawer__link" href="#" onClick={closeMenu}>
                  {item}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="mt-drawer__tools">
          <button type="button" className="mt-eur" aria-label="Νόμισμα: Ευρώ">
            EUR
          </button>
          <button type="button" className="mt-iconbtn" aria-label="Αναζήτηση">
            <IconSearch />
          </button>
          <button type="button" className="mt-iconbtn" aria-label="Ο λογαριασμός μου">
            <IconAccount />
          </button>
        </div>
      </aside>
    </header>
  );
}
