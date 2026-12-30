# Be Better

Be Better is a mobile-friendly self-improvement app with accounts, daily tasks, XP, levels, coins, and a reward shop.

## Local development

Requirements: Node.js 18 or newer.

```bash
npm install
npm run migrate
npm start
```

Open `http://localhost:3000`.

To open it from a phone on the same Wi-Fi network:

1. Start the server on the computer.
2. Find the computer's local IP address, for example `192.168.1.20`.
3. Open `http://192.168.1.20:3000` on the phone.

## Free internet hosting

The repository includes `render.yaml` for a Render free web service.

1. Push this repository to GitHub.
2. Sign in to Render with GitHub.
3. Choose **New > Blueprint** and select this repository.
4. Render will create a service named `be-better` using the free plan.
5. Open the HTTPS URL provided by Render, for example `https://be-better-xxxx.onrender.com`.

No payment method is required for the free service. Render's free tier may sleep after inactivity and may change its quotas or policy. Check the provider's current free-tier details before relying on it.

The `/health` endpoint can be used for uptime monitoring.

## Persistence and capacity

The app currently uses SQLite and browser local storage. A free Render instance may have no durable disk and can lose SQLite data when restarted or redeployed. This is suitable for a small demo with 10–20 users if data loss is acceptable, but it is not suitable for reliable permanent accounts.

For persistent production storage, add a managed free PostgreSQL database and migrate the backend to it. Do not rely on SQLite in a hosted service if you need accounts and progress to survive restarts.

## Persistent database setup

The app supports both SQLite and managed PostgreSQL.

- Without `DATABASE_URL`, it uses local `data.sqlite`.
- With `DATABASE_URL`, it automatically creates PostgreSQL tables and stores users, tasks, and purchases in PostgreSQL.

To use a free managed PostgreSQL provider:

1. Create a project at Neon or Supabase.
2. Copy the PostgreSQL connection string.
3. In Render, open **be-better → Environment**.
4. Add `DATABASE_URL` with the connection string.
5. Redeploy the web service.

Example key:

```text
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
```

For providers that do not require custom SSL handling, set `PGSSL=disable`. For Neon and Supabase, leave `PGSSL` unset.

Free database quotas and inactivity rules vary by provider and can change. PostgreSQL is the recommended option for accounts that must survive Render restarts and redeployments.

## Account data

- Passwords are hashed with bcrypt.
- Tokens are stored in memory and expire naturally when the server restarts.
- SQLite data is stored in `data.sqlite` locally.
- `data.sqlite` and environment secrets are excluded from Git.

It's still in development!

## API overview

- `POST /register` — create an account
- `POST /login` — obtain a session token
- `POST /logout` — revoke the current token
- `GET /state` — fetch user, task, and inventory state
- `POST /user/task` — complete or undo a task
- `POST /user/purchase` — buy a shop item
- `GET /health` — service health check
