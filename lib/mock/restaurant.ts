import type { BusinessState, Category, Device, Location, ModifierGroup, OrderItem, Product, RestaurantOrder, RestaurantTable, Supplier, TillSession, Unit } from '../types'
import { ago, device, employee, gateway, makeRng, minutesAgo, seedCustomers, stockFor } from './common'

const L = { avd: 'loc_mgc_avd', byo: 'loc_mgc_byo' }
const B = { avd: 'sh_avondale', avdCafe: 'sh_avd_cafe', byo: 'sh_suburbs' }
const shopIds = Object.values(B)

const categories: Category[] = [
  { id: 'mc_breakfast', name: 'Breakfast', color: '#d39a2c' },
  { id: 'mc_traditional', name: 'Traditional', color: '#a8643a' },
  { id: 'mc_grills', name: 'Grills', color: '#c4574d' },
  { id: 'mc_burgers', name: 'Burgers & Wraps', color: '#d9773a' },
  { id: 'mc_sides', name: 'Sides & Salads', color: '#4f9a5e' },
  { id: 'mc_desserts', name: 'Desserts', color: '#b06a9c' },
  { id: 'mc_hot', name: 'Hot Drinks', color: '#7a5640' },
  { id: 'mc_cold', name: 'Cold Drinks', color: '#3f88c5' },
  { id: 'mc_ingredients', name: 'Ingredients (stock)', color: '#7a7ea8' },
]

const modifierGroups: ModifierGroup[] = [
  { id: 'mg_doneness', name: 'Doneness', selection: 'single', required: true, options: [ { id: 'mo_rare', name: 'Rare', price: 0 }, { id: 'mo_medrare', name: 'Medium rare', price: 0 }, { id: 'mo_med', name: 'Medium', price: 0 }, { id: 'mo_well', name: 'Well done', price: 0 } ] },
  { id: 'mg_side', name: 'Choice of side', selection: 'single', required: true, options: [ { id: 'mo_chips', name: 'Chips', price: 0 }, { id: 'mo_sadza', name: 'Sadza', price: 0 }, { id: 'mo_rice', name: 'Rice', price: 0 }, { id: 'mo_salad', name: 'Side salad', price: 0 }, { id: 'mo_veg', name: 'Seasonal vegetables', price: 0.5 } ] },
  { id: 'mg_sauce', name: 'Sauce', selection: 'single', required: false, options: [ { id: 'mo_peri_mild', name: 'Peri-peri (mild)', price: 0 }, { id: 'mo_peri_hot', name: 'Peri-peri (hot)', price: 0 }, { id: 'mo_mushroom', name: 'Mushroom sauce', price: 1.0 }, { id: 'mo_pepper', name: 'Pepper sauce', price: 1.0 } ] },
  { id: 'mg_burger_addons', name: 'Add-ons', selection: 'multiple', required: false, options: [ { id: 'mo_cheese', name: 'Extra cheese', price: 0.8 }, { id: 'mo_bacon', name: 'Bacon', price: 1.2 }, { id: 'mo_egg', name: 'Fried egg', price: 0.6 }, { id: 'mo_avo', name: 'Avocado', price: 1.0 }, { id: 'mo_jalapeno', name: 'Jalapeños', price: 0.5 } ] },
  { id: 'mg_relish', name: 'Relish', selection: 'multiple', required: false, options: [ { id: 'mo_chakalaka', name: 'Chakalaka', price: 0 }, { id: 'mo_covo', name: 'Covo (greens)', price: 0.5 }, { id: 'mo_tomato_relish', name: 'Tomato & onion relish', price: 0 } ] },
  { id: 'mg_milk', name: 'Milk', selection: 'single', required: false, options: [ { id: 'mo_fullcream', name: 'Full cream', price: 0 }, { id: 'mo_lowfat', name: 'Low fat', price: 0 }, { id: 'mo_oat', name: 'Oat milk', price: 0.6 } ] },
  { id: 'mg_coffee_size', name: 'Size', selection: 'single', required: true, options: [ { id: 'mo_reg', name: 'Regular', price: 0 }, { id: 'mo_large', name: 'Large', price: 0.8 } ] },
  { id: 'mg_chips_size', name: 'Portion', selection: 'single', required: true, options: [ { id: 'mo_small', name: 'Regular', price: 0 }, { id: 'mo_big', name: 'Large', price: 1.0 } ] },
  { id: 'mg_ice', name: 'Ice', selection: 'single', required: false, options: [ { id: 'mo_ice', name: 'With ice', price: 0 }, { id: 'mo_noice', name: 'No ice', price: 0 } ] },
]

type Row = [id: string, name: string, cat: string, price: number, cost: number, mods: string[], station: Product['prepStation'], desc: string, ingr?: [string, number, Unit][]]

const menu: Row[] = [
  ['m_full_breakfast', 'Msasa Full Breakfast', 'mc_breakfast', 7.5, 2.9, ['mg_sauce'], 'kitchen', 'Two eggs, boerewors, bacon, grilled tomato, baked beans and toast', [['i_eggs', 2, 'each'], ['i_wors', 0.1, 'kg']]],
  ['m_omelette', 'Three-egg Omelette', 'mc_breakfast', 5.0, 1.6, ['mg_burger_addons'], 'kitchen', 'Cheese, tomato and onion, served with toast', [['i_eggs', 3, 'each']]],
  ['m_pancakes', 'Pancake Stack', 'mc_breakfast', 4.5, 1.2, [], 'kitchen', 'Three pancakes with syrup and cream'],
  ['m_sadza_beef', 'Sadza & Beef Stew', 'mc_traditional', 6.0, 2.3, ['mg_relish'], 'kitchen', 'Slow-cooked beef stew, white sadza and covo', [['i_mealie', 0.25, 'kg'], ['i_beef', 0.2, 'kg']]],
  ['m_sadza_roadrunner', 'Sadza & Road Runner', 'mc_traditional', 7.5, 3.0, ['mg_relish'], 'kitchen', 'Free-range village chicken stew with sadza', [['i_mealie', 0.25, 'kg'], ['i_chicken', 0.5, 'each']]],
  ['m_sadza_matemba', 'Sadza & Matemba', 'mc_traditional', 5.0, 1.7, ['mg_relish'], 'kitchen', 'Dried kapenta in tomato and onion with sadza', [['i_mealie', 0.25, 'kg']]],
  ['m_oxtail', 'Oxtail Stew', 'mc_traditional', 9.5, 4.1, ['mg_side'], 'kitchen', 'Braised oxtail in rich gravy'],
  ['m_tbone', 'T-Bone Steak 350g', 'mc_grills', 14.0, 6.2, ['mg_doneness', 'mg_side', 'mg_sauce'], 'grill', 'Flame-grilled, basted with house marinade', [['i_beef', 0.35, 'kg']]],
  ['m_rump', 'Rump Steak 250g', 'mc_grills', 11.5, 5.0, ['mg_doneness', 'mg_side', 'mg_sauce'], 'grill', 'Lean rump, char-grilled', [['i_beef', 0.25, 'kg']]],
  ['m_half_chicken', 'Peri-Peri Half Chicken', 'mc_grills', 9.0, 3.4, ['mg_side', 'mg_sauce'], 'grill', 'Flame-grilled half chicken', [['i_chicken', 0.5, 'each']]],
  ['m_quarter_chicken', 'Peri-Peri Quarter Chicken', 'mc_grills', 5.5, 2.0, ['mg_side', 'mg_sauce'], 'grill', 'Leg and thigh quarter', [['i_chicken', 0.25, 'each']]],
  ['m_wors_platter', 'Boerewors Platter', 'mc_grills', 8.0, 3.1, ['mg_side'], 'grill', '300g boerewors with chakalaka', [['i_wors', 0.3, 'kg']]],
  ['m_beef_burger', 'Classic Beef Burger', 'mc_burgers', 7.0, 2.6, ['mg_burger_addons', 'mg_side'], 'grill', '180g beef patty, lettuce, tomato, house sauce', [['i_buns', 1, 'each'], ['i_beef', 0.18, 'kg']]],
  ['m_chicken_burger', 'Crispy Chicken Burger', 'mc_burgers', 6.5, 2.3, ['mg_burger_addons', 'mg_side'], 'kitchen', 'Buttermilk fried chicken, slaw, mayo', [['i_buns', 1, 'each']]],
  ['m_wrap', 'Grilled Chicken Wrap', 'mc_burgers', 6.0, 2.0, ['mg_sauce'], 'kitchen', 'Chicken strips, peppers, lettuce, peri mayo'],
  ['m_chips', 'Hand-cut Chips', 'mc_sides', 2.5, 0.6, ['mg_chips_size'], 'kitchen', 'Crispy chips with chip spice', [['i_potato', 0.3, 'kg']]],
  ['m_greek', 'Greek Salad', 'mc_sides', 5.0, 1.8, [], 'kitchen', 'Feta, olives, cucumber, tomato, red onion'],
  ['m_coleslaw', 'Creamy Coleslaw', 'mc_sides', 1.5, 0.4, [], 'kitchen', ''],
  ['m_malva', 'Malva Pudding', 'mc_desserts', 4.0, 1.1, [], 'kitchen', 'Warm with custard'],
  ['m_icecream', 'Vanilla Ice Cream', 'mc_desserts', 3.0, 0.8, [], 'kitchen', 'Two scoops with chocolate sauce'],
  ['m_cappuccino', 'Cappuccino', 'mc_hot', 2.8, 0.6, ['mg_coffee_size', 'mg_milk'], 'bar', 'Single-origin Chipinge beans', [['i_coffee', 0.018, 'kg'], ['i_milk', 0.15, 'litre']]],
  ['m_americano', 'Americano', 'mc_hot', 2.2, 0.4, ['mg_coffee_size'], 'bar', '', [['i_coffee', 0.018, 'kg']]],
  ['m_tea', 'Rooibos Tea', 'mc_hot', 1.8, 0.3, ['mg_milk'], 'bar', ''],
  ['m_hot_choc', 'Hot Chocolate', 'mc_hot', 3.0, 0.8, ['mg_milk'], 'bar', ''],
  ['m_mazoe', 'Mazoe Orange (glass)', 'mc_cold', 1.5, 0.35, ['mg_ice'], 'bar', ''],
  ['m_coke', 'Coca-Cola 330ml', 'mc_cold', 1.5, 0.5, ['mg_ice'], 'bar', ''],
  ['m_water', 'Still Water 500ml', 'mc_cold', 1.0, 0.28, [], 'bar', ''],
  ['m_zambezi', 'Zambezi Lager 340ml', 'mc_cold', 2.5, 1.1, [], 'bar', ''],
  ['m_smoothie', 'Mango & Banana Smoothie', 'mc_cold', 3.5, 1.1, [], 'bar', ''],
]

const ingredients: [string, string, number, Unit, number, string][] = [
  ['i_beef', 'Beef (assorted cuts)', 9.5, 'kg', 8, 'sup_rest_irvines'],
  ['i_chicken', 'Whole Chicken', 5.0, 'each', 20, 'sup_rest_irvines'],
  ['i_wors', 'Boerewors', 4.6, 'kg', 5, 'sup_rest_irvines'],
  ['i_eggs', 'Eggs', 0.15, 'each', 60, 'sup_rest_irvines'],
  ['i_mealie', 'Roller Meal', 0.75, 'kg', 25, 'sup_rest_fresh'],
  ['i_potato', 'Potatoes', 0.56, 'kg', 30, 'sup_rest_fresh'],
  ['i_buns', 'Burger Buns', 0.25, 'each', 40, 'sup_rest_fresh'],
  ['i_coffee', 'Coffee Beans (Chipinge)', 18.0, 'kg', 2, 'sup_rest_coffee'],
  ['i_milk', 'Fresh Milk', 1.0, 'litre', 10, 'sup_rest_fresh'],
]

const suppliers: Supplier[] = [
  { id: 'sup_rest_irvines', name: "Irvine's Zimbabwe", contactName: 'Peter Nyoni', phone: '+263 242 575 101', email: 'orders@irvines.example', address: 'Lytton Rd, Harare', paymentTerms: '7 days', categories: ['Meat & Poultry'], balanceOwed: 640 },
  { id: 'sup_rest_fresh', name: 'Fresh Fields Produce', contactName: 'Tonderai Gwena', phone: '+263 77 412 8890', email: 'orders@freshfields.example', address: 'Mbare Musika, Harare', paymentTerms: 'Cash on delivery', categories: ['Produce', 'Dry goods'], balanceOwed: 0 },
  { id: 'sup_rest_coffee', name: 'Chipinge Highlands Coffee', contactName: 'Agnes Sithole', phone: '+263 27 2299 410', email: 'trade@chipingecoffee.example', address: 'Chipinge', paymentTerms: '30 days', categories: ['Coffee'], balanceOwed: 360 },
  { id: 'sup_rest_delta', name: 'Delta Beverages', contactName: 'Brian Mapfumo', phone: '+263 242 883 865', email: 'trade@delta.example', address: 'Northridge Close, Harare', paymentTerms: '30 days', categories: ['Beverages'], balanceOwed: 812 },
]

function buildProducts(): Product[] {
  const rng = makeRng(202)
  const items: Product[] = menu.map(([id, name, categoryId, price, cost, mods, prepStation, description, ingr], i) => ({
    id,
    name,
    categoryId,
    sku: `MGC-${String(201 + i)}`,
    description,
    price,
    cost,
    unit: 'portion',
    stock: {},
    reorderLevel: 0,
    reorderQty: 0,
    trackStock: false,
    active: true,
    modifierGroupIds: mods,
    prepStation,
    ingredients: ingr?.map(([productId, qty, unit]) => ({ productId, qty, unit })),
  }))
  // A couple of bottled drinks are stock-tracked directly
  for (const id of ['m_coke', 'm_water', 'm_zambezi']) {
    const p = items.find((x) => x.id === id)!
    p.trackStock = true
    p.stock = stockFor(shopIds, rng, 6, 72)
    p.reorderLevel = 24
    p.reorderQty = 96
    p.supplierId = 'sup_rest_delta'
  }
  const ing: Product[] = ingredients.map(([id, name, cost, unit, reorder, supplierId], i) => ({
    id,
    name,
    categoryId: 'mc_ingredients',
    sku: `ING-${String(301 + i)}`,
    price: 0,
    cost,
    unit,
    stock: stockFor(shopIds, rng, Math.round(reorder * 0.5), reorder * 5),
    reorderLevel: reorder,
    reorderQty: reorder * 4,
    supplierId,
    trackStock: true,
    active: true,
    isIngredient: true,
  }))
  ing.find((x) => x.id === 'i_coffee')!.stock[B.avd] = 1.2
  ing.find((x) => x.id === 'i_buns')!.stock[B.avd] = 18
  return [...items, ...ing]
}

const tables: RestaurantTable[] = [
  { id: 't1', label: 'T1', area: 'Main Floor', seats: 2, shape: 'square', x: 0, y: 0, w: 2, h: 2, status: 'available' },
  { id: 't2', label: 'T2', area: 'Main Floor', seats: 2, shape: 'square', x: 3, y: 0, w: 2, h: 2, status: 'occupied' },
  { id: 't3', label: 'T3', area: 'Main Floor', seats: 4, shape: 'rect', x: 6, y: 0, w: 3, h: 2, status: 'occupied' },
  { id: 't4', label: 'T4', area: 'Main Floor', seats: 4, shape: 'rect', x: 0, y: 3, w: 3, h: 2, status: 'reserved', reservation: { name: 'Mrs Chikore', time: '13:00', guests: 4 } },
  { id: 't5', label: 'T5', area: 'Main Floor', seats: 6, shape: 'round', x: 4, y: 3, w: 3, h: 3, status: 'available' },
  { id: 't6', label: 'T6', area: 'Main Floor', seats: 4, shape: 'round', x: 8, y: 3, w: 2, h: 2, status: 'cleaning' },
  { id: 't7', label: 'T7', area: 'Main Floor', seats: 8, shape: 'rect', x: 0, y: 6, w: 4, h: 2, status: 'available' },
  { id: 't8', label: 'T8', area: 'Main Floor', seats: 2, shape: 'square', x: 8, y: 6, w: 2, h: 2, status: 'occupied' },
  { id: 'p1', label: 'P1', area: 'Patio', seats: 4, shape: 'round', x: 0, y: 0, w: 2, h: 2, status: 'occupied' },
  { id: 'p2', label: 'P2', area: 'Patio', seats: 4, shape: 'round', x: 3, y: 0, w: 2, h: 2, status: 'available' },
  { id: 'p3', label: 'P3', area: 'Patio', seats: 6, shape: 'rect', x: 6, y: 0, w: 3, h: 2, status: 'reserved', reservation: { name: 'Moyo party', time: '18:30', guests: 6 } },
  { id: 'p4', label: 'P4', area: 'Patio', seats: 2, shape: 'square', x: 0, y: 3, w: 2, h: 2, status: 'available' },
  { id: 'b1', label: 'B1', area: 'Bar', seats: 1, shape: 'round', x: 0, y: 0, w: 1, h: 1, status: 'available' },
  { id: 'b2', label: 'B2', area: 'Bar', seats: 1, shape: 'round', x: 2, y: 0, w: 1, h: 1, status: 'occupied' },
  { id: 'b3', label: 'B3', area: 'Bar', seats: 1, shape: 'round', x: 4, y: 0, w: 1, h: 1, status: 'available' },
]

function item(id: string, productId: string, name: string, price: number, qty: number, status: OrderItem['status'], ticketId: string | undefined, extra: Partial<OrderItem> = {}): OrderItem {
  return { id, productId, name, sku: '', unit: 'portion', unitPrice: price, qty, status, ticketId, ...extra }
}

function seedOrders(): { orders: RestaurantOrder[]; tables: RestaurantTable[] } {
  const orders: RestaurantOrder[] = [
    {
      id: 'ord_1', number: 1041, type: 'dine_in', tableId: 't2', guests: 2, waiterId: 'emp_mgc_w1', createdAt: minutesAgo(48), status: 'open',
      items: [
        item('oi_1a', 'm_tbone', 'T-Bone Steak 350g', 14, 1, 'ready', 'kt_1', { modifiers: [ { groupId: 'mg_doneness', optionId: 'mo_medrare', name: 'Medium rare', price: 0 }, { groupId: 'mg_side', optionId: 'mo_chips', name: 'Chips', price: 0 }, { groupId: 'mg_sauce', optionId: 'mo_pepper', name: 'Pepper sauce', price: 1 } ] }),
        item('oi_1b', 'm_sadza_beef', 'Sadza & Beef Stew', 6, 1, 'ready', 'kt_1'),
        item('oi_1c', 'm_zambezi', 'Zambezi Lager 340ml', 2.5, 2, 'completed', 'kt_1'),
      ],
      tickets: [ { id: 'kt_1', number: 301, orderId: 'ord_1', createdAt: minutesAgo(46), status: 'ready', itemIds: ['oi_1a', 'oi_1b', 'oi_1c'], startedAt: minutesAgo(40), readyAt: minutesAgo(6) } ],
    },
    {
      id: 'ord_2', number: 1042, type: 'dine_in', tableId: 't3', guests: 4, waiterId: 'emp_mgc_w2', createdAt: minutesAgo(22), status: 'open',
      items: [
        item('oi_2a', 'm_half_chicken', 'Peri-Peri Half Chicken', 9, 2, 'preparing', 'kt_2', { modifiers: [ { groupId: 'mg_side', optionId: 'mo_rice', name: 'Rice', price: 0 }, { groupId: 'mg_sauce', optionId: 'mo_peri_hot', name: 'Peri-peri (hot)', price: 0 } ] }),
        item('oi_2b', 'm_beef_burger', 'Classic Beef Burger', 7, 1, 'preparing', 'kt_2', { modifiers: [ { groupId: 'mg_burger_addons', optionId: 'mo_cheese', name: 'Extra cheese', price: 0.8 }, { groupId: 'mg_side', optionId: 'mo_chips', name: 'Chips', price: 0 } ], note: 'No onions please' }),
        item('oi_2c', 'm_greek', 'Greek Salad', 5, 1, 'preparing', 'kt_2'),
        item('oi_2d', 'm_mazoe', 'Mazoe Orange (glass)', 1.5, 4, 'completed', 'kt_2'),
      ],
      tickets: [ { id: 'kt_2', number: 302, orderId: 'ord_2', createdAt: minutesAgo(20), status: 'preparing', itemIds: ['oi_2a', 'oi_2b', 'oi_2c', 'oi_2d'], startedAt: minutesAgo(15) } ],
    },
    {
      id: 'ord_3', number: 1043, type: 'dine_in', tableId: 'p1', guests: 3, waiterId: 'emp_mgc_w1', createdAt: minutesAgo(9), status: 'open',
      items: [
        item('oi_3a', 'm_sadza_roadrunner', 'Sadza & Road Runner', 7.5, 2, 'new', 'kt_3', { modifiers: [ { groupId: 'mg_relish', optionId: 'mo_covo', name: 'Covo (greens)', price: 0.5 } ] }),
        item('oi_3b', 'm_wors_platter', 'Boerewors Platter', 8, 1, 'new', 'kt_3', { modifiers: [ { groupId: 'mg_side', optionId: 'mo_sadza', name: 'Sadza', price: 0 } ] }),
        item('oi_3c', 'm_coke', 'Coca-Cola 330ml', 1.5, 3, 'draft', undefined),
      ],
      tickets: [ { id: 'kt_3', number: 303, orderId: 'ord_3', createdAt: minutesAgo(7), status: 'new', itemIds: ['oi_3a', 'oi_3b'] } ],
    },
    {
      id: 'ord_4', number: 1044, type: 'dine_in', tableId: 't8', guests: 2, waiterId: 'emp_mgc_w2', createdAt: minutesAgo(64), status: 'open',
      items: [
        item('oi_4a', 'm_cappuccino', 'Cappuccino', 2.8, 2, 'completed', 'kt_4', { modifiers: [ { groupId: 'mg_coffee_size', optionId: 'mo_reg', name: 'Regular', price: 0 } ] }),
        item('oi_4b', 'm_malva', 'Malva Pudding', 4, 2, 'completed', 'kt_4'),
      ],
      tickets: [ { id: 'kt_4', number: 299, orderId: 'ord_4', createdAt: minutesAgo(60), status: 'completed', itemIds: ['oi_4a', 'oi_4b'], startedAt: minutesAgo(58), readyAt: minutesAgo(50), completedAt: minutesAgo(47) } ],
    },
    {
      id: 'ord_5', number: 1045, type: 'dine_in', tableId: 'b2', guests: 1, waiterId: 'emp_mgc_w1', createdAt: minutesAgo(15), status: 'open',
      items: [ item('oi_5a', 'm_zambezi', 'Zambezi Lager 340ml', 2.5, 1, 'completed', 'kt_5') ],
      tickets: [ { id: 'kt_5', number: 304, orderId: 'ord_5', createdAt: minutesAgo(15), status: 'completed', itemIds: ['oi_5a'], completedAt: minutesAgo(13) } ],
    },
    {
      id: 'ord_6', number: 1046, type: 'takeaway', customerName: 'Farai', customerPhone: '+263 77 318 2290', waiterId: 'emp_mgc_c1', createdAt: minutesAgo(12), status: 'open',
      items: [
        item('oi_6a', 'm_chicken_burger', 'Crispy Chicken Burger', 6.5, 2, 'preparing', 'kt_6', { modifiers: [ { groupId: 'mg_side', optionId: 'mo_chips', name: 'Chips', price: 0 } ] }),
        item('oi_6b', 'm_chips', 'Hand-cut Chips', 2.5, 1, 'preparing', 'kt_6', { modifiers: [ { groupId: 'mg_chips_size', optionId: 'mo_big', name: 'Large', price: 1 } ] }),
      ],
      tickets: [ { id: 'kt_6', number: 305, orderId: 'ord_6', createdAt: minutesAgo(11), status: 'preparing', itemIds: ['oi_6a', 'oi_6b'], startedAt: minutesAgo(8) } ],
    },
    {
      id: 'ord_7', number: 1047, type: 'collection', customerName: 'Nyasha M.', customerPhone: '+263 78 220 1934', waiterId: 'emp_mgc_c1', createdAt: minutesAgo(5), status: 'open', note: 'Collect at 12:45',
      items: [ item('oi_7a', 'm_quarter_chicken', 'Peri-Peri Quarter Chicken', 5.5, 3, 'new', 'kt_7', { modifiers: [ { groupId: 'mg_side', optionId: 'mo_chips', name: 'Chips', price: 0 }, { groupId: 'mg_sauce', optionId: 'mo_peri_mild', name: 'Peri-peri (mild)', price: 0 } ] }) ],
      tickets: [ { id: 'kt_7', number: 306, orderId: 'ord_7', createdAt: minutesAgo(4), status: 'new', itemIds: ['oi_7a'] } ],
    },
  ]
  const t = tables.map((tb) => {
    const o = orders.find((x) => x.tableId === tb.id)
    return o ? { ...tb, status: 'occupied' as const, orderId: o.id } : tb
  })
  return { orders, tables: t }
}

const locations: Location[] = [
  {
    id: L.avd,
    name: 'Avondale Complex',
    code: 'HRE-AVD',
    city: 'Harare',
    address: '12 King George Rd, Avondale',
    phone: '+263 242 336 120',
    managerId: 'emp_mgc_mgr',
    status: 'active',
    gateway: gateway('gw_mgc_avd', 'Avondale Branch Server', '192.168.40.2', 'online'),
  },
  {
    id: L.byo,
    name: 'Bulawayo Suburbs',
    code: 'BYO-SBS',
    city: 'Bulawayo',
    address: '4 Leander Ave, Suburbs',
    phone: '+263 292 230 411',
    managerId: 'emp_mgc_byo',
    status: 'active',
    // No local gateway — demonstrates standalone offline operation at a smaller site
  },
]

const devices: Device[] = [
  device({ id: 'dev_mgc_front', name: 'POS 01 · Front Counter', hardwareId: 'PRS-3A7C-9910', shopId: B.avd, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(80), lastSeenAt: minutesAgo(1), lastSyncAt: minutesAgo(2), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_mgc_floor', name: 'POS 02 · Floor Tablet', hardwareId: 'PRS-6B20-41FE', shopId: B.avd, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(78), lastSeenAt: minutesAgo(3), lastSyncAt: minutesAgo(5), pendingTransactions: 1, online: true, lan: 'connected' }),
  device({ id: 'dev_mgc_kds', name: 'KDS 01 · Main Kitchen', kind: 'kds', hardwareId: 'PRS-D1A5-0072', shopId: B.avd, platform: 'Linux', appVersion: '2.1.0', registeredAt: ago(78), lastSeenAt: minutesAgo(1), lastSyncAt: minutesAgo(1), pendingTransactions: 0, pendingStockMovements: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_mgc_cafe1', name: 'POS 01 · Café Takeaway', hardwareId: 'PRS-8F21-C410', shopId: B.avdCafe, platform: 'Windows', appVersion: '2.1.0', registeredAt: ago(55), lastSeenAt: minutesAgo(2), lastSyncAt: minutesAgo(4), pendingTransactions: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_mgc_cafe_kds', name: 'KDS 01 · Barista Pass', kind: 'kds', hardwareId: 'PRS-8F22-C411', shopId: B.avdCafe, platform: 'Linux', appVersion: '2.1.0', registeredAt: ago(55), lastSeenAt: minutesAgo(2), lastSyncAt: minutesAgo(4), pendingTransactions: 0, pendingStockMovements: 0, online: true, lan: 'connected' }),
  device({ id: 'dev_mgc_byo', name: 'POS 01 · Suburbs Counter', hardwareId: 'PRS-77F0-B3C2', shopId: B.byo, platform: 'Windows', appVersion: '2.0.7', registeredAt: ago(40), lastSeenAt: minutesAgo(52), lastSyncAt: minutesAgo(55), pendingTransactions: 9, pendingStockMovements: 18, online: false, lan: 'not_configured' }),
  device({ id: 'dev_mgc_byo_kds', name: 'KDS 01 · Suburbs Grill', kind: 'kds', hardwareId: 'PRS-77F1-B3C3', shopId: B.byo, platform: 'Linux', appVersion: '2.0.7', registeredAt: ago(40), lastSeenAt: minutesAgo(52), lastSyncAt: minutesAgo(55), pendingTransactions: 0, pendingStockMovements: 0, online: false, lan: 'not_configured' }),
]

function tillHistory(): TillSession[] {
  const rng = makeRng(66)
  const out: TillSession[] = []
  for (let d = 1; d <= 10; d++) {
    const sales = rng.int(420, 1100) + rng.next()
    const variance = rng.pick([0, 0, -2, 1, -8.5, 0, 3])
    out.push({
      id: `till_mgc_${d}`, tillName: 'POS 01 · Front Counter', shopId: B.avd, deviceId: 'dev_mgc_front', cashierId: rng.pick(['emp_mgc_c1', 'emp_mgc_sup']),
      openedAt: ago(d, 7), closedAt: ago(d, 22, 15), openingFloat: 40,
      movements: [ { id: `mm_${d}`, type: 'cash_sale', amount: Math.round(sales * 100) / 100, reason: 'Cash sales (summary)', createdAt: ago(d, 22), userId: 'emp_mgc_c1' } ],
      countedCash: Math.round((40 + sales + variance) * 100) / 100, status: 'closed', sync: 'synced',
    })
  }
  return out
}

export function seedRestaurant(): BusinessState {
  const { orders, tables: t } = seedOrders()
  return {
    business: {
      id: 'biz_mgc',
      industry: 'restaurant',
      name: 'Msasa Grill & Café',
      legalName: 'Msasa Hospitality (Private) Limited',
      code: 'MGC',
      tagline: 'Flame-grilled, made with heart',
      email: 'hello@msasagrill.co.zw',
      phone: '+263 242 336 120',
      address: '12 King George Road, Avondale',
      city: 'Harare',
      country: 'Zimbabwe',
      timezone: 'Africa/Harare',
      vatNumber: '10098812',
      tin: '2000988120',
      baseCurrency: 'USD',
      zigRate: 26.8,
      taxRate: 0.15,
      pricesIncludeTax: true,
      enabledPayments: ['cash_usd', 'cash_zig', 'ecocash', 'innbucks', 'card'],
      receiptFooter: 'Thank you for dining with us! Tips are shared with all staff.',
      settings: {
        deliveryEnabled: true,
        cleaningStatusEnabled: true,
        requireManagerForRefund: true,
        requireManagerForDiscountAbove: 15,
        allowNegativeStock: true,
        autoPrintReceipt: false,
        lowStockEmailAlerts: true,
      },
    },
    locations,
    shops: [
      { id: B.avd, locationId: L.avd, name: 'Shop 1 · Main Dining & Grill', kind: 'Full-Service Restaurant', code: 'AVD1', city: 'Harare', address: 'Main Pavilion, 12 King George Rd', phone: '+263 242 336 120', managerId: 'emp_mgc_mgr', isMain: true, openingHours: 'Mon–Sun 07:00–22:00', status: 'active' },
      { id: B.avdCafe, locationId: L.avd, name: 'Shop 2 · Courtyard Café & Takeaway', kind: 'Café & Takeaway', code: 'AVD2', city: 'Harare', address: 'Courtyard Kiosk, 12 King George Rd', phone: '+263 242 336 121', managerId: 'emp_mgc_sup', isMain: false, openingHours: 'Mon–Sun 06:30–18:00', status: 'active' },
      { id: B.byo, locationId: L.byo, name: 'Shop 1 · Suburbs Grill House', kind: 'Restaurant & Takeaway', code: 'SBS1', city: 'Bulawayo', address: '4 Leander Ave, Suburbs', phone: '+263 292 230 411', managerId: 'emp_mgc_byo', isMain: false, openingHours: 'Tue–Sun 11:00–22:00', status: 'active' },
    ],
    categories,
    products: buildProducts(),
    modifierGroups,
    customers: seedCustomers(22, 'outlook.com'),
    suppliers,
    employees: [
      employee('emp_mgc_owner', 'Chiedza Marange', 'owner', shopIds, '1111', { email: 'msasagrill.co.zw', scope: 'business', locationIds: Object.values(L) }),
      employee('emp_mgc_mgr', 'Kelvin Zvobgo', 'manager', [B.avd, B.avdCafe], '0000', { email: 'msasagrill.co.zw', scope: 'location', locationIds: [L.avd] }),
      employee('emp_mgc_sup', 'Fadzai Mapuranga', 'supervisor', [B.avd, B.avdCafe], '3333', { email: 'msasagrill.co.zw', scope: 'shop' }),
      employee('emp_mgc_c1', 'Ropafadzo Kanengoni', 'cashier', [B.avd], '1234', { email: 'msasagrill.co.zw', scope: 'shop' }),
      employee('emp_mgc_w1', 'Tapiwa Gora', 'waiter', [B.avd], '2468', { email: 'msasagrill.co.zw', scope: 'shop' }),
      employee('emp_mgc_w2', 'Melody Chinoda', 'waiter', [B.avd], '1357', { email: 'msasagrill.co.zw', scope: 'shop' }),
      employee('emp_mgc_chef', 'Lovemore Phiri', 'kitchen', [B.avd], '8888', { email: 'msasagrill.co.zw', scope: 'device', deviceIds: ['dev_mgc_kds', 'dev_mgc_front'] }),
      employee('emp_mgc_byo', 'Thandeka Moyo', 'manager', [B.byo], '2222', { email: 'msasagrill.co.zw', scope: 'location', locationIds: [L.byo] }),
      employee('emp_mgc_new_w', 'Tinashe Moyo', 'waiter', [B.avd], '5544', { email: 'msasagrill.co.zw', scope: 'shop', credentialsUpdatedAt: minutesAgo(1), lastActive: undefined }),
    ],
    devices,
    purchaseOrders: [
      { id: 'po_r1', number: 'PO-MGC-0311', supplierId: 'sup_rest_irvines', shopId: B.avd, status: 'sent', createdAt: ago(1, 9), expectedAt: ago(-1, 7), createdBy: 'emp_mgc_mgr', lines: [ { productId: 'i_chicken', qtyOrdered: 60, qtyReceived: 0, unitCost: 5 }, { productId: 'i_beef', qtyOrdered: 30, qtyReceived: 0, unitCost: 9.5 } ] },
      { id: 'po_r2', number: 'PO-MGC-0310', supplierId: 'sup_rest_coffee', shopId: B.avdCafe, status: 'received', createdAt: ago(8, 10), receivedAt: ago(5, 11), createdBy: 'emp_mgc_mgr', lines: [ { productId: 'i_coffee', qtyOrdered: 5, qtyReceived: 5, unitCost: 18 } ] },
      { id: 'po_r3', number: 'PO-MGC-0309', supplierId: 'sup_rest_delta', shopId: B.avd, status: 'received', createdAt: ago(10, 10), receivedAt: ago(9, 12), createdBy: 'emp_mgc_mgr', lines: [ { productId: 'm_coke', qtyOrdered: 96, qtyReceived: 96, unitCost: 0.5 }, { productId: 'm_zambezi', qtyOrdered: 72, qtyReceived: 72, unitCost: 1.1 } ] },
    ],
    stockMovements: [
      { id: 'rmv_1', productId: 'i_beef', shopId: B.avd, deviceId: 'dev_mgc_front', type: 'wastage', qty: -1.4, balanceAfter: 21.6, reason: 'Trimmings / spoilage', userId: 'emp_mgc_chef', createdAt: ago(0, 9, 20), sync: 'synced' },
      { id: 'rmv_2', productId: 'i_coffee', shopId: B.avdCafe, type: 'purchase_received', qty: 5, balanceAfter: 6.1, reference: 'PO-MGC-0310', userId: 'emp_mgc_mgr', createdAt: ago(5, 11), sync: 'synced' },
      { id: 'rmv_3', productId: 'i_chicken', shopId: B.avd, type: 'stock_take', qty: -2, balanceAfter: 34, reason: 'Weekly count', userId: 'emp_mgc_mgr', createdAt: ago(2, 21), sync: 'synced' },
      { id: 'rmv_4', productId: 'm_coke', shopId: B.avd, type: 'purchase_received', qty: 96, balanceAfter: 118, reference: 'PO-MGC-0309', userId: 'emp_mgc_mgr', createdAt: ago(9, 12), sync: 'synced' },
      { id: 'rmv_p1', productId: 'm_zambezi', shopId: B.byo, deviceId: 'dev_mgc_byo', type: 'sale', qty: -6, balanceAfter: 30, reference: 'MGC-SBS1-002194', userId: 'emp_mgc_byo', createdAt: minutesAgo(28), sync: 'pending' },
    ],
    transfers: [],
    expenses: [
      { id: 'rex_1', date: ago(0, 7), shopId: B.avd, category: 'Utilities', description: 'LP gas refill 48kg', amount: 95, method: 'cash_usd', recordedBy: 'emp_mgc_mgr' },
      { id: 'rex_2', date: ago(2, 10), shopId: B.avd, category: 'Rent', description: 'December rental', amount: 1800, method: 'bank', recordedBy: 'emp_mgc_owner' },
      { id: 'rex_3', date: ago(3, 15), shopId: B.avdCafe, category: 'Maintenance', description: 'Espresso machine descaling & service', amount: 140, method: 'ecocash', recordedBy: 'emp_mgc_mgr' },
      { id: 'rex_4', date: ago(5, 9), shopId: B.byo, category: 'Fuel', description: 'Generator diesel', amount: 54, method: 'cash_usd', recordedBy: 'emp_mgc_byo' },
    ],
    transactions: [],
    heldSales: [],
    tables: t,
    orders,
    tillSessions: tillHistory(),
    counters: { receipt: 2210, order: 1047, ticket: 306, po: 311, transfer: 0 },
  }
}

export const RESTAURANT_POS_DEVICE = 'dev_mgc_front'
export const RESTAURANT_POS_SHOP = B.avd
