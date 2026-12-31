# Database

PostgreSQL 17 in production; Django refuses to start without it. SQLite serves development and quick tests only.

## Main tables

```mermaid
erDiagram
  BUSINESS ||--o{ LOCATION : has
  LOCATION ||--o{ SHOP : has
  SHOP ||--o{ DEVICE : has
  BUSINESS ||--o{ MEMBERSHIP : employs
  PRODUCT ||--o{ VARIANT : has
  VARIANT ||--o{ STOCK_LEVEL : "at a stock location"
  VARIANT ||--o{ STOCK_MOVEMENT : ledger
  SHOP ||--o{ TRANSACTION : records
  TRANSACTION ||--o{ TRANSACTION_LINE : has
  TRANSACTION ||--o{ TENDER : "paid by"
  TENDER |o--o| PAYMENT_INTENT : "confirmed by"
  TRANSACTION |o--o| FISCAL_RECEIPT : "signed as"
  DEVICE ||--o| FISCAL_DEVICE : hosts
  FISCAL_DEVICE ||--o{ FISCAL_DAY : opens
  FISCAL_DAY ||--o{ FISCAL_RECEIPT : counts
  BUSINESS ||--|| SUBSCRIPTION : has
```

| Module | Tables |
|---|---|
| accounts, audit | User, Membership, AuthSession, RetiredRefreshToken, OneTimeToken, AuditEvent |
| businesses, devices | Business, Location, LocalGateway, Shop, Device |
| catalog | Product, ProductVariant, Component, Category, Brand, Unit, TaxClass, ModifierGroup, ModifierOption, PriceList, PriceRule, Promotion, and the shared GlobalProduct and GlobalVariant |
| inventory | StockLocation, StockLevel, StockMovement, Batch, BatchLevel, SerialNumber, Reservation, StockTransfer, StockCount, StockAlert, InsightPolicy |
| purchasing | Supplier, SupplierProduct, PurchaseOrder, GoodsReceipt, SupplierReturn, SupplierEntry, Expense |
| customers | Customer, AccountEntry, LoyaltyEntry, Consent |
| sales | Shift, Approval, Cart, Transaction, TransactionLine, Tender, TenderReconciliation, CashMovement |
| restaurants | FloorArea, Table, Order, OrderItem, KitchenStatus, KitchenTicket |
| payments, messaging | ProviderAccount, PaymentIntent, PaymentEvent, PaymentRefund; ChannelAccount, Template, Message, MessageEvent, BouncedAddress |
| integrations, synchronization | ApiKey, WebhookEndpoint, WebhookDelivery, SyncOperation |
| fiscalisation | FiscalDevice, FiscalDay, FiscalReceipt |
| subscriptions | Plan, Subscription, Invoice, InvoicePayment, SubscriptionEvent |
| support, notifications | Ticket, TicketMessage, Attachment, TicketEvent, Article, Incident; Notification, Preference, Announcement, QueuedEmail |
| intelligence | Dataset, DataSource, ImportRun, RawRow, SaleFact, ExpenseFact, StockFact, ReportSchedule |

## Integrity

- Unique constraints stop what must happen once: `client_id` per business, one open shift per till, one receipt per fiscal
  counter, one tender per payment, one subscription per business.
- Check constraints stop impossible values, for example negative reserved stock.
- `select_for_update()` guards stock levels, credit balances, serial numbers, refresh tokens and document numbers. Rows
  are locked in the order of their ids.
- Money is `Decimal`. Two currencies are stored side by side on a tender: what was handed over, and its value in USD.
- Ids are UUIDs. Numbers for people (`KOP-MAIN-000001`) are separate, and the number a till printed is kept as
  `till_number`.

`TenantModel.save` refuses to link rows of two businesses. PostgreSQL row-level security is not used.

## Changing it

`python manage.py makemigrations`, then commit the file. CI fails if one is missing. The `migrate` container runs before a
new version answers. There are no automatic roll-backs: restore the backup taken before the update.

Backups: see [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md#backups).
