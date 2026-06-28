import Link from 'next/link';
import type { ReactNode } from 'react';
import { BRAND } from '@/lib/brand';

function Nav({ href, active, count, children, icon }: { href?: string; active?: boolean; count?: number; children: ReactNode; icon: ReactNode }) {
  const cls = `nav${active ? ' on' : ''}`;
  const inner = (
    <>
      {icon}
      {children}
      {count ? <span className="navcount">{count}</span> : null}
    </>
  );
  return href ? (
    <Link className={cls} href={href}>
      {inner}
    </Link>
  ) : (
    <div className={cls} style={{ color: 'var(--mut2)', cursor: 'default' }}>
      {inner}
    </div>
  );
}

const icons = {
  panel: (
    <svg viewBox="0 0 24 24">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  ),
  upload: (
    <svg viewBox="0 0 24 24">
      <path d="M12 16V4M12 4l-4 4M12 4l4 4" />
      <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 24 24">
      <circle cx="6" cy="7" r="2" />
      <circle cx="6" cy="17" r="2" />
      <path d="M11 7h9M11 17h9" />
    </svg>
  ),
  history: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l3 2" />
    </svg>
  ),
  settings: (
    <svg viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 4v3M12 17v3M4 12h3M17 12h3" />
    </svg>
  ),
  stats: (
    <svg viewBox="0 0 24 24">
      <path d="M3 21h18" />
      <rect x="5" y="11" width="3.4" height="9" rx="1" />
      <rect x="10.3" y="6" width="3.4" height="14" rx="1" />
      <rect x="15.6" y="14" width="3.4" height="6" rx="1" />
    </svg>
  ),
  audit: (
    <svg viewBox="0 0 24 24">
      <path d="M6 3h9l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v4h4M8 12h8M8 16h5" />
    </svg>
  ),
};

export function Sidebar({
  active,
  reviewCount,
  mode,
}: {
  active: 'panel' | 'upload' | 'review' | 'history' | 'stats' | 'audit' | 'settings';
  reviewCount: number;
  mode: 'sandbox' | 'production';
}) {
  const live = mode === 'production';
  return (
    <aside className="side">
      <div className="brand">
        <div className="logo">{BRAND.mark}</div>
        <div className="bname">{BRAND.name}</div>
      </div>
      <div className={`modepill ${live ? 'lv' : 'sb'}`}>
        <span className="mdot" />
        {live ? 'Ζωντανό (Live)' : 'Δοκιμαστικό (Sandbox)'}
      </div>
      <div className="navsec">Λειτουργία</div>
      <Nav href="/" active={active === 'panel'} icon={icons.panel}>
        Πίνακας
      </Nav>
      <Nav href="/upload" active={active === 'upload'} icon={icons.upload}>
        Νέα παρτίδα
      </Nav>
      <Nav href="/review" active={active === 'review'} count={reviewCount} icon={icons.review}>
        Ουρά ελέγχου
      </Nav>
      <div className="navsec">Αρχείο</div>
      <Nav href="/history" active={active === 'history'} icon={icons.history}>
        Ιστορικό
      </Nav>
      <Nav href="/stats" active={active === 'stats'} icon={icons.stats}>
        Στατιστικά
      </Nav>
      <div className="navsec">Σύστημα</div>
      <Nav href="/audit" active={active === 'audit'} icon={icons.audit}>
        Καταγραφές
      </Nav>
      <Nav href="/settings" active={active === 'settings'} icon={icons.settings}>
        Ρυθμίσεις
      </Nav>
    </aside>
  );
}
