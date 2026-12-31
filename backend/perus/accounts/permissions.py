"""Permission catalogue and role defaults.

The front ends use the same names: `packages/shared/lib/roles.ts` and `types.ts`.
"""

FRONTEND_PERMISSIONS = [
    "pos.sell",
    "pos.discount",
    "pos.refund",
    "pos.void",
    "pos.cash_out",
    "pos.open_till",
    "cloud.view_reports",
    "cloud.manage_products",
    "cloud.manage_inventory",
    "cloud.manage_employees",
    "cloud.manage_devices",
    "cloud.manage_settings",
]
BACKEND_PERMISSIONS = [
    "pos.price_override",
    "pos.credit_sale",
    "pos.approve",
    "pos.kitchen",
    "cloud.manage_customers",
    "cloud.manage_purchasing",
    "cloud.manage_payments",
    "cloud.manage_messaging",
    "cloud.manage_integrations",
    "cloud.view_audit",
    "cloud.manage_fiscalisation",
    "cloud.manage_subscription",
    "cloud.manage_intelligence",
]
ALL_PERMISSIONS = FRONTEND_PERMISSIONS + BACKEND_PERMISSIONS

_SUPERVISOR = [
    "pos.sell",
    "pos.discount",
    "pos.refund",
    "pos.void",
    "pos.cash_out",
    "pos.open_till",
    "pos.price_override",
    "pos.credit_sale",
    "pos.approve",
    "pos.kitchen",
    "cloud.view_reports",
    "cloud.manage_customers",
]
ROLE_PERMISSIONS = {
    "owner": ALL_PERMISSIONS,
    "manager": [
        *_SUPERVISOR,
        "cloud.manage_products",
        "cloud.manage_inventory",
        "cloud.manage_employees",
        "cloud.manage_purchasing",
        "cloud.view_audit",
        "cloud.manage_intelligence",
    ],
    "supervisor": _SUPERVISOR,
    "cashier": ["pos.sell", "pos.open_till"],
    "waiter": ["pos.sell"],
    "kitchen": ["pos.kitchen"],
    "stock_clerk": ["cloud.manage_inventory"],
}

# What an integration may be granted. Staff, device, key and settings administration is never delegated.
API_KEY_SCOPES = [
    "pos.sell",
    "cloud.view_reports",
    "cloud.manage_products",
    "cloud.manage_inventory",
    "cloud.manage_customers",
    "cloud.manage_purchasing",
    "cloud.manage_intelligence",
]
