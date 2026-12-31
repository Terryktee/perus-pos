# Security

## Separating businesses

| Layer | What it does |
|---|---|
| `core/access.py` | Finds one `Access` per request: business, person, till, permissions, shops |
| `core/api.py` | Every view filters by business and shops; there is no base class without it |
| `TenantPKField` | An id of another business in a request is "not found" |
| `TenantModel.save` | Refuses to link rows of two businesses |
| `core/tests/test_isolation.py` | Asks every registered address as another business, so new ones are covered |

## Measures

| Area | What is done |
|---|---|
| Passwords and PINs | Argon2. PINs lock after repeated failures, on the till too |
| Sessions | Random tokens, stored hashed. 15-minute access; refresh tokens change at every use, and reuse ends the session |
| Browser | Tokens in `HttpOnly`, `SameSite=Strict` cookies. Changes also need the `x-perus` header, which other sites cannot send |
| Permissions | 25, in 7 roles, checked by the API. Hiding a button is only for comfort |
| Approvals | Discounts, refunds, voids and price changes beyond a cashier's rights need a supervisor's PIN, and are recorded |
| Tills | Paired once with a code valid for 30 minutes; can be revoked, which also changes the branch key |
| Secrets of providers | Encrypted in the database (Fernet, keys can be renewed), never returned by the API |
| Notifications of providers | Verified where the provider documents how; otherwise they only cause a look-up |
| Addresses entered by customers | Webhooks and imports may only reach public internet addresses |
| Uploads | Size, type and contents checked; a picture is named after its real type, and served in a sandbox; private files need permission |
| Injection | Django's query builder and React's escaping. No raw SQL with input |
| Too many requests | Limited per address and per person; stricter for signing in |
| Transport | HTTPS only, HSTS |
| Audit | Append-only record of who did what |
| Dependencies | npm: no known problems. Python: one, below |

## Known and accepted

| Point | Why, and what to do |
|---|---|
| Pillow, CVE-2026-137940 ([GHSA-rr9w-vmjp-9cg9](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)) | No corrected version on 2026-12-30. It concerns `ImageMath`, which Perus does not use. Update when one appears |
| No row-level security in PostgreSQL | Separation is enforced by the program and tested. Adding it is worthwhile as a second barrier |
| No two-factor sign-in | Recommended for owners and staff of Perus before a wide launch |
| Sales on a till are not encrypted | Keys and PINs are. Use BitLocker |
| The till package is not signed | See [POS_DESKTOP.md](POS_DESKTOP.md) |
| No outside penetration test | Have one done before launch |
