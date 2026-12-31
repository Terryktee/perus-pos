# Perus API

Django 5.2, Python 3.13, PostgreSQL. How it is put together: [system](../docs/SYSTEM_ARCHITECTURE.md),
[database](../docs/DATABASE_DESIGN.md), [API](../docs/API_CONTRACTS.md), [payments](../docs/PAYMENT_INTEGRATIONS.md),
[sync with tills](../docs/OFFLINE_SYNC.md).

## Run it alone

`npm run dev` in the root starts this and the rest. By itself, from `backend/`:

```sh
uv sync
export DJANGO_DEBUG=1            # PowerShell: $env:DJANGO_DEBUG = "1"
uv run python manage.py migrate
uv run python manage.py seed_dev # prints the sign-in, PINs and pairing codes
uv run python manage.py runserver
uv run python manage.py run_worker   # second terminal
```

Without `DATABASE_URL`, development uses SQLite. Production refuses to start without PostgreSQL.

## Test it

```sh
uv run python manage.py test --noinput perus
uv run ruff check .
```

The concurrency tests need a database in a file or, better, PostgreSQL:

```sh
PERUS_TEST_DB_FILE=test.sqlite3 uv run python manage.py test --noinput perus.core.tests.test_concurrency
DATABASE_URL=postgresql://… uv run python manage.py test --noinput perus
```

## Commands

| | |
|---|---|
| `run_worker` | Background work. Several can run side by side |
| `platform_staff <email>` | Lets a person run the staff console; `--remove` takes it away |
| `publish_help` | Puts the guides in `perus/support/articles` into the help centre |
| `seed_dev` | Example business; development only |

## Deploy it

With [Docker](../docs/DOCKER_ARCHITECTURE.md). Without it: set the variables in [.env.example](.env.example), run `migrate` (and
`createcachetable` unless `REDIS_URL` is set), serve `config.wsgi:application` with the included gunicorn, keep one `run_worker` running,
and let the web server serve `MEDIA_ROOT` at `/media/`.

WhatsApp: point Meta's callback to `{PUBLIC_API_URL}/api/v1/webhooks/whatsapp/{account id}`, subscribe to `messages`, and check
`WHATSAPP_GRAPH_VERSION`: the default, v23.0, was not confirmed to be current.
