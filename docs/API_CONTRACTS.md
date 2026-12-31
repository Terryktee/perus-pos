# API contracts

The contract is [packages/shared/api/openapi.json](../packages/shared/api/openapi.json): 254 paths, 370 operations, generated
from the code. The same description is at `/api/docs` of a running server. To renew it after a change, from `backend/`:

```sh
DJANGO_DEBUG=1 uv run python manage.py spectacular --format openapi-json --file ../packages/shared/api/openapi.json
```

CI fails if the file and the code differ. A test also checks every request of the Perus Cloud pages against it.

## Conventions

| | |
|---|---|
| Base | `/api/v1/` |
| Errors | `{"error": {"code", "message", "details", "request_id"}}`. Programs use `code`, people read `message`. `request_id` finds the cause in the log |
| Status | 400 malformed, 401 not signed in, 402 plan limit, 403 not allowed, 404 absent or another business's, 409 conflicts with the current state, 422 refused by a rule, 429 too many requests, 500 a fault in Perus, 503 a provider cannot be reached |
| Lists | `{"count", "next", "previous", "results"}`, with `page` and `page_size` |
| Money | Text with two decimals, never a floating number |
| Times | ISO 8601 with a time zone |
| Doing it once | `client_id` (a UUID made by the caller) on sales, payments, orders and cash movements |

## Who is asking

| Header | Who |
|---|---|
| `Authorization: Bearer …` | A person, by password, or an employee signed in on a till by PIN |
| `Authorization: Device …` | A paired till: staff list, PIN sign-in, sync, fiscal reports |
| `Authorization: Api-Key …` | Another system, limited to the scopes given to the key |

Access tokens last 15 minutes. Refresh tokens are exchanged at each use, and using an old one ends the session. A person in
several businesses sends `X-Business-ID`. A browser uses none of these: it talks to Perus Cloud, which adds them.

## Webhooks to other systems

`GET /api/v1/webhook-endpoints/events` lists the events. `X-Perus-Signature: t=<unix>,v1=<hex>` is the HMAC-SHA256 of
`<t>.<raw body>` with the endpoint's secret. Reject old times and ignore a repeated `X-Perus-Delivery`. A failed delivery is
tried 8 times with growing gaps.

## Till

`POST /device/pair`, `GET /sync/pull`, `POST /sync/push`, `POST /device/fiscal`. See [OFFLINE_SYNC.md](OFFLINE_SYNC.md).
