# Perus

Point of sale and business management for shops, restaurants and boutiques in Zimbabwe.

| Part | Where | What it is |
|---|---|---|
| Perus Cloud, with Perus Intelligence inside | [apps/cloud](apps/cloud) | Next.js web app for owners, managers and Perus staff |
| Perus POS Desktop | [apps/pos](apps/pos) | The till for Windows: screens, a local service that works without internet, and the installer |
| Shared code | [packages/shared](packages/shared) | Pricing, barcodes, types, components and the published API ([openapi.json](packages/shared/api/openapi.json)) |
| API | [backend](backend) | Django 5.2 and PostgreSQL |
| Infrastructure | [infra](infra) | Docker Compose, proxy, backups |
| Requirements | [Tasks](Tasks) | The original specifications |

Perus is **not production-ready yet**. [What is missing](docs/PRODUCTION_READINESS.md), and [who has to act](docs/OUTSTANDING_ISSUES.md).

## Start

With Docker:

```sh
docker compose -f infra/compose.dev.yml up --build
```

Without Docker, with Node 24, [uv](https://docs.astral.sh/uv/) and SQLite:

```sh
npm install
(cd backend && uv sync)
npm run dev
```

Perus Cloud is at <http://localhost:3000>, the API documentation at <http://localhost:8000/api/docs>, and the till, which
runs outside Docker, at <http://localhost:3100/pos>. The start-up output shows the sign-in, the PINs and the pairing codes.

## Check

```sh
npm run typecheck
npm test                 # pricing, API contract, and the till's service against a real backend
npm run test:screens     # drives a real browser; run `npm run build` first
cd backend && uv run python manage.py test --noinput perus
```

## Release

| | |
|---|---|
| Server | [docs/DOCKER_ARCHITECTURE.md](docs/DOCKER_ARCHITECTURE.md) |
| Till | `npm run build -w @perus/pos`, then `npm run package:pos -- --cloud https://api.example.com`. See [docs/POS_DESKTOP.md](docs/POS_DESKTOP.md) |

## Documents

- **State:** [task status](docs/TASK_EXECUTION_STATUS.md), [outstanding issues](docs/OUTSTANDING_ISSUES.md), [readiness audit](docs/PRODUCTION_READINESS.md), [test results](docs/TESTING_REPORT.md), [integrations](docs/INTEGRATION_STATUS.md), [roadmap](docs/IMPLEMENTATION_ROADMAP.md)
- **Design:** [requirements](docs/PRODUCT_REQUIREMENTS.md), [system](docs/SYSTEM_ARCHITECTURE.md), [database](docs/DATABASE_DESIGN.md), [API](docs/API_CONTRACTS.md), [security](docs/SECURITY.md), [repository](docs/REPOSITORY_AUDIT.md), [testing](docs/TESTING_STRATEGY.md)
- **Till:** [desktop](docs/POS_DESKTOP.md), [offline](docs/OFFLINE_SYNC.md), [branch network](docs/LAN_ARCHITECTURE.md), [hardware](docs/HARDWARE_INTEGRATIONS.md)
- **Outside parties:** [payments](docs/PAYMENT_INTEGRATIONS.md), [fiscalisation](docs/FISCALISATION.md)
