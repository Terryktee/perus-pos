# Outstanding issues

Updated 2026-12-31. The criteria of Task 9 are met as far as they can be without the outside blockers below. Perus is **not ready for production** before those are closed.

## Task 9, criterion by criterion

| # | Criterion | State |
|---|---|---|
| 1 | PostgreSQL passed real concurrency tests | Yes, three times in a row [on GitHub](TESTING_REPORT.md#on-github-31-december-2026) |
| 2 | Fiscalisation, as far as the specification and test access allow | Yes, against a simulator. No access to ZIMRA's test environment |
| 3 | Fiscal receipts differ from ordinary ones | Yes |
| 4 | Replaceable payment providers | Yes: Paynow, EcoCash, ZimSwitch Online |
| 5 | Limits of Paynow refunds handled honestly | Yes |
| 6 | Subscriptions | Yes |
| 7 | Support | Yes |
| 8 | No invented data on production screens | Yes |
| 9 | Dashboards use real data | Yes |
| 10 | Docker builds and starts | Yes, [on GitHub](TESTING_REPORT.md#on-github-31-december-2026), with backup and restore. Not yet on a server with real certificates |
| 11 | Automated tests pass | Yes, see [TESTING_REPORT.md](TESTING_REPORT.md) |
| 12 | Outside blockers documented | Yes, below |

## Only the owner can do these

| # | What | Why | How |
|---|---|---|---|
| 1 | Make Docker possible on this computer (optional) | To run the containers here too; GitHub already does | **Here:** switch on *Intel Virtualization Technology* in the BIOS, run `wsl --install` as administrator, restart, install Docker Desktop. This computer has 8 GB of memory and two slow cores, so it will be tight. **GitHub:** pushing starts [the workflow](../.github/workflows/ci.yml), which does all of it |
| 2 | Paynow integration in test mode | First real provider test | [Going live](PAYMENT_INTEGRATIONS.md#going-live) |
| 3 | ZIMRA test device ID and activation key; then approval | Required by law before fiscal receipts are issued | [FISCALISATION.md](FISCALISATION.md). Ask also about the points under *Not done, or not certain* |
| 4 | EcoCash merchant account, ZimSwitch entity | Direct refunds; cards online | [PAYMENT_INTEGRATIONS.md](PAYMENT_INTEGRATIONS.md) |
| 5 | Meta business account, Twilio, mail account | WhatsApp, SMS, mail | *Integrations* in Perus Cloud; `infra/.env` for the mail of Perus itself |
| 6 | A receipt printer, drawer, scanner, scale and two more computers | Nothing physical has been tested | [HARDWARE_INTEGRATIONS.md](HARDWARE_INTEGRATIONS.md) |
| 7 | Code-signing certificate | Windows warns about the installer without it | [POS_DESKTOP.md](POS_DESKTOP.md) |
| 8 | Server and two domain names | Production | [DOCKER_ARCHITECTURE.md](DOCKER_ARCHITECTURE.md) |
| 9 | Terms, privacy notice, prices of the plans | Legal and commercial decisions | Customers' data falls under Zimbabwe's Cyber and Data Protection Act; ask a lawyer |

## Known limits of the program

| Limit | Effect |
|---|---|
| A sale of 20 different products asks the database 287 times | 0.4 s on this computer. On a server with a remote database, measure it and combine the look-ups |
| Searching a sale by part of its number reads all sales | 3.4 s over 30 000 sales on this computer. PostgreSQL needs a trigram index if this is slow there |
| No external error reporting or monitoring | Errors are only in the logs of the server |
| No two-factor sign-in, no row-level security | See [SECURITY.md](SECURITY.md) |
| Tills do not update themselves | Install each version by hand |
| No debit notes, no fiscal offline mode, fiscal receipts in USD only | See [FISCALISATION.md](FISCALISATION.md) |
| No QR payments, no card machine connection | See [PAYMENT_INTEGRATIONS.md](PAYMENT_INTEGRATIONS.md) |
| No ready-made links to accounting systems, no direct database connections | See [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) |
| The current version of WhatsApp's interface was not confirmed | Set `WHATSAPP_GRAPH_VERSION` |
