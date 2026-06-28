import { describe, it, expect } from 'vitest';
import { mapBoxNowStatus, DELIVERY_LABELS, DELIVERY_STATES, isDeliveryState } from '../src/delivery.js';

describe('delivery state mapping (Phase B)', () => {
  it('has a Greek label for every canonical state', () => {
    for (const s of DELIVERY_STATES) expect(DELIVERY_LABELS[s]).toBeTruthy();
    expect(DELIVERY_LABELS.PENDING_PICKUP).toBe('Αναμονή παραλαβής');
    expect(DELIVERY_LABELS.IN_TRANSIT).toBe('Σε μεταφορά');
    expect(DELIVERY_LABELS.IN_LOCKER).toBe('Στο locker');
    expect(DELIVERY_LABELS.DELIVERED).toBe('Παραδόθηκε');
    expect(DELIVERY_LABELS.RETURNED).toBe('Επιστροφή');
    expect(DELIVERY_LABELS.CANCELLED).toBe('Ακυρώθηκε');
  });

  it('maps common BOX NOW status strings to the enum', () => {
    expect(mapBoxNowStatus('Delivered')).toBe('DELIVERED');
    expect(mapBoxNowStatus('delivered_to_locker')).toBe('IN_LOCKER'); // locker wins over "delivered"
    expect(mapBoxNowStatus('IN_LOCKER')).toBe('IN_LOCKER');
    expect(mapBoxNowStatus('ready for pickup')).toBe('IN_LOCKER');
    expect(mapBoxNowStatus('in transit')).toBe('IN_TRANSIT');
    expect(mapBoxNowStatus('PickedUp')).toBe('IN_TRANSIT');
    expect(mapBoxNowStatus('PendingPickup')).toBe('PENDING_PICKUP');
    expect(mapBoxNowStatus('Cancelled')).toBe('CANCELLED');
    expect(mapBoxNowStatus('canceled')).toBe('CANCELLED');
    expect(mapBoxNowStatus('Returned to sender')).toBe('RETURNED');
  });

  it('maps Greek status strings (accent-insensitive)', () => {
    expect(mapBoxNowStatus('Παραδόθηκε')).toBe('DELIVERED');
    expect(mapBoxNowStatus('Ακυρώθηκε')).toBe('CANCELLED');
    expect(mapBoxNowStatus('Επιστροφή')).toBe('RETURNED');
    expect(mapBoxNowStatus('Σε μεταφορά')).toBe('IN_TRANSIT');
    expect(mapBoxNowStatus('Αναμονή παραλαβής')).toBe('PENDING_PICKUP');
  });

  it('defaults unknown non-terminal statuses to IN_TRANSIT; blank → null', () => {
    expect(mapBoxNowStatus('something-weird')).toBe('IN_TRANSIT');
    expect(mapBoxNowStatus('')).toBeNull();
    expect(mapBoxNowStatus(undefined)).toBeNull();
    expect(mapBoxNowStatus(null)).toBeNull();
  });

  it('isDeliveryState guards the enum', () => {
    expect(isDeliveryState('DELIVERED')).toBe(true);
    expect(isDeliveryState('NOPE')).toBe(false);
    expect(isDeliveryState(42)).toBe(false);
  });
});
