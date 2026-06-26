import { describe, it, expect } from 'vitest';
import { deriveOverallStatus, STATUS_CHIPS, ORDER_STATUSES, type SubStepStates } from '../src/status.js';

const s = (boxnow: string, oxygen: string, email: string): SubStepStates =>
  ({ boxnow, oxygen, email }) as SubStepStates;

describe('deriveOverallStatus — the partial-failure policy', () => {
  it('all PENDING → PENDING', () => {
    expect(deriveOverallStatus(s('PENDING', 'PENDING', 'PENDING'))).toBe('PENDING');
  });
  it('label IN_FLIGHT → IN_PROGRESS', () => {
    expect(deriveOverallStatus(s('IN_FLIGHT', 'PENDING', 'PENDING'))).toBe('IN_PROGRESS');
  });
  it('label FAILED → FAILED (nothing issued)', () => {
    expect(deriveOverallStatus(s('FAILED', 'PENDING', 'PENDING'))).toBe('FAILED');
  });
  it('label DONE but receipt FAILED → NEEDS_REVIEW (never email)', () => {
    expect(deriveOverallStatus(s('DONE', 'FAILED', 'PENDING'))).toBe('NEEDS_REVIEW');
  });
  it('label DONE but receipt UNCERTAIN → NEEDS_REVIEW (never re-issue)', () => {
    expect(deriveOverallStatus(s('DONE', 'UNCERTAIN', 'PENDING'))).toBe('NEEDS_REVIEW');
  });
  it('label + receipt DONE but email FAILED → ERROR_EMAIL (resend-only safe)', () => {
    expect(deriveOverallStatus(s('DONE', 'DONE', 'FAILED'))).toBe('ERROR_EMAIL');
  });
  it('all DONE → DONE', () => {
    expect(deriveOverallStatus(s('DONE', 'DONE', 'DONE'))).toBe('DONE');
  });
});

describe('STATUS_CHIPS', () => {
  it('covers every status with a Greek label and colour', () => {
    for (const st of ORDER_STATUSES) {
      expect(STATUS_CHIPS[st]).toBeDefined();
      expect(STATUS_CHIPS[st].label.length).toBeGreaterThan(0);
    }
  });
  it('maps the prototype semantic colours', () => {
    expect(STATUS_CHIPS.DONE.hex).toBe('#0e7a6b'); // green
    expect(STATUS_CHIPS.NEEDS_REVIEW.hex).toBe('#b5642e'); // terra
    expect(STATUS_CHIPS.IN_PROGRESS.hex).toBe('#3a4a8a'); // indigo
  });
});
