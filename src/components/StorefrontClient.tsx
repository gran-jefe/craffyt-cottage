'use client'

import { ProductGallery, productPhotos } from '@/components/ProductGallery'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Palette,
  MessageCircle,
  Check,
  Search,
  ChevronDown,
  ChevronRight,
  X,
  Phone,
  Camera,
  Loader2,
  PackageX,
  ArrowRight,
  AlertCircle,
} from 'lucide-react'
import { fetchProducts, fetchStoreSettings, createBespokeRequest } from '@/lib/storeService'
import {
  BESPOKE_BEADS,
  BESPOKE_SHAPES,
  DEFAULT_STORE_SETTINGS,
  formatNaira,
  formatNigerianPhone,
  instagramUrl,
} from '@/lib/defaults'
import { useCart } from '@/context/CartContext'
import { DEFAULT_COUNTRY, parsePhoneForCountry } from '@/lib/phone'
import { PhoneField } from '@/components/PhoneField'
import { hasVariants, uniqueOptions } from '@/lib/variants'
import { discountLabel, isOnSale, salePriceRange } from '@/lib/discounts'
import { PriceTag } from '@/components/PriceTag'
import { ProductOptionsDialog } from '@/components/ProductOptionsDialog'
import { categoryOf, collectionName, collectionOf, sizeLabelFor } from '@/lib/catalog'
import { useCatalog } from '@/lib/useCatalog'
import type { Product, StoreSettings } from '@/types/store'

/** "3 colours · 2 sizes" for the product card. */
function optionsSummary(p: Product): string {
  if (!hasVariants(p)) return ''
  const colors = uniqueOptions(p.variants, 'color').length
  const sizes = uniqueOptions(p.variants, 'size').length
  return [
    colors > 1 ? `${colors} colours` : '',
    sizes > 1 ? `${sizes} sizes` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

type SortKey = 'featured' | 'newest' | 'price_asc' | 'price_desc' | 'name'

const SORT_LABELS: Record<SortKey, string> = {
  featured: 'Featured',
  newest: 'Newest',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
  name: 'Name: A to Z',
}

/** How many cards render at first, and how many more each "Show more" adds. */
const OTHER_ID = 'other'
const PAGE_SIZE = 24

function sortProducts(list: Product[], sort: SortKey): Product[] {
  const byNewest = (a: Product, b: Product) => b.createdAt.localeCompare(a.createdAt)
  const sorted = [...list].sort((a, b) => {
    switch (sort) {
      case 'price_asc':
        return salePriceRange(a).min - salePriceRange(b).min || a.name.localeCompare(b.name)
      case 'price_desc':
        return salePriceRange(b).min - salePriceRange(a).min || a.name.localeCompare(b.name)
      case 'name':
        return a.name.localeCompare(b.name)
      case 'newest':
        return byNewest(a, b)
      default:
        return Number(b.featured) - Number(a.featured) || byNewest(a, b)
    }
  })
  // Browsing orders keep sold-out pieces at the end; explicit price/name sorts are left exact.
  if (sort === 'featured' || sort === 'newest') {
    return [...sorted.filter((p) => p.stock > 0), ...sorted.filter((p) => p.stock <= 0)]
  }
  return sorted
}

/**
 * Filters live in the URL (?category=waist-beads&collection=owambe&q=&sort=&instock=1), so a
 * header link, a shared link or the back button lands on exactly that view.
 */
function readFilters(q: URLSearchParams) {
  const sort = q.get('sort') as SortKey | null
  return {
    search: q.get('q') ?? '',
    category: q.get('category') || 'all',
    collection: q.get('collection') || 'all',
    sort: sort && sort in SORT_LABELS ? sort : ('featured' as SortKey),
    inStockOnly: q.get('instock') === '1',
  }
}

function filtersToQuery(f: ReturnType<typeof readFilters>): string {
  const q = new URLSearchParams()
  if (f.category !== 'all') q.set('category', f.category)
  if (f.collection !== 'all') q.set('collection', f.collection)
  if (f.search.trim()) q.set('q', f.search.trim())
  if (f.sort !== 'featured') q.set('sort', f.sort)
  if (f.inStockOnly) q.set('instock', '1')
  return q.toString()
}

/** Products per category on the grouped shop landing. */
const GROUP_PREVIEW = 4

function validateName(v: string): string | undefined {
  return v.trim().length < 2 ? 'Enter your name so we can follow up.' : undefined
}

function validatePhone(v: string, country: string): string | undefined {
  const phone = parsePhoneForCountry(country, v)
  return phone.ok ? undefined : phone.error
}

export function StorefrontClient() {
  const { addItem, setDrawerOpen, showToast } = useCart()
  // Only ever show products the studio has actually published: no seeded stand-ins with invented stock.
  const [products, setProducts] = useState<Product[]>([])
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS)
  const [loadingProducts, setLoadingProducts] = useState(true)
  const [catalogueError, setCatalogueError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // Catalog filters ('all' = no filter). Category and collection hold catalogue ids.
  const { catalog, loaded: catalogLoaded } = useCatalog()
  const searchParams = useSearchParams()
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [selectedCollection, setSelectedCollection] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('featured')
  const [inStockOnly, setInStockOnly] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [filtersReady, setFiltersReady] = useState(false)
  const [optionsFor, setOptionsFor] = useState<Product | null>(null)
  /** The query this component last wrote, so its own URL updates aren't read back as navigation. */
  const lastQuery = useRef<string | null>(null)

  // Apply the URL on load and whenever something else changes it (header or hero links, back button).
  const urlQuery = searchParams.toString()
  /* Scroll reveal: mark anything below the fold "out", then bring it in as it scrolls into view.
     Re-runs as products load or filters change so new cards join in. */
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          const el = e.target as HTMLElement
          // Cards entering together cascade a little.
          if (!el.style.getPropertyValue('--d')) {
            const row = entries.filter((x) => x.isIntersecting).indexOf(e)
            el.style.setProperty('--d', `${Math.min(row, 5) * 70}ms`)
          }
          el.dataset.reveal = 'in'
          io.unobserve(el)
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
    )
    document.querySelectorAll<HTMLElement>('[data-reveal=""], [data-reveal="out"]').forEach((el) => {
      if (el.getBoundingClientRect().top < window.innerHeight * 0.92) {
        el.dataset.reveal = 'in'
        return
      }
      el.dataset.reveal = 'out'
      io.observe(el)
    })
    return () => io.disconnect()
  })

  useEffect(() => {
    if (urlQuery === lastQuery.current) return
    const f = readFilters(new URLSearchParams(urlQuery))
    setSelectedCategory(f.category)
    setSelectedCollection(f.collection)
    setSearchQuery(f.search)
    setSort(f.sort)
    setInStockOnly(f.inStockOnly)
    lastQuery.current = urlQuery
    if (filtersReady && window.location.hash === '#shop') {
      document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    setFiltersReady(true)
  }, [urlQuery, filtersReady])

  // Keep the link in step with the filters.
  useEffect(() => {
    if (!filtersReady) return
    const query = filtersToQuery({
      category: selectedCategory,
      collection: selectedCollection,
      search: searchQuery,
      sort,
      inStockOnly,
    })
    if (query === lastQuery.current) return
    lastQuery.current = query
    const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    window.history.replaceState(window.history.state, '', url)
  }, [filtersReady, selectedCategory, selectedCollection, searchQuery, sort, inStockOnly])

  // A new filter starts from the top of the results.
  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [searchQuery, selectedCategory, selectedCollection, sort, inStockOnly])

  // Bespoke studio form
  const [shapeId, setShapeId] = useState(BESPOKE_SHAPES[0].id)
  const [beadId, setBeadId] = useState(BESPOKE_BEADS[0].id)
  // "Other" lets the customer describe a shape or bead that isn't in the lists.
  const [customShape, setCustomShape] = useState('')
  const [customBead, setCustomBead] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [bespokeCountry, setBespokeCountry] = useState(DEFAULT_COUNTRY)
  const [notes, setNotes] = useState('')
  const [bespokeSubmitting, setBespokeSubmitting] = useState(false)
  const [bespokeSubmitted, setBespokeSubmitted] = useState(false)
  const [bespokeError, setBespokeError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; phone?: string; shape?: string; bead?: string }>({})

  useEffect(() => {
    let active = true
    setLoadingProducts(true)
    setCatalogueError(false)
    fetchProducts(false)
      .then((prods) => {
        if (active) setProducts(prods)
      })
      .catch(() => {
        if (!active) return
        setProducts([])
        setCatalogueError(true)
      })
      .finally(() => {
        if (active) setLoadingProducts(false)
      })
    // Contact details only; the storefront can fall back to defaults if this fails.
    fetchStoreSettings()
      .then((cfg) => {
        if (active && cfg) setSettings(cfg)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [reloadKey])

  const categoryName = (id: string) => catalog.categories.find((c) => c.id === id)?.name
  const activeCategory = selectedCategory === 'all' ? undefined : catalog.categories.find((c) => c.id === selectedCategory)
  const activeCollection =
    selectedCollection === 'all' ? undefined : catalog.collections.find((c) => c.id === selectedCollection)

  /** Category tabs in catalogue order, with how many pieces each holds (empty ones hidden). */
  const categoryTabs = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of products) {
      const c = categoryOf(p, catalog)
      if (c) counts.set(c.id, (counts.get(c.id) ?? 0) + 1)
    }
    return catalog.categories
      .filter((c) => (counts.get(c.id) ?? 0) > 0)
      .map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id) ?? 0 }))
  }, [products, catalog])

  /** Collections present in the chosen category, in catalogue order, with counts. */
  const collectionChips = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of products) {
      if (selectedCategory !== 'all' && categoryOf(p, catalog)?.id !== selectedCategory) continue
      const k = collectionOf(p, catalog)
      if (k) counts.set(k.id, (counts.get(k.id) ?? 0) + 1)
    }
    return catalog.collections
      .filter((c) => (counts.get(c.id) ?? 0) > 0)
      .map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id) ?? 0 }))
  }, [products, catalog, selectedCategory])

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const matches = products.filter((p) => {
      const matchesCat = selectedCategory === 'all' || categoryOf(p, catalog)?.id === selectedCategory
      const matchesCol = selectedCollection === 'all' || collectionOf(p, catalog)?.id === selectedCollection
      const matchesStock = !inStockOnly || p.stock > 0
      const matchesQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tag.toLowerCase().includes(q) ||
        collectionName(p, catalog).toLowerCase().includes(q) ||
        (categoryOf(p, catalog)?.name.toLowerCase().includes(q) ?? false) ||
        (p.variants ?? []).some((v) => `${v.color} ${v.size}`.toLowerCase().includes(q))
      return matchesCat && matchesCol && matchesStock && matchesQ
    })
    return sortProducts(matches, sort)
  }, [products, catalog, selectedCategory, selectedCollection, searchQuery, inStockOnly, sort])

  const shownProducts = filteredProducts.slice(0, visibleCount)
  const filtersActive =
    Boolean(searchQuery.trim()) || selectedCategory !== 'all' || selectedCollection !== 'all' || inStockOnly

  /**
   * The unfiltered shop opens grouped by category (a few pieces each, "View all" to go in),
   * so a visitor after waist beads never has to scroll past every bag.
   */
  const groups = useMemo(() => {
    if (filtersActive || sort !== 'featured' || categoryTabs.length < 2) return null
    const sorted = sortProducts(products, 'featured')
    const out = categoryTabs.map((t) => ({
      id: t.id,
      name: t.name,
      count: t.count,
      items: sorted.filter((p) => categoryOf(p, catalog)?.id === t.id).slice(0, GROUP_PREVIEW),
    }))
    const loose = sorted.filter((p) => !categoryOf(p, catalog))
    if (loose.length > 0) out.push({ id: '', name: 'More pieces', count: loose.length, items: loose.slice(0, GROUP_PREVIEW) })
    return out
  }, [filtersActive, sort, categoryTabs, products, catalog])

  /** Hero background: a dedicated high-resolution photo (product thumbnails are too small to fill the screen). */
  const heroImage = '/images/hero-pearl-bag.jpg'

  /**
   * The collection the hero leads with: the first one marked "Live now" in Catalogue that has
   * pieces in the shop. None live = the hero invites people to browse everything.
   */
  const heroCollection = useMemo(
    () =>
      catalog.collections.find((c) => c.live && products.some((p) => collectionOf(p, catalog)?.id === c.id)) ?? null,
    [catalog, products]
  )
  /** "Prima Collection" → "PRIMA": the collection reads as a named range, not the brand. */
  const heroCollectionShort = heroCollection
    ? heroCollection.name.trim().replace(/\s*collection$/i, '').toUpperCase()
    : ''
  const heroCollectionName = heroCollectionShort ? `${heroCollectionShort} Collection` : ''

  /** One photo per category for the "shop by category" cards: featured, in stock first. */
  const categoryCards = useMemo(() => {
    const sorted = sortProducts(products, 'featured')
    return catalog.categories.map((c) => {
      // The admin's chosen piece, while it's still in the shop; otherwise the top piece in the category.
      const chosen = c.highlightProductId ? products.find((p) => p.id === c.highlightProductId && p.imageUrl) : undefined
      const fallback = sorted.find((p) => categoryOf(p, catalog)?.id === c.id && p.imageUrl)
      return { id: c.id, name: c.name, image: (chosen ?? fallback)?.imageUrl }
    })
  }, [products, catalog])

  /** Unfiltered heading: name the collection when every piece belongs to it, so PRIMA reads as one range. */
  const allInHeroCollection =
    Boolean(heroCollection) && products.length > 0 && products.every((p) => collectionOf(p, catalog)?.id === heroCollection?.id)

  /** "Bags, waist beads and neckpieces", from the catalogue, so new categories show up here. */
  const categoryPhrase = useMemo(() => {
    const names = catalog.categories.map((c, i) => (i === 0 ? c.name : c.name.toLowerCase()))
    if (names.length === 0) return 'Bags and accessories'
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  }, [catalog.categories])

  function openCollection(id: string) {
    setSelectedCategory('all')
    setSelectedCollection(id)
    setSearchQuery('')
    scrollToShop()
  }

  function clearFilters() {
    setSearchQuery('')
    setSelectedCategory('all')
    setSelectedCollection('all')
    setInStockOnly(false)
  }

  function scrollToShop() {
    document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  /** Go straight to one category (from the hero, a group heading or a breadcrumb). */
  function openCategory(id: string) {
    setSelectedCategory(id)
    setSelectedCollection('all')
    setSearchQuery('')
    scrollToShop()
  }

  /** From the hero: show this one piece in the shop grid. */
  function viewInShop(p: Product) {
    setSelectedCategory('all')
    setSelectedCollection('all')
    setInStockOnly(false)
    setSearchQuery(p.name)
    scrollToShop()
  }

  const isCustomShape = shapeId === OTHER_ID
  const isCustomBead = beadId === OTHER_ID
  const listedShape = BESPOKE_SHAPES.find((s) => s.id === shapeId)
  const listedBead = BESPOKE_BEADS.find((b) => b.id === beadId)
  const selectedShape = {
    name: isCustomShape ? customShape.trim() || 'Your own shape' : (listedShape || BESPOKE_SHAPES[0]).name,
    price: isCustomShape ? 0 : (listedShape || BESPOKE_SHAPES[0]).price,
  }
  const selectedBead = {
    name: isCustomBead ? customBead.trim() || 'Your own bead finish' : (listedBead || BESPOKE_BEADS[0]).name,
    extra: isCustomBead ? 0 : (listedBead || BESPOKE_BEADS[0]).extra,
  }
  // A custom shape has no list price, so the studio quotes it after review (stored as 0).
  const bespokeTotal = isCustomShape ? 0 : selectedShape.price + selectedBead.extra
  const estimateLabel = isCustomShape
    ? 'Quoted after review'
    : isCustomBead
      ? `From ${formatNaira(bespokeTotal)}`
      : formatNaira(bespokeTotal)
  const validateCustom = (v: string, what: string) =>
    v.trim().length < 3 ? `Describe the ${what} you have in mind.` : undefined

  async function handleBespokeSubmit(e: React.FormEvent) {
    e.preventDefault()
    setBespokeError('')
    const nameErr = validateName(customerName)
    const phoneErr = validatePhone(customerPhone, bespokeCountry)
    const shapeErr = isCustomShape ? validateCustom(customShape, 'shape') : undefined
    const beadErr = isCustomBead ? validateCustom(customBead, 'bead finish') : undefined
    setFieldErrors({ name: nameErr, phone: phoneErr, shape: shapeErr, bead: beadErr })
    if (shapeErr || beadErr || nameErr || phoneErr) {
      const first = shapeErr ? 'bespoke-custom-shape' : beadErr ? 'bespoke-custom-bead' : nameErr ? 'bespoke-name' : 'bespoke-phone'
      document.getElementById(first)?.focus()
      return
    }

    setBespokeSubmitting(true)
    try {
      const phone = parsePhoneForCountry(bespokeCountry, customerPhone)
      await createBespokeRequest({
        customerName,
        customerPhone: phone.ok ? phone.e164 : customerPhone.trim(),
        shape: selectedShape.name,
        beadColour: selectedBead.name,
        estimatedPrice: bespokeTotal,
        notes,
      })
      setBespokeSubmitted(true)
      showToast('Custom bag request sent to Crafty Cottage.')
    } catch {
      setBespokeError('Could not save your request right now. Please try again or use WhatsApp.')
    } finally {
      setBespokeSubmitting(false)
    }
  }

  const whatsappSpecUrl = `https://wa.me/${settings.whatsappNumber}?text=${encodeURIComponent(
    `Hello Crafty Cottage, I'd like to discuss a custom ${selectedShape.name} in ${selectedBead.name} (Est. ${estimateLabel}). ${notes}`
  )}`

  const optionBase =
    'min-h-[56px] p-3 rounded-xl border text-left flex items-center gap-3 transition-colors duration-150'
  const optionState = (checked: boolean) =>
    checked
      ? 'bg-[#0B3D3A] border-[#E6C975]'
      : 'bg-[#04201F] border-[#5F918A] hover:border-[#E6C975] active:bg-[#062E2C]'

  /** One product card; `key` lets the same piece appear in two groups safely. */
  const renderProduct = (product: Product, key?: string) => {
    const soldOut = product.stock <= 0
    const withOptions = hasVariants(product)
    // For options, "only N left" would mislead: N is spread across colours and sizes.
    const lowStock = !withOptions && product.stock > 0 && product.stock <= 2
    const range = salePriceRange(product)
    const onSale = isOnSale(product)
    const summary = optionsSummary(product)

    return (
      <li key={key ?? product.id} data-reveal="">
        <article className="group h-full flex flex-col">
          <div className="relative aspect-[4/5] rounded-xl overflow-hidden bg-[#E8DEC8]">
            <ProductGallery
              photos={productPhotos(product)}
              alt={product.name}
              imgClassName={`transition-transform duration-500 ease-out ${
                productPhotos(product).length > 1 ? '' : 'motion-safe:group-hover:scale-[1.05]'
              } ${soldOut ? 'opacity-60 grayscale' : ''}`}
            />
            {product.tag && !soldOut && (
              <span className="absolute top-2 left-2 sm:top-3 sm:left-3 max-w-[calc(100%-1rem)] truncate bg-[#FAF8F4]/95 text-[#0F1F1D] text-xs font-medium px-2 py-1 rounded-md">
                {product.tag}
              </span>
            )}
            {onSale && !soldOut && product.discount && (
              <span className="absolute top-2 right-2 sm:top-3 sm:right-3 bg-[#B42318] text-white text-xs font-semibold px-2 py-1 rounded-md">
                {discountLabel(product.discount, formatNaira)}
              </span>
            )}
            {soldOut && (
              <span className="absolute inset-x-0 bottom-0 bg-[#0F1F1D]/85 text-white text-xs font-semibold uppercase tracking-[0.14em] text-center py-2">
                Sold out
              </span>
            )}
          </div>

          <div className="pt-3 sm:pt-4 flex-1 flex flex-col">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#56625F] truncate">
              {[categoryOf(product, catalog)?.name, collectionName(product, catalog)].filter(Boolean).join(' · ')}
            </p>
            <h3 className="mt-1 font-serif-display text-[17px] sm:text-lg font-medium leading-snug text-[#0F1F1D]">
              {product.name}
            </h3>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <p className="text-sm sm:text-[15px] font-semibold text-[#0B3D3A]">
                <PriceTag
                  price={range.min}
                  listPrice={onSale ? range.listMin : undefined}
                  prefix={range.min !== range.max ? 'From ' : ''}
                />
              </p>
              {lowStock && (
                <p className="text-xs font-medium text-[#8A6A12]">Only {product.stock} left</p>
              )}
            </div>
            {summary && <p className="mt-1 text-xs text-[#3F4F4C]">{summary}</p>}

            <div className="mt-auto pt-3 sm:pt-4">
              <button
                type="button"
                disabled={soldOut}
                aria-label={
                  soldOut
                    ? `${product.name} is sold out`
                    : withOptions
                    ? `Choose options for ${product.name}`
                    : `Add ${product.name} to cart`
                }
                aria-haspopup={withOptions ? 'dialog' : undefined}
                onClick={() => {
                  if (withOptions) {
                    setOptionsFor(product)
                    return
                  }
                  addItem(product, 1)
                  setDrawerOpen(true)
                }}
                className={`w-full min-h-[44px] px-3 rounded-xl border text-sm font-semibold transition-colors duration-150 ${
                  soldOut
                    ? 'bg-[#F4EFE6] text-[#56625F] border-[#E2DACA] cursor-not-allowed'
                    : 'border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#0B3D3A] hover:text-white active:bg-[#04201F] active:text-white'
                }`}
              >
                {soldOut ? 'Sold out' : withOptions ? 'Choose options' : 'Add to cart'}
              </button>
            </div>
          </div>
        </article>
      </li>
    )
  }

  return (
    <main>
      {/* HERO: the logo's deep teal, one brand moment. Words and actions on the left, the pieces
          on the right (below on phones). Collection and categories come from the admin's Catalogue. */}
      <section aria-labelledby="hero-heading" className="relative overflow-hidden bg-[#062E2C] text-[#FAF8F4]">
        {/* Full-bleed photo of the lead piece, fading into the teal behind the words. */}
        <div aria-hidden="true" className="absolute inset-x-0 top-0 lg:inset-0">
          <img
            src={heroImage}
            alt=""
            width={1600}
            height={1333}
            fetchPriority="high"
            className="cc-hero-photo block w-full h-auto lg:h-full lg:object-cover lg:object-center"
          />
          <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(6,46,44,0)_45%,rgba(6,46,44,0.75)_80%,#062E2C_100%)] lg:bg-[linear-gradient(to_right,#062E2C_0%,rgba(6,46,44,0.9)_38%,rgba(6,46,44,0.15)_70%,rgba(6,46,44,0)_100%)]" />
        </div>
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-[62vw] pb-12 sm:pb-16 lg:pt-32 lg:pb-32 lg:min-h-[640px] flex items-end lg:items-center">
          <div className="max-w-xl">
            <h1
              id="hero-heading"
              className="cc-rise font-serif-display font-normal text-[min(44px,11vw)] sm:text-6xl lg:text-[64px] leading-[1.05] tracking-[-0.01em] text-white"
            >
              Handcrafted
              <br />
              <em className="cc-rise inline-block italic text-[#E6C975]" style={{ '--d': '160ms' } as React.CSSProperties}>
                to be yours.
              </em>
            </h1>
            <p
              style={{ '--d': '320ms' } as React.CSSProperties}
              className={`cc-rise mt-5 text-base sm:text-lg text-[#CFC6B2] leading-relaxed max-w-md transition-opacity duration-200 ${
                catalogLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {heroCollectionShort ? (
                <>
                  Introducing <strong className="font-semibold text-white">{heroCollectionShort}</strong>, a collection of{' '}
                  {categoryPhrase.charAt(0).toLowerCase() + categoryPhrase.slice(1)} made by women, for women.
                </>
              ) : (
                <>
                  {categoryPhrase}, handcrafted by women, for women.
                </>
              )}
            </p>

            {/* Both actions share the headline's left edge on every screen size. */}
            <div
              className="cc-rise mt-8 flex flex-col items-start sm:flex-row sm:items-center gap-3 sm:gap-6"
              style={{ '--d': '460ms' } as React.CSSProperties}
            >
              <a
                href={heroCollection ? `/?collection=${encodeURIComponent(heroCollection.id)}#shop` : '#shop'}
                onClick={(e) => {
                  if (!heroCollection) return
                  e.preventDefault()
                  openCollection(heroCollection.id)
                }}
                className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl bg-[#E6C975] hover:bg-[#F1DA9A] active:bg-[#D9B95C] text-[#04201F] text-sm font-semibold tracking-wide inline-flex items-center justify-start gap-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#062E2C] focus-visible:ring-[#E6C975]"
              >
                <span>{heroCollection ? `Shop the ${heroCollectionName}` : 'Browse all pieces'}</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </a>
              <a
                href="#custom"
                className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-semibold text-[#FAF8F4] underline-offset-4 hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C975]"
              >
                <span>Commission a custom piece</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Shop by category: a photo for each, taken from its featured piece. An empty category
          opens on a "none yet, we can make one" message, never a dead end. */}
      {catalog.categories.length > 0 && (
        <nav aria-label="Shop by category" className="bg-[#FAF8F4] pt-4 sm:pt-8">
          <ul className="max-w-6xl mx-auto px-4 sm:px-6 grid gap-3 sm:grid-cols-3">
            {categoryCards.map((c, i) => (
              <li key={c.id} data-reveal="" style={{ '--d': `${i * 90}ms` } as React.CSSProperties}>
                <a
                  href={`/?category=${encodeURIComponent(c.id)}#shop`}
                  onClick={(e) => {
                    e.preventDefault()
                    openCategory(c.id)
                  }}
                  className="group grid grid-cols-[minmax(0,1fr)_42%] h-[120px] sm:h-[140px] rounded-xl overflow-hidden bg-[#F4EFE6] hover:bg-[#EDE5D6] transition-[background-color,transform,box-shadow] duration-200 motion-safe:hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-12px_rgba(4,32,31,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B3D3A] focus-visible:ring-offset-2"
                >
                  <span className="p-4 sm:p-5 flex flex-col justify-center">
                    <span className="font-serif-display text-xl sm:text-2xl font-medium leading-tight text-[#0F1F1D] line-clamp-2">{c.name}</span>
                    <span className="mt-1.5 inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[#3F4F4C] group-hover:text-[#0B3D3A]">
                      Shop here
                      <ArrowRight
                        className="w-3.5 h-3.5 transition-transform duration-150 motion-safe:group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </span>
                  </span>
                  <span className="relative bg-[#E8DEC8]">
                    {c.image && (
                      <img
                        src={c.image}
                        alt=""
                        width={300}
                        height={260}
                        loading="lazy"
                        decoding="async"
                        className="absolute inset-0 w-full h-full object-cover transition-transform duration-200 motion-safe:group-hover:scale-[1.06] duration-500"
                      />
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* SHOP CATALOG */}
      <section id="shop" aria-labelledby="shop-heading" className="py-14 sm:py-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          {/* Breadcrumb: where the visitor is, and one tap back up */}
          {/* Only once the visitor has gone into a category or collection; at the top it would just say "Shop". */}
          {(activeCategory || activeCollection) && (
          <nav aria-label="Breadcrumb" className="mb-3">
            <ol className="flex flex-wrap items-center gap-x-1.5 text-sm text-[#3F4F4C]">
              {[
                { label: 'Shop', onClick: clearFilters, current: !activeCategory && !activeCollection },
                ...(activeCategory
                  ? [
                      {
                        label: activeCategory.name,
                        onClick: () => setSelectedCollection('all'),
                        current: !activeCollection,
                      },
                    ]
                  : []),
                ...(activeCollection ? [{ label: activeCollection.name, onClick: () => {}, current: true }] : []),
              ].map((crumb, i) => (
                <li key={`${crumb.label}-${i}`} className="inline-flex items-center gap-1.5">
                  {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#8C8270]" aria-hidden="true" />}
                  {crumb.current ? (
                    <span aria-current="page" className="font-semibold text-[#0F1F1D]">
                      {crumb.label}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={crumb.onClick}
                      className="min-h-[44px] inline-flex items-center underline-offset-4 hover:underline hover:text-[#0B3D3A]"
                    >
                      {crumb.label}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </nav>
          )}
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 mb-6">
            <div>
              <h2
                id="shop-heading"
                className="font-serif-display font-medium text-3xl sm:text-4xl tracking-[-0.01em] text-[#04201F]"
              >
                {activeCollection?.name ??
                  activeCategory?.name ??
                  (allInHeroCollection ? `The ${heroCollectionName}` : 'All pieces')}
              </h2>
              {activeCollection?.description && (
                <p className="mt-2 text-sm text-[#3F4F4C] leading-relaxed max-w-xl">{activeCollection.description}</p>
              )}
            </div>
            {!loadingProducts && products.length > 0 && (
              <p className="text-sm text-[#3F4F4C] tabular-nums">
                {products.length} {products.length === 1 ? 'piece' : 'pieces'} in the shop
              </p>
            )}
          </div>

          {/* Toolbar: search, sort, availability */}
          <div className="flex flex-col md:flex-row md:items-center gap-3 pb-4 border-b border-[#E2DACA]">
            <div className="relative flex-1 min-w-0">
              <Search
                aria-hidden="true"
                className="w-4 h-4 text-[#3F4F4C] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <label htmlFor="catalog-search" className="sr-only">
                Search the collection
              </label>
              <input
                id="catalog-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search bags, colours..."
                className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-white border border-[#E2DACA] hover:border-[#C9BEA6] text-base sm:text-sm text-[#0F1F1D] placeholder:text-[#56625F] transition-colors duration-150"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-0 top-0 min-w-[44px] min-h-[44px] grid place-items-center text-[#3F4F4C] hover:text-[#0F1F1D]"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="catalog-sort" className="sr-only">
                Sort by
              </label>
              <div className="relative flex-1 md:flex-none">
                <select
                  id="catalog-sort"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                  className="appearance-none w-full md:w-52 min-h-[44px] pl-4 pr-10 rounded-xl bg-white border border-[#E2DACA] hover:border-[#C9BEA6] text-sm font-medium text-[#0F1F1D] transition-colors duration-150"
                >
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      {SORT_LABELS[k]}
                    </option>
                  ))}
                </select>
                {/* One icon only: the select's own arrow is hidden (appearance-none) and drawn here. */}
                <ChevronDown
                  aria-hidden="true"
                  className="w-4 h-4 text-[#3F4F4C] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                />
              </div>
              <button
                type="button"
                aria-pressed={inStockOnly}
                onClick={() => setInStockOnly((v) => !v)}
                className={`flex-1 md:flex-none min-h-[44px] px-4 rounded-xl border text-sm font-medium whitespace-nowrap inline-flex items-center justify-center gap-2 transition-colors duration-150 ${
                  inStockOnly
                    ? 'bg-[#0F1F1D] border-[#0F1F1D] text-white'
                    : 'bg-white border-[#E2DACA] text-[#0F1F1D] hover:border-[#C9BEA6]'
                }`}
              >
                {inStockOnly && <Check className="w-4 h-4" aria-hidden="true" />}
                In stock only
              </button>
            </div>
          </div>

          {/* Categories: the main way in. One swipeable row of tabs. */}
          {categoryTabs.length > 1 && (
            <div className="-mx-4 px-4 sm:mx-0 sm:px-0 mt-4 overflow-x-auto no-scrollbar border-b border-[#E2DACA]">
              <div className="flex gap-6 w-max" role="group" aria-label="Shop by category">
                {[{ id: 'all', name: 'All', count: products.length }, ...categoryTabs].map((tab) => {
                  const active = tab.id === selectedCategory
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedCategory(tab.id)
                        setSelectedCollection('all')
                      }}
                      className={`min-h-[48px] -mb-px border-b-2 whitespace-nowrap text-[15px] transition-colors duration-150 ${
                        active
                          ? 'border-[#0B3D3A] text-[#0F1F1D] font-semibold'
                          : 'border-transparent text-[#3F4F4C] font-medium hover:text-[#0B3D3A]'
                      }`}
                    >
                      {tab.name}
                      <span className="ml-1.5 text-xs tabular-nums text-[#56625F]">{tab.count}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Collections inside the chosen category */}
          {collectionChips.length > 1 && (
            <div className="-mx-4 px-4 sm:mx-0 sm:px-0 pt-4 overflow-x-auto no-scrollbar">
              <div className="flex gap-2 w-max" role="group" aria-label="Filter by collection">
                {[{ id: 'all', name: 'All collections', count: 0 }, ...collectionChips].map((col) => {
                  const active = col.id === selectedCollection
                  return (
                    <button
                      key={col.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedCollection(col.id)}
                      className={`min-h-[44px] px-4 rounded-full whitespace-nowrap text-sm font-medium border transition-colors duration-150 ${
                        active
                          ? 'bg-[#0F1F1D] text-white border-[#0F1F1D]'
                          : 'bg-transparent text-[#3F4F4C] border-[#E2DACA] hover:border-[#0B3D3A] hover:text-[#0B3D3A]'
                      }`}
                    >
                      {col.name}
                      {col.id !== 'all' && (
                        <span className={`ml-1.5 tabular-nums ${active ? 'text-white/70' : 'text-[#56625F]'}`}>{col.count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Results line */}
          {!loadingProducts && !catalogueError && products.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-4 pb-6 min-h-[60px]">
              <p className="text-sm text-[#3F4F4C]" aria-live="polite">
                {filteredProducts.length === products.length
                  ? `Showing all ${products.length} ${products.length === 1 ? 'piece' : 'pieces'}`
                  : `${filteredProducts.length} of ${products.length} ${products.length === 1 ? 'piece' : 'pieces'}`}
                {searchQuery.trim() && (
                  <>
                    {' '}
                    for <span className="font-semibold text-[#0F1F1D]">&ldquo;{searchQuery.trim()}&rdquo;</span>
                  </>
                )}
              </p>
              {filtersActive && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="min-h-[44px] px-2 -mr-2 text-sm font-semibold text-[#0B3D3A] underline-offset-4 hover:underline"
                >
                  Clear filters
                </button>
              )}
            </div>
          )}

          {catalogueError && !loadingProducts ? (
            <div role="alert" className="mt-6 bg-white rounded-2xl border border-amber-300 py-14 px-6 text-center">
              <AlertCircle className="w-7 h-7 text-amber-800 mx-auto" aria-hidden="true" />
              <h3 className="mt-4 font-serif-display text-xl font-medium text-[#0F1F1D]">
                We couldn&apos;t load the collection
              </h3>
              <p className="mt-2 text-sm text-[#3F4F4C] leading-relaxed max-w-md mx-auto">
                This is usually a connection problem. Try again, or message us on WhatsApp to order directly.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-sm font-semibold transition-colors duration-150"
                >
                  Try again
                </button>
                <a
                  href={`https://wa.me/${settings.whatsappNumber}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-5 rounded-xl border border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#E3F0EE] text-sm font-semibold inline-flex items-center gap-2 transition-colors duration-150"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                  <span>Order on WhatsApp</span>
                </a>
              </div>
            </div>
          ) : loadingProducts ? (
            <div
              className="pt-6 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-10 sm:gap-x-6"
              aria-busy="true"
              aria-label="Loading the collection"
            >
              {Array.from({ length: 8 }, (_, n) => (
                <div key={n} className="animate-pulse">
                  <div className="aspect-[4/5] rounded-xl bg-[#E8DEC8]" />
                  <div className="mt-4 h-5 bg-[#E8DEC8] rounded-md w-3/4" />
                  <div className="mt-2 h-4 bg-[#F4EFE6] rounded-md w-1/3" />
                  <div className="mt-4 h-11 bg-[#F4EFE6] rounded-xl" />
                </div>
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="mt-6 bg-white rounded-2xl border border-[#E2DACA] py-14 px-6 text-center">
              <Palette className="w-7 h-7 text-[#0B3D3A] mx-auto" aria-hidden="true" />
              <h3 className="mt-4 font-serif-display text-xl font-medium text-[#0F1F1D]">New pieces are being beaded</h3>
              <p className="mt-2 text-sm text-[#3F4F4C] leading-relaxed max-w-md mx-auto">
                Every ready-to-ship bag has found a home. You can still order one made in your colours.
              </p>
              <a
                href="#custom"
                className="mt-6 inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-sm font-semibold transition-colors duration-150"
              >
                Design a custom bag
              </a>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E2DACA] py-14 px-6 text-center">
              <PackageX className="w-7 h-7 text-[#3F4F4C] mx-auto" aria-hidden="true" />
              <h3 className="mt-4 font-serif-display text-xl font-medium text-[#0F1F1D]">
                {activeCategory && !searchQuery.trim() && !activeCollection && !inStockOnly
                  ? `No ${activeCategory.name.toLowerCase()} in the shop yet`
                  : 'No pieces match'}
              </h3>
              <p className="mt-2 text-sm text-[#3F4F4C] leading-relaxed max-w-md mx-auto">
                {activeCategory && !searchQuery.trim() && !activeCollection && !inStockOnly
                  ? `New ${activeCategory.name.toLowerCase()} are on the way. We can also make one to order in your colours.`
                  : inStockOnly
                  ? 'Nothing in stock matches these filters. Try showing sold-out pieces too, or ask for one in your colours.'
                  : 'Try a different search, category or collection.'}
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-sm font-semibold transition-colors duration-150"
                >
                  See everything
                </button>
                <a
                  href="#custom"
                  className="min-h-[44px] px-5 rounded-xl border border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#E3F0EE] text-sm font-semibold inline-flex items-center transition-colors duration-150"
                >
                  Order a custom piece
                </a>
              </div>
            </div>
          ) : groups ? (
            <div className="space-y-14">
              {groups.map((g) => (
                <section key={g.id || 'more'} aria-labelledby={`group-${g.id || 'more'}`}>
                  <div className="flex items-end justify-between gap-4 mb-5">
                    <h3
                      id={`group-${g.id || 'more'}`}
                      className="font-serif-display text-2xl font-medium text-[#04201F]"
                    >
                      {g.name}
                    </h3>
                    {g.id && g.count > g.items.length && (
                      <button
                        type="button"
                        onClick={() => openCategory(g.id)}
                        className="min-h-[44px] shrink-0 inline-flex items-center gap-1 text-sm font-semibold text-[#0B3D3A] underline-offset-4 hover:underline"
                      >
                        View all {g.count}
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <ul className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-10 sm:gap-x-6">
                    {g.items.map((p) => renderProduct(p, `${g.id}-${p.id}`))}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <>
              <ul className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-10 sm:gap-x-6">
                {shownProducts.map((product) => renderProduct(product))}
              </ul>

              {filteredProducts.length > shownProducts.length && (
                <div className="mt-12 flex flex-col items-center gap-3">
                  <p className="text-sm text-[#3F4F4C] tabular-nums">
                    Showing {shownProducts.length} of {filteredProducts.length}
                  </p>
                  <div
                    aria-hidden="true"
                    className="w-48 h-0.5 rounded-full bg-[#E2DACA] overflow-hidden"
                  >
                    <div
                      className="h-full bg-[#0B3D3A]"
                      style={{ width: `${(shownProducts.length / filteredProducts.length) * 100}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                    className="mt-2 min-h-[48px] px-8 rounded-xl border border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#0B3D3A] hover:text-white text-sm font-semibold transition-colors duration-150"
                  >
                    Show {Math.min(PAGE_SIZE, filteredProducts.length - shownProducts.length)} more
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* MADE TO ORDER */}
      <section id="custom" className="py-16 sm:py-24 bg-[#062E2C] text-[#F4EFE6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-10 sm:mb-12" data-reveal="">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E6C975]">
              Made to order
            </p>
            <h2 className="mt-3 font-serif-display font-medium text-3xl sm:text-4xl tracking-[-0.01em] text-white">
              A bag in your colours
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#CFC6B2] leading-relaxed">
              Planning a wedding, aso-ebi or milestone celebration? Choose a silhouette and bead finish, and
              we&apos;ll confirm the shade and timeline with you directly.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <form onSubmit={handleBespokeSubmit} className="lg:col-span-7 space-y-9" noValidate>
              <fieldset>
                <legend className="mb-4 flex items-baseline gap-3">
                  <span className="font-serif-display italic text-lg text-[#E6C975]" aria-hidden="true">
                    01
                  </span>
                  <span className="text-sm font-semibold tracking-wide text-white">Choose a shape</span>
                </legend>
                <div className="grid grid-cols-2 gap-2.5">
                  {BESPOKE_SHAPES.map((s) => {
                    const checked = s.id === shapeId
                    return (
                      <button
                        key={s.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => setShapeId(s.id)}
                        className={`${optionBase} justify-between ${optionState(checked)}`}
                      >
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-white leading-snug">{s.name}</span>
                          <span className="block text-xs text-[#CFC6B2] tabular-nums mt-0.5">
                            From {formatNaira(s.price)}
                          </span>
                        </span>
                        {checked && <Check className="w-4 h-4 text-[#E6C975] shrink-0" aria-hidden="true" />}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    aria-pressed={shapeId === OTHER_ID}
                    onClick={() => setShapeId(OTHER_ID)}
                    className={`${optionBase} justify-between ${optionState(shapeId === OTHER_ID)}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-white leading-snug">Other shape</span>
                      <span className="block text-xs text-[#CFC6B2] mt-0.5">Describe your own</span>
                    </span>
                    {shapeId === OTHER_ID && <Check className="w-4 h-4 text-[#E6C975] shrink-0" aria-hidden="true" />}
                  </button>
                </div>
                {shapeId === OTHER_ID && (
                  <div className="mt-3">
                    <label htmlFor="bespoke-custom-shape" className="block text-xs font-medium text-[#CFC6B2] mb-1.5">
                      Describe the shape you want *
                    </label>
                    <input
                      id="bespoke-custom-shape"
                      type="text"
                      maxLength={120}
                      autoFocus
                      value={customShape}
                      onChange={(e) => {
                        setCustomShape(e.target.value)
                        if (fieldErrors.shape)
                          setFieldErrors((f) => ({ ...f, shape: validateCustom(e.target.value, 'shape') }))
                      }}
                      aria-invalid={Boolean(fieldErrors.shape)}
                      aria-describedby={fieldErrors.shape ? 'bespoke-custom-shape-error' : undefined}
                      placeholder="e.g. Round clutch with a short handle"
                      className={`w-full min-h-[44px] px-3.5 rounded-xl bg-[#04201F] border text-base sm:text-sm text-white placeholder:text-[#93AFAA] ${
                        fieldErrors.shape ? 'border-[#FCA5A5]' : 'border-[#5F918A]'
                      }`}
                    />
                    {fieldErrors.shape && (
                      <p id="bespoke-custom-shape-error" className="mt-1.5 flex items-center gap-1.5 text-xs text-[#FCA5A5]">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {fieldErrors.shape}
                      </p>
                    )}
                  </div>
                )}
              </fieldset>

              <fieldset>
                <legend className="mb-4 flex items-baseline gap-3">
                  <span className="font-serif-display italic text-lg text-[#E6C975]" aria-hidden="true">
                    02
                  </span>
                  <span className="text-sm font-semibold tracking-wide text-white">Choose a bead finish</span>
                </legend>
                <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2.5">
                  {BESPOKE_BEADS.map((b) => {
                    const checked = b.id === beadId
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() => setBeadId(b.id)}
                        className={`${optionBase} ${optionState(checked)}`}
                      >
                        <span
                          aria-hidden="true"
                          className="w-6 h-6 rounded-full border border-white/40 shrink-0"
                          style={{ background: b.swatch }}
                        />
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-white leading-snug">{b.name}</span>
                          <span className="block text-xs text-[#CFC6B2] tabular-nums mt-0.5">
                            {b.extra > 0 ? `+${formatNaira(b.extra)}` : 'No extra cost'}
                          </span>
                        </span>
                        {checked && <Check className="w-4 h-4 text-[#E6C975] shrink-0" aria-hidden="true" />}
                      </button>
                    )
                  })}
                  <button
                    type="button"
                    aria-pressed={beadId === OTHER_ID}
                    onClick={() => setBeadId(OTHER_ID)}
                    className={`${optionBase} justify-between ${optionState(beadId === OTHER_ID)}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-white leading-snug">Other bead finish</span>
                      <span className="block text-xs text-[#CFC6B2] mt-0.5">Describe your own</span>
                    </span>
                    {beadId === OTHER_ID && <Check className="w-4 h-4 text-[#E6C975] shrink-0" aria-hidden="true" />}
                  </button>
                </div>
                {beadId === OTHER_ID && (
                  <div className="mt-3">
                    <label htmlFor="bespoke-custom-bead" className="block text-xs font-medium text-[#CFC6B2] mb-1.5">
                      Describe the bead finish you want *
                    </label>
                    <input
                      id="bespoke-custom-bead"
                      type="text"
                      maxLength={120}
                      autoFocus
                      value={customBead}
                      onChange={(e) => {
                        setCustomBead(e.target.value)
                        if (fieldErrors.bead)
                          setFieldErrors((f) => ({ ...f, bead: validateCustom(e.target.value, 'bead finish') }))
                      }}
                      aria-invalid={Boolean(fieldErrors.bead)}
                      aria-describedby={fieldErrors.bead ? 'bespoke-custom-bead-error' : undefined}
                      placeholder="e.g. Silver and baby-blue crystal"
                      className={`w-full min-h-[44px] px-3.5 rounded-xl bg-[#04201F] border text-base sm:text-sm text-white placeholder:text-[#93AFAA] ${
                        fieldErrors.bead ? 'border-[#FCA5A5]' : 'border-[#5F918A]'
                      }`}
                    />
                    {fieldErrors.bead && (
                      <p id="bespoke-custom-bead-error" className="mt-1.5 flex items-center gap-1.5 text-xs text-[#FCA5A5]">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {fieldErrors.bead}
                      </p>
                    )}
                  </div>
                )}
              </fieldset>

              <fieldset className="space-y-4">
                <legend className="mb-4 flex items-baseline gap-3">
                  <span className="font-serif-display italic text-lg text-[#E6C975]" aria-hidden="true">
                    03
                  </span>
                  <span className="text-sm font-semibold tracking-wide text-white">Your details</span>
                </legend>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="bespoke-name" className="block text-xs font-medium text-[#CFC6B2] mb-1.5">
                      Full name *
                    </label>
                    <input
                      id="bespoke-name"
                      type="text"
                      autoComplete="name"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value)
                        if (fieldErrors.name) setFieldErrors((f) => ({ ...f, name: validateName(e.target.value) }))
                      }}
                      onBlur={() => customerName && setFieldErrors((f) => ({ ...f, name: validateName(customerName) }))}
                      aria-invalid={Boolean(fieldErrors.name)}
                      aria-describedby={fieldErrors.name ? 'bespoke-name-error' : undefined}
                      placeholder="e.g. Tolu Adeyemi"
                      className={`w-full min-h-[44px] px-3.5 rounded-xl bg-[#04201F] border text-base sm:text-sm text-white placeholder:text-[#93AFAA] ${
                        fieldErrors.name ? 'border-[#FCA5A5]' : 'border-[#5F918A]'
                      }`}
                    />
                    {fieldErrors.name && (
                      <p id="bespoke-name-error" className="mt-1.5 flex items-center gap-1.5 text-xs text-[#FCA5A5]">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {fieldErrors.name}
                      </p>
                    )}
                  </div>
                  <PhoneField
                    id="bespoke-phone"
                    label="Phone or WhatsApp number *"
                    tone="dark"
                    country={bespokeCountry}
                    value={customerPhone}
                    onCountryChange={(iso) => {
                      setBespokeCountry(iso)
                      if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: validatePhone(customerPhone, iso) }))
                    }}
                    onChange={(v) => {
                      setCustomerPhone(v)
                      if (fieldErrors.phone) setFieldErrors((f) => ({ ...f, phone: validatePhone(v, bespokeCountry) }))
                    }}
                    onBlur={() =>
                      customerPhone && setFieldErrors((f) => ({ ...f, phone: validatePhone(customerPhone, bespokeCountry) }))
                    }
                    error={fieldErrors.phone}
                  />
                </div>

                <div>
                  <label htmlFor="bespoke-notes" className="block text-xs font-medium text-[#CFC6B2] mb-1.5">
                    Event date and colour notes (optional)
                  </label>
                  <textarea
                    id="bespoke-notes"
                    rows={3}
                    maxLength={400}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Wedding on 14 December, prefer a silver chain strap"
                    className="w-full p-3.5 rounded-xl bg-[#04201F] border border-[#5F918A] text-base sm:text-sm text-white placeholder:text-[#93AFAA] leading-relaxed"
                  />
                </div>
              </fieldset>

              {/* Mobile and tablet: the estimate sits right above the action it informs */}
              <div className="lg:hidden flex items-baseline justify-between gap-4 pt-5 border-t border-[#1F5550]">
                <span className="text-sm text-[#CFC6B2]">
                  {selectedShape.name}, {selectedBead.name}
                </span>
                <span className="font-serif-display text-2xl text-[#E6C975] tabular-nums shrink-0">
                  {estimateLabel}
                </span>
              </div>

              {bespokeError && (
                <p
                  role="alert"
                  className="flex items-start gap-2 text-sm text-red-200 bg-red-950/60 border border-red-400/40 px-4 py-3 rounded-xl"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  {bespokeError}
                </p>
              )}

              {bespokeSubmitted ? (
                <div role="status" className="bg-[#0B3D3A] border border-[#E6C975]/60 p-5 rounded-xl text-sm text-[#FAF8F4]">
                  <p className="font-semibold text-[#E6C975]">Request received</p>
                  <p className="mt-1 leading-relaxed">
                    We have your {selectedShape.name} in {selectedBead.name} and will contact you on{' '}
                    {customerPhone}.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setBespokeSubmitted(false)
                      setNotes('')
                    }}
                    className="mt-4 min-h-[44px] px-4 rounded-xl border border-[#E6C975]/60 text-[#FAF8F4] hover:bg-[#062E2C] text-sm font-semibold transition-colors duration-150"
                  >
                    Design another bag
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6">
                  <button
                    type="submit"
                    disabled={bespokeSubmitting}
                    className="w-full sm:w-auto min-h-[48px] px-7 rounded-xl bg-[#E6C975] hover:bg-[#F1DA9A] active:bg-[#D9B95C] text-[#04201F] text-sm font-semibold tracking-wide inline-flex items-center justify-center gap-2 transition-colors duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {bespokeSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Sending request...</span>
                      </>
                    ) : (
                      <span>Send custom request</span>
                    )}
                  </button>
                  <a
                    href={whatsappSpecUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lg:hidden min-h-[44px] inline-flex items-center justify-center gap-2 text-sm font-semibold text-[#FAF8F4] underline-offset-4 hover:underline"
                  >
                    <MessageCircle className="w-4 h-4 text-[#B8F0CF]" aria-hidden="true" />
                    <span>Or chat on WhatsApp</span>
                  </a>
                </div>
              )}
            </form>

            {/* Desktop summary */}
            <aside className="hidden lg:block lg:col-span-5 bg-[#04201F] border border-[#1F5550] rounded-2xl p-7 lg:sticky lg:top-24">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#CFC6B2]">Your piece</p>

              <dl className="mt-5 space-y-4">
                <div>
                  <dt className="text-xs text-[#CFC6B2]">Silhouette</dt>
                  <dd className="mt-0.5 font-serif-display text-xl text-white">{selectedShape.name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[#CFC6B2]">Bead finish</dt>
                  <dd className="mt-0.5 font-serif-display text-xl text-white">{selectedBead.name}</dd>
                </div>
              </dl>

              <div className="mt-6 pt-6 border-t border-[#1F5550]">
                <span className="text-xs text-[#CFC6B2] block">Estimated price</span>
                <span
                  className={`mt-1 block font-serif-display text-[#E6C975] tabular-nums ${isCustomShape ? 'text-2xl' : 'text-4xl'}`}
                >
                  {estimateLabel}
                </span>
                <p className="mt-2 text-xs text-[#CFC6B2] leading-relaxed">
                  We confirm the final shade and timeline once we review your request.
                </p>
              </div>

              <a
                href={whatsappSpecUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 w-full min-h-[44px] px-4 rounded-xl border border-[#1F5550] hover:border-[#E6C975] text-sm font-semibold text-[#FAF8F4] flex items-center justify-center gap-2 transition-colors duration-150"
              >
                <MessageCircle className="w-4 h-4 text-[#B8F0CF]" aria-hidden="true" />
                <span>Chat on WhatsApp</span>
              </a>
            </aside>
          </div>
        </div>
      </section>

      <ProductOptionsDialog
        product={optionsFor}
        eyebrow={
          optionsFor
            ? [categoryOf(optionsFor, catalog)?.name, collectionName(optionsFor, catalog)].filter(Boolean).join(' · ')
            : undefined
        }
        sizeLabel={optionsFor ? sizeLabelFor(optionsFor, catalog) : undefined}
        onClose={() => setOptionsFor(null)}
        onAdd={(product, variant) => {
          addItem(product, 1, variant)
          setOptionsFor(null)
          setDrawerOpen(true)
        }}
      />

      {/* STORY & CONTACT */}
      <section className="py-16 sm:py-24 bg-[#F4EFE6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <figure className="lg:col-span-7" data-reveal="">
            <blockquote className="font-serif-display italic text-2xl sm:text-[32px] leading-snug text-[#04201F]">
              “A bead haven where creativity meets simplicity. We source beads that are skin-friendly and
              fabric-friendly, so every piece helps you stand out.”
            </blockquote>
            <figcaption className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-[#3F4F4C]">
              Crafty Cottage · Handmade in Nigeria
            </figcaption>
          </figure>

          <ul className="lg:col-span-5 divide-y divide-[#E2DACA] border-y border-[#E2DACA]">
            <li>
              <a
                href={`tel:+${settings.whatsappNumber}`}
                className="group min-h-[64px] py-3 flex items-center gap-4"
              >
                <Phone className="w-5 h-5 text-[#0B3D3A] shrink-0" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block text-xs text-[#3F4F4C]">Call or WhatsApp</span>
                  <span className="block text-sm font-semibold text-[#0F1F1D] tabular-nums group-hover:underline underline-offset-4">
                    {formatNigerianPhone(settings.whatsappNumber)}
                  </span>
                </span>
              </a>
            </li>
            <li>
              <a
                href={instagramUrl(settings.instagramHandle)}
                target="_blank"
                rel="noopener noreferrer"
                className="group min-h-[64px] py-3 flex items-center gap-4"
              >
                <Camera className="w-5 h-5 text-[#0B3D3A] shrink-0" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block text-xs text-[#3F4F4C]">Instagram</span>
                  <span className="block text-sm font-semibold text-[#0F1F1D] group-hover:underline underline-offset-4">
                    {settings.instagramHandle}
                  </span>
                </span>
              </a>
            </li>
            <li>
              <Link href="/track" className="group min-h-[64px] py-3 flex items-center gap-4">
                <ArrowRight className="w-5 h-5 text-[#0B3D3A] shrink-0" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block text-xs text-[#3F4F4C]">Already ordered?</span>
                  <span className="block text-sm font-semibold text-[#0F1F1D] group-hover:underline underline-offset-4">
                    Track your order
                  </span>
                </span>
              </Link>
            </li>
          </ul>
        </div>
      </section>
    </main>
  )
}
