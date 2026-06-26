import { ConfigError, type Logger } from '@rigo/core';
import type { OxygenCatalog } from './types.js';
import type { OxygenClient } from './client.js';

/**
 * Bootstrap the account-specific IDs Oxygen requires (ADR — never hardcoded). Fetches /taxes,
 * /payment-methods, /numbering-sequences, /branches, /measurement-units and builds the catalog the
 * payload mapper consumes. The exact field names of these objects are inferred from the spec —
 * [NEEDS LIVE KEY]: confirm against a sandbox response; the readers below are deliberately tolerant.
 */

interface TaxObj {
  id: string;
  rate?: number;
  percentage?: number;
  value?: number;
  mydata_vat_category?: number;
  vat_category?: number;
  is_default?: boolean;
}

interface NamedObj {
  id: string;
  code?: string;
  name?: string;
  series?: string;
  is_default?: boolean;
}

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): T[K] | undefined {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

/** Map a tax object to the AADE VAT category code (1=24,2=13,3=6,7=0). */
function taxToAadeCode(t: TaxObj): number | undefined {
  const explicit = pick(t, ['mydata_vat_category', 'vat_category']);
  if (typeof explicit === 'number') return explicit;
  const rate = pick(t, ['rate', 'percentage', 'value']);
  if (typeof rate === 'number') {
    if (rate === 24 || rate === 0.24) return 1;
    if (rate === 13 || rate === 0.13) return 2;
    if (rate === 6 || rate === 0.06) return 3;
    if (rate === 0) return 7;
  }
  return undefined;
}

export async function buildCatalog(client: OxygenClient, logger?: Logger): Promise<OxygenCatalog> {
  const [taxes, paymentMethods, sequences, branches, units] = await Promise.all([
    client.getList<TaxObj>('/taxes'),
    client.getList<NamedObj>('/payment-methods'),
    client.getList<NamedObj>('/numbering-sequences'),
    client.getList<NamedObj>('/branches'),
    client.getList<NamedObj>('/measurement-units'),
  ]);

  const taxIdByVatCode: Record<number, string> = {};
  for (const t of taxes.data) {
    const code = taxToAadeCode(t);
    if (code !== undefined && !(code in taxIdByVatCode)) taxIdByVatCode[code] = t.id;
  }

  const paymentMethodIdByName: Record<string, string> = {};
  let defaultPaymentMethodId: string | undefined;
  for (const p of paymentMethods.data) {
    const key = (pick(p, ['name', 'code']) ?? '').toString().toLowerCase();
    if (key) paymentMethodIdByName[key] = p.id;
    if (p.is_default) defaultPaymentMethodId = p.id;
  }

  const numberingSequenceIdBySeries: Record<string, string> = {};
  let defaultNumberingSequenceId: string | undefined;
  for (const s of sequences.data) {
    const key = (pick(s, ['series', 'code', 'name']) ?? '').toString();
    if (key) numberingSequenceIdBySeries[key] = s.id;
    if (s.is_default) defaultNumberingSequenceId = s.id;
  }

  const branchIdByCode: Record<string, string> = {};
  for (const b of branches.data) {
    const key = (pick(b, ['code', 'name']) ?? '0').toString();
    branchIdByCode[key] = b.id;
  }

  const catalog: OxygenCatalog = {
    taxIdByVatCode,
    paymentMethodIdByName,
    numberingSequenceIdBySeries,
    branchIdByCode,
    ...(defaultPaymentMethodId ? { defaultPaymentMethodId } : {}),
    ...(defaultNumberingSequenceId ? { defaultNumberingSequenceId } : {}),
    ...(units.data[0]?.id ? { defaultMeasurementUnitId: units.data[0].id } : {}),
  };

  // Fail fast if we couldn't resolve the standard VAT category every Greek retail order needs.
  if (!catalog.taxIdByVatCode[1]) {
    throw new ConfigError('Oxygen catalog has no tax_id for standard VAT (24%) — verify /taxes field names against the sandbox', 'OXYGEN_CATALOG_INCOMPLETE');
  }
  logger?.info({ vatCodes: Object.keys(catalog.taxIdByVatCode) }, 'oxygen catalog bootstrapped');
  return catalog;
}
