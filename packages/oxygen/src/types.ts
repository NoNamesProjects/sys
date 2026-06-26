/**
 * Oxygen Pelatologio domain types — every field traces to the vendored OpenAPI spec
 * (spec/oxygen-api.json, "Oxygen Pelatologio API" v1.14.0). The full generated types live in
 * spec-types.ts; these are the ergonomic subset the client and payload mapper use.
 */

// document_type wire codes are the bare letters (spec renders them as "rp (Receipt …)").
export type OxygenDocumentType = 's' | 'p' | 'rs' | 'rp';

export interface OxygenInvoiceItem {
  code?: string; // product id/code (SKU)
  description?: string; // not required if a valid product code resolves it
  quantity: number;
  unit_net_value: number; // item unit price without VAT (Oxygen wire = JSON number, ADR-001 serializer)
  tax_id: string; // account-specific; resolved from GET /taxes by VAT category
  discount_type?: 'percent' | 'amount';
  discount_value?: number;
  net_amount?: number; // price without VAT (we send the computed, rounded value)
  vat_amount?: number;
  measurement_unit_id?: string;
  mydata_classification_category?: string; // AADE table 8.8 (e.g. category1_1)
  mydata_classification_type?: string; // AADE table 8.9 (e.g. E3_561_003)
}

export interface OxygenInvoiceRequest {
  number?: number; // auto-sequential if omitted
  numbering_sequence_id?: string;
  issue_date?: string; // YYYY-MM-DD
  document_type: OxygenDocumentType;
  language?: 'el' | 'en';
  mydata_document_type?: string | null; // "11.1" | "11.2" | "1.1" | "2.1"
  payment_method_id?: string;
  contact_id?: string;
  branch_id?: string | null;
  items: OxygenInvoiceItem[];
  is_paid?: boolean;
  comments?: string; // ADR-007 reconciliation breadcrumb ("Rigo orderNumber: …")
  description?: string;
}

/** AADE myDATA status block on the InvoiceItem (201) response. */
export interface OxygenMyData {
  status: boolean; // transmitted to myDATA
  mark: string | null; // ΜΑΡΚ
  uid: string | null;
  qrUrl: string | null;
  authentication_code: string | null;
  errors: { response: string; errored_at: string } | null;
}

export interface OxygenInvoiceResponse {
  id: string;
  sequence?: string;
  number?: number;
  document_type: string;
  net_amount: number;
  vat_amount: number;
  total_amount: number;
  mydata_document_type: string | null;
  iview_code?: string;
  iview_url?: string;
  mydata: OxygenMyData;
  status: 'issued' | 'canceled';
}

export interface OxygenContactRequest {
  code?: string | null;
  type: 1 | 2; // 1 = private, 2 = company
  is_client: boolean;
  is_supplier: boolean;
  name?: string;
  surname?: string;
  company_name?: string;
  profession?: string;
  vat_number?: string;
  tax_office?: string;
  telephone?: string | null;
  mobile?: string | null;
  email?: string | null;
  street?: string;
  number?: string;
  city?: string;
  zip_code?: string;
  country: string; // 2-letter
}

export interface OxygenContact {
  id: string;
  type?: number;
  name?: string;
  surname?: string;
  company_name?: string;
  vat_number?: string;
  email?: string;
}

export interface OxygenListResponse<T> {
  data: T[];
}

/** Resolved account-specific IDs (fetched once via the bootstrap; ADR — never hardcoded). */
export interface OxygenCatalog {
  /** AADE VAT category code (1,2,3,7,8) → Oxygen tax_id. */
  taxIdByVatCode: Record<number, string>;
  paymentMethodIdByName: Record<string, string>;
  defaultPaymentMethodId?: string;
  numberingSequenceIdBySeries: Record<string, string>;
  defaultNumberingSequenceId?: string;
  branchIdByCode: Record<string, string>;
  defaultMeasurementUnitId?: string;
}
