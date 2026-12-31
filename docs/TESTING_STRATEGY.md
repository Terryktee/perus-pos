# Testing strategy

| Level | What it proves | Where |
|---|---|---|
| Rules | Prices, taxes, ledgers, permissions | `backend/perus/*/tests`, `packages/shared/test` |
| Two languages, one answer | Till and cloud price the same | `packages/shared/fixtures/pricing-vectors.json`, run by both |
| Separation of businesses | Every address refuses another business | `core/tests/test_isolation.py` |
| At the same time | Last item, double sending, crossing locks, two workers | `core/tests/test_concurrency.py`, real threads |
| Contract | Pages only ask what the API offers | `apps/cloud/test/contract.test.ts` |
| Till service | Offline, branch, fiscal, printing, against a real Django | `apps/pos/agent/test` |
| Screens | A person's work, in a real browser with real data | `apps/cloud/test`, `apps/pos/test` |
| Package | Install, crash, update and remove on Windows | `apps/pos/test/package.test.ts` |
| Speed | Requests over 30 000 sales | `backend/scripts/performance.py` |
| Containers, backup, restore | Production files start and recover | `.github/workflows/ci.yml` |

- Nothing between the parts is imitated: browser, till service, Django and database are the real ones. Only outside companies are.
- **SQLite cannot prove locking**, as it lets one writer in at a time. Run everything on PostgreSQL before each release; CI does.
- A test for each repaired fault.
- What only a person can check: devices, paper, real networks, and the portals of providers.
