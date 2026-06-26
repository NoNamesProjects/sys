import { createHash } from 'node:crypto';
import { z } from 'zod';
import { VAT_CATEGORY_KEYS, vatRateFor, type VatCategory } from './vat.js';
import { computeInvoiceTotals, type InvoiceTotals } from './money.js';
import { ValidationError } from './errors.js';

/**
 * ADR-005 — the ONLY Order definition. Money fields are decimal strings (reject the Greek
 * comma at ingestion). vatCategory is the closed enum. Each line carries goods/services.
 */

const decimalString = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, 'must be a decimal string with a "." separator (normalize commas at ingestion)');

const positiveDecimalString = decimalString.refine((s) => Number(s) > 0, 'must be greater than 0');

/** Normalize a Greek phone to full international +30XXXXXXXXXX (BOX NOW P405). */
export function normalizeGreekPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '');
  let n = digits;
  if (n.startsWith('+30')) n = n.slice(3);
  else if (n.startsWith('0030')) n = n.slice(4);
  else if (n.startsWith('30') && n.length === 12) n = n.slice(2);
  n = n.replace(/\D/g, '');
  // Greek subscriber numbers are 10 digits (mobile 69x, landline 2x).
  if (!/^\d{10}$/.test(n)) return null;
  return `+30${n}`;
}

const phoneSchema = z
  .string()
  .transform((v, ctx) => {
    const normalized = normalizeGreekPhone(v);
    if (!normalized) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invalid Greek phone number (cannot normalize to +30…)' });
      return z.NEVER;
    }
    return normalized;
  });

const addressSchema = z.object({
  line1: z.string().trim().min(1).optional(),
  number: z.string().trim().optional(),
  city: z.string().trim().optional(),
  postalCode: z.string().trim().optional(),
});

const customerSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().email(),
  phone: phoneSchema,
  vatNumber: z.string().trim().min(1).nullable().optional(),
  countryCode: z.string().trim().length(2).default('GR'),
  address: addressSchema.optional(),
});

const lineSchema = z.object({
  description: z.string().trim().min(1),
  sku: z.string().trim().optional(),
  kind: z.enum(['goods', 'services']).default('goods'),
  quantity: z.union([z.number().positive(), positiveDecimalString]).transform((q) => String(q)),
  unitNetValue: positiveDecimalString,
  discount: decimalString.optional(),
  vatCategory: z.enum(VAT_CATEGORY_KEYS as [VatCategory, ...VatCategory[]]),
  e3Classification: z.string().trim().min(1).optional(),
  e3Category: z.string().trim().min(1).optional(),
  unitOfMeasure: z.string().trim().nullable().optional(),
});

const shippingSchema = z.object({
  lockerId: z.string().trim().min(1).optional(),
  originWarehouseId: z.string().trim().optional(),
  paymentMode: z.enum(['prepaid', 'cod']).default('prepaid'),
  codAmount: decimalString.optional(),
  compartmentSize: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
  parcelWeight: z.number().int().nonnegative().default(0),
});

export const OrderSchema = z
  .object({
    orderNumber: z.string().trim().min(1),
    issueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'issueDate must be YYYY-MM-DD (Europe/Athens paid date)')
      .optional(),
    isInvoice: z.boolean().default(false),
    customer: customerSchema,
    lines: z.array(lineSchema).min(1, 'order must have at least one line').max(100, 'too many lines (BOX NOW P442 limit)'),
    paymentMethod: z.string().trim().default('card'),
    paymentStatus: z.enum(['paid', 'unpaid', 'cod']).default('paid'),
    series: z.string().trim().optional(),
    branchCode: z.union([z.number().int().nonnegative(), z.string().trim()]).default(0),
    shipping: shippingSchema.default({}),
    notes: z.string().trim().nullable().optional(),
  })
  .superRefine((o, ctx) => {
    if (o.isInvoice && !o.customer.vatNumber) {
      ctx.addIssue({ path: ['customer', 'vatNumber'], code: z.ZodIssueCode.custom, message: 'B2B invoice requires customer vatNumber (ΑΦΜ)' });
    }
    if (o.shipping.paymentMode === 'cod') {
      if (!o.shipping.codAmount || Number(o.shipping.codAmount) <= 0) {
        ctx.addIssue({ path: ['shipping', 'codAmount'], code: z.ZodIssueCode.custom, message: 'COD requires codAmount > 0' });
      }
    } else if (o.shipping.codAmount && Number(o.shipping.codAmount) > 0) {
      ctx.addIssue({ path: ['shipping', 'codAmount'], code: z.ZodIssueCode.custom, message: 'prepaid order must not set a positive codAmount' });
    }
  });

export type Order = z.infer<typeof OrderSchema>;
export type OrderInput = z.input<typeof OrderSchema>;

function zodIssuesToValidation(err: z.ZodError): ValidationError {
  // Field paths + codes only — never the offending PII value (ADR-005/010).
  const issues = err.issues.map((i) => ({ path: i.path.join('.'), code: i.code, message: i.message }));
  return new ValidationError('order failed validation', issues);
}

/** Parse + validate. Throws ValidationError (not a raw ZodError) with a PII-free issue list. */
export function parseOrder(input: unknown): Order {
  const result = OrderSchema.safeParse(input);
  if (!result.success) throw zodIssuesToValidation(result.error);
  return result.data;
}

export type SafeParseResult = { ok: true; order: Order } | { ok: false; error: ValidationError };

/** Non-throwing variant for the HTTP 422 path. */
export function safeParseOrder(input: unknown): SafeParseResult {
  const result = OrderSchema.safeParse(input);
  if (!result.success) return { ok: false, error: zodIssuesToValidation(result.error) };
  return { ok: true, order: result.data };
}

/**
 * Canonical hash of an order's semantically-meaningful content (ADR-002). The CSV and webhook
 * paths for the same orderNumber must produce the SAME hash so they collapse to one record;
 * a different hash for the same orderNumber is a genuine conflict (409).
 */
export function orderHash(order: Order): string {
  const canonical = {
    orderNumber: order.orderNumber,
    isInvoice: order.isInvoice,
    vat: order.customer.vatNumber ?? null,
    lines: order.lines
      .map((l) => `${l.sku ?? l.description}|${l.kind}|${l.quantity}|${l.unitNetValue}|${l.discount ?? '0'}|${l.vatCategory}`)
      .sort(),
    cod: order.shipping.paymentMode === 'cod' ? (order.shipping.codAmount ?? '0') : '0',
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Decimal-exact net/VAT/gross totals for an order, resolving each line's VAT rate from its category. */
export function computeOrderTotals(order: Order): InvoiceTotals {
  return computeInvoiceTotals(
    order.lines.map((l) => ({
      unitNetValue: l.unitNetValue,
      quantity: l.quantity,
      ...(l.discount ? { discount: l.discount } : {}),
      vatRate: vatRateFor(l.vatCategory),
    })),
  );
}
