# System architecture

```mermaid
flowchart LR
  subgraph Shop
    W[Till window] <-->|127.0.0.1:47800| A[Till service, SQLite]
    A <-->|encrypted, port 47811| B[Other tills]
    A --> H[Printer, drawer, scale]
  end
  A <-->|https| P
  A <-->|signed receipts| Z[ZIMRA FDMS]
  Browser -->|https| P[Caddy]
  P --> C[Perus Cloud, Next.js] --> D[Django API]
  P --> D
  D <--> G[(PostgreSQL)]
  D --- R[(Redis: rate limits)]
  K[Worker] <--> G
  K <--> X[Paynow, EcoCash, ZimSwitch, WhatsApp, SMS, mail, webhooks]
```

- **Django** is the only place that decides about money, stock and permissions in the cloud.
- **Perus Cloud** is a web server of its own. It keeps the session tokens in cookies that scripts cannot read, and
  forwards requests to Django. The browser never holds a token.
- **The till** is a small Node service with its own database. Its screens are static files served by that service. A sale
  is complete once it is in the till's database; the cloud hears of it later.
- **The worker** sends messages, webhooks, reports and notices, asks payment providers for outcomes, and moves
  subscriptions along. Each task claims its rows first, so several workers can run.

## Decisions

| Question | Decision | Why |
|---|---|---|
| Services or one program | One Django program with 20 modules | A sale touches stock, payments, tax and customers in one transaction. Splitting these would trade a database guarantee for network calls |
| Separating businesses | One schema, `business` on every row; not django-tenants | Every migration would run once per business, thousands of schemas slow down backups and connections, and shared parts (global products, people in several businesses, the worker) would sit outside the schemas anyway. The cost: isolation is the program's job, see [SECURITY.md](SECURITY.md) |
| Background work | Own worker with rows claimed in PostgreSQL; not Celery | Jobs are written in the same transaction as the change that causes them, so none is lost or sent for a sale that was rolled back. With Celery the same table would still be needed, plus a broker and a scheduler |
| Desktop shell | A Node service and an Edge app window; not Tauri or Electron | The service must keep running, printing and syncing when no window is open. Edge is part of Windows, so there is no browser to ship or patch. The cost: the window is not a program of its own, and Edge must be present |
| Till database | SQLite built into Node | No driver to compile and no database to administer. Written with full synchronisation, so a power cut does not lose a finished sale |
| Prices | The same integer-cent rules in TypeScript and Python, checked against one file of examples | A till must price without the cloud, and both must agree to the cent |
| Real time | The till's screens listen to their own service; Perus Cloud asks again after changes and on return to the page | No permanent connections to the cloud are needed |

## Modules of the API

`core` (tenancy, money, encryption, worker), `accounts`, `audit`, `businesses`, `devices`, `catalog`, `inventory`,
`purchasing`, `customers`, `sales`, `restaurants`, `payments`, `messaging`, `integrations`, `synchronization`, `reporting`,
`fiscalisation`, `subscriptions`, `support`, `notifications`, `intelligence`.

## Rules that hold everywhere

- **Ledgers only grow.** Stock movements, transactions, tenders, cash, balances and audit events cannot be changed or
  deleted. A correction is a new row linked to the original.
- **Money is decimal** in Python and whole cents in TypeScript, rounded half-up. Discounts and taxes are spread so that
  lines add up to the total, and partial refunds add up to the original.
- **Retries are safe.** Whatever creates a sale, payment or order carries a `client_id`. The same id returns the first
  result; the same id with other contents is refused.
- **Only the provider confirms money.** A person can match a payment against a statement, which is recorded as that.
- **Locks are taken in a fixed order**, so two changes cannot wait for each other for ever.
