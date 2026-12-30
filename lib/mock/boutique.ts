import type { BusinessState, Category, Device, Location, Product, ProductVariant, Supplier, TillSession } from '../types'
import { ago, device, ean13, employee, gateway, makeRng, minutesAgo, seedCustomers } from './common'

const L = { slv: 'loc_nt_slv', jc: 'loc_nt_jc' }
const B = { slv: 'sh_samlevy', slvMen: 'sh_slv_men', jc: 'sh_joina' }
const shopIds = Object.values(B)

const categories: Category[] = [
  { id: 'bc_dresses', name: 'Dresses', color: '#b5524a' },
  { id: 'bc_tops', name: 'Tops & Shirts', color: '#4a7fb5' },
  { id: 'bc_bottoms', name: 'Trousers & Skirts', color: '#6b7a3c' },
  { id: 'bc_denim', name: 'Denim', color: '#3c5a8a' },
  { id: 'bc_outer', name: 'Outerwear', color: '#7a5a43' },
  { id: 'bc_shoes', name: 'Shoes', color: '#5b4b6e' },
  { id: 'bc_acc', name: 'Accessories', color: '#a07b2e' },
]

/** Colour names → swatch hex (used by variant selectors) */
export const COLOR_SWATCHES: Record<string, string> = {
  Terracotta: '#c4673f',
  Emerald: '#1f7a5a',
  Black: '#1d1d22',
  White: '#f4f2ee',
  Sand: '#d9c7a7',
  Navy: '#1f2a4d',
  Khaki: '#b3a074',
  Olive: '#6b6f3a',
  'Light wash': '#9fb6d1',
  'Dark wash': '#2f4566',
  Mustard: '#d4a228',
  'Dusty pink': '#d6a5a0',
  Tan: '#b07a4a',
  Cream: '#efe6d2',
  Natural: '#d8c8a8',
  Burgundy: '#6e1f2e',
  Indigo: '#3d3bf3',
  Grey: '#8c8f98',
  'Ankara blue': '#2a5ba8',
  'Ankara orange': '#d9662a',
}

const LETTER = ['XS', 'S', 'M', 'L', 'XL']
const LETTER_XXL = ['S', 'M', 'L', 'XL', 'XXL']

type Row = [id: string, name: string, cat: string, price: number, cost: number, sizes: string[], colors: string[], code: string, brand: string, supplier: string, desc: string]

const rows: Row[] = [
  ['b_wrap_dress', 'Chiedza Wrap Dress', 'bc_dresses', 48, 19, LETTER, ['Terracotta', 'Emerald', 'Black'], 'WRD', 'Ndoro Studio', 'sup_bq_studio', 'Flowing midi wrap dress in soft viscose crepe.'],
  ['b_ankara_dress', 'Ankara Print Midi Dress', 'bc_dresses', 55, 22, LETTER, ['Ankara blue', 'Ankara orange'], 'AKD', 'Ndoro Studio', 'sup_bq_prints', 'Wax-print cotton with tie waist and side pockets.'],
  ['b_linen_shirt', 'Linen Camp Shirt', 'bc_tops', 32, 12.5, LETTER_XXL, ['White', 'Sand', 'Navy'], 'LCS', 'Ndoro Men', 'sup_bq_textile', 'Relaxed linen-blend shirt with camp collar.'],
  ['b_blouse', 'Ruched Sleeve Blouse', 'bc_tops', 28, 10, LETTER, ['Cream', 'Dusty pink', 'Black'], 'RSB', 'Ndoro Studio', 'sup_bq_studio', 'Lightweight blouse with ruched puff sleeves.'],
  ['b_polo', 'Pique Polo', 'bc_tops', 22, 8, LETTER_XXL, ['Navy', 'White', 'Olive', 'Burgundy'], 'PQP', 'Ndoro Men', 'sup_bq_textile', 'Classic 100% cotton pique polo.'],
  ['b_tee', 'Essential Crew Tee', 'bc_tops', 12, 4, LETTER_XXL, ['White', 'Black', 'Grey'], 'ECT', 'Ndoro Basics', 'sup_bq_textile', 'Heavyweight organic cotton tee.'],
  ['b_chino', 'Slim Stretch Chino', 'bc_bottoms', 38, 14, ['28', '30', '32', '34', '36'], ['Khaki', 'Navy', 'Olive'], 'SSC', 'Ndoro Men', 'sup_bq_jhb', 'Slim fit with a touch of stretch.'],
  ['b_skirt', 'Pleated Midi Skirt', 'bc_bottoms', 34, 12, LETTER, ['Mustard', 'Black', 'Emerald'], 'PMS', 'Ndoro Studio', 'sup_bq_studio', 'Satin-finish pleated skirt with elastic waist.'],
  ['b_mom_jeans', 'High-Rise Mom Jeans', 'bc_denim', 42, 16, ['26', '28', '30', '32', '34'], ['Light wash', 'Dark wash'], 'HMJ', 'Ndoro Denim', 'sup_bq_jhb', 'Rigid cotton denim, tapered leg.'],
  ['b_denim_jacket', 'Classic Denim Jacket', 'bc_denim', 58, 23, ['S', 'M', 'L', 'XL'], ['Light wash', 'Dark wash', 'Black'], 'CDJ', 'Ndoro Denim', 'sup_bq_jhb', 'Trucker-style jacket in 12oz denim.'],
  ['b_cardigan', 'Chunky Knit Cardigan', 'bc_outer', 46, 18, ['S', 'M', 'L'], ['Cream', 'Mustard', 'Grey'], 'CKC', 'Ndoro Studio', 'sup_bq_textile', 'Oversized cardigan with horn buttons.'],
  ['b_boots', 'Leather Ankle Boots', 'bc_shoes', 85, 38, ['36', '37', '38', '39', '40', '41'], ['Black', 'Tan'], 'LAB', 'Bulawayo Leather', 'sup_bq_leather', 'Genuine leather, stacked heel, side zip.'],
  ['b_sneakers', 'Canvas Low Sneakers', 'bc_shoes', 35, 13, ['38', '39', '40', '41', '42', '43', '44'], ['White', 'Black'], 'CLS', 'Ndoro Basics', 'sup_bq_jhb', 'Vulcanised sole, cotton canvas upper.'],
  ['b_tote', 'Woven Ilala Tote', 'bc_acc', 26, 9, ['One size'], ['Natural', 'Black'], 'WIT', 'Binga Crafts', 'sup_bq_prints', 'Hand-woven ilala palm tote from Binga.'],
  ['b_scarf', 'Silk Print Scarf', 'bc_acc', 18, 6, ['One size'], ['Ankara blue', 'Ankara orange', 'Burgundy'], 'SPS', 'Ndoro Studio', 'sup_bq_prints', '90cm square silk-blend scarf.'],
  ['b_belt', 'Leather Belt', 'bc_acc', 20, 7, ['S', 'M', 'L'], ['Black', 'Tan'], 'LBT', 'Bulawayo Leather', 'sup_bq_leather', 'Full-grain leather with brass buckle.'],
]

const suppliers: Supplier[] = [
  { id: 'sup_bq_studio', name: 'Ndoro Studio (in-house)', contactName: 'Rufaro Ndoro', phone: '+263 77 200 4411', email: 'studio@ndorothreads.co.zw', address: 'Workington, Harare', paymentTerms: 'Internal', categories: ['Dresses', 'Tops'], balanceOwed: 0 },
  { id: 'sup_bq_textile', name: 'Harare Textile Mills', contactName: 'Edwin Musoni', phone: '+263 242 665 980', email: 'sales@hararetextile.example', address: 'Southerton, Harare', paymentTerms: '30 days', categories: ['Tops', 'Knitwear'], balanceOwed: 1430 },
  { id: 'sup_bq_prints', name: 'Afrika Prints & Crafts', contactName: 'Mercy Tembo', phone: '+263 71 990 2201', email: 'orders@afrikaprints.example', address: 'Avondale, Harare', paymentTerms: '14 days', categories: ['Prints', 'Accessories'], balanceOwed: 560 },
  { id: 'sup_bq_leather', name: 'Bulawayo Leather Works', contactName: 'Sipho Ncube', phone: '+263 292 881 300', email: 'trade@byoleather.example', address: 'Belmont, Bulawayo', paymentTerms: '30 days', categories: ['Shoes', 'Belts'], balanceOwed: 2105 },
  { id: 'sup_bq_jhb', name: 'Joburg Fashion Wholesale', contactName: 'Priya Naidoo', phone: '+27 11 334 9800', email: 'export@jhbfashion.example', address: 'Fordsburg, Johannesburg, ZA', paymentTerms: 'Prepaid', categories: ['Denim', 'Menswear', 'Shoes'], balanceOwed: 0 },
]

function abbreviate(s: string) {
  return s.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()
}

function buildProducts(): Product[] {
  const rng = makeRng(303)
  return rows.map(([id, name, categoryId, price, cost, sizes, colors, code, brand, supplierId, description], pi) => {
    const variants: ProductVariant[] = []
    let n = 0
    for (const color of colors) {
      for (const size of sizes) {
        n++
        const mid = sizes.length > 2 && size === sizes[Math.floor(sizes.length / 2)]
        const stock: Record<string, number> = {}
        for (const b of shopIds) {
          let q = rng.int(0, mid ? 9 : 6)
          if (rng.chance(0.12)) q = 0
          stock[b] = q
        }
        variants.push({
          id: `${id}__${abbreviate(color)}_${size.replace(/\s/g, '')}`,
          size,
          color,
          sku: `NT-${code}-${abbreviate(color)}-${size.replace(/\s/g, '').toUpperCase()}`,
          barcode: ean13(`6001${String(500 + pi).padStart(3, '0')}${String(n).padStart(3, '0')}22`),
          stock,
        })
      }
    }
    return {
      id,
      name,
      categoryId,
      sku: `NT-${code}`,
      description,
      price,
      cost,
      unit: 'each',
      stock: {},
      reorderLevel: 2,
      reorderQty: 6,
      supplierId,
      image: `/products/${id}.jpg`,
      trackStock: true,
      active: true,
      variants,
      sizes,
      colors,
      brand,
    }
  })
}

const locations: Location[] = [
  {
    id: L.slv,
    name: "Sam Levy's Village",
    code: 'HRE-SLV',
    city: 'Harare',
    address: "Sam Levy's Village, Borrowdale, Harare",
    phone: '+263 77 200 4410',
    managerId: 'emp_nt_mgr',
    status: 'active',
    gateway: gateway('gw_nt_slv', "Sam Levy's Branch Server", '192.168.50.2', 'online'),
  },
  {
    id: L.jc,
    name: 'Joina City Mall',
    code: 'HRE-JNC',
    city: 'Harare',
    address: 'Joina City, Jason Moyo Ave, Harare',
    phone: '+263 77 200 4412',
    managerId: 'emp_nt_mgr2',
    status: 'active',
    gateway: gateway('gw_nt_jc', 'Joina City Local Gateway', '192.168.60.2', 'offline'),
  },
]

const devices: Device[] = [
  device({ id: 'dev_nt_slv', name: 'POS 01 · Womenswear Counter', hardwareId: 'PRS-5E11-C7A3', shopId: B.slv, platform: 'macOS', appVersion: '2.1.0', registeredAt: ago(150), lastSeenAt: minutesAgo(1), lastSyncAt: minutesAgo(4), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_nt_new', name: 'POS 02 · Fitting-room Tablet', hardwareId: 'PRS-A8C4-6E12', shopId: B.slv, status: 'pending', platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(0, 9), lastSeenAt: undefined, lastSyncAt: undefined, pendingTransactions: 0, pendingStockMovements: 0, pairingCode: '482 913', online: false, lan: 'unavailable', syncHistory: [] }),
  device({ id: 'dev_nt_men1', name: 'POS 01 · Menswear Counter', hardwareId: 'PRS-5E22-910D', shopId: B.slvMen, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(110), lastSeenAt: minutesAgo(3), lastSyncAt: minutesAgo(5), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_nt_jc', name: 'POS 01 · Joina Front Desk', hardwareId: 'PRS-0F9D-22B8', shopId: B.jc, platform: 'Windows', appVersion: '2.0.9', registeredAt: ago(95), lastSeenAt: minutesAgo(26), lastSyncAt: minutesAgo(31), pendingTransactions: 4, pendingStockMovements: 7, online: false, lan: 'unavailable' }),
  device({ id: 'dev_nt_jc2', name: 'POS 02 · Joina Express', hardwareId: 'PRS-0F9E-44C1', shopId: B.jc, platform: 'Windows', appVersion: '2.0.9', registeredAt: ago(80), lastSeenAt: minutesAgo(2), lastSyncAt: minutesAgo(6), pendingTransactions: 0, online: true, lan: 'unavailable' }),
]

function tillHistory(): TillSession[] {
  const rng = makeRng(88)
  const out: TillSession[] = []
  for (let d = 1; d <= 10; d++) {
    const sales = rng.int(150, 620) + rng.next()
    const variance = rng.pick([0, 0, 0, -5, 1])
    out.push({
      id: `till_nt_${d}`, tillName: 'POS 01 · Womenswear Counter', shopId: B.slv, deviceId: 'dev_nt_slv', cashierId: rng.pick(['emp_nt_c1', 'emp_nt_c2']),
      openedAt: ago(d, 8, 45), closedAt: ago(d, 18, 5), openingFloat: 30,
      movements: [ { id: `nm_${d}`, type: 'cash_sale', amount: Math.round(sales * 100) / 100, reason: 'Cash sales (summary)', createdAt: ago(d, 18), userId: 'emp_nt_c1' } ],
      countedCash: Math.round((30 + sales + variance) * 100) / 100, status: 'closed', sync: 'synced',
    })
  }
  return out
}

export function seedBoutique(): BusinessState {
  const products = buildProducts()
  return {
    business: {
      id: 'biz_nt',
      industry: 'boutique',
      name: 'Ndoro Threads',
      legalName: 'Ndoro Threads (Private) Limited',
      code: 'NDT',
      tagline: 'Contemporary African fashion',
      email: 'hello@ndorothreads.co.zw',
      phone: '+263 77 200 4410',
      address: "Shop 41, Sam Levy's Village, Borrowdale",
      city: 'Harare',
      country: 'Zimbabwe',
      timezone: 'Africa/Harare',
      vatNumber: '10133470',
      tin: '2001334702',
      baseCurrency: 'USD',
      zigRate: 26.8,
      taxRate: 0.15,
      pricesIncludeTax: true,
      enabledPayments: ['cash_usd', 'ecocash', 'innbucks', 'card', 'bank'],
      receiptFooter: 'Exchanges within 14 days with receipt and tags attached. Sale items are final.',
      settings: {
        deliveryEnabled: false,
        cleaningStatusEnabled: false,
        requireManagerForRefund: true,
        requireManagerForDiscountAbove: 20,
        allowNegativeStock: false,
        autoPrintReceipt: true,
        lowStockEmailAlerts: true,
      },
    },
    locations,
    shops: [
      { id: B.slv, locationId: L.slv, name: 'Shop 1 · Womenswear Gallery', kind: 'Womenswear Boutique', code: 'SLV1', city: 'Harare', address: "Unit 41, Sam Levy's Village", phone: '+263 77 200 4410', managerId: 'emp_nt_mgr', isMain: true, openingHours: 'Mon–Sat 09:00–18:00, Sun 10:00–14:00', status: 'active' },
      { id: B.slvMen, locationId: L.slv, name: 'Shop 2 · Menswear & Footwear', kind: 'Menswear & Shoes', code: 'SLV2', city: 'Harare', address: "Unit 42, Sam Levy's Village", phone: '+263 77 200 4411', managerId: 'emp_nt_mgr', isMain: false, openingHours: 'Mon–Sat 09:00–18:00, Sun 10:00–14:00', status: 'active' },
      { id: B.jc, locationId: L.jc, name: 'Shop 1 · Joina City Flagship', kind: 'Flagship Boutique', code: 'JNC1', city: 'Harare', address: 'Shop 118, Joina City, Jason Moyo Ave', phone: '+263 77 200 4412', managerId: 'emp_nt_mgr2', isMain: false, openingHours: 'Mon–Sat 08:30–17:30', status: 'active' },
    ],
    categories,
    products,
    modifierGroups: [],
    customers: seedCustomers(33, 'gmail.com'),
    suppliers,
    employees: [
      employee('emp_nt_owner', 'Rufaro Ndoro', 'owner', shopIds, '1111', { email: 'ndorothreads.co.zw', scope: 'business', locationIds: Object.values(L) }),
      employee('emp_nt_mgr', 'Anesu Mabika', 'manager', [B.slv, B.slvMen], '0000', { email: 'ndorothreads.co.zw', scope: 'location', locationIds: [L.slv] }),
      employee('emp_nt_mgr2', 'Kudzai Shumba', 'manager', [B.jc], '2222', { email: 'ndorothreads.co.zw', scope: 'location', locationIds: [L.jc] }),
      employee('emp_nt_c1', 'Ashley Mupfumi', 'cashier', [B.slv], '1234', { email: 'ndorothreads.co.zw', scope: 'shop' }),
      employee('emp_nt_c2', 'Tawanda Chigumba', 'cashier', [B.slv, B.slvMen, B.jc], '4321', { email: 'ndorothreads.co.zw', scope: 'shop' }),
      employee('emp_nt_stock', 'Mazvita Gondo', 'stock_clerk', [B.slv, B.slvMen], '9999', { email: 'ndorothreads.co.zw', scope: 'location', locationIds: [L.slv] }),
      employee('emp_nt_new_c', 'Vimbai Chikomo', 'cashier', [B.slv], '6060', { email: 'ndorothreads.co.zw', scope: 'shop', credentialsUpdatedAt: minutesAgo(1), lastActive: undefined }),
    ],
    devices,
    purchaseOrders: [
      { id: 'po_b1', number: 'PO-NDT-0087', supplierId: 'sup_bq_leather', shopId: B.slvMen, status: 'sent', createdAt: ago(3, 10), expectedAt: ago(-4), createdBy: 'emp_nt_mgr', lines: [ { productId: 'b_boots', variantId: products[11]!.variants![2]!.id, qtyOrdered: 6, qtyReceived: 0, unitCost: 38 }, { productId: 'b_boots', variantId: products[11]!.variants![3]!.id, qtyOrdered: 6, qtyReceived: 0, unitCost: 38 }, { productId: 'b_belt', variantId: products[15]!.variants![1]!.id, qtyOrdered: 10, qtyReceived: 0, unitCost: 7 } ] },
      { id: 'po_b2', number: 'PO-NDT-0086', supplierId: 'sup_bq_jhb', shopId: B.slv, status: 'received', createdAt: ago(14, 10), receivedAt: ago(7, 13), createdBy: 'emp_nt_owner', lines: [ { productId: 'b_mom_jeans', variantId: products[8]!.variants![2]!.id, qtyOrdered: 8, qtyReceived: 8, unitCost: 16 }, { productId: 'b_sneakers', variantId: products[12]!.variants![3]!.id, qtyOrdered: 6, qtyReceived: 6, unitCost: 13 } ] },
    ],
    stockMovements: [
      { id: 'bmv_p1', productId: 'b_wrap_dress', variantId: products[0]!.variants![1]!.id, shopId: B.jc, deviceId: 'dev_nt_jc', type: 'sale', qty: -1, balanceAfter: 2, reference: 'NDT-JNC1-001958', userId: 'emp_nt_c2', createdAt: minutesAgo(21), sync: 'pending' },
      { id: 'bmv_1', productId: 'b_wrap_dress', variantId: products[0]!.variants![2]!.id, shopId: B.slv, type: 'transfer_out', qty: -2, balanceAfter: 3, reference: 'TR-NDT-031', userId: 'emp_nt_mgr', createdAt: ago(1, 11), sync: 'synced' },
      { id: 'bmv_2', productId: 'b_mom_jeans', variantId: products[8]!.variants![2]!.id, shopId: B.slv, type: 'purchase_received', qty: 8, balanceAfter: 11, reference: 'PO-NDT-0086', userId: 'emp_nt_stock', createdAt: ago(7, 13), sync: 'synced' },
      { id: 'bmv_3', productId: 'b_tee', variantId: products[5]!.variants![1]!.id, shopId: B.jc, deviceId: 'dev_nt_jc', type: 'adjustment', qty: -1, balanceAfter: 4, reason: 'Damaged — make-up stain', userId: 'emp_nt_mgr2', createdAt: ago(2, 15), sync: 'synced' },
      { id: 'bmv_4', productId: 'b_linen_shirt', variantId: products[2]!.variants![7]!.id, shopId: B.slv, deviceId: 'dev_nt_slv', type: 'refund', qty: 1, balanceAfter: 5, reference: 'NDT-SLV1-001902', reason: 'Customer return — wrong size', userId: 'emp_nt_c1', createdAt: ago(3, 12), sync: 'synced' },
    ],
    transfers: [
      { id: 'btr_1', number: 'TR-NDT-031', fromShopId: B.slv, toShopId: B.jc, status: 'in_transit', createdAt: ago(1, 11), createdBy: 'emp_nt_mgr', lines: [ { productId: 'b_wrap_dress', variantId: products[0]!.variants![2]!.id, qty: 2 } ] },
    ],
    expenses: [
      { id: 'bex_1', date: ago(1, 9), shopId: B.slv, category: 'Rent', description: "December rental — Sam Levy's Unit 41", amount: 1650, method: 'bank', recordedBy: 'emp_nt_owner' },
      { id: 'bex_2', date: ago(4, 14), shopId: B.slvMen, category: 'Marketing', description: 'Instagram promotion — festive collection', amount: 120, method: 'card', recordedBy: 'emp_nt_owner' },
      { id: 'bex_3', date: ago(6, 10), shopId: B.jc, category: 'Packaging', description: 'Branded paper bags (500)', amount: 210, method: 'ecocash', recordedBy: 'emp_nt_mgr2' },
    ],
    transactions: [],
    heldSales: [],
    tables: [],
    orders: [],
    tillSessions: tillHistory(),
    counters: { receipt: 1960, order: 0, ticket: 0, po: 87, transfer: 31 },
  }
}

export const BOUTIQUE_POS_DEVICE = 'dev_nt_slv'
export const BOUTIQUE_POS_SHOP = B.slv
