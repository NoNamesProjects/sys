import { STATUS_CHIPS, PIPELINE_LABELS, type OrderRecord, type OrderStatus, type SubStepState } from '@rigo/core';

/**
 * PII-masked order projection for the dashboard (ADR-006/010). The idempotency store never held
 * customer PII; this only exposes safe identifiers (voucher, MARK, tracking/QR) + derived UI state.
 */

export type RecoveryAction = 'retry' | 'resend-email' | 'fix-and-retry' | 'none';

export interface PipelineStep {
  label: string; // Greek (Ετικέτα/Απόδειξη/Email/Έτοιμο)
  state: 'done' | 'failed' | 'active' | 'pending';
}

export interface OrderProjection {
  orderNumber: string;
  status: OrderStatus;
  statusLabel: string;
  statusColour: string;
  pipeline: PipelineStep[];
  voucher: string | null;
  trackingUrl: string | null;
  mark: string | null;
  qrUrl: string | null;
  iviewUrl: string | null;
  createdAt: string;
  updatedAt: string;
  review?: { reason: string; calm: string; step: string; action: RecoveryAction };
}

function stepState(s: SubStepState): PipelineStep['state'] {
  if (s === 'DONE') return 'done';
  if (s === 'FAILED' || s === 'UNCERTAIN') return 'failed';
  if (s === 'IN_FLIGHT') return 'active';
  return 'pending';
}

function reviewFor(record: OrderRecord): OrderProjection['review'] | undefined {
  const errCode = (record.error?.code as string | undefined) ?? '';
  if (record.status === 'NEEDS_REVIEW') {
    if (record.subSteps.oxygen === 'UNCERTAIN') {
      return {
        step: 'Απόδειξη',
        reason: 'Η έκδοση της απόδειξης δεν επιβεβαιώθηκε (πιθανό προσωρινό σφάλμα παρόχου).',
        calm: 'Η ετικέτα BOX NOW δημιουργήθηκε. Δεν επανεκδίδεται αυτόματα — έλεγξε στο Pelatologio πριν επαναλάβεις.',
        action: 'retry',
      };
    }
    if (errCode === 'OXYGEN_VALIDATION') {
      return {
        step: 'Απόδειξη',
        reason: 'Το παραστατικό απορρίφθηκε από έλεγχο στοιχείων (π.χ. λείπει ΑΦΜ ή λάθος κατηγορία).',
        calm: 'Η ετικέτα δημιουργήθηκε κανονικά — εκκρεμεί μόνο το παραστατικό. Διόρθωσε και επανάλαβε.',
        action: 'fix-and-retry',
      };
    }
    return {
      step: 'Απόδειξη',
      reason: 'Η απόδειξη χρειάζεται έλεγχο.',
      calm: 'Η ετικέτα δημιουργήθηκε. Καμία διπλή έκδοση — η επανάληψη είναι ελεγχόμενη.',
      action: 'retry',
    };
  }
  if (record.status === 'ERROR_EMAIL') {
    return {
      step: 'Email',
      reason: 'Η απόδειξη εκδόθηκε κανονικά, αλλά το email δεν στάλθηκε.',
      calm: 'Καμία ενέργεια δεν χάθηκε — η επαναποστολή δεν δημιουργεί νέο παραστατικό.',
      action: 'resend-email',
    };
  }
  if (record.status === 'FAILED') {
    return {
      step: 'Ετικέτα',
      reason: 'Δεν δημιουργήθηκε ετικέτα BOX NOW (π.χ. λείπει τηλέφωνο ή locker).',
      calm: 'Καμία χρέωση δεν έγινε — διόρθωσε τα στοιχεία και επανάλαβε.',
      action: 'fix-and-retry',
    };
  }
  return undefined;
}

export function toProjection(record: OrderRecord): OrderProjection {
  const chip = STATUS_CHIPS[record.status];
  const bx = record.results.boxnow ?? {};
  const ox = record.results.oxygen ?? {};
  const states = [stepState(record.subSteps.boxnow), stepState(record.subSteps.oxygen), stepState(record.subSteps.email)];
  // 4th "Έτοιμο" step is done only when the whole order is DONE.
  const readyState: PipelineStep['state'] = record.status === 'DONE' ? 'done' : 'pending';
  const pipeline: PipelineStep[] = [...states, readyState].map((state, i) => ({ label: PIPELINE_LABELS[i]!, state }));

  const review = reviewFor(record);
  return {
    orderNumber: record.orderNumber,
    status: record.status,
    statusLabel: chip.label,
    statusColour: chip.hex,
    pipeline,
    voucher: (bx.voucher as string) ?? null,
    trackingUrl: (bx.trackingUrl as string) ?? null,
    mark: (ox.mark as string) ?? null,
    qrUrl: (ox.qrUrl as string) ?? null,
    iviewUrl: (ox.iviewUrl as string) ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(review ? { review } : {}),
  };
}
