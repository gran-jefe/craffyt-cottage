import type { DeliveryZone } from '@/types/store'

/** Options customers may pick: named and switched on, in the admin's order. */
export function offeredZones(zones: DeliveryZone[]): DeliveryZone[] {
  return zones.filter((z) => z.label.trim() && z.active !== false)
}

/** What this option costs for an items total (after any coupon). */
export function zoneFee(zone: DeliveryZone, itemsTotal: number): number {
  if (zone.freeOver && zone.freeOver > 0 && itemsTotal >= zone.freeOver) return 0
  return Math.max(0, zone.fee)
}
