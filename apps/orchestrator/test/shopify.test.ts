import { describe, it, expect } from 'vitest';
import { ValidationError } from '@rigo/core';
import { resolveLockerId, isBoxNowOrder, mapShopifyOrder, shopifyOrderGid, verifyShopifyHmac } from '../src/shopify.js';
import { createHmac } from 'node:crypto';

const cfg = (lockerKeys: string[] = [], afmKeys: string[] = []) => ({ lockerKeys, afmKeys });

describe('Shopify locker/AFM resolution', () => {
  it('resolves the locker via the configured key first', () => {
    const order = { note_attributes: [{ name: 'Locker', value: '12345' }, { name: 'apm', value: '999' }] };
    expect(resolveLockerId(order, cfg(['Locker']))).toMatchObject({ lockerId: '12345', source: 'note_attribute:Locker' });
  });
  it('falls back to a pattern match (boxnow/locker/apm)', () => {
    expect(resolveLockerId({ note_attributes: [{ name: 'boxnow_locker_id', value: '777' }] }, cfg())?.lockerId).toBe('777');
  });
  it('falls back to a numeric shipping company', () => {
    expect(resolveLockerId({ shipping_address: { company: '54321' } }, cfg())?.source).toBe('shipping_address.company');
  });
  it('detects the BOX NOW carrier from shipping_lines', () => {
    expect(isBoxNowOrder({ shipping_lines: [{ title: 'BOX NOW Locker' }] })).toBe(true);
    expect(isBoxNowOrder({ shipping_lines: [{ title: 'ELTA Courier' }] })).toBe(false);
  });
  it('FAILS LOUDLY when a BOX NOW order has no resolvable locker', () => {
    const order = { name: '#1', email: 'a@b.gr', shipping_address: { name: 'X', phone: '6900000000' }, line_items: [{ title: 'P', quantity: 1, price: '12.40', tax_lines: [{ rate: 0.24 }] }], shipping_lines: [{ title: 'BOX NOW' }] };
    expect(() => mapShopifyOrder(order, cfg())).toThrow(ValidationError);
  });
  it('maps a valid BOX NOW order using a configured key + derives net from tax-inclusive price', () => {
    const order = { name: '#2', email: 'a@b.gr', taxes_included: true, shipping_address: { name: 'Π', phone: '6900000000' }, line_items: [{ title: 'Προϊόν', quantity: 1, price: '12.40', tax_lines: [{ rate: 0.24 }] }], shipping_lines: [{ title: 'BOX NOW' }], note_attributes: [{ name: 'locker', value: 'LCK1' }] };
    const o = mapShopifyOrder(order, cfg(['locker']));
    expect(o.shipping.lockerId).toBe('LCK1');
    expect(o.lines[0]!.unitNetValue).toBe('10.0000'); // 12.40 / 1.24
  });
  it('flags a B2B invoice when an ΑΦΜ attribute is present', () => {
    const order = { name: '#3', email: 'b@b.gr', shipping_address: { name: 'Εταιρεία', phone: '6900000000' }, line_items: [{ title: 'X', quantity: 1, price: '12.40', tax_lines: [{ rate: 0.24 }] }], note_attributes: [{ name: 'customer_afm', value: '123456789' }] };
    const o = mapShopifyOrder(order, cfg([], ['customer_afm']));
    expect(o.isInvoice).toBe(true);
    expect(o.customer.vatNumber).toBe('123456789');
  });
  it('extracts the order GID for fulfillment write-back', () => {
    expect(shopifyOrderGid({ admin_graphql_api_id: 'gid://shopify/Order/123' })).toBe('gid://shopify/Order/123');
    expect(shopifyOrderGid({ id: 456 })).toBe('gid://shopify/Order/456');
  });
  it('verifies a webhook HMAC', () => {
    const raw = '{"a":1}';
    const sig = createHmac('sha256', 'sec').update(raw).digest('base64');
    expect(verifyShopifyHmac(raw, sig, 'sec')).toBe(true);
    expect(verifyShopifyHmac(raw, 'bad', 'sec')).toBe(false);
  });
});
