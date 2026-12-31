# Production readiness audit

30 December 2026. **Verdict: not ready for production. Ready for a trial with test data**, and for the provider and ZIMRA test
environments as soon as there is access.

The audit was done by the same hand that wrote the program. Have someone else review it before launch.

## 1. Features implemented

Everything in tasks 1 to 7 and 9, except what [OUTSTANDING_ISSUES.md](OUTSTANDING_ISSUES.md) lists as a limit. In short: registration, branches,
staff and permissions, products and variants, stock, purchasing, customers, sales, refunds, exchanges, drawer, restaurant and kitchen, boutique,
offline selling, branch network, reports, intelligence and imports, messages, payments, fiscalisation, subscriptions, support.

## 2. Features tested

All of the above by automated tests, the main work also on the real screens. Numbers in [TESTING_REPORT.md](TESTING_REPORT.md).

Money: sales are priced by the till and the server and compared to the cent; discounts, split payments, partial refunds, closing the drawer in
two currencies, cost and profit are covered. No amount is calculated with floating numbers.

## 3. Features failing

The failures of the first runs on GitHub are corrected, but GitHub has not confirmed it yet: [TESTING_REPORT.md](TESTING_REPORT.md). **Not run** is
not the same as passing: the proxy container, backup and restore, providers, ZIMRA, devices, and a
branch of separate computers.

## 4. Security

No open problem of high severity is known. Accepted and recommended points: [SECURITY.md](SECURITY.md).

## 5. Performance

30 000 sales, SQLite, on a slow two-core computer. A server should be faster, but was not measured.

| Request | Time |
|---|---|
| Sale of 1 product, of 20 products | 0.09 s, 0.4 s |
| List of sales, first page, page 500 | 0.07 s, 0.55 s (was 4.5 s) |
| Products, stock | 0.06 s, 0.04 s |
| Summary of 30 days, 90 days | 1.6 s, 2.6 s |
| Intelligence, overview | 3.8 s (was 8.4 s) |
| Search by part of a sale number | 3.4 s |

Not measured: many cashiers at once on PostgreSQL, and hundreds of thousands of sales.

## 6. Missing integrations

QR payments, card machines at the counter, named accounting systems, direct database connections. No integration has been run against
its provider: [INTEGRATION_STATUS.md](INTEGRATION_STATUS.md).

## 7. Hardware

No device has been tested: [HARDWARE_INTEGRATIONS.md](HARDWARE_INTEGRATIONS.md).

## 8. Fiscalisation

Complete for online mode against a simulator. Not approved, not compliant: [FISCALISATION.md](FISCALISATION.md).

## 9. Offline and branch network

| Checked | Result |
|---|---|
| Internet lost, answers lost, power cut, crash of the service, revoked till, refused records | Nothing lost, nothing twice, stock and drawer right |
| Several tills without internet | Orders, kitchen, payments and stock agree afterwards. All on one computer |
| Real cables, Wi-Fi and firewalls | Not tested |

## 10. What blocks production

1. The containers have not yet all run together, and no backup has been restored.
2. ZIMRA has not approved the software, and shops that must fiscalise may not use it before that.
3. No payment provider has been tested with real keys.
4. No printer, drawer or scanner has been tested.
5. The till's installer is not signed.
6. No monitoring from outside; terms and privacy notice are missing.

## 11. Recommended order

1. Run the CI workflow until all four jobs pass.
2. Paynow in test mode, then ZIMRA's test environment.
3. One printer, drawer and scanner, and three computers on one network.
4. A server, a backup restored on another machine, monitoring.
5. A pilot in one shop, beside its present system, for two to four weeks.
6. Outside security test, code signing, launch.

## Operation

| Area | State |
|---|---|
| Docker, deployment | Written; [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) |
| Settings | `infra/.env`, made by a script. The API does not start if a required one is missing |
| Migrations | Complete. They run before a new version answers. Applied on SQLite only |
| Backups and recovery | Daily with checksums, and a restore test. Never run |
| Logs | To Docker, rotated, without tokens. Each error answer carries a number that is in the log |
| Monitoring, error reporting | Health checks inside Docker only |
