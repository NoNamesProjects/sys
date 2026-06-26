/** BOX NOW Partner API request/response shapes (verified against the Partner manual). */

export type PaymentMode = 'prepaid' | 'cod';
export type CompartmentSize = 1 | 2 | 3;

export interface BoxNowAuthResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number; // seconds (3600)
}

export interface DeliveryRequestContact {
  contactName: string;
  contactNumber: string; // +30…
  contactEmail: string;
  locationId: string;
}

export interface DeliveryRequestItem {
  id: string;
  name: string;
  value: string; // euros, decimal string
  compartmentSize: CompartmentSize;
  weight: number; // grams; 0 if unknown
}

export interface CreateDeliveryRequestInput {
  orderNumber: string; // must be unique
  invoiceValue: string; // euros, decimal string
  paymentMode: PaymentMode;
  amountToBeCollected: string; // euros, decimal string ("0.00" for prepaid)
  notifyOnAccepted?: string; // merchant email for the label-ready notification
  origin: DeliveryRequestContact;
  destination: DeliveryRequestContact;
  items: DeliveryRequestItem[];
}

export interface DeliveryRequestResponse {
  id: string; // delivery-request id
  parcels: Array<{ id: string }>; // parcel id = 10-digit voucher
}

export interface ParcelInfo {
  id: string;
  orderNumber?: string;
  state?: string;
  parcelLabelUrl?: string;
  orderLabelUrl?: string;
}

export interface CheckAddressInput {
  city: string;
  street: string;
  postalCode: string;
  region?: string; // e.g. "el-GR"
  compartmentSize?: CompartmentSize;
}

export interface LockerDestination {
  id: string;
  type: string;
  name?: string;
  addressLine1?: string;
  postalCode?: string;
  distance?: number;
}

export interface CreateDeliveryResult {
  deliveryRequestId: string;
  voucher: string; // parcels[0].id, the 10-digit voucher
  parcels: string[];
  /** true when recovered from a P410 order-number conflict (already existed). */
  recovered: boolean;
}
