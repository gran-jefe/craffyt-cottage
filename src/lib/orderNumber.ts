/** #00001 style running order number. Blank when the order has no number yet. */
export function formatOrderNumber(n?: number): string {
  return typeof n === 'number' && n > 0 ? `#${String(n).padStart(5, '0')}` : ''
}
