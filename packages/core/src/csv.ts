import { safeParseOrder, type Order, type OrderInput } from './order.js';
import { VAT_CATEGORIES, type VatCategory } from './vat.js';
import { ValidationError } from './errors.js';

/**
 * ADR-006 — CSV parsing lives in core (shared by the dashboard upload and n8n). One row per
 * order line; rows are grouped by order_number so an order may carry multiple lines.
 */

/** Minimal RFC-4180 parser: quoted fields, escaped quotes, CRLF/LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  const s = text.replace(/^﻿/, ''); // strip BOM
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      field = '';
      row = [];
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Normalize a numeric cell: Greek comma-decimal "48,40" → "48.40"; trims; "" → undefined. */
function num(cell: string | undefined): string | undefined {
  if (cell == null) return undefined;
  const t = cell.trim();
  if (t === '') return undefined;
  return /^\d+,\d+$/.test(t) ? t.replace(',', '.') : t;
}

const AADE_TO_CATEGORY: Record<string, VatCategory> = { '1': 'STANDARD_24', '2': 'REDUCED_13', '3': 'SUPER_REDUCED_6', '7': 'ZERO_0', '8': 'EXEMPT' };

function toVatCategory(cell: string | undefined): VatCategory {
  const t = (cell ?? '').trim();
  if (t in VAT_CATEGORIES) return t as VatCategory;
  if (t in AADE_TO_CATEGORY) return AADE_TO_CATEGORY[t]!;
  return 'STANDARD_24'; // default; superRefine/accountant confirm
}

/** doc_type → { isInvoice, kind }. 11.1 retail goods, 11.2 retail services, 1.1 B2B invoice. */
function interpretDocType(docType: string | undefined, kindCell: string | undefined): { isInvoice: boolean; kind: 'goods' | 'services' } {
  const dt = (docType ?? '').trim();
  if (dt === '1.1' || dt === '2.1') return { isInvoice: true, kind: dt === '2.1' ? 'services' : 'goods' };
  if (dt === '11.2') return { isInvoice: false, kind: 'services' };
  if (dt === '11.1') return { isInvoice: false, kind: 'goods' };
  const k = (kindCell ?? 'goods').trim().toLowerCase();
  return { isInvoice: false, kind: k === 'services' ? 'services' : 'goods' };
}

export interface CsvParseResult {
  orders: Order[];
  errors: Array<{ rowNumber: number; orderNumber?: string; issues: ValidationError['issues'] }>;
}

/**
 * Parse a CSV into validated Orders. Rows sharing an order_number are merged into one order's
 * lines. Invalid orders are reported per-order in `errors` (never throws on bad data).
 */
export function parseOrdersCsv(text: string): CsvParseResult {
  const rows = parseCsv(text);
  if (rows.length < 2) return { orders: [], errors: [] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const idx = (name: string): number => header.indexOf(name);
  const col = (r: string[], name: string): string | undefined => {
    const i = idx(name);
    return i >= 0 ? r[i] : undefined;
  };

  // Group raw rows by order_number, preserving first-seen order.
  const groups = new Map<string, { firstRowNumber: number; rows: string[][] }>();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const on = (col(r, 'order_number') ?? '').trim();
    if (!on) continue;
    if (!groups.has(on)) groups.set(on, { firstRowNumber: i + 1, rows: [] });
    groups.get(on)!.rows.push(r);
  }

  const orders: Order[] = [];
  const errors: CsvParseResult['errors'] = [];

  for (const [orderNumber, group] of groups) {
    const head = group.rows[0]!;
    const docInfo = interpretDocType(col(head, 'doc_type'), col(head, 'kind'));
    const input: OrderInput = {
      orderNumber,
      isInvoice: docInfo.isInvoice,
      customer: {
        name: (col(head, 'recipient_name') ?? '').trim(),
        email: (col(head, 'recipient_email') ?? '').trim(),
        phone: (col(head, 'recipient_phone') ?? '').trim(),
        vatNumber: (col(head, 'customer_afm') ?? '').trim() || null,
        countryCode: (col(head, 'country_code') ?? 'GR').trim() || 'GR',
        address: {
          line1: (col(head, 'address_line1') ?? '').trim() || undefined,
          city: (col(head, 'city') ?? '').trim() || undefined,
          postalCode: (col(head, 'postal_code') ?? '').trim() || undefined,
        },
      },
      lines: group.rows.map((r) => {
        const di = interpretDocType(col(r, 'doc_type'), col(r, 'kind'));
        return {
          description: (col(r, 'line_description') ?? '').trim(),
          sku: (col(r, 'sku') ?? '').trim() || undefined,
          kind: di.kind,
          quantity: num(col(r, 'line_quantity')) ?? '1',
          unitNetValue: num(col(r, 'line_net_value')) ?? '0',
          vatCategory: toVatCategory(col(r, 'vat_category')),
          e3Classification: (col(r, 'e3_classification') ?? '').trim() || undefined,
          e3Category: (col(r, 'e3_category') ?? '').trim() || undefined,
        };
      }),
      paymentMethod: (col(head, 'payment_method') ?? 'card').trim() || 'card',
      series: (col(head, 'series') ?? '').trim() || undefined,
      shipping: {
        lockerId: (col(head, 'locker_id') ?? '').trim() || undefined,
        originWarehouseId: (col(head, 'origin_warehouse_id') ?? '').trim() || undefined,
        paymentMode: (col(head, 'payment_mode') ?? 'prepaid').trim() === 'cod' ? 'cod' : 'prepaid',
        codAmount: num(col(head, 'cod_amount')),
        compartmentSize: (Number(num(col(head, 'compartment_size')) ?? '1') as 1 | 2 | 3) || 1,
        parcelWeight: Number(num(col(head, 'parcel_weight')) ?? '0') || 0,
      },
    };

    const parsed = safeParseOrder(input);
    if (parsed.ok) orders.push(parsed.order);
    else errors.push({ rowNumber: group.firstRowNumber, orderNumber, issues: parsed.error.issues });
  }

  return { orders, errors };
}
