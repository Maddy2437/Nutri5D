import type { Discount, PricingMode, TaxTreatment } from './billing-schema.js'

const RATE_DENOMINATOR = 10_000n

export class CalculationError extends Error {}

export function paise(value: string): bigint {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new CalculationError('Enter an amount with up to two decimal places.')
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
}

export function decimal(value: bigint): string {
  const absolute = value < 0n ? -value : value
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator
}

function discountAmount(discount: Discount | null, balance: bigint): bigint {
  if (!discount) return 0n
  const value = paise(discount.value)
  if (discount.kind === 'PERCENT' && value > RATE_DENOMINATOR) throw new CalculationError('Discount cannot exceed 100%.')
  const amount = discount.kind === 'FIXED' ? value : roundHalfUp(balance * value, RATE_DENOMINATOR)
  if (amount > balance) throw new CalculationError('Discount cannot exceed the amount it applies to.')
  return amount
}

function allocateDiscount(balances: bigint[], amount: bigint, total: bigint): bigint[] {
  if (amount === 0n) return balances.map(() => 0n)
  const shares = balances.map((balance, index) => {
    const weighted = balance * amount
    return { index, share: weighted / total, remainder: weighted % total }
  })
  const remaining = amount - shares.reduce((sum, line) => sum + line.share, 0n)
  // A stable largest-remainder allocation distributes every paisa across tax rates.
  const ranked = [...shares].sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index
    return a.remainder > b.remainder ? -1 : 1
  })
  for (const line of ranked.slice(0, Number(remaining))) line.share += 1n
  return shares.map(line => line.share)
}

interface BillLine {
  unitPrice: string
  quantity: number
  gstRate: string
  discount: Discount | null
}

interface BillOptions {
  cartDiscount: Discount | null
  taxTreatment: TaxTreatment
  pricingMode: PricingMode
  roundToRupee: boolean
}

export function calculateBill(items: BillLine[], options: BillOptions) {
  const base = items.map(item => {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new CalculationError('Quantity must be a positive whole number.')
    const subtotal = paise(item.unitPrice) * BigInt(item.quantity)
    const itemDiscount = discountAmount(item.discount, subtotal)
    return { subtotal, itemDiscount, balance: subtotal - itemDiscount }
  })
  const discountedCart = base.reduce((sum, line) => sum + line.balance, 0n)
  const cartDiscount = discountAmount(options.cartDiscount, discountedCart)
  const allocations = allocateDiscount(base.map(line => line.balance), cartDiscount, discountedCart)

  const lines = base.map(({ balance, ...line }, index) => {
    const cartDiscount = allocations[index]
    const amount = balance - cartDiscount
    const rate = options.taxTreatment === 'NONE' ? 0n : paise(items[index].gstRate)
    if (rate > RATE_DENOMINATOR) throw new CalculationError('Product GST cannot exceed 100%.')
    const inclusive = options.pricingMode === 'INCLUSIVE'
    const taxAmount = roundHalfUp(amount * rate, RATE_DENOMINATOR + (inclusive ? rate : 0n))
    const taxableAmount = inclusive ? amount - taxAmount : amount
    const cgst = options.taxTreatment === 'CGST_SGST' ? (taxAmount + 1n) / 2n : 0n
    const sgst = options.taxTreatment === 'CGST_SGST' ? taxAmount - cgst : 0n
    const igst = options.taxTreatment === 'IGST' ? taxAmount : 0n
    return { ...line, cartDiscount, taxableAmount, taxAmount, cgst, sgst, igst, lineTotal: taxableAmount + taxAmount }
  })

  const sum = (key: keyof typeof lines[number]) => lines.reduce((total, line) => total + line[key], 0n)
  const unrounded = sum('lineTotal')
  const grandTotal = options.roundToRupee ? roundHalfUp(unrounded, 100n) * 100n : unrounded
  return {
    lines,
    subtotal: sum('subtotal'),
    itemDiscount: sum('itemDiscount'),
    cartDiscount,
    taxableAmount: sum('taxableAmount'),
    taxAmount: sum('taxAmount'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    igst: sum('igst'),
    grandTotal,
    rounding: grandTotal - unrounded,
  }
}
