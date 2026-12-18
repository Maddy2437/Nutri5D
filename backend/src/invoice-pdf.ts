import { createRequire } from 'node:module'
import PDFDocument from 'pdfkit'
import type { Prisma } from '@prisma/client'
import type { invoiceFields } from './checkout.js'

type SavedInvoice = Prisma.InvoiceGetPayload<{ select: typeof invoiceFields }>
const require = createRequire(import.meta.url)
const latin = require.resolve('@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff')
const bold = require.resolve('@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff')
const devanagari = require.resolve('@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff')
const paymentNames = { CASH: 'Cash', CARD: 'Debit / credit card', UPI: 'UPI', BANK_TRANSFER: 'Online bank transfer', OTHER: 'Other' }
const statusNames = { PAID: 'Paid', PARTIALLY_PAID: 'Partially paid', UNPAID: 'Unpaid' }

export function renderInvoicePdf(invoice: SavedInvoice): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: {
      Title: invoice.number, Author: invoice.businessName, CreationDate: invoice.createdAt, ModDate: invoice.createdAt,
    } })
    const chunks: Buffer[] = []
    pdf.on('data', chunk => chunks.push(chunk))
    pdf.once('end', () => resolve(Buffer.concat(chunks)))
    pdf.once('error', reject)
    pdf.registerFont('Regular', latin).registerFont('Bold', bold).registerFont('Devanagari', devanagari)

    const left = 40
    const right = 555
    const width = right - left
    const bottom = 794
    const green = '#126147'
    const ink = '#18261f'
    let y = 40

    const date = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: invoice.businessTimeZone,
    }).format(invoice.createdAt)

    function text(value: string, x: number, top: number, maxWidth: number, size = 9, weight = 'Regular') {
      const lines: Array<Array<{ value: string; font: string; width: number }>> = [[]]
      let used = 0
      // Measure contiguous script runs so Devanagari shaping and long fields survive PDF layout.
      for (const token of value.split(/(\n|\s+)/u).filter(Boolean)) {
        if (token.includes('\n')) {
          for (let index = 0; index < token.split('\n').length - 1; index++) lines.push([])
          used = 0
          continue
        }
        const font = /\p{Script=Devanagari}/u.test(token) ? 'Devanagari' : weight
        pdf.font(font).fontSize(size)
        const segments = pdf.widthOfString(token) > maxWidth
          ? [...new Intl.Segmenter().segment(token)].map(part => part.segment)
          : [token]
        for (const segment of segments) {
          const length = pdf.widthOfString(segment)
          if (used > 0 && used + length > maxWidth) { lines.push([]); used = 0 }
          if (used === 0 && !segment.trim()) continue
          lines[lines.length - 1].push({ value: segment, font, width: length })
          used += length
        }
      }
      const lineHeight = Math.ceil(size * 1.45)
      for (const [index, line] of lines.entries()) {
        let offset = x
        for (const part of line) {
          pdf.font(part.font).fontSize(size).fillColor(ink).text(part.value, offset, top + index * lineHeight, { lineBreak: false })
          offset += part.width
        }
      }
      return top + lines.length * lineHeight
    }

    function number(value: string, edge: number, top: number, strong = false) {
      pdf.font(strong ? 'Bold' : 'Regular').fontSize(9)
      return text(value, edge - pdf.widthOfString(value), top, right - left, 9, strong ? 'Bold' : 'Regular')
    }

    function rule(top: number) {
      pdf.strokeColor('#dce5df').lineWidth(0.6).moveTo(left, top).lineTo(right, top).stroke()
    }

    function nextPage() {
      pdf.addPage()
      y = text(`${invoice.businessName}  |  ${invoice.number}`, left, 38, width, 11, 'Bold') + 12
    }

    function tableHeader() {
      pdf.rect(left, y, width, 25).fill('#edf5ef')
      text('Product / SKU', left + 7, y + 6, 160, 9, 'Bold')
      for (const [label, edge] of [['Qty', 249], ['Unit price', 319], ['Discount', 391], ['GST', 463], ['Line total', 550]] as const) {
        number(label, edge, y + 6, true)
      }
      y += 29
    }

    pdf.rect(left, y, width, 4).fill(green)
    y += 17
    const businessEnd = text(invoice.businessName, left, y, 245, 19, 'Bold')
    let invoiceEnd = text('INVOICE', 326, y, 220, 12, 'Bold')
    invoiceEnd = text(invoice.number, 326, invoiceEnd + 3, 220, 12, 'Bold')
    invoiceEnd = text(date, 326, invoiceEnd + 2, 220)
    invoiceEnd = text(`${invoice.cancellation ? 'CANCELLED' : statusNames[invoice.paymentStatus]}  |  ${invoice.currency}`, 326, invoiceEnd + 2, 220)
    y = businessEnd + 3
    for (const field of [invoice.businessAddress, invoice.businessPhone, invoice.businessGstin && `GSTIN ${invoice.businessGstin}`]) {
      if (field) y = text(field, left, y, 245)
    }
    y = Math.max(y, invoiceEnd) + 13
    rule(y)
    y = text('Bill to', left, y + 10, width, 10, 'Bold')
    for (const field of [invoice.customerName ?? 'Guest', invoice.customerPhone, invoice.customerEmail, invoice.customerAddress]) {
      if (field) y = text(field, left, y + 1, width)
    }
    y += 14
    tableHeader()

    for (const line of invoice.items) {
      if (y + 140 > bottom) { nextPage(); tableHeader() }
      const end = text(line.sku, left + 7, text(line.productName, left + 7, y, 167, 9, 'Bold'), 167, 8)
      number(String(line.quantity), 249, y)
      number(line.unitPrice.toFixed(2), 319, y)
      number(line.itemDiscount.plus(line.cartDiscount).toFixed(2), 391, y)
      number(line.taxAmount.toFixed(2), 463, y)
      if (!line.taxRate.isZero()) number(`${line.taxRate.toFixed(2)}%`, 463, y + 13)
      number(line.lineTotal.toFixed(2), 550, y, true)
      y = Math.max(end, y + 27) + 5
      rule(y)
      y += 6
    }

    if (y + 230 > bottom) nextPage()
    y += 12
    const summary: Array<[string, SavedInvoice['grandTotal']]> = [
      ['Subtotal', invoice.subtotal], ['Item discounts', invoice.itemDiscount.negated()],
      ['Cart discount', invoice.cartDiscount.negated()], ['Taxable amount', invoice.taxableAmount],
    ]
    if (invoice.taxTreatment === 'CGST_SGST') summary.push(['CGST', invoice.cgst], ['SGST', invoice.sgst])
    if (invoice.taxTreatment === 'IGST') summary.push(['IGST', invoice.igst])
    if (!invoice.rounding.isZero()) summary.push(['Rounding adjustment', invoice.rounding])
    summary.push(['Grand total', invoice.grandTotal], ['Amount paid', invoice.amountPaid])
    y = text('Invoice totals', left, y, width, 11, 'Bold') + 3
    for (const [label, amount] of summary) {
      const strong = label === 'Grand total' || label === 'Amount paid'
      text(label, left, y, 200, 9, strong ? 'Bold' : 'Regular')
      number(amount.toFixed(2), right, y, strong)
      y += 15
    }

    if (y + 55 > bottom) nextPage()
    y = text('Recorded payments', left, y + 13, width, 11, 'Bold') + 4
    if (!invoice.payments.length) y = text('No payment due.', left, y, width)
    for (const payment of invoice.payments) {
      if (y + 65 > bottom) nextPage()
      number(payment.amount.toFixed(2), right, y, true)
      const paymentDate = new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: invoice.businessTimeZone,
      }).format(payment.paidAt)
      y = text(`${paymentNames[payment.method]}  |  ${statusNames[payment.status]}  |  ${paymentDate}`, left, y, 410)
      if (payment.reference) y = text(`Reference ${payment.reference}`, left, y, 430)
      y += 5
    }

    const pages = pdf.bufferedPageRange()
    for (let index = 0; index < pages.count; index++) {
      pdf.switchToPage(pages.start + index)
      rule(806)
      text(`${index + 1} / ${pages.count}`, 504, 811, 50, 8)
    }
    pdf.end()
  })
}
