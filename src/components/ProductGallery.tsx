'use client'

import React, { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

interface Props {
  photos: string[]
  alt: string
  /** Extra classes for each image (e.g. sold-out greying, hover zoom). */
  imgClassName?: string
  /** Lazy-load everything (cards below the fold). */
  lazy?: boolean
}

/**
 * Swipeable photo strip for a product. One photo renders as a plain image; more get scroll-snap
 * swiping on touch, arrow buttons on pointer devices, and dots showing where you are.
 */
export function ProductGallery({ photos, alt, imgClassName = '', lazy = true }: Props) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const list = photos.filter(Boolean)

  if (list.length <= 1) {
    return (
      <img
        src={list[0]}
        alt={alt}
        width={600}
        height={750}
        loading={lazy ? 'lazy' : undefined}
        decoding="async"
        className={`w-full h-full object-cover ${imgClassName}`}
      />
    )
  }

  function goTo(i: number) {
    const strip = stripRef.current
    if (!strip) return
    const next = (i + list.length) % list.length
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    strip.scrollTo({ left: next * strip.clientWidth, behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <div className="relative w-full h-full group/gallery" role="group" aria-roledescription="carousel" aria-label={`${alt} photos`}>
      <div
        ref={stripRef}
        onScroll={(e) => {
          const el = e.currentTarget
          setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))
        }}
        className="w-full h-full flex overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {list.map((src, i) => (
          <img
            key={`${src.slice(0, 80)}-${i}`}
            src={src}
            alt={`${alt}, photo ${i + 1} of ${list.length}`}
            width={600}
            height={750}
            loading={lazy || i > 0 ? 'lazy' : undefined}
            decoding="async"
            className={`w-full h-full shrink-0 snap-start object-cover ${imgClassName}`}
          />
        ))}
      </div>

      {/* Arrows for mouse users; touch users swipe. */}
      <button
        type="button"
        onClick={() => goTo(index - 1)}
        aria-label="Previous photo"
        className="hidden sm:grid absolute left-1 top-1/2 -translate-y-1/2 w-11 h-11 place-items-center rounded-full bg-[#FAF8F4]/90 text-[#0F1F1D] opacity-0 group-hover/gallery:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[#0B3D3A] transition-opacity duration-150"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => goTo(index + 1)}
        aria-label="Next photo"
        className="hidden sm:grid absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 place-items-center rounded-full bg-[#FAF8F4]/90 text-[#0F1F1D] opacity-0 group-hover/gallery:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[#0B3D3A] transition-opacity duration-150"
      >
        <ChevronRight className="w-4 h-4" />
      </button>

      <div aria-hidden="true" className="absolute bottom-2 inset-x-0 flex justify-center gap-1.5 pointer-events-none">
        {list.map((_, i) => (
          <span
            key={i}
            className={`h-1.5 rounded-full transition-all duration-150 ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/60'}`}
          />
        ))}
      </div>
    </div>
  )
}

/** Cover first, then the gallery, with no blanks or repeats. */
export function productPhotos(p: { imageUrl: string; images?: string[] }): string[] {
  return Array.from(new Set([p.imageUrl, ...(p.images ?? [])].filter(Boolean)))
}
