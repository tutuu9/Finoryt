# Self-hosting on a VPS

Tested locally on 2026-11-30 with `DOMAIN=localhost` (Caddy local certificate): setup token → owner account → sign-in → API over HTTPS. Deployed on a real VPS on 2026-12-01 (Ubuntu 22.04, Docker 29, Compose v5, behind an existing nginx, see below): owner account, bot, Telegram linking and Mini App sign-in with real `initData` worked in Telegram Desktop (Windows) and on an iPhone (iOS 18). Memory at idle: about 370 MB in total (api ~150 MB, web ~100 MB, worker ~60 MB, PostgreSQL ~35 MB, Caddy ~15 MB) — a VPS with 1–2 GB RAM is enough.

## Requirements

- A Linux VPS with Docker Engine and the Compose plugin.
- A domain (or subdomain) with an A/AAAA record pointing to the VPS; ports 80 and 443 open. HTTPS is required for the Telegram Mini App.

## Install

```sh
git clone https://github.com/tutuu9/Finoryt.git && cd Finoryt
cp .env.production.example .env      # fill in DOMAIN and the secrets (commands are in the file)
docker compose up -d --build
```

No domain yet? `<ip-with-dashes>.sslip.io` (e.g. `203-0-113-7.sslip.io`) resolves to the server's IP and gets a real Let's Encrypt certificate — enough for the Mini App.

### Owner account

Get the one-time setup token from the API log:

```sh
docker compose logs api | grep "setup token"
```

Open `https://<DOMAIN>`. While the instance has no users, the web app shows a first-run setup screen instead of the sign-in form (it asks the public `GET /api/v1/setup`, which returns only `{ "required": true|false }`). Paste the token, enter email, name and a password of at least 12 characters; the owner account is created and you are signed in. From then on the screen is gone and `POST /api/v1/setup` answers `SETUP_ALREADY_DONE`.

The token is valid until it is used (a new one is printed after 10 wrong attempts or a restart while there are no users). `POST /api/v1/setup {token, email, name, password}` remains available for scripted installs. To start over before anything is linked, delete the user's rows (`Session`, `Account`, `AuditLog`, `User`) and `docker compose restart api`.

## Telegram

1. Create a bot with @BotFather; put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` into `.env`.
2. `docker compose --profile telegram up -d` (starts the bot; the API enables Mini App sign-in).
3. In the web app: Exchanges → "Link Telegram" → open the link.
4. In @BotFather set the menu button (`/setmenubutton`) to `https://<DOMAIN>`; opening it signs in to the linked account without a password (an unlinked Telegram account gets 401).

## Behind an existing reverse proxy

If ports 80/443 are already taken (e.g. nginx serving other sites), let that proxy terminate TLS and bind Caddy to localhost with a `compose.override.yaml` next to `compose.yaml`:

```yaml
services:
  caddy:
    environment:
      DOMAIN: ":80"          # plain HTTP inside; DOMAIN in .env stays the public name (used for PUBLIC_URL)
    ports: !override
      - "127.0.0.1:8090:80"
```

nginx `server` block for 443 (certificate via `certbot certonly --webroot`): `proxy_pass http://127.0.0.1:8090;` with `proxy_set_header Host $host;`, `X-Forwarded-For`, `X-Forwarded-Proto https`.

## What runs

| Service | Role | Published |
|---|---|---|
| caddy | HTTPS (Let's Encrypt), `/api/*` → api, rest → web | 80, 443 |
| web | Next.js app / Mini App | internal |
| api | REST API + Better Auth | internal |
| worker | background jobs (sync, hourly check for due automatic syncs, reminders) | internal |
| bot | Telegram bot (profile `telegram`) | — (long polling) |
| migrate | `prisma migrate deploy`, runs once per start | — |
| db | PostgreSQL 17, volume `db-data` | internal |

## Backups and updates

Set `BACKUP_RECIPIENT` to an age **public** recipient (age1…). Keep the private identity off the server. With the database running, build and run a one-shot backup.

```sh
docker compose --profile backup build backup
docker compose --profile backup run --rm backup
```

The backup container pipes pg_dump custom format into age and publishes only a successful archive in the `encrypted-backups` volume. After success it removes matching archives at least 14 days old. For daily backups schedule the run command on the host. Replicate encrypted archives off-host. Do not remove Compose volumes during updates. Test recovery into a new empty isolated database with the matching PostgreSQL tools before a production upgrade.

```sh
age -d -i /secure/offline-identity backup.dump.age | pg_restore --exit-on-error --no-owner --no-acl -d finoryt_restore
```

- Keep `CREDENTIALS_KEYS` **separately** from database backups; without it stored API keys cannot be decrypted (re-enter them), and with it a stolen backup would expose them.
- Update: `git pull && docker compose up -d --build` (migrations run automatically).
- Key rotation: see `apps/api/README.md` (`pnpm credentials:rotate`).

## Erase an account

Under Personal finances, Delete my data requires the owner's Finoryt password and literal DELETE. Finish active syncs first. The transaction removes the user's queued job data, linked statements, audit records, keys, plans, saved scenarios, stated balances, prices, snapshots, Telegram links, sessions and profile. If the last user was deleted, restart the API for a new one-time owner setup token. External copies (including downloads, Telegram messages and independent backups) need separate retention or removal. Revoke provider keys at the source. Prevent an old restore from reactivating deleted identities or credentials.
