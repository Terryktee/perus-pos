import type { Industry } from './types'

/**
 * Industry-specific terminology and feature flags.
 * All UI copy that differs between industries must come from here so the
 * three experiences stay consistent.
 */
export interface IndustryConfig {
  id: Industry
  label: string
  shortLabel: string
  description: string
  examples: string
  terms: {
    product: string
    products: string
    catalogue: string
    category: string
    sale: string
    checkout: string
    customer: string
  }
  features: {
    barcodes: boolean
    units: boolean
    variants: boolean
    modifiers: boolean
    tables: boolean
    kitchen: boolean
    orderTypes: boolean
    ingredients: boolean
    exchanges: boolean
  }
  /** Landing route for the desktop POS */
  posHome: string
}

export const INDUSTRIES: Record<Industry, IndustryConfig> = {
  retail: {
    id: 'retail',
    label: 'Retail / Grocery / Supermarket',
    shortLabel: 'Retail',
    description: 'Barcode scanning, fast checkout lanes, units of measure and stock reorder levels.',
    examples: 'Supermarkets, grocery stores, mini-marts, hardware and general dealers',
    terms: {
      product: 'Product',
      products: 'Products',
      catalogue: 'Product catalogue',
      category: 'Department',
      sale: 'Sale',
      checkout: 'Checkout',
      customer: 'Customer',
    },
    features: {
      barcodes: true,
      units: true,
      variants: false,
      modifiers: false,
      tables: false,
      kitchen: false,
      orderTypes: false,
      ingredients: false,
      exchanges: false,
    },
    posHome: '/pos/sale',
  },
  restaurant: {
    id: 'restaurant',
    label: 'Restaurant / Café / Takeaway',
    shortLabel: 'Restaurant',
    description: 'Menus with modifiers, table service, kitchen tickets and dine-in, takeaway or delivery orders.',
    examples: 'Restaurants, cafés, takeaways, fast food outlets and bars',
    terms: {
      product: 'Menu item',
      products: 'Menu',
      catalogue: 'Menu',
      category: 'Menu category',
      sale: 'Order',
      checkout: 'Order line',
      customer: 'Guest',
    },
    features: {
      barcodes: false,
      units: false,
      variants: false,
      modifiers: true,
      tables: true,
      kitchen: true,
      orderTypes: true,
      ingredients: true,
      exchanges: false,
    },
    posHome: '/pos/orders',
  },
  boutique: {
    id: 'boutique',
    label: 'Boutique / Clothing / Fashion',
    shortLabel: 'Boutique',
    description: 'Products with size and colour variants, variant-level stock and barcodes, exchanges and returns.',
    examples: 'Clothing boutiques, shoe stores, fashion and accessories retailers',
    terms: {
      product: 'Style',
      products: 'Products',
      catalogue: 'Collection',
      category: 'Category',
      sale: 'Sale',
      checkout: 'Checkout',
      customer: 'Customer',
    },
    features: {
      barcodes: true,
      units: false,
      variants: true,
      modifiers: false,
      tables: false,
      kitchen: false,
      orderTypes: false,
      ingredients: false,
      exchanges: true,
    },
    posHome: '/pos/sale',
  },
}

export function industry(i: Industry) {
  return INDUSTRIES[i]
}
