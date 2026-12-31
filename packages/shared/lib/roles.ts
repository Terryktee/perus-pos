import type { Role } from './types'

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  manager: 'Shop manager',
  supervisor: 'Supervisor',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen: 'Kitchen staff',
  stock_clerk: 'Stock clerk',
}
