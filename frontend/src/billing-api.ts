import type { BillingSettings, PaymentMethod, PricingMode, TaxTreatment } from '../../backend/src/billing-schema'

export type Settings = BillingSettings & { timeZone: string; currency: string }

export interface Customer {
  id: string
  name: string
  phone: string
  email: string | null
  address: string | null
}

export const paymentLabels: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Debit / credit card',
  UPI: 'UPI',
  BANK_TRANSFER: 'Online bank transfer',
  OTHER: 'Other',
}

export const taxLabels: Record<TaxTreatment, string> = {
  NONE: 'GST off',
  CGST_SGST: 'CGST + SGST',
  IGST: 'IGST',
}

export const paymentStatusLabels = { PAID: 'Paid', PARTIALLY_PAID: 'Partially paid', UNPAID: 'Unpaid' }

interface RecordedPayment {
  method: PaymentMethod
  amount: string
  reference: string | null
  status: keyof typeof paymentStatusLabels
  paidAt: string
}

export interface Sale {
  cancellation: { reason: string; createdAt: string; refunds: { paymentId: string; method: keyof typeof paymentLabels; amount: string; disbursement: { paidAt: string; reference: string | null } | null }[] } | null
  id: string
  number: string
  customerName: string | null
  customerPhone: string | null
  createdAt: string
  currency: string
  businessTimeZone: string
  grandTotal: string
  paymentStatus: keyof typeof paymentStatusLabels
  payments: RecordedPayment[]
}

interface InvoiceItem {
  id: string
  productId: string
  productName: string
  sku: string
  quantity: number
  unitPrice: string
  subtotal: string
  itemDiscount: string
  cartDiscount: string
  taxableAmount: string
  taxRate: string
  taxAmount: string
  lineTotal: string
}

export interface Invoice extends Sale {
  customerEmail: string | null
  customerAddress: string | null
  businessName: string
  businessAddress: string | null
  businessPhone: string | null
  businessGstin: string | null
  taxTreatment: TaxTreatment
  pricingMode: PricingMode
  subtotal: string
  itemDiscount: string
  cartDiscount: string
  taxableAmount: string
  taxAmount: string
  cgst: string
  sgst: string
  igst: string
  rounding: string
  amountPaid: string
  items: InvoiceItem[]
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}
