# Test results

Last full run: 30 December 2026, on the development computer (Windows 11, two-core Celeron J4005, 8 GB, SQLite). The approach is in
[TESTING_STRATEGY.md](TESTING_STRATEGY.md).

| What | Command | Result |
|---|---|---|
| API | `manage.py test --noinput perus`, in three groups with a database file | 285 tests: 280 passed, 5 skipped |
| Style, migrations, published API | `ruff check .`, `makemigrations --check`, `spectacular` | Clean, complete, identical |
| Types | `npm run typecheck` | Clean |
| Builds | `npm run build` | Both succeed |
| Contract of pages and API | `node --test apps/cloud/test/contract.test.ts` | 2 of 2 |
| Till service: offline, branch, fiscal, hardware bytes; pricing | `npm test` | 25 of 25 |
| Till screens: shop, restaurant, boutique | `apps/pos/test` | 9 of 9, 4 of 4, 2 of 2 |
| Cloud: a working day on the screens | `work.test.ts` | 11 of 11 |
| Cloud: every page and tab, desktop and phone | `pages.test.ts` | 3 of 3 |
| Windows package: install, sell, crash, second copy, update, remove | `package.test.ts` | 5 of 5 |
| Known weaknesses in dependencies | `npm audit`, `pip-audit` | npm none; Python one, not used: [SECURITY.md](SECURITY.md) |

**Skipped:** three tests against Paynow itself, which need keys, and two of a lost database connection, which need PostgreSQL.

## On GitHub, 31 December 2026

**All four jobs pass** in the [run](https://github.com/Terryktee/perus-pos/actions/runs/52952555812) of `7909462`: PostgreSQL, types and screens, the Windows package, and the containers with their
proxy, a backup restored, and a restart of the database. The proxy ran on ports 18080 and 18443 there; since then CI uses 80 and 443, as a server does.

The run before it found the faults listed below.

[Run of `48ec800`](https://github.com/Terryktee/perus-pos/actions/runs/52947684587), the state before the corrections below:

| Job | Result |
|---|---|
| Backend on PostgreSQL 17 | **Passed.** Concurrency tests three times, 13 of 13 each; then 285 tests: 282 passed, 3 skipped (Paynow keys) |
| Types, contract, screens | Failed: 11 of 14 cloud steps passed, 2 failed, 1 left out. The till screens were not reached |
| Windows package | Failed at the update, 4 of 5 |
| Containers | Built; database, migration, API, worker and web started, and those with a health check were healthy. The proxy did not start: port 443 was in use by a program of GitHub itself (`outbound-proxy` on 127.0.0.2), not by Perus. Backup and restore were not reached |

## Found and corrected in the last round

| Fault | Found by |
|---|---|
| Nobody could become Perus staff on a production server, so no plan could be published | Writing the deployment steps. Now `platform_staff` |
| A crash answered with a web page instead of the documented form, and its number was not in the log | Checking this audit's own claims |
| Charts were too wide for a phone for up to 130 ms. The first correction was not enough; now the drawing cannot be wider than its place | `pages.test.ts` on GitHub |
| With Redis, as in Docker, signing in crashed: the `redis` package was missing. CI only opened pages that do not use it; now it also tries to sign in | First use of `compose.dev.yml` |
| An update of the till failed while its window was open, or while Windows held the old files for a moment | `package.test.ts` on GitHub |
| The test of a new API key failed when a hyphen came early in the random key. Only the test was wrong | `work.test.ts` on GitHub |

## Not run

| What | Why | When it will run |
|---|---|---|
| The proxy with real certificates | Needs a server and domains | First server |
| `compose.dev.yml` | No Docker on this computer | With Docker |
| Paynow, EcoCash, ZimSwitch, WhatsApp, Twilio | No keys | [INTEGRATION_STATUS.md](INTEGRATION_STATUS.md) |
| ZIMRA's test environment | No device ID | [FISCALISATION.md](FISCALISATION.md) |
| Printers, drawer, scale, scanner, several computers | None available | [HARDWARE_INTEGRATIONS.md](HARDWARE_INTEGRATIONS.md) |

Production settings were tried without Docker: the web server started, answered its health check and served its pages, and
`check --deploy` gave two remarks, both intended (the proxy, not Django, sends people to HTTPS; no HSTS preload list).
