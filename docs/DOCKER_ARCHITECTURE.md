# Docker and deployment

**Not yet proven as a whole.** The development computer cannot run Docker. On GitHub everything was built and started except the proxy,
because port 443 was taken there; backup and restore come after it. CI now uses `HTTP_PORT` and `HTTPS_PORT` to avoid that. Leave both
unset on a server: certificates need 80 and 443. `compose.dev.yml` has never been run.

## Development

```sh
docker compose -f infra/compose.dev.yml up --build
docker compose -f infra/compose.dev.yml run --rm test   # every test, on PostgreSQL
```

Source folders are mounted, so changes show at once. Mail is caught at <http://localhost:8025>. The till runs outside Docker with
`npm run dev:pos` and `npm run till -w @perus/pos`.

## Production, on one server

```mermaid
flowchart LR
  I[Internet] -->|80, 443| P[proxy: Caddy]
  subgraph outside
    P --> W[web] --> A[api]
    P --> A
    K[worker]
  end
  subgraph "inside, no internet"
    A --> D[(db)]
    A --> R[(redis)]
    K --> D
    M[migrate, runs once] --> D
    B[backup, daily] --> D
  end
```

1. A Linux server with Docker, at least 2 processors and 4 GB. Point two names to it, for example `app.example.com` and `api.example.com`.
2. `sh infra/scripts/new-env.sh app.example.com api.example.com` makes `infra/.env` with fresh secrets. Fill in the mail settings.
3. **Store a copy of `infra/.env` elsewhere.** Without `FIELD_ENCRYPTION_KEYS` stored provider passwords and fiscal activation keys are lost.
4. `docker compose -f infra/compose.yml up -d --build`. Caddy obtains the certificates by itself.
5. Make the first member of the Perus staff: `docker compose -f infra/compose.yml exec api python manage.py platform_staff you@example.com`.
   Sign in to Perus Cloud, which opens the staff console, and publish at least one plan.

| Part | Health check | Keeps data in |
|---|---|---|
| db | `pg_isready` | `database` |
| api | `/health`, which asks the database | `media`, `private` |
| worker | A file it touches each round | – |
| web | `/health` | – |
| proxy | – | `certificates` |
| backup | A backup younger than 26 hours | `BACKUP_FOLDER` |
| redis | `ping` | Nothing: only rate-limit counters |

The programs run as an unprivileged user, on a read-only file system in the case of the API. Only the proxy has open ports.

**Celery** was considered and not used: see [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md#decisions).

## Updating

Make a backup, `git pull`, then `up -d --build`. The new version answers after its migrations are done. Expect less than a minute
without the cloud; tills keep selling.

## Backups

Daily: the database, pictures and private files, with checksums, kept for 30 days. Copy `BACKUP_FOLDER` to another place every day; a
backup on the same server does not survive the server.

```sh
docker compose -f infra/compose.yml exec backup sh /scripts/backup.sh now
docker compose -f infra/compose.yml run --rm --entrypoint sh backup /scripts/restore.sh test 20261230-010000
```

`test` loads the backup into a database beside the real one, counts, and removes it. Do this monthly. To go back to a backup, stop `api` and
`worker`, and use `REPLACE` instead of `test`. Up to one day of cloud changes can be lost. Tills do not send again what the cloud has already
confirmed, so compare each till with the cloud afterwards. To lose less, use a managed PostgreSQL with point-in-time recovery.
