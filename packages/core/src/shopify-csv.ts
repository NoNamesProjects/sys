import { parseCsv, parseOrdersCsv, type CsvParseResult } from './csv.js';
import { safeParseOrder, type Order, type OrderInput } from './order.js';
import { vatCategoryFromRate, type VatCategory } from './vat.js';

/**
 * Parse a native **Shopify Orders CSV export** (Admin → Orders → Export) into the Order contract.
 * 79-column format, one row per line item grouped by `Name` (#1001); order-level fields populated only
 * on the first row of each order. The BOX NOW locker id + ΑΦΜ live in the `Note Attributes` cell
 * ("Key: Value" pairs, newline-separated). No "tax included" column — Greek stores price tax-inclusive,
 * so `Lineitem price` is gross and net is derived from the rate parsed off `Tax 1 Name`.
 */

export interface ShopifyCsvConfig {
  lockerKeys?: string[];
  afmKeys?: string[];
  /** default true: Greek stores price tax-inclusive (Lineitem price is gross). */
  taxIncluded?: boolean;
}

const LOCKER_RE = /boxnow|box.?now|locker|apm/i;
const AFM_RE = /αφμ|afm|vat|tax.?id/i;

/** Header signature → which parser to use. */
export function detectCsvFormat(text: string): 'shopify' | 'native' {
  const rows = parseCsv(text);
  if (!rows.length) return 'native';
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  if (header.includes('name') && (header.includes('lineitem name') || header.includes('lineitem quantity'))) return 'shopify';
  return 'native';
}

function parseNoteAttributes(cell: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cell) return out;
  for (const line of cell.split(/\r?\n/)) {
    const t = line.trim();
    const idx = t.indexOf(':');
    if (idx < 0) continue;
    const key = t.slice(0, idx).trim().toLowerCase();
    const val = t.slice(idx + 1).trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function findInMap(map: Record<string, string>, keys: string[] | undefined, re: RegExp): string | undefined {
  for (const k of keys ?? []) {
    const v = map[k.toLowerCase()];
    if (v) return v;
  }
  for (const [k, v] of Object.entries(map)) if (re.test(k) && v) return v;
  return undefined;
}

/** Parse a VAT rate out of a Shopify "Tax 1 Name" cell, e.g. "ΦΠΑ 24%" / "VAT 24%" → 0.24. */
function parseRate(taxName: string | undefined): number | undefined {
  const m = (taxName ?? '').match(/(\d+(?:[.,]\d+)?)\s*%/);
  return m ? Number(m[1]!.replace(',', '.')) / 100 : undefined;
}

function n(s: string | undefined): number {
  const t = (s ?? '').trim();
  if (!t) return 0;
  return Number(/^\d+,\d+$/.test(t) ? t.replace(',', '.') : t.replace(/[^\d.-]/g, '')) || 0;
}

export function parseShopifyOrdersCsv(text: string, cfg: ShopifyCsvConfig = {}): CsvParseResult {
  const taxIncluded = cfg.taxIncluded ?? true;
  const rows = parseCsv(text);
  if (rows.length < 2) return { orders: [], errors: [] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (r: string[], name: string): string | undefined => {
    const i = header.indexOf(name);
    return i >= 0 ? r[i] : undefined;
  };

  // Group by Name; the first row carries the order-level fields.
  const groups = new Map<string, { firstRowNumber: number; head: string[]; lines: string[][] }>();
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const name = (col(r, 'name') ?? '').trim();
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, { firstRowNumber: i + 1, head: r, lines: [] });
    groups.get(name)!.lines.push(r);
  }

  const orders: Order[] = [];
  const errors: CsvParseResult['errors'] = [];

  for (const [name, g] of groups) {
    const head = g.head;
    const orderNumber = name.replace(/^#/, '').trim();
    const notes = parseNoteAttributes(col(head, 'note attributes'));

    // locker: note attrs → numeric shipping company → digits in the BOX NOW shipping method title
    let locker = findInMap(notes, cfg.lockerKeys, LOCKER_RE);
    if (!locker) {
      const company = (col(head, 'shipping company') ?? '').trim();
      if (/^\d{3,}$/.test(company)) locker = company;
    }
    if (!locker) {
      const method = col(head, 'shipping method') ?? '';
      if (/box.?now/i.test(method)) locker = method.match(/(\d{3,})/)?.[1];
    }
    const afm = findInMap(notes, cfg.afmKeys, AFM_RE);
    const orderRate = parseRate(col(head, 'tax 1 name')) ?? 0.24;

    const paymentMethod = (col(head, 'payment method') ?? '').toLowerCase();
    const isCod = /cash on delivery|αντικαταβ|\bcod\b/.test(paymentMethod);
    const total = n(col(head, 'total'));

    const input: OrderInput = {
      orderNumber,
      isInvoice: Boolean(afm),
      issueDate: ((col(head, 'created at') ?? '').match(/^\d{4}-\d{2}-\d{2}/) ?? [undefined])[0],
      customer: {
        name: (col(head, 'shipping name') ?? col(head, 'billing name') ?? 'Πελάτης').trim() || 'Πελάτης',
        email: (col(head, 'email') ?? '').trim(),
        phone: (col(head, 'shipping phone') ?? col(head, 'billing phone') ?? col(head, 'phone') ?? '').trim(),
        vatNumber: afm ?? null,
        address: {
          line1: (col(head, 'shipping address1') ?? col(head, 'shipping street') ?? '').trim() || undefined,
          city: (col(head, 'shipping city') ?? '').trim() || undefined,
          postalCode: (col(head, 'shipping zip') ?? '').trim() || undefined,
        },
      },
      lines: g.lines.map((r) => {
        const taxable = (col(r, 'lineitem taxable') ?? 'true').trim().toLowerCase() !== 'false';
        const rate = taxable ? orderRate : 0;
        const gross = n(col(r, 'lineitem price'));
        const net = taxIncluded && taxable && rate > 0 ? gross / (1 + rate) : gross;
        const vatCategory: VatCategory = taxable ? vatCategoryFromRate(rate) : 'ZERO_0';
        return {
          description: (col(r, 'lineitem name') ?? '').trim(),
          ...(((col(r, 'lineitem sku') ?? '').trim()) ? { sku: (col(r, 'lineitem sku') ?? '').trim() } : {}),
          kind: 'goods' as const,
          quantity: Math.max(1, Math.trunc(n(col(r, 'lineitem quantity')))) || 1,
          unitNetValue: net.toFixed(4),
          vatCategory,
        };
      }),
      paymentStatus: isCod ? 'cod' : (col(head, 'financial status') ?? '').trim().toLowerCase() === 'paid' ? 'paid' : 'unpaid',
      shipping: {
        ...(locker ? { lockerId: locker } : {}),
        paymentMode: isCod ? 'cod' : 'prepaid',
        ...(isCod ? { codAmount: total.toFixed(2) } : {}),
      },
    };

    const parsed = safeParseOrder(input);
    if (parsed.ok) orders.push(parsed.order);
    else errors.push({ rowNumber: g.firstRowNumber, orderNumber, issues: parsed.error.issues });
  }

  return { orders, errors };
}

/** Auto-detect native vs Shopify export and dispatch. */
export function parseAnyOrdersCsv(text: string, cfg: ShopifyCsvConfig = {}): CsvParseResult {
  return detectCsvFormat(text) === 'shopify' ? parseShopifyOrdersCsv(text, cfg) : parseOrdersCsv(text);
}
