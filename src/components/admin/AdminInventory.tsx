'use client'

import React, { useEffect, useState } from 'react'
import {
  Plus,
  Pencil,
  Trash2,
  Upload,
  X,
  Loader2,
  Package,
  Minus,
  ChevronLeft,
  ChevronRight,
  Star,
  Link2,
} from 'lucide-react'
import {
  ReceiptFileError,
  adjustProductStockBy,
  deleteProduct,
  saveProduct,
  saveProductCost,
  seedInitialProducts,
  uploadMediaFile,
  usesCloudStorage,
  MAX_PRODUCT_IMAGES,
} from '@/lib/storeService'
import { formatNaira } from '@/lib/defaults'
import { useCart } from '@/context/CartContext'
import { hasVariants, newVariantId, sumStock, variantLabel, variantPrice } from '@/lib/variants'
import { applyDiscount, discountLabel } from '@/lib/discounts'
import { categoryOf, collectionName, collectionOf, sizeLabelFor } from '@/lib/catalog'
import { VariantStockPanel } from './VariantStockPanel'
import { SizeRangeGenerator, type GeneratedOption } from './SizeRangeGenerator'
import type { Catalog, Product, ProductVariant } from '@/types/store'
import type { CostBook } from '@/lib/costs'
import { useDialogFocus } from '@/lib/useDialogFocus'

interface Props {
  products: Product[]
  catalog: Catalog
  /** Private cost prices, by product id. */
  costs: CostBook
  /** Costs couldn't be loaded: cost fields are locked so saving can't wipe them. */
  costsError: boolean
  onRefresh: () => Promise<void>
}

/** Rules allow up to 200 options per product (e.g. 10 colours × 20 sizes). */
const MAX_OPTIONS = 200

interface VariantDraft {
  id: string
  color: string
  size: string
  /** Blank means "same as the product price". */
  price: string
  /** What one piece of this option costs you. Blank means "same as the product's cost". */
  cost: string
  stock: string
  imageUrl: string
}

function emptyVariant(stock = '1'): VariantDraft {
  return { id: newVariantId(), color: '', size: '', price: '', cost: '', stock, imageUrl: '' }
}

/** '' → null, otherwise a whole-naira amount; NaN when it isn't a valid amount. */
function parseCost(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : NaN
}

/** "₦12,000 profit (27%)" for a selling price and cost. */
function marginText(price: number, cost: number): string {
  const profit = price - cost
  const pct = price > 0 ? Math.round((profit / price) * 100) : 0
  return `${formatNaira(Math.abs(profit))} ${profit < 0 ? 'loss' : 'profit'} per piece (${pct}%)`
}

/** Firestore documents cap at 1 MB; inline (non-Storage) photos count towards it. */
const MAX_INLINE_PRODUCT_BYTES = 900 * 1024

interface ProductFormState {
  hasOptions: boolean
  variants: VariantDraft[]
  id?: string
  createdAt?: string
  name: string
  categoryId: string
  collectionId: string
  price: string
  /** Private: what one piece costs you to make or buy. */
  cost: string
  stock: string
  tag: string
  description: string
  /** Every photo of the piece in display order; the first is the cover. */
  photos: string[]
  active: boolean
  featured: boolean
  /** Sale on this piece: none, a percentage off, or a Naira amount off. */
  saleType: 'none' | 'percent' | 'amount'
  saleValue: string
}

const EMPTY_FORM: ProductFormState = {
  name: '',
  categoryId: '',
  collectionId: '',
  price: '',
  cost: '',
  stock: '5',
  tag: '',
  description: '',
  // No default photo: a new piece must never go live wearing another bag's picture.
  photos: [],
  active: true,
  featured: false,
  hasOptions: false,
  variants: [],
  saleType: 'none',
  saleValue: '',
}

/** Returns an admin-readable problem with the options, or '' when they can be saved. */
function validateVariants(drafts: VariantDraft[]): string {
  if (drafts.length === 0) return 'Add at least one option, or switch options off.'
  if (drafts.length > MAX_OPTIONS) return `A product can have up to ${MAX_OPTIONS} options. Remove ${drafts.length - MAX_OPTIONS}.`
  const withColor = drafts.filter((d) => d.color.trim()).length
  const withSize = drafts.filter((d) => d.size.trim()).length
  if (drafts.some((d) => !d.color.trim() && !d.size.trim())) {
    return 'Each option needs a colour, a size, or both.'
  }
  // Mixed rows can't be chosen on the storefront: "Gold" next to a blank colour has no button.
  if (withColor > 0 && withColor < drafts.length) return 'Give every option a colour, or leave colour blank on all of them.'
  if (withSize > 0 && withSize < drafts.length) return 'Give every option a size, or leave size blank on all of them.'
  const seen = new Set<string>()
  for (const d of drafts) {
    const key = `${d.color.trim().toLowerCase()}|${d.size.trim().toLowerCase()}`
    if (seen.has(key)) return `"${variantLabel(d)}" is listed twice. Each colour and size combination should appear once.`
    seen.add(key)
    const stock = Number(d.stock)
    if (!Number.isInteger(stock) || stock < 0) return `Stock for "${variantLabel(d)}" must be 0 or a whole number.`
    if (d.price.trim() && !(Number(d.price) > 0)) return `Price for "${variantLabel(d)}" must be above ₦0, or left blank.`
    if (Number.isNaN(parseCost(d.cost))) return `Cost for "${variantLabel(d)}" must be ₦0 or more, or left blank.`
  }
  return ''
}

function toVariants(drafts: VariantDraft[]): ProductVariant[] {
  return drafts.map((d) => {
    const v: ProductVariant = { id: d.id, color: d.color.trim(), size: d.size.trim(), stock: Number(d.stock) }
    if (d.price.trim()) v.price = Number(d.price)
    if (d.imageUrl.trim()) v.imageUrl = d.imageUrl.trim()
    return v
  })
}

export function AdminInventory({ products, catalog, costs, costsError, onRefresh }: Props) {
  const { showToast } = useCart()
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM)
  const [uploadingImg, setUploadingImg] = useState(false)
  const [photoLink, setPhotoLink] = useState('')
  const [uploadingVariantId, setUploadingVariantId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [formError, setFormError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const modalRef = useDialogFocus<HTMLDivElement>(modalOpen)

  // Two-step delete: the armed state expires so a stray tap later can't delete.
  useEffect(() => {
    if (!confirmDeleteId) return
    const timer = setTimeout(() => setConfirmDeleteId(null), 4000)
    return () => clearTimeout(timer)
  }, [confirmDeleteId])

  useEffect(() => {
    if (!modalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !uploadingImg && !uploadingVariantId) setModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen, saving, uploadingImg, uploadingVariantId])

  function openNew() {
    setForm({
      ...EMPTY_FORM,
      categoryId: catalog.categories[0]?.id ?? '',
      collectionId: catalog.collections[0]?.id ?? '',
    })
    setFormError('')
    setPhotoLink('')
    setModalOpen(true)
  }

  function openEdit(p: Product) {
    setForm({
      id: p.id,
      createdAt: p.createdAt,
      name: p.name,
      categoryId: categoryOf(p, catalog)?.id ?? '',
      collectionId: collectionOf(p, catalog)?.id ?? '',
      price: String(p.price),
      saleType: p.discount?.type ?? 'none',
      saleValue: p.discount ? String(p.discount.value) : '',
      cost: costs.get(p.id)?.cost !== undefined ? String(costs.get(p.id)!.cost) : '',
      stock: String(p.stock),
      tag: p.tag,
      description: p.description,
      photos: [p.imageUrl, ...(p.images ?? [])].filter(Boolean),
      active: p.active,
      featured: p.featured,
      hasOptions: hasVariants(p),
      variants: (p.variants ?? []).map((v) => ({
        id: v.id,
        color: v.color,
        size: v.size,
        price: v.price ? String(v.price) : '',
        cost: costs.get(p.id)?.variants?.[v.id] !== undefined ? String(costs.get(p.id)!.variants![v.id]) : '',
        stock: String(v.stock),
        imageUrl: v.imageUrl ?? '',
      })),
    })
    setFormError('')
    setPhotoLink('')
    setModalOpen(true)
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target
    const files = Array.from(input.files ?? [])
    input.value = '' // let the same file be picked again after a removal
    if (files.length === 0) return
    const room = MAX_PRODUCT_IMAGES - form.photos.length
    if (room <= 0) {
      setFormError(`A piece can have up to ${MAX_PRODUCT_IMAGES} photos. Remove one to add another.`)
      return
    }
    const tooBig = files.filter((f) => f.size > 5 * 1024 * 1024)
    const usable = files.filter((f) => f.size <= 5 * 1024 * 1024).slice(0, room)
    setUploadingImg(true)
    setFormError('')
    const uploaded: string[] = []
    let failed = 0
    let unreadable = 0
    for (const file of usable) {
      try {
        uploaded.push(await uploadMediaFile(file, 'products'))
      } catch (err) {
        if (err instanceof ReceiptFileError) unreadable++
        else failed++
      }
    }
    if (uploaded.length > 0) {
      setForm((prev) => ({ ...prev, photos: [...prev.photos, ...uploaded].slice(0, MAX_PRODUCT_IMAGES) }))
      showToast(uploaded.length === 1 ? 'Photo added.' : `${uploaded.length} photos added.`)
    }
    const problems: string[] = []
    if (tooBig.length) problems.push(`${tooBig.length} photo${tooBig.length === 1 ? ' is' : 's are'} over 5 MB`)
    if (unreadable) problems.push(`${unreadable} couldn’t be read (iPhone HEIC photos often can’t; use JPG or PNG)`)
    if (failed) problems.push(`${failed} didn’t upload (check your connection)`)
    if (files.length - tooBig.length > room) problems.push(`only ${room} more fit (${MAX_PRODUCT_IMAGES} max)`)
    if (problems.length) setFormError(`Some photos weren’t added: ${problems.join('; ')}.`)
    setUploadingImg(false)
  }

  function addPhotoByLink() {
    const url = photoLink.trim()
    if (!url) return
    if (!/^(https?:\/\/|\/)/.test(url)) {
      setFormError('Photo links must start with https:// (or / for images in this site).')
      return
    }
    if (form.photos.length >= MAX_PRODUCT_IMAGES) {
      setFormError(`A piece can have up to ${MAX_PRODUCT_IMAGES} photos. Remove one to add another.`)
      return
    }
    if (form.photos.includes(url)) {
      setFormError('That photo is already on this piece.')
      return
    }
    setForm((f) => ({ ...f, photos: [...f.photos, url] }))
    setPhotoLink('')
    setFormError('')
  }

  function movePhoto(from: number, to: number) {
    setForm((f) => {
      if (to < 0 || to >= f.photos.length) return f
      const next = [...f.photos]
      const [item] = next.splice(from, 1)
      next.splice(to, 0, item)
      return { ...f, photos: next }
    })
  }

  function removePhoto(index: number) {
    setForm((f) => ({ ...f, photos: f.photos.filter((_, i) => i !== index) }))
  }

  function updateVariant(id: string, patch: Partial<VariantDraft>) {
    setForm((f) => ({ ...f, variants: f.variants.map((v) => (v.id === id ? { ...v, ...patch } : v)) }))
  }

  /** Appends generated sizes, skipping any colour + size already listed. */
  function addGeneratedOptions(generated: GeneratedOption[]) {
    const key = (c: string, s: string) => `${c.trim().toLowerCase()}|${s.trim().toLowerCase()}`
    // A single empty starter row is replaced rather than kept as a blank option.
    const existing = form.variants.filter((v) => v.color.trim() || v.size.trim())
    const seen = new Set(existing.map((v) => key(v.color, v.size)))
    const fresh = generated.filter((g) => !seen.has(key(g.color, g.size)))
    const base = Number(form.price)
    setForm((f) => ({
      ...f,
      variants: [
        ...existing,
        ...fresh.map((g) => ({
          ...emptyVariant(String(g.stock)),
          color: g.color,
          size: g.size,
          // Blank price means "use the base price", so only store real differences.
          price: g.price === base ? '' : String(g.price),
        })),
      ],
    }))
    const skipped = generated.length - fresh.length
    showToast(`Added ${fresh.length} ${fresh.length === 1 ? 'option' : 'options'}${skipped ? `, skipped ${skipped} already listed` : ''}.`)
  }

  function setHasOptions(on: boolean) {
    setForm((f) => ({
      ...f,
      hasOptions: on,
      // Start with one row carrying the current stock so nothing is lost when switching on.
      variants: on && f.variants.length === 0 ? [emptyVariant(f.stock || '0')] : f.variants,
    }))
  }

  async function handleVariantImage(id: string, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Option photos must be under 5 MB.')
      return
    }
    setUploadingVariantId(id)
    setFormError('')
    try {
      const url = await uploadMediaFile(file, 'products')
      updateVariant(id, { imageUrl: url })
    } catch (err) {
      setFormError(
        err instanceof ReceiptFileError
          ? 'We couldn’t read this photo (iPhone HEIC photos often can’t be opened). Please use a JPG or PNG.'
          : 'Could not upload the photo. Check your connection and try again.'
      )
    } finally {
      setUploadingVariantId(null)
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    setFormError('')
    const numPrice = Number(form.price)
    const numStock = Number(form.stock)

    if (form.name.trim().length < 2) {
      setFormError('Product name is required.')
      return
    }
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setFormError('Please enter a valid price in Naira.')
      return
    }
    const numCost = parseCost(form.cost)
    if (Number.isNaN(numCost)) {
      setFormError('Cost price must be ₦0 or more, or left blank.')
      return
    }
    if (!form.hasOptions && (!Number.isInteger(numStock) || numStock < 0)) {
      setFormError('Stock count must be 0 or a positive whole number.')
      return
    }
    if (form.hasOptions) {
      const problem = validateVariants(form.variants)
      if (problem) {
        setFormError(problem)
        return
      }
    }
    if (form.photos.length === 0) {
      setFormError('Add at least one photo of this piece (upload, or paste a link) before saving.')
      return
    }
    if (!form.categoryId) {
      setFormError('Choose a category so customers can find this piece.')
      return
    }
    const saleValue = Number(form.saleValue)
    if (form.saleType !== 'none') {
      if (!(saleValue > 0)) {
        setFormError(form.saleType === 'percent' ? 'Enter the sale percentage, above 0.' : 'Enter the Naira amount off, above ₦0.')
        return
      }
      if (form.saleType === 'percent' && saleValue >= 100) {
        setFormError('A sale percentage must be below 100.')
        return
      }
      if (form.saleType === 'amount' && saleValue >= numPrice) {
        setFormError(`The amount off must be less than the price (${formatNaira(numPrice)}).`)
        return
      }
    }

    const variants = form.hasOptions ? toVariants(form.variants) : []
    const input = {
      id: form.id,
      createdAt: form.createdAt,
      name: form.name,
      // The name is kept alongside the id for older screens and exports.
      collection: catalog.collections.find((c) => c.id === form.collectionId)?.name ?? '',
      categoryId: form.categoryId,
      collectionId: form.collectionId,
      price: numPrice,
      stock: form.hasOptions ? sumStock(variants) : numStock,
      tag: form.tag,
      description: form.description,
      imageUrl: form.photos[0],
      images: form.photos.slice(1),
      active: form.active,
      featured: form.featured,
      variants,
      ...(form.saleType !== 'none' ? { discount: { type: form.saleType, value: saleValue } } : {}),
    }
    if (!usesCloudStorage && new Blob([JSON.stringify(input)]).size > MAX_INLINE_PRODUCT_BYTES) {
      setFormError(
        'This product has too many photos to store in one record. Remove some option photos (options without a photo use the main one), or turn on Firebase Storage.'
      )
      return
    }

    setSaving(true)
    let saved: Product
    try {
      saved = await saveProduct(input)
    } catch {
      setFormError('Could not save product. Make sure your admin account has write permissions.')
      setSaving(false)
      return
    }
    // Costs live in a private record, saved after the product so a new product has its id.
    let costSaved = true
    if (!costsError) {
      const variantCosts: Record<string, number> = {}
      if (form.hasOptions) {
        for (const d of form.variants) {
          const c = parseCost(d.cost)
          if (c !== null) variantCosts[d.id] = c
        }
      }
      try {
        await saveProductCost(saved.id, numCost, variantCosts)
      } catch {
        costSaved = false
      }
    }
    try {
      await onRefresh()
    } finally {
      setSaving(false)
    }
    setModalOpen(false)
    if (costSaved) showToast(form.id ? 'Product updated.' : 'New product added to store!')
    else showToast('Product saved, but its cost price didn’t save. Open it and save again.', 'error')
  }

  async function handleStockDelta(product: Product, delta: number, variant?: ProductVariant) {
    const name = variant ? `${product.name} (${variantLabel(variant)})` : product.name
    setBusyId(variant ? `${product.id}::${variant.id}` : product.id)
    try {
      const next = await adjustProductStockBy(product.id, delta, variant?.id)
      await onRefresh()
      showToast(`Stock for ${name} updated to ${next}.`)
    } catch {
      showToast(`Could not update stock for ${name}. Check your connection and try again.`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(product: Product) {
    if (confirmDeleteId !== product.id) {
      setConfirmDeleteId(product.id)
      return
    }
    setConfirmDeleteId(null)
    setBusyId(product.id)
    try {
      await deleteProduct(product.id)
      await onRefresh()
      showToast(`${product.name} removed from inventory.`)
    } catch {
      showToast(`Could not delete ${product.name}. Check your connection and try again.`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function handleSeed() {
    setSeeding(true)
    try {
      await seedInitialProducts()
      await onRefresh()
      showToast('Prima Collection starter products loaded!')
    } catch {
      showToast('Could not load the starter products. Check your connection and try again.', 'error')
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif-display text-2xl font-bold text-[#0F1F1D]">
            Inventory
          </h2>
          <p className="text-xs text-[#3F4F4C]">
            Add new beaded bags, adjust live stock counts, or hide seasonal pieces.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openNew}
            className="min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold flex items-center gap-2 shadow-xs"
          >
            <Plus className="w-4 h-4 text-[#E6C975]" />
            <span>Add product</span>
          </button>
        </div>
      </div>

      {/* Empty State */}
      {products.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E2DACA] p-10 text-center space-y-4">
          <Package className="w-8 h-8 text-[#3F4F4C] mx-auto opacity-60" />
          <div className="space-y-1">
            <p className="font-serif-display text-lg font-bold text-[#0F1F1D]">
              Your shop has no products yet
            </p>
            <p className="text-sm text-[#3F4F4C]">
              Seed the authentic 4 Prima bags with one click or create your first piece manually.
            </p>
          </div>
          <div className="flex justify-center gap-3">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold flex items-center gap-2 disabled:opacity-60"
            >
              {seeding && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{seeding ? 'Loading products...' : 'Load Prima Collection'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {products.map((product) => (
            <div
              key={product.id}
              className="bg-white rounded-2xl border border-[#E2DACA] p-4 flex gap-4 items-start"
            >
              <img
                src={product.imageUrl}
                alt={product.name}
                className="w-20 h-20 rounded-xl object-cover bg-[#E8DEC8] shrink-0"
              />
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-serif-display text-base font-bold text-[#0F1F1D] truncate">
                      {product.name}
                    </h3>
                    <p className="text-xs text-[#3F4F4C]">
                      {categoryOf(product, catalog)?.name ?? (
                        <span className="font-semibold text-amber-800">No category</span>
                      )}{' '}
                      · {collectionName(product, catalog) || 'No collection'} ·{' '}
                      <strong className="text-[#0B3D3A]">{formatNaira(product.price)}</strong>
                      {product.discount && (
                        <span className="ml-1.5 text-xs font-bold text-[#B42318]">
                          On sale: {discountLabel(product.discount, formatNaira)}
                        </span>
                      )}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold px-2 py-0.5 rounded-md shrink-0 ${
                      !product.active
                        ? 'bg-neutral-200 text-neutral-700'
                        : product.stock <= 0
                        ? 'bg-red-100 text-[#B42318]'
                        : 'bg-[#E3F0EE] text-[#0B3D3A]'
                    }`}
                  >
                    {!product.active
                      ? 'Hidden'
                      : product.stock <= 0
                      ? 'Sold out'
                      : `${product.stock} left`}
                  </span>
                </div>

                {hasVariants(product) && (
                  <VariantStockPanel product={product} busyId={busyId} onDelta={handleStockDelta} />
                )}

                {/* Stock Controls & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {hasVariants(product) ? (
                    <span />
                  ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === product.id || product.stock <= 0}
                      onClick={() => handleStockDelta(product, -1)}
                      aria-label={`Decrease stock for ${product.name}`}
                      className="min-w-[44px] min-h-[44px] rounded-lg border border-[#E2DACA] bg-[#FAF8F4] hover:bg-[#F4EFE6] disabled:opacity-40 flex items-center justify-center"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-xs font-bold w-8 text-center tabular-nums">
                      {product.stock}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === product.id}
                      onClick={() => handleStockDelta(product, 1)}
                      aria-label={`Increase stock for ${product.name}`}
                      className="min-w-[44px] min-h-[44px] rounded-lg border border-[#E2DACA] bg-[#FAF8F4] hover:bg-[#F4EFE6] flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(product)}
                      className="min-h-[44px] px-3 rounded-lg border border-[#E2DACA] hover:border-[#0B3D3A] text-xs font-semibold text-[#0F1F1D] flex items-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === product.id}
                      onClick={() => handleDelete(product)}
                      aria-label={
                        confirmDeleteId === product.id
                          ? `Confirm delete ${product.name}`
                          : `Delete ${product.name}`
                      }
                      className={`min-w-[44px] min-h-[44px] rounded-lg border flex items-center justify-center gap-1.5 text-xs font-bold transition-colors disabled:opacity-40 ${
                        confirmDeleteId === product.id
                          ? 'px-3 bg-[#B42318] border-[#B42318] text-white hover:bg-[#912018]'
                          : 'border-[#E2DACA] hover:bg-red-50 hover:border-red-300 text-[#B42318]'
                      }`}
                    >
                      {busyId === product.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      {confirmDeleteId === product.id && <span>Tap again to delete</span>}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Product Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#04201F]/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
          onClick={() => !saving && !uploadingImg && !uploadingVariantId && setModalOpen(false)}
        >
          <div
            ref={modalRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#E2DACA] max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E2DACA] pb-3">
              <h3 id="product-modal-title" className="font-serif-display text-xl font-bold text-[#0F1F1D]">
                {form.id ? 'Edit product' : 'Add a new piece'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close product dialog"
                className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E2DACA] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {/* Photos: the first is the cover customers see on the shop card */}
              <fieldset className="space-y-2.5">
                <legend className="text-xs font-bold text-[#0F1F1D]">
                  Photos * <span className="font-normal text-[#3F4F4C]">({form.photos.length}/{MAX_PRODUCT_IMAGES}, first is the cover)</span>
                </legend>
                {form.photos.length === 0 ? (
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-[#F4EFE6] border border-dashed border-[#8C8270] text-xs text-[#3F4F4C]">
                    <Package className="w-6 h-6 shrink-0" aria-hidden="true" />
                    <p>No photos yet. Add a few angles: front, side, inside and on the body sell best.</p>
                  </div>
                ) : (
                  <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2" aria-label="Product photos">
                    {form.photos.map((url, i) => (
                      <li key={`${url.slice(0, 80)}-${i}`} className="relative rounded-xl overflow-hidden border border-[#E2DACA] bg-[#E8DEC8]">
                        <img src={url} alt={i === 0 ? 'Cover photo' : `Photo ${i + 1}`} width={120} height={150} className="w-full aspect-[4/5] object-cover" />
                        {i === 0 && (
                          <span className="absolute top-1 left-1 bg-[#0B3D3A] text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md">Cover</span>
                        )}
                        <button
                          type="button"
                          onClick={() => removePhoto(i)}
                          aria-label={`Remove photo ${i + 1}`}
                          className="absolute top-0 right-0 min-w-[44px] min-h-[44px] flex items-start justify-end p-1"
                        >
                          <span className="w-7 h-7 rounded-full bg-white/95 border border-[#E2DACA] text-[#B42318] grid place-items-center">
                            <X className="w-3.5 h-3.5" />
                          </span>
                        </button>
                        <div className="flex border-t border-[#E2DACA] bg-white">
                          <button
                            type="button"
                            onClick={() => movePhoto(i, i - 1)}
                            disabled={i === 0}
                            aria-label={`Move photo ${i + 1} earlier`}
                            className="flex-1 min-h-[44px] grid place-items-center text-[#0F1F1D] hover:bg-[#F4EFE6] disabled:opacity-30"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          {i !== 0 && (
                            <button
                              type="button"
                              onClick={() => movePhoto(i, 0)}
                              aria-label={`Make photo ${i + 1} the cover`}
                              title="Make cover"
                              className="flex-1 min-h-[44px] grid place-items-center text-[#8A6A12] hover:bg-[#F4EFE6]"
                            >
                              <Star className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => movePhoto(i, i + 1)}
                            disabled={i === form.photos.length - 1}
                            aria-label={`Move photo ${i + 1} later`}
                            className="flex-1 min-h-[44px] grid place-items-center text-[#0F1F1D] hover:bg-[#F4EFE6] disabled:opacity-30"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-col sm:flex-row gap-2">
                  <label
                    htmlFor="prod-img-upload"
                    aria-disabled={uploadingImg || form.photos.length >= MAX_PRODUCT_IMAGES}
                    className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 rounded-xl border border-[#0B3D3A] text-[#0B3D3A] text-xs font-bold shrink-0 focus-within:ring-2 focus-within:ring-[#0B3D3A] ${
                      uploadingImg || form.photos.length >= MAX_PRODUCT_IMAGES ? 'opacity-50 cursor-not-allowed' : 'hover:bg-[#E3F0EE] cursor-pointer'
                    }`}
                  >
                    {uploadingImg ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    <span>{uploadingImg ? 'Uploading…' : 'Upload photos'}</span>
                    <input
                      id="prod-img-upload"
                      type="file"
                      accept="image/*"
                      multiple
                      disabled={uploadingImg || form.photos.length >= MAX_PRODUCT_IMAGES}
                      onChange={handleImageUpload}
                      className="sr-only"
                    />
                  </label>
                  <div className="flex flex-1 gap-2">
                    <label htmlFor="prod-img-url" className="sr-only">
                      Photo link
                    </label>
                    <input
                      id="prod-img-url"
                      type="url"
                      value={photoLink}
                      onChange={(e) => setPhotoLink(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          addPhotoByLink()
                        }
                      }}
                      placeholder="Or paste a photo link"
                      className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-[#FAF8F4] text-xs"
                    />
                    <button
                      type="button"
                      onClick={addPhotoByLink}
                      disabled={!photoLink.trim()}
                      className="min-h-[44px] px-3 rounded-lg border border-[#E2DACA] text-xs font-bold text-[#0F1F1D] inline-flex items-center gap-1.5 hover:bg-[#F4EFE6] disabled:opacity-50"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Add
                    </button>
                  </div>
                </div>
              </fieldset>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prod-name" className="block text-xs font-bold mb-1">
                    Product name *
                  </label>
                  <input
                    id="prod-name"
                    data-autofocus
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Dupree Midi"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prod-cat" className="block text-xs font-bold mb-1">
                    Category *
                  </label>
                  <select
                    id="prod-cat"
                    value={form.categoryId}
                    onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  >
                    {!form.categoryId && <option value="">Choose a category</option>}
                    {catalog.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="prod-col" className="block text-xs font-bold mb-1">
                    Collection
                  </label>
                  <select
                    id="prod-col"
                    value={form.collectionId}
                    onChange={(e) => setForm((f) => ({ ...f, collectionId: e.target.value }))}
                    aria-describedby="prod-col-hint"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  >
                    <option value="">None (no collection tag)</option>
                    {catalog.collections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <p id="prod-col-hint" className="mt-1 text-xs text-[#3F4F4C]">
                    Choose None to sell this piece on its own, without a collection label. Add or rename categories and collections in Catalogue.
                  </p>
                </div>
              </div>

              <div className={`grid gap-3 grid-cols-2 ${form.hasOptions ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
                <div>
                  <label htmlFor="prod-price" className="block text-xs font-bold mb-1">
                    {form.hasOptions ? 'Base price (₦) *' : 'Price (₦) *'}
                  </label>
                  <input
                    id="prod-price"
                    type="number"
                    min="1"
                    value={form.price}
                    onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
                    placeholder="45000"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="prod-cost" className="block text-xs font-bold mb-1">
                    {form.hasOptions ? 'Base cost (₦)' : 'Cost price (₦)'}
                  </label>
                  <input
                    id="prod-cost"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    disabled={costsError}
                    value={form.cost}
                    onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))}
                    placeholder="e.g. 28000"
                    aria-describedby="prod-cost-hint"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm disabled:opacity-60"
                  />
                </div>
                {!form.hasOptions && (
                <div>
                  <label htmlFor="prod-stock" className="block text-xs font-bold mb-1">
                    Stock quantity *
                  </label>
                  <input
                    id="prod-stock"
                    type="number"
                    min="0"
                    value={form.stock}
                    onChange={(e) => setForm((f) => ({ ...f, stock: e.target.value }))}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  />
                </div>
                )}
                <div>
                  <label htmlFor="prod-tag" className="block text-xs font-bold mb-1">
                    Badge
                  </label>
                  <input
                    id="prod-tag"
                    type="text"
                    value={form.tag}
                    onChange={(e) => setForm((f) => ({ ...f, tag: e.target.value }))}
                    placeholder="Signature"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                  />
                </div>
              </div>

              <p id="prod-cost-hint" className="-mt-1 text-xs text-[#3F4F4C] leading-relaxed">
                {costsError ? (
                  <span className="text-[#B42318]">Cost prices couldn&apos;t be loaded, so they can&apos;t be edited right now. Refresh to try again.</span>
                ) : (
                  <>
                    Cost price is what one piece costs you to make or buy (beads, materials, labour). Only admins see it;
                    it&apos;s used to work out profit.
                    {Number(form.price) > 0 && parseCost(form.cost) !== null && !Number.isNaN(parseCost(form.cost)) && (
                      <strong className={`block mt-0.5 ${Number(form.price) < (parseCost(form.cost) ?? 0) ? 'text-[#B42318]' : 'text-[#0B3D3A]'}`}>
                        {form.hasOptions ? 'At base price: ' : ''}
                        {marginText(Number(form.price), parseCost(form.cost) ?? 0)}
                      </strong>
                    )}
                  </>
                )}
              </p>

              {/* Sale */}
              <fieldset className="rounded-xl border border-[#E2DACA] p-3.5 space-y-3">
                <legend className="px-1 text-xs font-bold">Sale price</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="prod-sale-type" className="block text-xs font-bold mb-1">
                      Discount
                    </label>
                    <select
                      id="prod-sale-type"
                      value={form.saleType}
                      onChange={(e) => setForm((f) => ({ ...f, saleType: e.target.value as ProductFormState['saleType'] }))}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                    >
                      <option value="none">Not on sale</option>
                      <option value="percent">Percentage off (%)</option>
                      <option value="amount">Amount off (₦)</option>
                    </select>
                  </div>
                  {form.saleType !== 'none' && (
                    <div>
                      <label htmlFor="prod-sale-value" className="block text-xs font-bold mb-1">
                        {form.saleType === 'percent' ? 'Percent off *' : 'Naira off *'}
                      </label>
                      <input
                        id="prod-sale-value"
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max={form.saleType === 'percent' ? 99 : undefined}
                        value={form.saleValue}
                        onChange={(e) => setForm((f) => ({ ...f, saleValue: e.target.value }))}
                        aria-describedby="prod-sale-hint"
                        placeholder={form.saleType === 'percent' ? '20' : '5000'}
                        className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm tabular-nums"
                      />
                    </div>
                  )}
                </div>
                <p id="prod-sale-hint" className="text-xs text-[#3F4F4C] leading-relaxed">
                  {(() => {
                    const base = Number(form.price)
                    const v = Number(form.saleValue)
                    if (form.saleType === 'none') return 'The shop shows the full price crossed out next to the sale price.'
                    if (!(base > 0) || !(v > 0)) return 'Enter the price and discount to preview what customers pay.'
                    const d = { type: form.saleType, value: v } as const
                    return (
                      <>
                        Customers pay <strong className="text-[#B42318]">{formatNaira(applyDiscount(base, d))}</strong>{' '}
                        instead of <s>{formatNaira(base)}</s> ({discountLabel(d, formatNaira)})
                        {form.hasOptions ? ', and the same discount applies to every option.' : '.'}
                      </>
                    )
                  })()}
                </p>
              </fieldset>

              {/* Colour & size options */}
              <div className="rounded-xl border border-[#E2DACA] p-3.5 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.hasOptions}
                    onChange={(e) => setHasOptions(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#0B3D3A]"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-[#0F1F1D]">
                      Comes in different colours or sizes
                    </span>
                    <span className="block text-xs text-[#3F4F4C] leading-relaxed">
                      Customers pick an option before adding to cart. Each option has its own stock, and can
                      have its own price and photo.
                    </span>
                  </span>
                </label>

                {form.hasOptions && (
                  <div className="space-y-2.5">
                    {form.variants.map((v, index) => {
                      const uploading = uploadingVariantId === v.id
                      const n = index + 1
                      return (
                        <fieldset key={v.id} className="rounded-xl bg-[#FAF8F4] border border-[#E2DACA] p-3">
                          <legend className="sr-only">Option {n}</legend>
                          <div className="flex gap-3">
                            <label
                              htmlFor={`var-img-${v.id}`}
                              className="w-14 h-14 rounded-lg border border-dashed border-[#8C8270] bg-white overflow-hidden grid place-items-center shrink-0 cursor-pointer hover:border-[#0B3D3A]"
                              title="Upload a photo of this option"
                            >
                              {uploading ? (
                                <Loader2 className="w-4 h-4 animate-spin text-[#0B3D3A]" />
                              ) : v.imageUrl ? (
                                <img src={v.imageUrl} alt="" width={56} height={56} className="w-full h-full object-cover" />
                              ) : (
                                <Upload className="w-4 h-4 text-[#3F4F4C]" />
                              )}
                              <span className="sr-only">Photo for option {n} (optional)</span>
                              <input
                                id={`var-img-${v.id}`}
                                type="file"
                                accept="image/*"
                                disabled={uploading}
                                onChange={(e) => handleVariantImage(v.id, e)}
                                className="sr-only"
                              />
                            </label>
                            <div className="flex-1 min-w-0 grid grid-cols-2 gap-2">
                              <div>
                                <label htmlFor={`var-color-${v.id}`} className="block text-xs font-semibold mb-1">
                                  Colour
                                </label>
                                <input
                                  id={`var-color-${v.id}`}
                                  type="text"
                                  value={v.color}
                                  maxLength={40}
                                  onChange={(e) => updateVariant(v.id, { color: e.target.value })}
                                  placeholder="e.g. Gold"
                                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-white text-sm"
                                />
                              </div>
                              <div>
                                <label htmlFor={`var-size-${v.id}`} className="block text-xs font-semibold mb-1">
                                  Size
                                </label>
                                <input
                                  id={`var-size-${v.id}`}
                                  type="text"
                                  value={v.size}
                                  maxLength={40}
                                  onChange={(e) => updateVariant(v.id, { size: e.target.value })}
                                  placeholder="e.g. Midi"
                                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-white text-sm"
                                />
                              </div>
                              <div>
                                <label htmlFor={`var-price-${v.id}`} className="block text-xs font-semibold mb-1">
                                  Price (₦)
                                </label>
                                <input
                                  id={`var-price-${v.id}`}
                                  type="number"
                                  min="1"
                                  value={v.price}
                                  onChange={(e) => updateVariant(v.id, { price: e.target.value })}
                                  placeholder={form.price ? `${form.price} (base)` : 'Base price'}
                                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-white text-sm tabular-nums"
                                />
                              </div>
                              <div>
                                <label htmlFor={`var-cost-${v.id}`} className="block text-xs font-semibold mb-1">
                                  Cost (₦)
                                </label>
                                <input
                                  id={`var-cost-${v.id}`}
                                  type="number"
                                  inputMode="numeric"
                                  min="0"
                                  disabled={costsError}
                                  value={v.cost}
                                  onChange={(e) => updateVariant(v.id, { cost: e.target.value })}
                                  placeholder={form.cost ? `${form.cost} (base)` : 'Your cost'}
                                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-white text-sm tabular-nums disabled:opacity-60"
                                />
                              </div>
                              <div>
                                <label htmlFor={`var-stock-${v.id}`} className="block text-xs font-semibold mb-1">
                                  Stock *
                                </label>
                                <input
                                  id={`var-stock-${v.id}`}
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={v.stock}
                                  onChange={(e) => updateVariant(v.id, { stock: e.target.value })}
                                  className="w-full min-h-[44px] px-3 rounded-lg border border-[#E2DACA] bg-white text-sm tabular-nums"
                                />
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 flex items-center justify-end gap-1">
                            {v.imageUrl && (
                              <button
                                type="button"
                                onClick={() => updateVariant(v.id, { imageUrl: '' })}
                                className="min-h-[44px] px-3 rounded-lg text-xs font-semibold text-[#3F4F4C] hover:bg-[#F4EFE6]"
                              >
                                Remove photo
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setForm((f) => ({ ...f, variants: f.variants.filter((x) => x.id !== v.id) }))
                              }
                              aria-label={`Remove option ${n}${variantLabel(v) ? `, ${variantLabel(v)}` : ''}`}
                              className="min-h-[44px] px-3 rounded-lg text-xs font-semibold text-[#B42318] hover:bg-red-50 flex items-center gap-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          </div>
                        </fieldset>
                      )
                    })}
                    <SizeRangeGenerator
                      basePrice={form.price}
                      sizeLabel={sizeLabelFor({ categoryId: form.categoryId }, catalog)}
                      onGenerate={addGeneratedOptions}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, variants: [...f.variants, emptyVariant()] }))}
                        className="min-h-[44px] px-3.5 rounded-xl border border-[#0B3D3A]/40 text-[#0B3D3A] hover:bg-[#E3F0EE] text-xs font-bold flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add option</span>
                      </button>
                      <span className="text-xs text-[#3F4F4C] tabular-nums">
                        Total stock: {sumStock(toVariants(form.variants.filter((d) => Number.isInteger(Number(d.stock)))))}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="prod-desc" className="block text-xs font-bold mb-1">
                  Description
                </label>
                <textarea
                  id="prod-desc"
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Hand-beaded crystal texture with satin inner lining..."
                  className="w-full p-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
                />
              </div>

              <div className="flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                    className="w-4 h-4 accent-[#0B3D3A]"
                  />
                  <span className="font-semibold">Visible on storefront</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.featured}
                    onChange={(e) => setForm((f) => ({ ...f, featured: e.target.checked }))}
                    className="w-4 h-4 accent-[#0B3D3A]"
                  />
                  <span className="font-semibold">Featured piece</span>
                </label>
              </div>

              {formError && (
                <p role="alert" className="text-xs text-[#B42318] bg-red-50 border border-red-200 p-3 rounded-xl">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E2DACA] text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingImg || Boolean(uploadingVariantId)}
                  className="min-h-[44px] px-6 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold flex items-center gap-2 disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{saving ? 'Saving...' : 'Save product'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
