# PERUS BACKEND — COMPLETE DJANGO IMPLEMENTATION

Act as the lead Django backend engineer.

Implement the complete Perus backend according to the approved architecture and existing repository.

Do not generate a second unrelated project. Work inside the existing repository and preserve all valid existing work.

## A. Django architecture

Build a modular Django monolith with clearly separated domain applications.

Suggested modules:

- core
- tenants
- accounts
- businesses
- branches
- shops
- devices
- permissions
- catalog
- inventory
- suppliers
- purchasing
- customers
- sales
- orders
- payments
- cash_management
- restaurants
- kitchen
- boutiques
- promotions
- loyalty
- taxation
- fiscalisation
- notifications
- messaging
- integrations
- intelligence
- analytics
- reporting
- synchronization
- audit
- subscriptions
- support

Evaluate whether Django Tenants is appropriate for schema-per-business tenancy.

If it is not appropriate, document and implement the alternative.

Do not create unnecessary Django apps simply to increase the number of modules.

## B. Authentication and permissions

Implement:
- Secure authentication.
- Business onboarding.
- User invitations.
- Password recovery.
- Role-based permissions.
- Branch-level permissions.
- Shop-level permissions.
- Device authentication.
- Session management.
- Device revocation.
- Audit logging.
- Secure token rotation.

## C. Product catalogue

Support:
- Product names.
- Descriptions.
- Product images.
- Barcodes.
- SKU.
- Categories.
- Brands.
- Units of measurement.
- Variants.
- Sizes.
- Colours.
- Product bundles.
- Composite products.
- Services.
- Multiple pricing levels.
- Cost prices.
- Selling prices.
- Tax classifications.
- Supplier references.

Build a reusable global catalogue and separate business-owned products and inventory.

Businesses must be able to select catalogue products and add them to their inventory without losing their own pricing and stock information.

## D. Inventory

Implement a proper stock ledger.

Include:
- Goods received.
- Sales deductions.
- Sales returns.
- Supplier returns.
- Stock adjustments.
- Transfers.
- Reservations.
- Damaged stock.
- Expired stock.
- Opening stock.
- Stock counts.
- Stock valuation.
- Reorder levels.
- Batch tracking.
- Serial number tracking where applicable.
- Multiple warehouses.
- Multiple locations.
- Multiple shops.

Implement low-stock alerts.

Implement slow-moving inventory detection using configurable sales windows, stock age, sell-through rates and configurable thresholds.

Identify products that:
- Have not sold for a configurable period.
- Sell significantly slower than historical averages.
- Have excess inventory.
- Are approaching expiry.
- Are frequently out of stock.

Provide actionable recommendations rather than simply displaying red warning indicators.

## E. Sales and orders

Implement:
- Cart management.
- Checkout.
- Multiple payment methods.
- Split payments.
- Discounts.
- Tax calculations.
- Returns.
- Refunds.
- Exchanges.
- Quotations.
- Receipts.
- Suspended sales.
- Cashier shifts.
- Cash drawer reconciliation.
- Sales history.
- Customer accounts.
- Credit sales where permitted.
- Approval workflows.

Maintain immutable financial transaction records and properly linked reversals and corrections.

## F. Industry-specific modules

Retail:
- Barcode-based checkout.
- Product lookup.
- Bulk pricing.
- Promotions.
- Inventory operations.

Restaurants:
- Tables.
- Floor plans.
- Orders.
- Kitchen tickets.
- Kitchen display integration.
- Order statuses.
- Modifiers.
- Meal combinations.
- Takeaway.
- Delivery.
- Split bills.

Boutiques:
- Sizes.
- Colours.
- Product matrices.
- Variants.
- Exchanges.
- Inventory by variant.

## G. Payments

Build a payment-provider adapter architecture.

Create independent adapters for each supported payment provider.

Implement payment initiation, confirmation, transaction lookup, reconciliation, refunds, reversals and failure handling.

A payment must never be marked successful based solely on a client-side response.

Implement verified server-side confirmation and provider reconciliation.

## H. Messaging

Create a notification service supporting WhatsApp Business Platform, email and other configurable channels.

Implement:
- Message templates.
- Notification queues.
- Delivery callbacks.
- Retry policies.
- Delivery status.
- Customer consent.
- Marketing preferences.
- Communication history.
- Tenant-specific messaging configuration.

## I. API and documentation

Implement versioned REST APIs.

Provide:
- OpenAPI documentation.
- Request validation.
- Pagination.
- Filtering.
- Search.
- Consistent error responses.
- Permission enforcement.
- Rate limiting.
- API keys for approved integrations.
- Webhook management.

## J. Engineering requirements

Write automated tests for all important business logic.

Include:
- Unit tests.
- Integration tests.
- Permission tests.
- Tenant-isolation tests.
- Concurrency tests.
- Financial calculation tests.
- API tests.

Use database transactions appropriately.

Create migrations and development seed data.

Do not use fake implementations for integrations.

Where external credentials are missing, build the real integration adapter and sandbox test suite, then clearly document the production activation requirements.

Work in coherent, reviewable milestones.

At the end of each milestone report:
1. Implemented features.
2. Files changed.
3. Migrations.
4. Tests executed and results.
5. Outstanding issues.
6. External credentials or approvals required.
7. Next milestone.

Continue until the backend requirements are implemented and verified.