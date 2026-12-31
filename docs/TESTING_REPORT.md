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

## Found and corrected in the last round

| Fault | Found by |
|---|---|
| Nobody could become Perus staff on a production server, so no plan could be published | Writing the deployment steps. Now `platform_staff` |
| A crash answered with a web page instead of the documented form, and its number was not in the log | Checking this audit's own claims |
| Charts were first drawn too wide for a phone | `pages.test.ts` |

## Not run

| What | Why | When it will run |
|---|---|---|
| Anything on PostgreSQL, including real locking | No Docker on this computer | [CI](../.github/workflows/ci.yml), or `compose.dev.yml run --rm test` |
| Compose, proxy, containers | Same | CI |
| Backup and restore scripts | Same; only their syntax was checked | CI |
| The CI workflow itself | The code has not been pushed | First push |
| Paynow, EcoCash, ZimSwitch, WhatsApp, Twilio | No keys | [INTEGRATION_STATUS.md](INTEGRATION_STATUS.md) |
| ZIMRA's test environment | No device ID | [FISCALISATION.md](FISCALISATION.md) |
| Printers, drawer, scale, scanner, several computers | None available | [HARDWARE_INTEGRATIONS.md](HARDWARE_INTEGRATIONS.md) |

Production settings were tried without Docker: the web server started, answered its health check and served its pages, and
`check --deploy` gave two remarks, both intended (the proxy, not Django, sends people to HTTPS; no HSTS preload list).
