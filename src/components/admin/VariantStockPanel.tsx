'use client'

import React, { useMemo, useState } from 'react'
import { ChevronDown, Loader2, Minus, Plus, Search, PackageSearch } from 'lucide-react'
import { formatNaira } from '@/lib/defaults'
import { variantLabel, variantPrice } from '@/lib/variants'
import type { Product, ProductVariant } from '@/types/store'

interface Props {
  product: Product & { variants: ProductVariant[] }
  /** `${productId}::${variantId}` of the option whose stock is saving. */
  busyId: string | null
  onDelta: (product: Product, delta: number, variant: ProductVariant) => void
}

const LOW = 2
/** Past this many options, search and the low-stock filter appear. */
const FILTER_FROM = 12

function chipTone(stock: number) {
  if (stock <= 0) return 'bg-red-50 border-red-200 text-[#B42318]'
  if (stock <= LOW) return 'bg-amber-50 border-amber-200 text-amber-900'
  return 'bg-[#FAF8F4] border-[#E2DACA] text-[#0F1F1D]'
}

/**
 * Stock for a product with options, sized for 50+ colours and sizes: a compact chip summary,
 * opening into a grouped grid of +/- tiles with search and a "needs restock" filter.
 */
export function VariantStockPanel({ product, busyId, onDelta }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [lowOnly, setLowOnly] = useState(false)
  const variants = product.variants
  const panelId = `stock-panel-${product.id}`

  const outCount = variants.filter((v) => v.stock <= 0).length
  const lowCount = variants.filter((v) => v.stock > 0 && v.stock <= LOW).length

  // Group by colour so "Gold" sizes sit together; products without colours form one group.
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const map = new Map<string, ProductVariant[]>()
    for (const v of variants) {
      if (lowOnly && v.stock > LOW) continue
      if (q && !variantLabel(v).toLowerCase().includes(q)) continue
      const key = v.color.trim()
      map.set(key, [...(map.get(key) ?? []), v])
    }
    return [...map.entries()]
  }, [variants, query, lowOnly])

  const shown = groups.reduce((n, [, vs]) => n + vs.length, 0)
  const hasColors = variants.some((v) => v.color.trim())

  return (
    <div className="rounded-xl border border-[#E2DACA] bg-white">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full min-h-[44px] px-3 py-2 flex items-center gap-2 text-left rounded-xl hover:bg-[#FAF8F4] focus-visible:ring-2 focus-visible:ring-[#0B3D3A]"
      >
        <span className="flex-1 min-w-0 text-xs text-[#3F4F4C]">
          <strong className="text-[#0F1F1D]">{variants.length} options</strong> · {product.stock} in stock
          {outCount > 0 && <span className="text-[#B42318] font-semibold"> · {outCount} sold out</span>}
          {lowCount > 0 && <span className="text-amber-800 font-semibold"> · {lowCount} low</span>}
        </span>
        <span className="text-xs font-bold text-[#0B3D3A] shrink-0">{open ? 'Done' : 'Manage stock'}</span>
        <ChevronDown
          className={`w-4 h-4 text-[#0B3D3A] shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {!open ? (
        // Glanceable summary: every option and its count, colour-coded, in a few lines.
        <ul className="px-3 pb-3 flex flex-wrap gap-1.5" aria-label={`Stock by option for ${product.name}`}>
          {variants.map((v) => (
            <li
              key={v.id}
              className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-semibold tabular-nums ${chipTone(v.stock)}`}
            >
              <span className="max-w-[9rem] truncate">{variantLabel(v)}</span>
              <span className="opacity-70">·</span>
              <span>{v.stock}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div id={panelId} className="border-t border-[#E2DACA] p-3 space-y-3">
          {variants.length > FILTER_FROM && (
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[10rem]">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#3F4F4C]" aria-hidden="true" />
                <label htmlFor={`${panelId}-q`} className="sr-only">
                  Find an option
                </label>
                <input
                  id={`${panelId}-q`}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={hasColors ? 'Find a colour or size' : 'Find a size'}
                  className="w-full min-h-[44px] pl-8 pr-3 rounded-lg border border-[#E2DACA] bg-[#FAF8F4] text-xs"
                />
              </div>
              <button
                type="button"
                aria-pressed={lowOnly}
                onClick={() => setLowOnly((v) => !v)}
                className={`min-h-[44px] px-3 rounded-lg border text-xs font-bold transition-colors duration-150 ${
                  lowOnly ? 'bg-[#0B3D3A] border-[#0B3D3A] text-white' : 'border-[#E2DACA] text-[#0F1F1D] hover:bg-[#F4EFE6]'
                }`}
              >
                Low or sold out ({outCount + lowCount})
              </button>
            </div>
          )}

          {shown === 0 ? (
            <div className="flex flex-col items-center text-center gap-1.5 py-6 text-xs text-[#3F4F4C]">
              <PackageSearch className="w-5 h-5" aria-hidden="true" />
              <p>{lowOnly && !query ? 'Every option is well stocked.' : 'No option matches that search.'}</p>
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  setLowOnly(false)
                }}
                className="min-h-[44px] px-3 font-bold text-[#0B3D3A] underline underline-offset-4"
              >
                Show all options
              </button>
            </div>
          ) : (
            groups.map(([color, vs]) => (
              <section key={color || '_'} aria-label={color || 'Sizes'}>
                {hasColors && (
                  <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[#3F4F4C]">
                    {color || 'No colour'} <span className="font-semibold normal-case tracking-normal">· {vs.reduce((n, v) => n + v.stock, 0)} pcs</span>
                  </h4>
                )}
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
                  {vs.map((v) => {
                    const busy = busyId === `${product.id}::${v.id}`
                    const label = variantLabel(v)
                    // Inside a colour group, the size alone is enough.
                    const short = hasColors && v.size.trim() ? v.size.trim() : label
                    return (
                      <li key={v.id} className={`rounded-lg border p-1.5 ${chipTone(v.stock)}`}>
                        <div className="flex items-center gap-1.5 px-1 min-h-[24px]">
                          {v.imageUrl && (
                            <img src={v.imageUrl} alt="" width={20} height={20} className="w-5 h-5 rounded object-cover shrink-0" />
                          )}
                          <span className="flex-1 min-w-0 truncate text-xs font-bold" title={label}>
                            {short}
                          </span>
                          {v.price ? (
                            <span className="text-[10px] font-semibold opacity-80 tabular-nums">{formatNaira(variantPrice(product, v))}</span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex items-center justify-between">
                          <button
                            type="button"
                            disabled={busy || v.stock <= 0}
                            onClick={() => onDelta(product, -1, v)}
                            aria-label={`Decrease stock for ${product.name}, ${label}`}
                            className="w-11 h-11 rounded-md bg-white border border-[#E2DACA] hover:bg-[#F4EFE6] active:bg-[#E8DEC8] disabled:opacity-40 grid place-items-center focus-visible:ring-2 focus-visible:ring-[#0B3D3A]"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="text-sm font-bold tabular-nums" aria-live="polite">
                            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : v.stock}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onDelta(product, 1, v)}
                            aria-label={`Increase stock for ${product.name}, ${label}`}
                            className="w-11 h-11 rounded-md bg-white border border-[#E2DACA] hover:bg-[#F4EFE6] active:bg-[#E8DEC8] disabled:opacity-40 grid place-items-center focus-visible:ring-2 focus-visible:ring-[#0B3D3A]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      )}
    </div>
  )
}
