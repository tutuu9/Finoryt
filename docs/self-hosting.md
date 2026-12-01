# Self-hosting on a VPS

Tested locally on 2026-11-30 with `DOMAIN=localhost` (Caddy local certificate): setup token → owner account → sign-in → API over HTTPS. Memory at idle: about 370 MB in total (api ~150 MB, web ~100 MB, worker ~60 MB, PostgreSQL ~35 MB, Caddy ~15 MB) — a VPS with 1–2 GB RAM is enough.

## Requirements

- A Linux VPS with Docker Engine and the Compose plugin.
- A domain (or subdomain) with an A/AAAA record pointing to the VPS; ports 80 and 443 open. HTTPS is required for the Telegram Mini App.

## Install

```sh
git clone https://github.com/tutuu9/Finoryt.git && cd Finoryt
cp .env.production.example .env      # fill in DOMAIN and the secrets (commands are in the file)
docker compose up -d --build
docker compose logs api | grep "setup token"   # one-time token for the owner account
```

### Owner account

Open `https://<DOMAIN>`. While the instance has no users, the web app shows a first-run setup screen instead of the sign-in form (it asks the public `GET /api/v1/setup`, which returns only `{ "required": true|false }`). Paste the setup token from the command above, enter email, name and a password of at least 12 characters; the owner account is created and you are signed in. From then on the screen is gone and `POST /api/v1/setup` answers `SETUP_ALREADY_DONE`.

The token is valid until it is used (a new one is printed after 10 wrong attempts or a restart while there are no users). The API endpoint `POST /api/v1/setup {token, email, name, password}` remains available for scripted installs.

## Telegram

1. Create a bot with @BotFather; put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME` into `.env`.
2. `docker compose --profile telegram up -d` (starts the bot; the API enables Mini App sign-in).
3. In the web app: Exchanges → "Link Telegram" → open the link.
4. Optional: in @BotFather set the menu button (`/setmenubutton`) to `https://<DOMAIN>`.

## What runs

| Service | Role | Published |
|---|---|---|
| caddy | HTTPS (Let's Encrypt), `/api/*` → api, rest → web | 80, 443 |
| web | Next.js app / Mini App | internal |
| api | REST API + Better Auth | internal |
| worker | background jobs (sync) | internal |
| bot | Telegram bot (profile `telegram`) | — (long polling) |
| migrate | `prisma migrate deploy`, runs once per start | — |
| db | PostgreSQL 17, volume `db-data` | internal |

## Backups and updates

- Database: `docker compose exec db pg_dump -U finoryt finoryt > finoryt-$(date +%F).sql` — store it encrypted. Restore into an empty database with `psql`.
- Keep `CREDENTIALS_KEYS` **separately** from database backups; without it stored API keys cannot be decrypted (re-enter them), and with it a stolen backup would expose them.
- Update: `git pull && docker compose up -d --build` (migrations run automatically).
- Key rotation: see `apps/api/README.md` (`pnpm credentials:rotate`).
