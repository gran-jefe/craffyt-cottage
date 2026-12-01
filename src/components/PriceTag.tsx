import { formatNaira } from '@/lib/defaults'

interface Props {
  /** What the customer pays. */
  price: number
  /** Full price before the sale; crossed out when higher than `price`. */
  listPrice?: number
  /** e.g. "From " for products whose options cost different amounts. */
  prefix?: string
  className?: string
}

/** Sale price with the full price struck through beside it. Screen readers hear "Was X, now Y". */
export function PriceTag({ price, listPrice, prefix = '', className = '' }: Props) {
  const onSale = typeof listPrice === 'number' && listPrice > price
  if (!onSale) {
    return (
      <span className={`tabular-nums ${className}`}>
        {prefix}
        {formatNaira(price)}
      </span>
    )
  }
  return (
    <span className={`inline-flex flex-wrap items-baseline gap-x-1.5 tabular-nums ${className}`}>
      <span className="sr-only">
        Was {formatNaira(listPrice)}, now {prefix}
        {formatNaira(price)}
      </span>
      <span aria-hidden="true" className="text-[#B42318]">
        {prefix}
        {formatNaira(price)}
      </span>
      <s aria-hidden="true" className="text-[0.85em] font-normal text-[#56625F]">
        {formatNaira(listPrice)}
      </s>
    </span>
  )
}
