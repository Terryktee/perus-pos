import type { BusinessState, Category, Device, Expense, Location, Product, PurchaseOrder, StockMovement, StockTransfer, Supplier, TillSession, Unit } from '../types'
import { ago, device, ean13, employee, gateway, makeRng, minutesAgo, seedCustomers, stockFor } from './common'

const L = { cbd: 'loc_kfm_cbd', bdl: 'loc_kfm_bdl', byo: 'loc_kfm_byo' }
const B = {
  cbd: 'sh_cbd',
  cbdBak: 'sh_cbd_bak',
  bdl: 'sh_borrowdale',
  byo: 'sh_bulawayo',
  byoButch: 'sh_byo_butch',
}
const shopIds = Object.values(B)

const categories: Category[] = [
  { id: 'cat_produce', name: 'Fresh Produce', color: '#3f9d5a' },
  { id: 'cat_bakery', name: 'Bakery', color: '#c98a2b' },
  { id: 'cat_dairy', name: 'Dairy & Eggs', color: '#5a8fd6' },
  { id: 'cat_meat', name: 'Meat & Poultry', color: '#c4574d' },
  { id: 'cat_pantry', name: 'Pantry & Staples', color: '#a0743f' },
  { id: 'cat_bev', name: 'Beverages', color: '#e0653a' },
  { id: 'cat_house', name: 'Household', color: '#4c8c9c' },
  { id: 'cat_care', name: 'Personal Care', color: '#9b6bb3' },
]

const suppliers: Supplier[] = [
  { id: 'sup_dairibord', name: 'Dairibord Zimbabwe', contactName: 'Memory Chari', phone: '+263 242 790 000', email: 'orders@dairibord.example', address: '1225 Rekayi Tangwena Ave, Harare', paymentTerms: '14 days', categories: ['Dairy & Eggs'], balanceOwed: 1840.5 },
  { id: 'sup_delta', name: 'Delta Beverages', contactName: 'Brian Mapfumo', phone: '+263 242 883 865', email: 'trade@delta.example', address: 'Sable House, Northridge Close, Harare', paymentTerms: '30 days', categories: ['Beverages'], balanceOwed: 3120 },
  { id: 'sup_natfoods', name: 'National Foods', contactName: 'Grace Tshuma', phone: '+263 242 621 000', email: 'sales@natfoods.example', address: '10 Stirling Rd, Workington, Harare', paymentTerms: '30 days', categories: ['Pantry & Staples'], balanceOwed: 5460.75 },
  { id: 'sup_irvines', name: "Irvine's Zimbabwe", contactName: 'Peter Nyoni', phone: '+263 242 575 101', email: 'orders@irvines.example', address: 'Lytton Rd, Harare', paymentTerms: '7 days', categories: ['Meat & Poultry', 'Dairy & Eggs'], balanceOwed: 920 },
  { id: 'sup_lobels', name: 'Lobels Bakery', contactName: 'Sarah Moyo', phone: '+263 242 751 320', email: 'dispatch@lobels.example', address: 'Coventry Rd, Harare', paymentTerms: 'Cash on delivery', categories: ['Bakery'], balanceOwed: 0 },
  { id: 'sup_mbare', name: 'Mbare Fresh Produce Co-op', contactName: 'Tonderai Gwena', phone: '+263 77 412 8890', email: 'tonderai@mbarefresh.example', address: 'Mbare Musika, Harare', paymentTerms: 'Cash on delivery', categories: ['Fresh Produce'], balanceOwed: 0 },
  { id: 'sup_household', name: 'Hygiene Supplies Zimbabwe', contactName: 'Lindiwe Khumalo', phone: '+263 292 266 410', email: 'orders@hygienezw.example', address: 'Belmont, Bulawayo', paymentTerms: '30 days', categories: ['Household', 'Personal Care'], balanceOwed: 1275.2 },
]

type Row = [id: string, name: string, cat: string, price: number, cost: number, unit: Unit, sup: string, reorder: number, opts?: Partial<Product>]

const rows: Row[] = [
  ['p_tomato', 'Tomatoes (loose)', 'cat_produce', 1.6, 0.9, 'kg', 'sup_mbare', 15, { soldByWeight: true }],
  ['p_banana', 'Bananas (loose)', 'cat_produce', 1.4, 0.75, 'kg', 'sup_mbare', 15, { soldByWeight: true }],
  ['p_onion', 'Onions (loose)', 'cat_produce', 1.3, 0.7, 'kg', 'sup_mbare', 15, { soldByWeight: true }],
  ['p_potato', 'Potatoes 7.5kg Pocket', 'cat_produce', 6.5, 4.2, 'pack', 'sup_mbare', 12],
  ['p_apple', 'Apples Golden Delicious 1.5kg', 'cat_produce', 3.2, 2.1, 'pack', 'sup_mbare', 10],
  ['p_rape', 'Rape Leaves Bunch', 'cat_produce', 0.5, 0.25, 'each', 'sup_mbare', 20],
  ['p_bread_white', 'Lobels White Bread 700g', 'cat_bakery', 1.1, 0.82, 'each', 'sup_lobels', 30],
  ['p_bread_brown', 'Lobels Brown Bread 700g', 'cat_bakery', 1.15, 0.85, 'each', 'sup_lobels', 25],
  ['p_rolls', 'Bread Rolls 6 Pack', 'cat_bakery', 1.0, 0.6, 'pack', 'sup_lobels', 20],
  ['p_scones', 'Fresh Scones 4 Pack', 'cat_bakery', 1.5, 0.8, 'pack', 'sup_lobels', 10],
  ['p_milk_steri', 'Dairibord Steri Milk 500ml', 'cat_dairy', 0.9, 0.62, 'each', 'sup_dairibord', 40],
  ['p_milk_fresh', 'Dairibord Fresh Milk 2L', 'cat_dairy', 2.6, 1.9, 'each', 'sup_dairibord', 24],
  ['p_maas', 'Lacto Sour Milk 500ml', 'cat_dairy', 0.95, 0.65, 'each', 'sup_dairibord', 24],
  ['p_eggs', "Irvine's Large Eggs 30s", 'cat_dairy', 5.5, 4.1, 'each', 'sup_irvines', 12],
  ['p_butter', 'Dairibord Butter 500g', 'cat_dairy', 4.2, 3.1, 'each', 'sup_dairibord', 10],
  ['p_cheese', 'Gouda Cheese', 'cat_dairy', 11.5, 7.8, 'kg', 'sup_dairibord', 4, { soldByWeight: true }],
  ['p_chicken', "Irvine's Whole Chicken", 'cat_meat', 6.8, 5.0, 'each', 'sup_irvines', 15],
  ['p_mince', 'Beef Mince (Butchery)', 'cat_meat', 7.5, 5.2, 'kg', 'sup_irvines', 8, { soldByWeight: true }],
  ['p_wors', 'Boerewors (Butchery)', 'cat_meat', 6.9, 4.6, 'kg', 'sup_irvines', 8, { soldByWeight: true }],
  ['p_polony', 'Colcom Polony 1kg', 'cat_meat', 3.4, 2.4, 'each', 'sup_irvines', 10],
  ['p_mealie', 'Gold Star Roller Meal 10kg', 'cat_pantry', 7.5, 5.9, 'each', 'sup_natfoods', 20],
  ['p_mealie5', 'Gold Star Roller Meal 5kg', 'cat_pantry', 4.0, 3.1, 'each', 'sup_natfoods', 20],
  ['p_oil', 'Zimgold Cooking Oil 2L', 'cat_pantry', 4.9, 3.8, 'each', 'sup_natfoods', 20],
  ['p_sugar', 'Star Brown Sugar 2kg', 'cat_pantry', 2.8, 2.1, 'each', 'sup_natfoods', 24],
  ['p_rice', 'Tastic Rice 2kg', 'cat_pantry', 3.5, 2.6, 'each', 'sup_natfoods', 18],
  ['p_flour', 'Pearl Cake Flour 2kg', 'cat_pantry', 2.4, 1.8, 'each', 'sup_natfoods', 18],
  ['p_beans', 'Cashel Valley Baked Beans 410g', 'cat_pantry', 1.25, 0.85, 'each', 'sup_natfoods', 30],
  ['p_peanut', 'Mama Mia Peanut Butter 375ml', 'cat_pantry', 2.3, 1.6, 'each', 'sup_natfoods', 12],
  ['p_cerevita', 'Cerevita Cereal 500g', 'cat_pantry', 3.1, 2.2, 'each', 'sup_natfoods', 10],
  ['p_tea', 'Tanganda Tea 100 Bags', 'cat_bev', 2.9, 2.0, 'each', 'sup_natfoods', 15],
  ['p_mazoe', 'Mazoe Orange Crush 2L', 'cat_bev', 4.5, 3.3, 'each', 'sup_delta', 24],
  ['p_coke2', 'Coca-Cola 2L', 'cat_bev', 2.2, 1.5, 'each', 'sup_delta', 36, { brand: 'Coca-Cola' }],
  ['p_coke330', 'Coca-Cola 330ml Can', 'cat_bev', 0.8, 0.5, 'each', 'sup_delta', 48, { brand: 'Coca-Cola' }],
  ['p_water', 'Aqua Still Water 500ml', 'cat_bev', 0.5, 0.28, 'each', 'sup_delta', 48],
  ['p_juice', 'Pfuko Mango Juice 1L', 'cat_bev', 1.8, 1.2, 'each', 'sup_delta', 18],
  ['p_maq', 'Maq Washing Powder 2kg', 'cat_house', 5.2, 3.9, 'each', 'sup_household', 12],
  ['p_dish', 'Sunlight Dishwashing Liquid 750ml', 'cat_house', 2.1, 1.5, 'each', 'sup_household', 15],
  ['p_bleach', 'Jik Bleach 750ml', 'cat_house', 1.6, 1.05, 'each', 'sup_household', 12],
  ['p_tissue', 'Toilet Tissue 9 Pack', 'cat_house', 4.5, 3.2, 'pack', 'sup_household', 15],
  ['p_candles', 'Household Candles 6 Pack', 'cat_house', 1.8, 1.1, 'pack', 'sup_household', 10],
  ['p_soap', 'Geisha Bath Soap 175g', 'cat_care', 0.75, 0.48, 'each', 'sup_household', 30],
  ['p_paste', 'Colgate Toothpaste 100ml', 'cat_care', 1.9, 1.3, 'each', 'sup_household', 18],
  ['p_vaseline', 'Vaseline Petroleum Jelly 250ml', 'cat_care', 3.2, 2.2, 'each', 'sup_household', 10],
  ['p_lotion', 'Nivea Body Lotion 400ml', 'cat_care', 5.9, 4.1, 'each', 'sup_household', 8],
]

function buildProducts(): Product[] {
  const rng = makeRng(101)
  return rows.map(([id, name, categoryId, price, cost, unit, supplierId, reorderLevel, opts], i) => {
    const weighted = unit === 'kg'
    const stock = stockFor(shopIds, rng, weighted ? 4 : 6, weighted ? 60 : 140)
    // Deliberate low / out-of-stock items for alerts
    if (i % 9 === 3) stock[B.cbd] = rng.int(0, reorderLevel - 1)
    if (i % 11 === 5) stock[B.byo] = 0
    if (i % 7 === 2) stock[B.bdl] = rng.int(1, Math.max(1, reorderLevel - 2))
    return {
      id,
      name,
      categoryId,
      sku: `KFM-${String(1001 + i)}`,
      barcode: weighted ? undefined : ean13(`6009${String(880000 + i * 37).padStart(6, '0')}${i % 10}0`),
      price,
      cost,
      unit,
      stock,
      reorderLevel,
      reorderQty: reorderLevel * 3,
      supplierId,
      trackStock: true,
      active: true,
      ...opts,
    }
  })
}

const locations: Location[] = [
  {
    id: L.cbd,
    name: 'Harare CBD Complex',
    code: 'HRE-CBD',
    city: 'Harare',
    address: '84 Samora Machel Ave, Harare',
    phone: '+263 242 704 551',
    managerId: 'emp_kfm_mgr',
    status: 'active',
    gateway: gateway('gw_kfm_cbd', 'Harare CBD Branch Server', '192.168.10.2', 'online'),
  },
  {
    id: L.bdl,
    name: "Borrowdale — Sam Levy's",
    code: 'HRE-BDL',
    city: 'Harare',
    address: "Sam Levy's Village, Borrowdale",
    phone: '+263 242 885 210',
    managerId: 'emp_kfm_mgr2',
    status: 'active',
    gateway: gateway('gw_kfm_bdl', 'Borrowdale Local Gateway', '192.168.20.2', 'online'),
  },
  {
    id: L.byo,
    name: 'Bulawayo — Fife Street',
    code: 'BYO-FIFE',
    city: 'Bulawayo',
    address: '113 Fife Street, Bulawayo',
    phone: '+263 292 260 774',
    managerId: 'emp_kfm_byo_mgr',
    status: 'active',
    gateway: gateway('gw_kfm_byo', 'Bulawayo Local Gateway', '192.168.30.2', 'online'),
  },
]

const devices: Device[] = [
  device({ id: 'dev_kfm_cbd1', name: 'POS 01 · Main Lane', hardwareId: 'PRS-7F3A-21C9', shopId: B.cbd, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(120), lastSeenAt: minutesAgo(1), lastSyncAt: minutesAgo(3), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_cbd2', name: 'POS 02 · Express Lane', hardwareId: 'PRS-9B12-77D0', shopId: B.cbd, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(118), lastSeenAt: minutesAgo(2), lastSyncAt: minutesAgo(6), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_cbd3', name: 'POS 03 · Bulk Counter', hardwareId: 'PRS-5D44-8E11', shopId: B.cbd, platform: 'Linux', appVersion: '2.1.0', registeredAt: ago(102), lastSeenAt: minutesAgo(4), lastSyncAt: minutesAgo(8), pendingTransactions: 1, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_bak1', name: 'POS 01 · Bakery Counter', hardwareId: 'PRS-2C88-41AA', shopId: B.cbdBak, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(95), lastSeenAt: minutesAgo(2), lastSyncAt: minutesAgo(5), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_bak2', name: 'POS 02 · Café Express', hardwareId: 'PRS-8E19-62BB', shopId: B.cbdBak, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(90), lastSeenAt: minutesAgo(7), lastSyncAt: minutesAgo(9), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_bdl1', name: 'POS 01 · Main Checkout', hardwareId: 'PRS-44E1-0A6B', shopId: B.bdl, platform: 'Windows', appVersion: '2.0.9', registeredAt: ago(90), lastSeenAt: minutesAgo(4), lastSyncAt: minutesAgo(11), pendingTransactions: 2, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_bdl2', name: 'POS 02 · Produce Lane', hardwareId: 'PRS-44E2-9F3C', shopId: B.bdl, platform: 'Windows', appVersion: '2.0.9', registeredAt: ago(85), lastSeenAt: minutesAgo(6), lastSyncAt: minutesAgo(14), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_kfm_byo1', name: 'POS 01 · Shop 1 Front', hardwareId: 'PRS-C0DE-5521', shopId: B.byo, platform: 'Linux', appVersion: '2.0.8', registeredAt: ago(60), lastSeenAt: minutesAgo(138), lastSyncAt: minutesAgo(141), pendingTransactions: 24, pendingStockMovements: 58, online: false, lan: 'connected' }),
  device({ id: 'dev_kfm_byo2', name: 'POS 02 · Shop 1 Express', hardwareId: 'PRS-C0DE-5522', shopId: B.byo, platform: 'Linux', appVersion: '2.0.8', registeredAt: ago(60), lastSeenAt: minutesAgo(138), lastSyncAt: minutesAgo(143), pendingTransactions: 13, pendingStockMovements: 31, online: false, lan: 'connected' }),
  device({ id: 'dev_kfm_byo3', name: 'POS 01 · Butchery Till', hardwareId: 'PRS-C0DE-9901', shopId: B.byoButch, platform: 'Windows', appVersion: '2.0.8', registeredAt: ago(58), lastSeenAt: minutesAgo(138), lastSyncAt: minutesAgo(140), pendingTransactions: 11, pendingStockMovements: 27, online: false, lan: 'connected' }),
  device({ id: 'dev_kfm_old', name: 'CBD · Old Back-office PC', kind: 'back_office', hardwareId: 'PRS-1111-AB09', shopId: B.cbd, status: 'revoked', platform: 'Windows', appVersion: '1.2.7', registeredAt: ago(300), lastSeenAt: ago(70), lastSyncAt: ago(70), pendingTransactions: 0, pendingStockMovements: 0, online: false, lan: 'unavailable' }),
]

function buildMovements(products: Product[]): StockMovement[] {
  const rng = makeRng(77)
  const types: StockMovement['type'][] = ['purchase_received', 'adjustment', 'wastage', 'transfer_out', 'transfer_in', 'stock_take']
  const out: StockMovement[] = []
  for (let i = 0; i < 42; i++) {
    const p = rng.pick(products)
    const type = rng.pick(types)
    const shopId = rng.pick(shopIds)
    const q = type === 'purchase_received' ? rng.int(12, 96) : type === 'transfer_in' ? rng.int(5, 24) : type === 'stock_take' ? rng.int(-4, 3) : -rng.int(1, 10)
    const shopDev = devices.find((d) => d.shopId === shopId && d.status === 'active')
    out.push({
      id: `mv_${i}`,
      productId: p.id,
      shopId,
      deviceId: type === 'purchase_received' || type.startsWith('transfer') ? undefined : shopDev?.id,
      type,
      qty: type === 'adjustment' ? (rng.chance(0.5) ? q : -q) : q,
      balanceAfter: p.stock[shopId] ?? 0,
      reference: type === 'purchase_received' ? `PO-KFM-${1040 + (i % 8)}` : type.startsWith('transfer') ? `TR-KFM-${210 + (i % 5)}` : undefined,
      reason: type === 'wastage' ? rng.pick(['Expired', 'Damaged in store', 'Spoiled']) : type === 'adjustment' ? rng.pick(['Count correction', 'Found in storeroom', 'Damaged packaging']) : undefined,
      userId: rng.pick(['emp_kfm_mgr', 'emp_kfm_stock', 'emp_kfm_mgr2']),
      createdAt: ago(rng.int(0, 25), rng.int(7, 18), rng.int(0, 59)),
      sync: 'synced',
    })
  }
  // Seed a few pending offline movements from the offline Bulawayo terminals so the ledger visibly distinguishes confirmed vs pending projections
  const pendingSeed: StockMovement[] = [
    { id: 'mv_byo_p1', productId: 'p_bread_white', shopId: B.byo, deviceId: 'dev_kfm_byo1', type: 'sale', qty: -6, balanceAfter: products.find((x) => x.id === 'p_bread_white')?.stock[B.byo] ?? 12, reference: 'KFM-BYO1-004198', userId: 'emp_kfm_byo_c1', createdAt: minutesAgo(34), sync: 'pending' },
    { id: 'mv_byo_p2', productId: 'p_oil', shopId: B.byo, deviceId: 'dev_kfm_byo2', type: 'sale', qty: -3, balanceAfter: products.find((x) => x.id === 'p_oil')?.stock[B.byo] ?? 18, reference: 'KFM-BYO1-004201', userId: 'emp_kfm_byo_c1', createdAt: minutesAgo(19), sync: 'pending' },
    { id: 'mv_byo_p3', productId: 'p_mince', shopId: B.byoButch, deviceId: 'dev_kfm_byo3', type: 'sale', qty: -4.5, balanceAfter: products.find((x) => x.id === 'p_mince')?.stock[B.byoButch] ?? 10, reference: 'KFM-BYO2-001104', userId: 'emp_kfm_byo_mgr', createdAt: minutesAgo(12), sync: 'pending' },
  ]
  return [...pendingSeed, ...out].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

const purchaseOrders: PurchaseOrder[] = [
  { id: 'po_1', number: 'PO-KFM-1048', supplierId: 'sup_dairibord', shopId: B.cbd, status: 'sent', createdAt: ago(1, 9), expectedAt: ago(-1, 8), createdBy: 'emp_kfm_mgr', lines: [ { productId: 'p_milk_steri', qtyOrdered: 240, qtyReceived: 0, unitCost: 0.62 }, { productId: 'p_milk_fresh', qtyOrdered: 60, qtyReceived: 0, unitCost: 1.9 }, { productId: 'p_butter', qtyOrdered: 24, qtyReceived: 0, unitCost: 3.1 } ] },
  { id: 'po_2', number: 'PO-KFM-1047', supplierId: 'sup_natfoods', shopId: B.cbd, status: 'partially_received', createdAt: ago(4, 11), expectedAt: ago(2), createdBy: 'emp_kfm_mgr', lines: [ { productId: 'p_mealie', qtyOrdered: 100, qtyReceived: 100, unitCost: 5.9 }, { productId: 'p_oil', qtyOrdered: 80, qtyReceived: 48, unitCost: 3.8 }, { productId: 'p_rice', qtyOrdered: 60, qtyReceived: 0, unitCost: 2.6 } ] },
  { id: 'po_3', number: 'PO-KFM-1046', supplierId: 'sup_delta', shopId: B.bdl, status: 'received', createdAt: ago(6, 10), expectedAt: ago(4), receivedAt: ago(4, 14), createdBy: 'emp_kfm_mgr2', lines: [ { productId: 'p_coke2', qtyOrdered: 144, qtyReceived: 144, unitCost: 1.5 }, { productId: 'p_mazoe', qtyOrdered: 48, qtyReceived: 48, unitCost: 3.3 }, { productId: 'p_water', qtyOrdered: 240, qtyReceived: 240, unitCost: 0.28 } ] },
  { id: 'po_4', number: 'PO-KFM-1045', supplierId: 'sup_household', shopId: B.byo, status: 'received', createdAt: ago(9, 9), receivedAt: ago(6, 12), createdBy: 'emp_kfm_byo_mgr', lines: [ { productId: 'p_maq', qtyOrdered: 36, qtyReceived: 36, unitCost: 3.9 }, { productId: 'p_soap', qtyOrdered: 144, qtyReceived: 140, unitCost: 0.48 } ] },
  { id: 'po_5', number: 'PO-KFM-1049', supplierId: 'sup_irvines', shopId: B.byoButch, status: 'draft', createdAt: ago(0, 8), createdBy: 'emp_kfm_stock', lines: [ { productId: 'p_eggs', qtyOrdered: 40, qtyReceived: 0, unitCost: 4.1 }, { productId: 'p_chicken', qtyOrdered: 60, qtyReceived: 0, unitCost: 5.0 } ] },
]

const transfers: StockTransfer[] = [
  { id: 'tr_1', number: 'TR-KFM-214', fromShopId: B.cbd, toShopId: B.byo, status: 'in_transit', createdAt: ago(1, 15), createdBy: 'emp_kfm_mgr', lines: [ { productId: 'p_oil', qty: 24 }, { productId: 'p_sugar', qty: 36 } ] },
  { id: 'tr_2', number: 'TR-KFM-213', fromShopId: B.cbd, toShopId: B.cbdBak, status: 'received', createdAt: ago(5, 10), receivedAt: ago(5, 16), createdBy: 'emp_kfm_mgr', lines: [ { productId: 'p_flour', qty: 20 }, { productId: 'p_butter', qty: 12 } ] },
]

const expenses: Expense[] = [
  { id: 'ex_1', date: ago(0, 8), shopId: B.cbd, category: 'Utilities', description: 'ZESA prepaid electricity tokens', amount: 120, method: 'ecocash', recordedBy: 'emp_kfm_mgr' },
  { id: 'ex_2', date: ago(1, 12), shopId: B.cbd, category: 'Fuel', description: 'Diesel for standby generator (40L)', amount: 66, method: 'cash_usd', recordedBy: 'emp_kfm_mgr' },
  { id: 'ex_3', date: ago(2, 10), shopId: B.bdl, category: 'Rent', description: "December shop rental — Sam Levy's", amount: 2400, method: 'bank', recordedBy: 'emp_kfm_owner' },
  { id: 'ex_4', date: ago(3, 9), shopId: B.byo, category: 'Transport', description: 'Delivery truck hire — Harare to Bulawayo', amount: 180, method: 'bank', recordedBy: 'emp_kfm_mgr' },
  { id: 'ex_5', date: ago(4, 16), shopId: B.cbdBak, category: 'Cleaning', description: 'Bakery hygiene & packaging supplies', amount: 42.5, method: 'cash_usd', recordedBy: 'emp_kfm_sup' },
  { id: 'ex_6', date: ago(6, 11), shopId: B.byoButch, category: 'Maintenance', description: 'Cold-room compressor service', amount: 210, method: 'cash_usd', recordedBy: 'emp_kfm_byo_mgr' },
  { id: 'ex_7', date: ago(9, 10), shopId: B.bdl, category: 'Wages', description: 'Casual packers (weekend)', amount: 150, method: 'cash_usd', recordedBy: 'emp_kfm_mgr2' },
  { id: 'ex_8', date: ago(12, 14), shopId: B.cbd, category: 'Internet', description: 'Fibre broadband — monthly', amount: 75, method: 'bank', recordedBy: 'emp_kfm_owner' },
]

function tillHistory(): TillSession[] {
  const rng = makeRng(55)
  const cashiers = ['emp_kfm_c1', 'emp_kfm_c2', 'emp_kfm_c3']
  const out: TillSession[] = []
  for (let d = 1; d <= 10; d++) {
    cashiers.forEach((c, i) => {
      const float = 50
      const sales = rng.int(380, 960) + rng.next()
      const payout = rng.chance(0.4) ? rng.int(5, 40) : 0
      const expected = float + sales - payout
      const variance = rng.pick([0, 0, 0, -1, 0.5, -5, 2, -12.5])
      out.push({
        id: `till_h_${d}_${i}`,
        tillName: i === 2 ? 'POS 01 · Main Checkout' : `POS 0${i + 1} · ${i === 0 ? 'Main Lane' : 'Express Lane'}`,
        shopId: i === 2 ? B.bdl : B.cbd,
        deviceId: i === 2 ? 'dev_kfm_bdl1' : i === 0 ? 'dev_kfm_cbd1' : 'dev_kfm_cbd2',
        cashierId: c,
        openedAt: ago(d, 7, 30),
        closedAt: ago(d, 18, 10),
        openingFloat: float,
        movements: [
          { id: `m_${d}_${i}_s`, type: 'cash_sale', amount: Math.round(sales * 100) / 100, reason: 'Cash sales (summary)', createdAt: ago(d, 18), userId: c },
          ...(payout ? [{ id: `m_${d}_${i}_p`, type: 'pay_out' as const, amount: payout, reason: rng.pick(['Bread delivery COD', 'Cleaning supplies', 'Staff transport']), createdAt: ago(d, 12), userId: c }] : []),
        ],
        countedCash: Math.round((expected + variance) * 100) / 100,
        status: 'closed',
        sync: 'synced',
      })
    })
  }
  return out
}

export function seedRetail(): BusinessState {
  const products = buildProducts()
  return {
    business: {
      id: 'biz_kfm',
      industry: 'retail',
      name: 'Kudu FreshMart',
      legalName: 'Kudu FreshMart (Private) Limited',
      code: 'KFM',
      tagline: 'Fresh every day',
      email: 'accounts@kudufreshmart.co.zw',
      phone: '+263 242 704 551',
      address: '84 Samora Machel Avenue',
      city: 'Harare',
      country: 'Zimbabwe',
      timezone: 'Africa/Harare',
      vatNumber: '10045872',
      tin: '2000458721',
      baseCurrency: 'USD',
      zigRate: 26.8,
      taxRate: 0.15,
      pricesIncludeTax: true,
      enabledPayments: ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card'],
      receiptFooter: 'Thank you for shopping at Kudu FreshMart. Goods exchanged within 7 days with receipt.',
      settings: {
        deliveryEnabled: false,
        cleaningStatusEnabled: false,
        requireManagerForRefund: true,
        requireManagerForDiscountAbove: 10,
        allowNegativeStock: false,
        autoPrintReceipt: true,
        lowStockEmailAlerts: true,
      },
    },
    locations,
    shops: [
      { id: B.cbd, locationId: L.cbd, name: 'Shop 1 · Main Supermarket', kind: 'Supermarket', code: 'HRE1', city: 'Harare', address: 'Ground Floor, 84 Samora Machel Ave', phone: '+263 242 704 551', managerId: 'emp_kfm_mgr', isMain: true, openingHours: 'Mon–Sun 07:30–20:00', status: 'active' },
      { id: B.cbdBak, locationId: L.cbd, name: 'Shop 2 · Bakery & Express', kind: 'Bakery & Express', code: 'HRE2', city: 'Harare', address: 'Street Front Unit B, 84 Samora Machel Ave', phone: '+263 242 704 552', managerId: 'emp_kfm_sup', isMain: false, openingHours: 'Mon–Sun 06:30–19:00', status: 'active' },
      { id: B.bdl, locationId: L.bdl, name: "Shop 1 · Sam Levy's Grocery", kind: 'Grocery', code: 'BDL1', city: 'Harare', address: "Unit 22, Sam Levy's Village", phone: '+263 242 885 210', managerId: 'emp_kfm_mgr2', isMain: false, openingHours: 'Mon–Sun 08:00–19:00', status: 'active' },
      { id: B.byo, locationId: L.byo, name: 'Shop 1 · Bulawayo Supermarket', kind: 'Supermarket', code: 'BYO1', city: 'Bulawayo', address: 'Unit 1, 113 Fife Street', phone: '+263 292 260 774', managerId: 'emp_kfm_byo_mgr', isMain: false, openingHours: 'Mon–Sat 07:30–18:30', status: 'active' },
      { id: B.byoButch, locationId: L.byo, name: 'Shop 2 · Butchery & Deli', kind: 'Butchery & Deli', code: 'BYO2', city: 'Bulawayo', address: 'Unit 2, 113 Fife Street', phone: '+263 292 260 775', managerId: 'emp_kfm_byo_mgr', isMain: false, openingHours: 'Mon–Sat 07:30–18:00', status: 'active' },
    ],
    categories,
    products,
    modifierGroups: [],
    customers: seedCustomers(11, 'gmail.com'),
    suppliers,
    employees: [
      employee('emp_kfm_owner', 'Tafadzwa Mukono', 'owner', shopIds, '1111', { email: 'kudufreshmart.co.zw', scope: 'business', locationIds: Object.values(L) }),
      employee('emp_kfm_mgr', 'Ruvimbo Chirwa', 'manager', [B.cbd, B.cbdBak], '0000', { email: 'kudufreshmart.co.zw', scope: 'location', locationIds: [L.cbd] }),
      employee('emp_kfm_mgr2', 'Simbarashe Ndoro', 'manager', [B.bdl], '2222', { email: 'kudufreshmart.co.zw', scope: 'location', locationIds: [L.bdl] }),
      employee('emp_kfm_byo_mgr', 'Mthokozisi Nkomo', 'manager', [B.byo, B.byoButch], '6666', { email: 'kudufreshmart.co.zw', scope: 'location', locationIds: [L.byo] }),
      employee('emp_kfm_sup', 'Precious Mlambo', 'supervisor', [B.cbd, B.cbdBak], '3333', { email: 'kudufreshmart.co.zw', scope: 'shop' }),
      employee('emp_kfm_c1', 'Tariro Nyathi', 'cashier', [B.cbd], '1234', { email: 'kudufreshmart.co.zw', scope: 'shop' }),
      employee('emp_kfm_c2', 'Brian Chuma', 'cashier', [B.cbd], '4321', { email: 'kudufreshmart.co.zw', scope: 'device', deviceIds: ['dev_kfm_cbd1', 'dev_kfm_cbd2'] }),
      employee('emp_kfm_c3', 'Nokuthula Dube', 'cashier', [B.bdl], '5678', { email: 'kudufreshmart.co.zw', scope: 'shop' }),
      employee('emp_kfm_byo_c1', 'Bongani Ncube', 'cashier', [B.byo], '2580', { email: 'kudufreshmart.co.zw', scope: 'shop' }),
      employee('emp_kfm_stock', 'Joseph Marufu', 'stock_clerk', [B.cbd, B.cbdBak], '9999', { email: 'kudufreshmart.co.zw', scope: 'location', locationIds: [L.cbd] }),
      // Freshly created cashier whose credentials have NOT yet synced to POS 01 (updated 1 min ago vs lastSync 3 min ago)
      employee('emp_kfm_new_c', 'Kudzai Chikwanda', 'cashier', [B.cbd], '8080', { email: 'kudufreshmart.co.zw', scope: 'shop', status: 'active', credentialsUpdatedAt: minutesAgo(1), lastActive: undefined }),
      employee('emp_kfm_inv', 'Sandra Hove', 'cashier', [B.byo], '7777', { email: 'kudufreshmart.co.zw', scope: 'shop', status: 'invited', lastActive: undefined, credentialsUpdatedAt: minutesAgo(5) }),
    ],
    devices,
    purchaseOrders,
    stockMovements: buildMovements(products),
    transfers,
    expenses,
    transactions: [],
    heldSales: [],
    tables: [],
    orders: [],
    tillSessions: tillHistory(),
    counters: { receipt: 4210, order: 0, ticket: 0, po: 1049, transfer: 214 },
  }
}

export const RETAIL_POS_DEVICE = 'dev_kfm_cbd1'
export const RETAIL_POS_SHOP = B.cbd
