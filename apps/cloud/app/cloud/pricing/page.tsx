'use client'

import { useNames } from '@/components/kit/form'
import { Money, Qty, Records, Status, When } from '@/components/kit/list'
import { onOff, Page, shopField, variantField } from '@/components/kit/page'

export default function Pricing() {
  return (
    <Page
      title="Prices & promotions"
      description="Special prices per customer group, shop, quantity or period. The till works them out, also without a connection."
      tabs={[
        { key: 'promotions', label: 'Promotions', body: () => <Promotions /> },
        { key: 'rules', label: 'Special prices', body: () => <Rules /> },
        { key: 'lists', label: 'Price lists', body: () => <Records path="price-lists" noun="price list" manage="cloud.manage_products" remove empty="A price list belongs to customers, for example Wholesale." fields={[{ name: 'name', label: 'Name', required: true }]} columns={[{ key: 'n', header: 'Name', render: (r) => r.name }]} /> },
      ]}
    />
  )
}

function Promotions() {
  const state = (r: { is_active: boolean; starts_at: string; ends_at: string | null }) => (!r.is_active ? 'off' : new Date(r.starts_at) > new Date() ? 'planned' : r.ends_at && new Date(r.ends_at) < new Date() ? 'ended' : 'active')
  return (
    <Records
      path="promotions"
      noun="promotion"
      manage="cloud.manage_products"
      search="Name"
      remove
      filters={[{ name: 'is_active', label: 'State', options: onOff }]}
      blank={{ kind: 'percent', is_active: true, starts_at: new Date().toISOString() }}
      fields={[
        { name: 'name', label: 'Name', required: true, hint: 'Printed on the receipt.' },
        { name: 'kind', label: 'Kind', type: 'select', required: true, half: true, options: [['percent', 'Percent off'], ['amount', 'Amount off each'], ['buy_x_get_y', 'Buy some, get some free']] },
        { name: 'value', label: 'Percent off', type: 'number', required: true, half: true, show: (v) => v.kind === 'percent' },
        { name: 'value', label: 'Amount off', type: 'money', required: true, half: true, show: (v) => v.kind === 'amount' },
        { name: 'buy_qty', label: 'Buy', type: 'number', step: '1', required: true, half: true, show: (v) => v.kind === 'buy_x_get_y' },
        { name: 'get_qty', label: 'Get free', type: 'number', step: '1', required: true, half: true, show: (v) => v.kind === 'buy_x_get_y' },
        { name: 'starts_at', label: 'From', type: 'datetime', required: true, half: true },
        { name: 'ends_at', label: 'Until', type: 'datetime', half: true },
        { name: 'products', label: 'Products', type: 'finds', from: 'products', hint: 'Nothing chosen here or under categories: everything.' },
        { name: 'categories', label: 'Categories', type: 'refs', from: 'categories' },
        { name: 'shops', label: 'Shops', type: 'refs', from: 'shops', hint: 'Nothing chosen: every shop.' },
        { name: 'is_active', label: 'Active', type: 'switch' },
      ]}
      columns={[
        { key: 'n', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'w', header: 'Offer', render: (r) => (r.kind === 'percent' ? `${Number(r.value)}% off` : r.kind === 'amount' ? <><Money v={r.value} /> off</> : `Buy ${r.buy_qty}, get ${r.get_qty} free`) },
        { key: 'f', header: 'From', render: (r) => <When v={r.starts_at} /> },
        { key: 'u', header: 'Until', render: (r) => <When v={r.ends_at} /> },
        { key: 's', header: 'State', render: (r) => <Status v={state(r as never)} /> },
      ]}
    />
  )
}

function Rules() {
  const list = useNames('price-lists')
  const shop = useNames('shops')
  return (
    <Records
      path="price-rules"
      noun="special price"
      manage="cloud.manage_products"
      search="Product or code"
      remove
      detailTitle={(r) => r.variant_name}
      blank={{ min_qty: '1' }}
      fields={[
        variantField(),
        { name: 'price', label: 'Price', type: 'money', required: true, half: true },
        { name: 'min_qty', label: 'From quantity', type: 'number', half: true },
        { name: 'price_list', label: 'Price list', type: 'ref', from: 'price-lists', half: true, hint: 'None: for everyone.' },
        shopField({ required: false, half: true, hint: 'None: every shop.' }),
        { name: 'starts_at', label: 'From', type: 'datetime', half: true },
        { name: 'ends_at', label: 'Until', type: 'datetime', half: true },
      ]}
      columns={[
        { key: 'n', header: 'Product', render: (r) => <span className="font-medium">{r.variant_name}</span> },
        { key: 'p', header: 'Price', align: 'right', render: (r) => <Money v={r.price} /> },
        { key: 'q', header: 'From quantity', align: 'right', render: (r) => <Qty v={r.min_qty} /> },
        { key: 'l', header: 'Price list', render: (r) => (r.price_list ? list(r.price_list) : 'Everyone') },
        { key: 's', header: 'Shop', render: (r) => (r.shop ? shop(r.shop) : 'Every shop') },
        { key: 'f', header: 'From', render: (r) => <When v={r.starts_at} /> },
        { key: 'u', header: 'Until', render: (r) => <When v={r.ends_at} /> },
      ]}
    />
  )
}
