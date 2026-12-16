import { describe, expect, it } from 'vitest'
import { calculateBill, decimal, paise } from '../src/billing-calculation.js'

const options = { cartDiscount: null, taxTreatment: 'NONE', pricingMode: 'EXCLUSIVE', roundToRupee: false } as const

describe('billing arithmetic', () => {
  it('keeps prices exact even for amounts larger than JavaScript safe integers', () => {
    const amount = '123456789123456789.29'
    expect(decimal(paise(amount))).toBe(amount)
    const bill = calculateBill([{ unitPrice: '0.29', quantity: 7, gstRate: '0', discount: null }], options)
    expect(bill.grandTotal).toBe(203n)
  })

  it('uses the largest remainder to allocate the cart discount before each line tax', () => {
    const items = ['0', '18', '12'].map(rate => ({ unitPrice: '1.00', quantity: 1, gstRate: rate, discount: null }))
    const bill = calculateBill(items, { ...options, taxTreatment: 'IGST', cartDiscount: { kind: 'FIXED', value: '0.02' } })
    expect(bill.lines.map(line => line.cartDiscount)).toEqual([1n, 1n, 0n])
    expect(bill.taxableAmount).toBe(298n)
    expect(bill.igst).toBe(30n)
    expect(bill.grandTotal).toBe(328n)
  })

  it('keeps the tax total exact when there is an odd paisa to split', () => {
    const bill = calculateBill([{ unitPrice: '0.03', quantity: 1, gstRate: '18', discount: null }], { ...options, taxTreatment: 'CGST_SGST' })
    expect([bill.taxAmount, bill.cgst, bill.sgst]).toEqual([1n, 1n, 0n])
  })

  it.each([['1.49', 100n, -49n], ['1.50', 200n, 50n], ['1.51', 200n, 49n]])(
    'rounds %s to the nearest whole rupee with half-up ties',
    (unitPrice, total, rounding) => {
      const bill = calculateBill([{ unitPrice, quantity: 1, gstRate: '0', discount: null }], { ...options, roundToRupee: true })
      expect(bill.grandTotal).toBe(total)
      expect(bill.rounding).toBe(rounding)
    },
  )

  it('rejects discount amounts above eligible balances and percentage greater than 100', () => {
    const line = { unitPrice: '1', quantity: 1, gstRate: '0', discount: null }
    expect(() => calculateBill([{ ...line, discount: { kind: 'FIXED', value: '1.01' } }], options)).toThrow()
    expect(() => calculateBill([line], { ...options, cartDiscount: { kind: 'PERCENT', value: '100.01' } })).toThrow()
  })
})
