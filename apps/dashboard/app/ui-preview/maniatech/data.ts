/* ==========================================================================
   data.ts — shared sample data for the maniatech.gr-inspired preview.
   All copy is Greek. Products/prices are obviously sample data.
   ========================================================================== */

/* Primary navigation categories. */
export const NAV: string[] = [
  'Ακουστικά',
  'Ενδοεπικοινωνία Μηχανής',
  'powerbanks',
  'smartwatch',
  'Φορτιστές & Καλώδια',
  'Controllers',
  'Όλα τα προϊόντα',
];

/* Product card model. `slot` is the Greek caption for the photo placeholder. */
export interface Product {
  id: string;
  title: string;
  price: string;
  compareAt?: string;
  slot: string;
}

export const PRODUCTS: Product[] = [
  {
    id: 'p1',
    title: 'Ακουστικά Ασύρματα Pro',
    price: '€25,00',
    compareAt: '€40,00',
    slot: 'Ασύρματα ακουστικά — λευκό φόντο',
  },
  {
    id: 'p2',
    title: 'Ασύρματα Ακουστικά gen3',
    price: '€25,00',
    compareAt: '€40,00',
    slot: 'Earbuds σε θήκη φόρτισης',
  },
  {
    id: 'p3',
    title: 'Ακουστικά Pro 3 — Touch οθόνη',
    price: '€30,00',
    compareAt: '€50,00',
    slot: 'Earbuds με οθόνη αφής στη θήκη',
  },
  {
    id: 'p4',
    title: 'Ακουστικά P9 Over-Ear',
    price: '€19,90',
    slot: 'Over-ear ακουστικά, λευκά',
  },
];

/* Trust / benefit strip. */
export interface Benefit {
  title: string;
  line: string;
}

export const BENEFITS: Benefit[] = [
  { title: 'Δωρεάν αποστολή', line: 'Σε παραγγελίες άνω των €40' },
  { title: 'Αντικαταβολή', line: 'Πλήρωσε με την παραλαβή' },
  { title: 'Άμεση παράδοση', line: 'Αποστολή σε 24-48 ώρες' },
];

/* Footer link columns. */
export interface FooterCol {
  title: string;
  links: string[];
}

export const FOOTER_COLS: FooterCol[] = [
  {
    title: 'Κατηγορίες',
    links: ['Ακουστικά', 'Smartwatch', 'Powerbanks', 'Φορτιστές', 'Controllers'],
  },
  {
    title: 'Εξυπηρέτηση',
    links: [
      'Επικοινωνία',
      'Αποστολές & Επιστροφές',
      'Συχνές ερωτήσεις',
      'Παρακολούθηση παραγγελίας',
    ],
  },
  {
    title: 'Η εταιρεία',
    links: ['Σχετικά με εμάς', 'Όροι χρήσης', 'Πολιτική απορρήτου', 'Cookies'],
  },
];
