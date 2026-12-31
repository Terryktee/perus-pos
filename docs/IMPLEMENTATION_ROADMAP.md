# Roadmap

| Step | Status |
|---|---|
| Tasks 1 to 9: cloud, intelligence, till, offline, branch network, fiscalisation, payments, subscriptions, support | TESTED on one computer, with the exceptions in [OUTSTANDING_ISSUES.md](OUTSTANDING_ISSUES.md) |
| Everything on PostgreSQL and in Docker | IMPLEMENTED, never run |
| Provider test environments: Paynow first | IMPLEMENTED, waits for keys |
| ZIMRA test environment, then approval | IMPLEMENTED, waits for ZIMRA |
| Physical devices | IMPLEMENTED, waits for devices |
| Pilot in one shop for two to four weeks, with the old system beside it | NOT STARTED |
| Production | NOT STARTED |

## Suggested next

1. Two-factor sign-in for owners and Perus staff.
2. An error-reporting service and monitoring from outside the server.
3. Signed packages and automatic updates of the till.
4. Row-level security in PostgreSQL.
5. A card machine at the counter, once a bank gives its interface.
6. Links to accounting systems customers actually use.
7. Direct database connections for Intelligence, only read-only and through a small program at the customer. Opening a database to the
   internet is not something to ask of a shop.
8. Android, when the owner decides so.
