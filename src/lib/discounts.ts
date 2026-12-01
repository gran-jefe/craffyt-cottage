import type { Coupon, Discount, Product, ProductVariant } from '@/types/store'
import { variantPrice } from './variants'

/** True when the discount would actually lower a price. Percent must be under 100. */
export function isUsableDiscount(d: Discount | undefined | null): d is Discount {
  if (!d || !(Number(d.value) > 0)) return false
  return d.type === 'percent' ? d.value < 100 : d.type === 'amount'
}

/** Price after a discount, in whole Naira and never below ₦1. */
export function applyDiscount(price: number, d: Discount | undefined | null): number {
  if (!isUsableDiscount(d)) return price
  const off = d.type === 'percent' ? (price * d.value) / 100 : d.value
  return Math.max(1, Math.round(price - off))
}

/** Full price of the product, or of one of its options. */
export function listPriceOf(p: Pick<Product, 'price'>, v?: Pick<ProductVariant, 'price'>): number {
  return v ? variantPrice(p, v) : p.price
}

/** What the customer pays for the product (or option) right now. */
export function salePriceOf(p: Pick<Product, 'price' | 'discount'>, v?: Pick<ProductVariant, 'price'>): number {
  return applyDiscount(listPriceOf(p, v), p.discount)
}

export function isOnSale(p: Pick<Product, 'price' | 'discount'>): boolean {
  return isUsableDiscount(p.discount) && salePriceOf(p) < p.price
}

/** Lowest/highest price a customer pays, and the same before the sale. */
export function salePriceRange(p: Pick<Product, 'price' | 'variants' | 'discount'>) {
  const opts = p.variants && p.variants.length > 0 ? p.variants : [undefined]
  const list = opts.map((v) => listPriceOf(p, v))
  const sale = opts.map((v) => salePriceOf(p, v))
  return {
    min: Math.min(...sale),
    max: Math.max(...sale),
    listMin: Math.min(...list),
    listMax: Math.max(...list),
  }
}

/** "20% off" or "₦5,000 off". */
export function discountLabel(d: Discount, formatNaira: (n: number) => string): string {
  return d.type === 'percent' ? `${d.value}% off` : `${formatNaira(d.value)} off`
}

export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,24}$/

/**
 * Naira a coupon takes off this subtotal, or why it can't be used.
 * Never more than the subtotal itself.
 */
export function couponDiscount(
  coupon: Coupon,
  subtotal: number,
  now = Date.now()
): { ok: true; amount: number } | { ok: false; error: string } {
  if (!coupon.active) return { ok: false, error: 'This code is no longer active.' }
  if (coupon.endsAt && now > coupon.endsAt) return { ok: false, error: 'This code has expired.' }
  if (coupon.minSubtotal > 0 && subtotal < coupon.minSubtotal) {
    return { ok: false, error: `This code needs items worth at least ₦${coupon.minSubtotal.toLocaleString('en-NG')}.` }
  }
  const raw = coupon.type === 'percent' ? (subtotal * coupon.value) / 100 : coupon.value
  return { ok: true, amount: Math.min(subtotal, Math.round(raw)) }
}
