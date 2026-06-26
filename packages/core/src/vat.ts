/**
 * ADR-005 — VAT catalog. `vatCategory` is the closed enum carried on each order line; its
 * `aadeVatCategory` is the defined match key the Oxygen client uses to resolve a runtime
 * `tax_id` (core never hardcodes account tax IDs). Launch catalog = standard mainland rates.
 * Island-reduced rates are out of scope and configurable — confirm with the accountant.
 */

export const VAT_CATEGORIES = {
  STANDARD_24: { rate: '0.24', aadeVatCategory: 1, label: 'ΦΠΑ 24%' },
  REDUCED_13: { rate: '0.13', aadeVatCategory: 2, label: 'ΦΠΑ 13%' },
  SUPER_REDUCED_6: { rate: '0.06', aadeVatCategory: 3, label: 'ΦΠΑ 6%' },
  ZERO_0: { rate: '0', aadeVatCategory: 7, label: 'ΦΠΑ 0%' },
  EXEMPT: { rate: '0', aadeVatCategory: 8, label: 'Άνευ ΦΠΑ' },
} as const;

export type VatCategory = keyof typeof VAT_CATEGORIES;

export const VAT_CATEGORY_KEYS = Object.keys(VAT_CATEGORIES) as VatCategory[];

export function vatRateFor(category: VatCategory): string {
  return VAT_CATEGORIES[category].rate;
}

export function aadeVatCategoryCode(category: VatCategory): number {
  return VAT_CATEGORIES[category].aadeVatCategory;
}

/** Map a decimal VAT rate (e.g. 0.24) to the closest standard VatCategory. */
export function vatCategoryFromRate(rate: number): VatCategory {
  if (rate >= 0.235) return 'STANDARD_24';
  if (rate >= 0.125) return 'REDUCED_13';
  if (rate >= 0.055) return 'SUPER_REDUCED_6';
  return 'ZERO_0';
}
