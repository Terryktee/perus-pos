# Task status

Updated 2026-12-31. "Tested" means automated tests on one computer with SQLite; the API also on PostgreSQL. Results: [TESTING_REPORT.md](TESTING_REPORT.md).

| Task | State | Open |
|---|---|---|
| 1 Architecture and documents | Done | – |
| 2 Backend | Tested, also on PostgreSQL | – |
| 3 Offline and branch network | Tested, all ten scenarios | Separate computers |
| 4 Payments, hardware, barcodes, fiscalisation | Tested with stand-ins | Provider keys, ZIMRA, devices, QR payments, card machine |
| 5 Intelligence | Tested | Ready-made links to accounting systems, direct database connections |
| 6 WhatsApp, email, SMS, notices | Tested with stand-ins | Accounts at Meta and Twilio |
| 7 Screens | Tested in a real browser with real data | – |
| 8 Audit | Done: [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md) | Its blockers |
| 9 Outstanding issues | **Not complete** | The proxy container, backup and restore have not yet run: [OUTSTANDING_ISSUES.md](OUTSTANDING_ISSUES.md) |

Android is postponed.

## Taking up the work again

The work is on the branch `development`, with a pull request to `main` that starts the checks on GitHub.

1. Tools on this computer: Node in `.tools/node-dl/node-v24.24.0-win-x64` (put it on `PATH`), uv in `.tools/uv`, Python in `backend/.venv`.
2. See it: `npm run dev`. Check it: the commands in [TESTING_REPORT.md](TESTING_REPORT.md). Run browser tests one after another; this
   computer cannot do two at once.
3. Next: a CI run in which all four jobs pass. With Docker, the same by hand:
   `docker compose -f infra/compose.dev.yml run --rm test`, then `docker compose -f infra/compose.yml up -d --build` and the backup and
   restore steps in [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md). Correct what fails, then update criterion 10.
4. With Paynow test keys: `perus.payments.tests.test_paynow_sandbox`.
5. After a change to the API: renew `openapi.json`, see [API_CONTRACTS.md](API_CONTRACTS.md).
