/**
 * Client identity for this deployment — the single source of truth for the dashboard's brand.
 * The «Αποστολή» order console is delivered to MANIATECH (maniatech.gr). Re-skinning for another
 * client is a one-file change here + the colour tokens in app/globals.css.
 */
export const BRAND = {
  /** Wordmark shown in the sidebar + login (rendered uppercase by .bname). */
  name: 'MANIATECH',
  /** Single-letter chip in the logo square. */
  mark: 'M',
  /** Browser tab / metadata title. */
  title: 'Maniatech — Control Panel',
  /** Metadata description (functional, Greek). */
  description: 'Διαχείριση παραγγελιών — αποδείξεις myDATA + ετικέτες BOX NOW',
} as const;
