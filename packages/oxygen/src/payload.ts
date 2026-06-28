import {
  Money,
  computeLineTotals,
  vatRateFor,
  aadeVatCategoryCode,
  ConfigError,
  type Order,
} from '@rigo/core';
import type {
  OxygenCatalog,
  OxygenContactRequest,
  OxygenCreditNoteDocumentType,
  OxygenCreditNoteRequest,
  OxygenDocumentType,
  OxygenInvoiceItem,
  OxygenInvoiceRequest,
} from './types.js';

/**
 * ADR-001 Oxygen wire serializer: Oxygen's amount fields are JSON numbers. We compute exactly
 * with Money (decimal.js), then cross the number boundary ONCE here, on an already-rounded value.
 */
function oxygenAmount(value: Money): number {
  return Number(value.toFixed2());
}

/** Europe/Athens date-only (YYYY-MM-DD) for issue_date (ADR-005). */
export function athensDateOnly(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Athens',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts; // en-CA yields YYYY-MM-DD
}

function isServicesOnly(order: Order): boolean {
  return order.lines.every((l) => l.kind === 'services');
}

/** B2C receipt rp/rs vs B2B invoice p/s (ADR-005). */
export function selectDocumentType(order: Order): OxygenDocumentType {
  const services = isServicesOnly(order);
  if (order.isInvoice) return services ? 's' : 'p';
  return services ? 'rs' : 'rp';
}

/** AADE myDATA document type code (table 8.1). */
export function selectMyDataDocumentType(order: Order): string {
  const services = isServicesOnly(order);
  if (order.isInvoice) return services ? '2.1' : '1.1';
  return services ? '11.2' : '11.1';
}

/** Build the Oxygen contact create body from the order's customer. */
export function buildContactRequest(order: Order): OxygenContactRequest {
  const c = order.customer;
  const isCompany = order.isInvoice && Boolean(c.vatNumber);
  const [first, ...rest] = c.name.trim().split(/\s+/);
  return {
    type: isCompany ? 2 : 1,
    is_client: true,
    is_supplier: false,
    country: c.countryCode ?? 'GR',
    email: c.email,
    mobile: c.phone,
    ...(isCompany
      ? { company_name: c.name, vat_number: c.vatNumber ?? undefined }
      : { name: first ?? c.name, surname: rest.join(' ') || (first ?? c.name) }),
    ...(c.address
      ? {
          street: c.address.line1,
          number: c.address.number,
          city: c.address.city,
          zip_code: c.address.postalCode,
        }
      : {}),
  };
}

export interface BuildPayloadOptions {
  contactId?: string;
  /** Falls back to the order's issueDate, then to Athens-today computed from this Date. */
  today?: Date;
}

/**
 * Pure mapper: normalized Order → Oxygen POST /invoices body. All myDATA mapping and decimal-exact
 * money lives here (ADR-001/005). Throws ConfigError if a required account ID is missing from the
 * catalog — BEFORE any network call.
 */
export function buildInvoicePayload(order: Order, catalog: OxygenCatalog, opts: BuildPayloadOptions = {}): OxygenInvoiceRequest {
  const items: OxygenInvoiceItem[] = order.lines.map((line, i) => {
    const aadeCode = aadeVatCategoryCode(line.vatCategory);
    const taxId = catalog.taxIdByVatCode[aadeCode];
    if (!taxId) {
      throw new ConfigError(
        `no Oxygen tax_id resolved for VAT category ${line.vatCategory} (AADE code ${aadeCode}) on line ${i + 1} — run oxygen:bootstrap`,
        'OXYGEN_CATALOG_TAX',
      );
    }
    const totals = computeLineTotals({
      unitNetValue: line.unitNetValue,
      quantity: line.quantity,
      ...(line.discount ? { discount: line.discount } : {}),
      vatRate: vatRateFor(line.vatCategory),
    });
    return {
      ...(line.sku ? { code: line.sku } : {}),
      description: line.description,
      quantity: Number(line.quantity),
      unit_net_value: Number(line.unitNetValue),
      tax_id: taxId,
      net_amount: oxygenAmount(totals.net),
      vat_amount: oxygenAmount(totals.vat),
      ...(line.e3Category ? { mydata_classification_category: line.e3Category } : {}),
      ...(line.e3Classification ? { mydata_classification_type: line.e3Classification } : {}),
      ...(catalog.defaultMeasurementUnitId ? { measurement_unit_id: catalog.defaultMeasurementUnitId } : {}),
    };
  });

  const seriesKey = order.series ?? '';
  const numberingSequenceId = catalog.numberingSequenceIdBySeries[seriesKey] ?? catalog.defaultNumberingSequenceId;
  const paymentMethodId = catalog.paymentMethodIdByName[order.paymentMethod] ?? catalog.defaultPaymentMethodId;
  const branchId = catalog.branchIdByCode[String(order.branchCode)] ?? null;
  const issueDate = order.issueDate ?? athensDateOnly(opts.today ?? new Date());

  return {
    document_type: selectDocumentType(order),
    mydata_document_type: selectMyDataDocumentType(order),
    language: 'el',
    issue_date: issueDate,
    items,
    is_paid: order.paymentStatus === 'paid',
    // ADR-007: stamp the orderNumber so a NEEDS_REVIEW item is trivially reconcilable in the portal.
    comments: `Rigo orderNumber: ${order.orderNumber}`,
    ...(opts.contactId ? { contact_id: opts.contactId } : {}),
    ...(numberingSequenceId ? { numbering_sequence_id: numberingSequenceId } : {}),
    ...(paymentMethodId ? { payment_method_id: paymentMethodId } : {}),
    branch_id: branchId,
  };
}

/** Credit-note document_type (B2B invoice → pistotiko, B2C receipt → pistlianiki). */
export function selectCreditNoteDocumentType(order: Order): OxygenCreditNoteDocumentType {
  return order.isInvoice ? 'pistotiko - Credit note for invoices' : 'pistlianiki - Credit note for receipts';
}

/** Credit-note myDATA document type (AADE 8.1): 5.1 = correlated credit invoice, 11.4 = retail credit. */
export function selectCreditNoteMyDataType(order: Order): '5.1' | '11.4' {
  return order.isInvoice ? '5.1' : '11.4';
}

/**
 * Pure mapper: normalized Order + the ORIGINAL issued document → Oxygen POST /credit-notes body
 * (ADR-001/005/007). Reuses the exact invoice item mapping (decimal-exact net/vat, tax_id
 * resolution, classifications), correlates the original MARK, and stamps the orderNumber for
 * reconciliation. Throws the same catalog ConfigError BEFORE any network call. The issue date is
 * the credit-note date (today), not the original invoice date.
 */
export function buildCreditNotePayload(
  order: Order,
  original: { invoiceId?: string; mark?: string | null },
  catalog: OxygenCatalog,
  opts: BuildPayloadOptions = {},
): OxygenCreditNoteRequest {
  const items = buildInvoicePayload(order, catalog, opts).items;
  const seriesKey = order.series ?? '';
  const numberingSequenceId = catalog.numberingSequenceIdBySeries[seriesKey] ?? catalog.defaultNumberingSequenceId;
  const paymentMethodId = catalog.paymentMethodIdByName[order.paymentMethod] ?? catalog.defaultPaymentMethodId;
  const branchId = catalog.branchIdByCode[String(order.branchCode)] ?? null;
  const issueDate = athensDateOnly(opts.today ?? new Date());
  return {
    document_type: selectCreditNoteDocumentType(order),
    mydata_document_type: selectCreditNoteMyDataType(order),
    language: 'GR',
    issue_date: issueDate,
    items,
    ...(original.mark ? { correlated_invoice: original.mark } : {}),
    comments: `Rigo credit-note for orderNumber: ${order.orderNumber}${original.mark ? ` (MARK ${original.mark})` : ''}`,
    ...(opts.contactId ? { contact_id: opts.contactId } : {}),
    ...(numberingSequenceId ? { numbering_sequence_id: numberingSequenceId } : {}),
    ...(paymentMethodId ? { payment_method_id: paymentMethodId } : {}),
    branch_id: branchId,
  };
}
