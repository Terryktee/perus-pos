# Repository

## Before

One Next.js prototype at the root with invented data in `lib/mock`, both products mixed in one `app` folder, and a Django backend
that no screen used. There was no till service, no Docker, no CI, and lock files of two package managers.

## Now

| Folder | Contents |
|---|---|
| `apps/cloud` | Perus Cloud and Intelligence. `app/cloud` for businesses, `app/platform` for staff of Perus, `app/api` forwards to Django |
| `apps/pos/app`, `components`, `lib` | Screens of the till |
| `apps/pos/agent` | Service of the till: selling, database, sync, branch network, printing, fiscal signing |
| `apps/pos/desktop` | Windows package, installer, launcher |
| `packages/shared` | Pricing, barcodes, types, components, published API |
| `backend` | Django |
| `infra` | Compose files, proxy, backups, `npm run dev` |
| `docs`, `Tasks` | Documents, specifications |

## What was changed or removed

- The screens were moved, not rewritten; Git shows them as renamed.
- `lib/mock` is gone. What remains of examples is `seed_dev`, which only runs in development, and the tests.
- `pnpm-lock.yaml` and `pnpm-workspace.yaml` were removed, because the workspace uses npm.
- Unused `placeholder*` pictures were removed, and the icons of the tool that made the prototype were replaced by Perus's own.

All of it can be found in commit `7478736`. **Nothing has been committed since.** `.tools` (local Node, uv and Python), `dist` and the
databases are ignored by Git.
