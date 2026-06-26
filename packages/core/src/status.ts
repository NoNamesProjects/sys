/**
 * ADR-004 — one OrderStatus enum, derived from sub-step state. One chip map (Greek labels +
 * the Αποστολή prototype's semantic colours) shared by the orchestrator projection and the
 * dashboard.
 */

export const ORDER_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'DONE',
  'NEEDS_REVIEW',
  'ERROR_EMAIL',
  'FAILED',
  'DRY_RUN_OK',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type ChipColour = 'idle' | 'indigo' | 'green' | 'terra';

export interface StatusChip {
  label: string; // Greek (Αποστολή)
  colour: ChipColour;
  hex: string;
}

export const STATUS_CHIPS: Record<OrderStatus, StatusChip> = {
  PENDING: { label: 'Σε αναμονή', colour: 'idle', hex: '#c7c3ba' },
  IN_PROGRESS: { label: 'Σε εξέλιξη', colour: 'indigo', hex: '#3a4a8a' },
  DONE: { label: 'Ολοκληρώθηκε', colour: 'green', hex: '#0e7a6b' },
  NEEDS_REVIEW: { label: 'Χρειάζεται έλεγχο', colour: 'terra', hex: '#b5642e' },
  ERROR_EMAIL: { label: 'Σφάλμα email', colour: 'terra', hex: '#b5642e' },
  FAILED: { label: 'Απέτυχε', colour: 'terra', hex: '#b5642e' },
  DRY_RUN_OK: { label: 'Δοκιμή OK', colour: 'indigo', hex: '#3a4a8a' },
};

/** The three tracked sub-steps (ADR-002). */
export const SUB_STEPS = ['boxnow', 'oxygen', 'email'] as const;
export type SubStep = (typeof SUB_STEPS)[number];

/** Per-sub-step lifecycle. UNCERTAIN = create may have happened but outcome unknown (ADR-007). */
export type SubStepState = 'PENDING' | 'IN_FLIGHT' | 'DONE' | 'FAILED' | 'UNCERTAIN';

export type SubStepStates = Record<SubStep, SubStepState>;

/**
 * Derive the single overall status from sub-steps. The partial-failure policy:
 *  - boxnow FAILED                        → FAILED (nothing issued)
 *  - boxnow DONE, oxygen FAILED/UNCERTAIN → NEEDS_REVIEW (never email a half-issued order)
 *  - boxnow + oxygen DONE, email FAILED   → ERROR_EMAIL (resend-only is safe)
 *  - all DONE                             → DONE
 *  - any IN_FLIGHT                        → IN_PROGRESS
 *  - otherwise                            → PENDING
 */
export function deriveOverallStatus(s: SubStepStates): OrderStatus {
  if (s.boxnow === 'FAILED') return 'FAILED';
  if (s.boxnow === 'DONE' && (s.oxygen === 'FAILED' || s.oxygen === 'UNCERTAIN')) return 'NEEDS_REVIEW';
  if (s.boxnow === 'DONE' && s.oxygen === 'DONE' && s.email === 'FAILED') return 'ERROR_EMAIL';
  if (s.boxnow === 'DONE' && s.oxygen === 'DONE' && s.email === 'DONE') return 'DONE';
  if (s.boxnow === 'IN_FLIGHT' || s.oxygen === 'IN_FLIGHT' || s.email === 'IN_FLIGHT') return 'IN_PROGRESS';
  if (s.boxnow === 'DONE' || s.oxygen === 'DONE') return 'IN_PROGRESS';
  return 'PENDING';
}

/** UI ordering of the 4 visible pipeline steps in the prototype: Ετικέτα→Απόδειξη→Email→Έτοιμο. */
export const PIPELINE_LABELS = ['Ετικέτα', 'Απόδειξη', 'Email', 'Έτοιμο'] as const;
