import { Sidebar } from '@/components/Sidebar';
import { EnvBar } from '@/components/ui';
import { ClientDossier } from '@/components/ClientDossier';
import type { HealthEnv, OrderDetailProjection } from '@/lib/types';

/**
 * ISOLATED design preview — zero blast radius. Renders the exact same <ClientDossier> as
 * /history/[n] with a hard-coded mock so the dossier can be QA'd without a live orchestrator.
 * Mock status = ERROR_EMAIL ⇒ the ledger shows a failing Email step + the calm reassurance line.
 */

const health: HealthEnv = {
  env: 'sandbox',
  description: 'preview',
  mode: { boxnow: 'mock', oxygen: 'mock', email: 'mock', alerts: 'mock' },
  credentials: { boxnow: true, oxygen: true, email: true },
};

const mock: OrderDetailProjection = {
  orderNumber: '1042',
  status: 'ERROR_EMAIL',
  statusLabel: 'Σφάλμα email',
  statusColour: '#b5642e',
  pipeline: [
    { label: 'Ετικέτα', state: 'done' },
    { label: 'Απόδειξη', state: 'done' },
    { label: 'Email', state: 'failed' },
    { label: 'Έτοιμο', state: 'pending' },
  ],
  voucher: '8X9F-4421-AB',
  trackingUrl: 'https://boxnow.gr/track/8X9F4421AB',
  mark: '400001234567890',
  qrUrl: 'https://www.iview.gr/qr/400001234567890',
  iviewUrl: 'https://www.iview.gr/400001234567890',
  createdAt: '2026-06-24T09:12:00.000Z',
  updatedAt: '2026-06-24T09:13:40.000Z',
  review: {
    step: 'Email',
    reason: 'Η απόδειξη εκδόθηκε κανονικά, αλλά το email δεν στάλθηκε.',
    calm: 'Καμία ενέργεια δεν χάθηκε — η επαναποστολή δεν δημιουργεί νέο παραστατικό.',
    action: 'resend-email',
  },
  delivery: { state: 'IN_LOCKER', label: 'Στο locker', updatedAt: '2026-06-25T16:40:00.000Z' },
  creditNote: null,
  payloadAvailable: true,
  isInvoice: false,
  issueDate: '2026-06-24',
  paymentMethod: 'Κάρτα',
  paymentStatus: 'paid',
  customer: {
    name: 'Μαρία Παπαδοπούλου',
    email: 'maria@example.gr',
    phone: '+306912345678',
    vatNumber: null,
    countryCode: 'GR',
    address: { line1: 'Ερμού', number: '24', city: 'Αθήνα', postalCode: '11522' },
  },
  lines: [
    { description: 'Δερμάτινο πορτοφόλι, καφέ', sku: 'WAL-BRN-01', quantity: '1', unitNetValue: '48.39', vatCategory: 'normal', net: '48.39' },
    { description: 'Μεταλλικό μπρελόκ', sku: 'KEY-MTL-07', quantity: '2', unitNetValue: '8.06', vatCategory: 'normal', net: '16.13' },
    { description: 'Συσκευασία δώρου', sku: null, quantity: '1', unitNetValue: '2.42', vatCategory: 'normal', net: '2.42' },
  ],
  totals: { net: '66.94', vat: '16.06', gross: '83.00', currency: 'EUR' },
  shipping: { lockerId: 'ΑΘ-204', paymentMode: 'prepaid', codAmount: null, compartmentSize: 1, parcelWeight: 600 },
  notes: null,
};

export default function ClientDossierPreview() {
  return (
    <div className="app">
      <Sidebar active="history" reviewCount={1} mode={health.env} />
      <div className="main">
        <EnvBar health={health} />
        <div className="content">
          <ClientDossier detail={mock} />
        </div>
      </div>
    </div>
  );
}
