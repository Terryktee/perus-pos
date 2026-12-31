'use client'

import { useState } from 'react'
import { api, changed, pictureUrl, useData } from '@/lib/api'
import type { Paged, Row } from '@/lib/api'
import { useCan, useIndustryKey } from '@/lib/session'
import { INDUSTRIES } from '@/lib/industry'
import { unitLabel } from '@/lib/format'
import { UNITS } from '@/lib/catalogue'
import { ProductThumb } from '@/components/ui/product-thumb'
import { Badge } from '@/components/ui/badge'
import { Action, FormDrawer, useNames } from '@/components/kit/form'
import type { FieldDef } from '@/components/kit/form'
import { Facts, List, Money, Qty, Records, sentence } from '@/components/kit/list'
import { filled, Mini, onOff, Page, Part, supplierField, variantField } from '@/components/kit/page'

export default function Products() {
  const kind = useIndustryKey()
  const { terms, features } = INDUSTRIES[kind]
  const may = useCan('cloud.manage_products')
  return (
    <Page
      title={terms.catalogue}
      description="What you sell, and what it is made of. Changes reach the tills with the next synchronisation."
      tabs={[
        { key: 'all', label: terms.products, body: () => <Catalogue /> },
        { key: 'categories', label: terms.category === 'Category' ? 'Categories' : `${terms.category}s`.replace('ys', 'ies'), body: () => <Categories noun={terms.category.toLowerCase()} /> },
        { key: 'brands', label: 'Brands', body: () => <Records path="brands" noun="brand" manage="cloud.manage_products" search="Brand" remove fields={[{ name: 'name', label: 'Name', required: true }]} columns={[{ key: 'n', header: 'Name', render: (r) => r.name }]} /> },
        { key: 'options', label: 'Options & extras', show: features.modifiers || may, body: () => <Options /> },
        { key: 'tax', label: 'Tax classes', body: () => <TaxClasses /> },
        { key: 'shared', label: 'Shared catalogue', show: may, body: () => <Shared /> },
      ]}
    />
  )
}

const variantFields = (sizes: boolean): FieldDef[] => [
  { name: 'size', label: 'Size', half: true, show: () => sizes },
  { name: 'color', label: 'Colour', half: true, show: () => sizes },
  { name: 'price', label: 'Price', type: 'money', required: true, half: true },
  { name: 'cost', label: 'Cost', type: 'number', half: true, hint: 'What you pay. Deliveries update it.' },
  { name: 'barcode', label: 'Barcode', half: true },
  { name: 'sku', label: 'Code (SKU)', half: true, hint: 'Made for you when left empty.' },
  { name: 'reorder_level', label: 'Reorder at', type: 'number', half: true },
  { name: 'reorder_qty', label: 'Order quantity', type: 'number', half: true },
]

function Catalogue() {
  const industry = useIndustryKey()
  const { terms, features } = INDUSTRIES[industry]
  const category = useNames('categories')
  const categories = useData<Paged>('categories?page_size=200')
  const fields: FieldDef[] = [
    { name: 'name', label: 'Name', required: true },
    { name: 'category', label: terms.category, type: 'ref', from: 'categories', half: true },
    { name: 'brand', label: 'Brand', type: 'ref', from: 'brands', half: true },
    { name: 'kind', label: 'Type', type: 'select', required: true, half: true, options: [['standard', 'Stocked item'], ['composite', 'Made from other items'], ['service', 'Service']], hint: 'An item made from others takes its ingredients out of stock when it is sold.' },
    { name: 'unit', label: 'Sold per', type: 'select', required: true, half: true, options: UNITS.map((u) => [u, unitLabel(u)]) },
    { name: 'tax_class', label: 'Tax class', type: 'ref', from: 'tax-classes', half: true, hint: 'Empty: the rate of the business.' },
    supplierField({ half: true }),
    { name: 'description', label: 'Description', type: 'textarea' },
    { name: 'prep_station', label: 'Kitchen station', half: true, show: () => features.kitchen, hint: 'Where the order ticket goes, for example Grill.' },
    { name: 'hs_code', label: 'HS code', half: true, hint: 'For fiscal receipts of VAT payers.' },
    { name: 'modifier_groups', label: 'Options & extras', type: 'refs', from: 'modifier-groups', show: () => features.modifiers },
    { name: 'sellable', label: 'Can be sold', type: 'switch', hint: 'Off for ingredients.' },
    { name: 'track_stock', label: 'Keep stock', type: 'switch', show: (v) => v.kind === 'standard' },
    { name: 'sold_by_weight', label: 'Weighed at the till', type: 'switch', show: () => features.units },
    { name: 'track_batches', label: 'Batches with an expiry date', type: 'switch', show: (v) => v.kind === 'standard' && v.track_stock },
    { name: 'track_serials', label: 'Serial numbers', type: 'switch', show: (v) => v.kind === 'standard' && v.track_stock },
    { name: 'is_active', label: 'Active', type: 'switch' },
  ]
  return (
    <Records
      path="products"
      noun={terms.product.toLowerCase()}
      manage="cloud.manage_products"
      search="Name, barcode or code"
      filters={[
        { name: 'category', label: terms.category, options: categories.data?.results.map((c) => [c.id, c.name] as const) ?? [] },
        { name: 'is_active', label: 'State', options: onOff, start: 'true' },
      ]}
      empty="Add the first one here, or take products over from the shared catalogue."
      blank={{ kind: 'standard', unit: 'each', sellable: true, track_stock: true, is_active: true, variants: [{}] }}
      fields={[...fields.slice(0, 3), { name: 'variants', label: features.variants ? 'Sizes and colours' : 'Price and codes', type: 'lines', fields: variantFields(features.variants) }, ...fields.slice(3)]}
      editFields={fields}
      prepare={(b) => ({ ...b, ...(b.kind && b.kind !== 'standard' && { track_stock: false }), ...(b.variants && { variants: b.variants.map(filled) }) })}
      refresh={['variants']}
      columns={[
        {
          key: 'n', header: 'Name', render: (r) => (
            <span className="flex items-center gap-3">
              <ProductThumb size="sm" product={{ name: r.name, categoryId: '', image: pictureUrl(r.image) }} categoryColor={categories.data?.results.find((c) => c.id === r.category)?.color || undefined} />
              <span>
                <span className="block font-medium text-ink-900">{r.name}</span>
                <span className="text-xs text-ink-500">{r.variants.length > 1 ? `${r.variants.length} variants` : r.variants[0]?.sku}</span>
              </span>
            </span>
          ),
        },
        { key: 'c', header: terms.category, render: (r) => category(r.category) },
        { key: 'k', header: 'Type', render: (r) => (r.sellable ? { standard: 'Stocked', composite: 'Made to order', service: 'Service' }[r.kind as 'service'] : 'Ingredient') },
        { key: 'p', header: 'Price', align: 'right', render: (r) => <Prices v={r.variants.map((x: Row) => x.price)} /> },
        { key: 's', header: 'State', render: (r) => <Badge tone={r.is_active ? 'success' : 'neutral'}>{r.is_active ? 'Active' : 'Not active'}</Badge> },
      ]}
      detail={(r) => <Product p={r} />}
    />
  )
}
const Prices = ({ v }: { v: string[] }) => {
  const n = v.map(Number)
  const [low, high] = [Math.min(...n), Math.max(...n)]
  return n.length ? <span className="whitespace-nowrap"><Money v={low} />{high > low && <> – <Money v={high} /></>}</span> : <>—</>
}

function Product({ p }: { p: Row }) {
  const { features } = INDUSTRIES[useIndustryKey()]
  const may = useCan('cloud.manage_products')
  const inventory = useCan('cloud.manage_inventory')
  const levels = useData<Paged>(p.track_stock && inventory ? `stock-levels?variant__product=${p.id}&page_size=200` : null)
  const place = useNames(p.track_stock && inventory ? 'stock-locations' : null)
  const category = useNames('categories')
  const brand = useNames('brands')
  const tax = useNames('tax-classes')
  const [edit, setEdit] = useState<Row>()
  const [recipe, setRecipe] = useState<Row>()
  const refresh = () => changed('products', 'variants')
  const upload = async (file?: File) => {
    const body = new FormData()
    body.set('image', file!)
    await api(`products/${p.id}/image`, { body })
  }
  return (
    <>
      <div className="mb-4 flex items-start gap-4">
        <ProductThumb size="lg" product={{ name: p.name, categoryId: '', image: pictureUrl(p.image) }} />
        <div className="min-w-0 space-y-2">
          {p.description && <p className="text-sm text-ink-700">{p.description}</p>}
          <div className="flex flex-wrap gap-1.5">
            {p.origin === 'catalogue' && <Badge tone="info">Shared catalogue</Badge>}
            {p.sold_by_weight && <Badge>Weighed</Badge>}
            {p.track_batches && <Badge>Batches</Badge>}
            {p.track_serials && <Badge>Serial numbers</Badge>}
            {!p.is_active && <Badge tone="warning">Not active</Badge>}
          </div>
          {may && <Action size="xs" label={p.image ? 'Change picture' : 'Add picture'} fields={[{ name: 'image', label: 'Picture', type: 'file', accept: 'image/png,image/jpeg,image/webp', required: true }]} run={(b) => upload(b.image)} done="Picture saved" refresh={['products']} />}
        </div>
      </div>
      <Facts items={[['Category', category(p.category)], ['Brand', brand(p.brand)], ['Sold per', unitLabel(p.unit)], ['Tax class', p.tax_class ? tax(p.tax_class) : 'Rate of the business'], ...(p.prep_station ? ([['Kitchen station', p.prep_station]] as [string, string][]) : []), ...(p.hs_code ? ([['HS code', p.hs_code]] as [string, string][]) : [])]} />
      <Part
        title={p.variants.length > 1 ? `${p.variants.length} variants` : 'Price and codes'}
        action={may && (
          <span className="flex gap-1.5">
            {features.variants && (
              <Action
                size="xs"
                label="Make a matrix"
                text="Makes every combination of these sizes and colours that does not exist yet."
                fields={[{ name: 'sizes', label: 'Sizes', type: 'words', placeholder: 'S, M, L', required: true }, { name: 'colors', label: 'Colours', type: 'words', placeholder: 'Black, Red' }, { name: 'price', label: 'Price', type: 'money', required: true, half: true }, { name: 'cost', label: 'Cost', type: 'number', half: true }]}
                initial={{ price: p.variants[0]?.price, cost: p.variants[0]?.cost }}
                run={(b) => api(`products/${p.id}/matrix`, { body: b })}
                done="Variants added"
                refresh={['products', 'variants']}
              />
            )}
            <Action size="xs" label="Add variant" fields={variantFields(true)} run={(b) => api('variants', { body: { ...filled(b), product: p.id } })} done="Variant added" refresh={['products', 'variants']} />
          </span>
        )}
      >
        <Mini
          head={[...(p.variants.length > 1 ? ['Variant'] : []), 'Code', 'Barcode', ['Price'], ['Cost'], '']}
          rows={p.variants.map((v: Row) => [
            ...(p.variants.length > 1 ? [<span key="l" className={v.is_active ? '' : 'text-ink-400 line-through'}>{v.label || 'Standard'}</span>] : []),
            <span key="s" className="font-mono text-xs">{v.sku}</span>,
            <span key="b" className="font-mono text-xs">{v.barcode || '—'}</span>,
            <Money key="p" v={v.price} />,
            <Money key="c" v={v.cost} />,
            <span key="e" className="flex justify-end gap-2 text-xs font-medium text-brand-700">
              {may && <button type="button" onClick={() => setEdit(v)} className="hover:underline">Edit</button>}
              {may && p.kind === 'composite' && <button type="button" onClick={() => setRecipe(v)} className="hover:underline">Made from</button>}
            </span>,
          ])}
        />
      </Part>
      {levels.data && (
        <Part title="In stock">
          <Mini head={['Where', ...(p.variants.length > 1 ? ['Variant'] : []), ['On hand'], ['Free to sell']]} empty="No stock received yet." rows={levels.data.results.map((l) => [place(l.stock_location), ...(p.variants.length > 1 ? [p.variants.find((v: Row) => v.id === l.variant)?.label] : []), <Qty key="q" v={l.on_hand} />, <Qty key="a" v={l.available} />])} />
        </Part>
      )}
      {edit && (
        <FormDrawer
          title={`Edit ${edit.name}`}
          fields={[...variantFields(true), { name: 'is_active', label: 'Active', type: 'switch' }]}
          initial={edit}
          onClose={() => setEdit(undefined)}
          onSubmit={async (b) => {
            await api(`variants/${edit.id}`, { method: 'PATCH', body: b })
            await refresh()
          }}
        />
      )}
      {recipe && <Recipe variant={recipe} onClose={() => setRecipe(undefined)} />}
    </>
  )
}

function Recipe({ variant, onClose }: { variant: Row; onClose: () => void }) {
  const now = useData<Row[]>(`variants/${variant.id}/components`)
  if (!now.data) return null
  return (
    <FormDrawer
      title={`${variant.name} is made from`}
      description="These quantities leave the stock each time one is sold."
      fields={[{ name: 'lines', label: 'Ingredients', type: 'lines', fields: [variantField({ name: 'component', label: 'Item', half: true }), { name: 'qty', label: 'Quantity', type: 'number', required: true, half: true }] }]}
      initial={{ lines: now.data.map((c) => ({ ...c, qty: String(Number(c.qty)) })) }}
      onClose={onClose}
      onSubmit={async (b) => {
        await api(`variants/${variant.id}/components`, { method: 'PUT', body: b.lines })
        await changed('variants', 'products')
      }}
    />
  )
}

function Categories({ noun }: { noun: string }) {
  const name = useNames('categories')
  return (
    <Records
      path="categories"
      noun={noun}
      manage="cloud.manage_products"
      search="Name"
      remove
      blank={{ color: '#00a99d', sort_order: 0 }}
      fields={[{ name: 'name', label: 'Name', required: true }, { name: 'parent', label: 'Part of', type: 'ref', from: 'categories' }, { name: 'color', label: 'Colour on the till', type: 'color', half: true }, { name: 'sort_order', label: 'Place in the list', type: 'number', half: true, step: '1' }]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="flex items-center gap-2 font-medium"><span className="h-3 w-3 rounded-sm" style={{ background: r.color || '#8a8db0' }} aria-hidden="true" />{r.name}</span> },
        { key: 'p', header: 'Part of', render: (r) => name(r.parent) },
        { key: 'o', header: 'Place', align: 'right', render: (r) => r.sort_order },
      ]}
    />
  )
}

function Options() {
  return (
    <Records
      path="modifier-groups"
      noun="group"
      manage="cloud.manage_products"
      search="Name"
      remove
      empty="A group holds choices such as Size of drink, or Extra cheese."
      blank={{ options: [{}] }}
      fields={[
        { name: 'name', label: 'Name', required: true, placeholder: 'Extras' },
        { name: 'required', label: 'A choice must be made', type: 'switch' },
        { name: 'multiple', label: 'More than one can be chosen', type: 'switch' },
        { name: 'options', label: 'Choices', type: 'lines', blank: { price: '0.00', variant_qty: '1' }, fields: [{ name: 'name', label: 'Name', required: true, half: true }, { name: 'price', label: 'Added price', type: 'money', half: true }, variantField({ label: 'Takes from stock', required: false, half: true }), { name: 'variant_qty', label: 'Quantity taken', type: 'number', half: true, show: (v) => !!v.variant }] },
      ]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'o', header: 'Choices', render: (r) => r.options.map((o: Row) => o.name).join(', ') },
        { key: 'r', header: 'Rule', render: (r) => `${r.required ? 'Required' : 'Optional'}, ${r.multiple ? 'several' : 'one'}` },
      ]}
    />
  )
}

function TaxClasses() {
  return (
    <Records
      path="tax-classes"
      noun="tax class"
      manage="cloud.manage_products"
      remove
      empty="Products without a class use the rate of the business."
      blank={{ kind: 'standard' }}
      fields={[
        { name: 'name', label: 'Name', required: true },
        { name: 'kind', label: 'Kind', type: 'select', required: true, half: true, options: [['standard', 'Standard'], ['zero_rated', 'Zero rated'], ['exempt', 'Exempt']] },
        { name: 'rate', label: 'Rate', type: 'percent', required: true, half: true, show: (v) => v.kind === 'standard' },
      ]}
      prepare={(b) => ({ ...b, rate: b.kind === 'standard' ? b.rate : '0' })}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'k', header: 'Kind', render: (r) => sentence(r.kind) },
        { key: 'r', header: 'Rate', align: 'right', render: (r) => <span className="tabular">{Number(r.rate) * 100}%</span> },
      ]}
    />
  )
}

/** Products other businesses already described: only the price is left to fill in */
function Shared() {
  const [open, setOpen] = useState<Row>()
  return (
    <>
      <List
        path="global-catalogue"
        search="Name, brand or barcode"
        empty={{ title: 'The shared catalogue is empty', description: 'Perus adds products here. Until then, add your own under Products.' }}
        onOpen={setOpen}
        columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'b', header: 'Brand', render: (r) => r.brand || '—' },
          { key: 'c', header: 'Category', render: (r) => r.category || '—' },
          { key: 'v', header: 'Barcode', render: (r) => <span className="font-mono text-xs">{r.variants.map((v: Row) => v.barcode).filter(Boolean).slice(0, 2).join(', ') || '—'}</span> },
        ]}
      />
      {open && (
        <FormDrawer
          title={`Sell ${open.name}`}
          description="Copies the product to your own catalogue, where you can change everything."
          submitLabel="Add to my products"
          fields={[
            { name: 'category', label: 'Category', type: 'ref', from: 'categories', half: true },
            supplierField({ half: true }),
            ...open.variants.map((v: Row): FieldDef => ({ name: v.id, label: `Price${v.size || v.color ? ` of ${[v.size, v.color].filter(Boolean).join(' / ')}` : ''}`, type: 'money', half: true, hint: open.variants.length > 1 ? 'Leave empty if you do not sell it.' : undefined, required: open.variants.length === 1 })),
          ]}
          onClose={() => setOpen(undefined)}
          onSubmit={async (b) => {
            const { category, supplier, ...prices } = b
            await api('products/adopt', { body: { ...filled({ category, supplier }), catalogue_product: open.id, variants: Object.entries(filled(prices)).map(([global_variant, price]) => ({ global_variant, price })) } })
            await changed('products', 'variants')
          }}
        />
      )}
    </>
  )
}
