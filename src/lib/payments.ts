import type { Order, OrderPayment } from '@/types/store'

/**
 * Part payments. An order without a `payments` list was settled in full when recorded,
 * so older orders keep reading as fully paid.
 */

export function amountPaid(order: Pick<Order, 'total' | 'payments'>): number {
  if (!Array.isArray(order.payments)) return order.total
  return order.payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
}

export function balanceDue(order: Pick<Order, 'total' | 'payments'>): number {
  return Math.max(0, Math.round(order.total - amountPaid(order)))
}

export function hasBalance(order: Pick<Order, 'total' | 'payments' | 'status'>): boolean {
  return order.status !== 'cancelled' && balanceDue(order) > 0
}

export function sortedPayments(order: Pick<Order, 'payments'>): OrderPayment[] {
  return [...(order.payments ?? [])].sort((a, b) => a.paidAt.localeCompare(b.paidAt))
}
