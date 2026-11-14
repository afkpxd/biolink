# biolink

Bio-link pages that run on a Cloudflare Worker: animated WebGL backgrounds, synthesised, uploaded or SoundCloud music with synced lyrics, and a settings panel that edits the page live. One site holds many users, each with a page at `/username`.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:8787. The admin password for local runs comes from `.dev.vars`:

```
ADMIN_PASSWORD=your-local-password
```

## Deploy

```bash
npx wrangler login
npx wrangler secret put ADMIN_PASSWORD
npm run deploy
```

The KV namespace that stores everything is created automatically on first deploy.

## Users

- The **admin** is the username in `ADMIN_USER` (`wrangler.jsonc`), with the `ADMIN_PASSWORD` secret as the password. The admin's page is the one at `/`.
- The admin creates other users from the shield button that slides up above the gear. Each new user gets a one-time password and chooses their own on first login. The admin can reset a lost password to a new one-time password, or delete a user.
- Invite links: in the admin panel, **Invite a friend** makes a one-use link (valid 1, 7 or 30 days). The friend opens it, picks their own username and password, and is walked through a short setup guide for their page. Spent or expired links stop working, and you can cancel an unused one.
- A user can edit only their own page. The admin can edit any page by opening it and using the gear.
- Logins last 30 days and are kept in a cookie.

## Editing a page

Move the mouse to the bottom-right corner to reveal the gear, then log in. Changes preview instantly; **Save** makes them live for every visitor. The admin page's starting values live in `public/config.js`.

- `src/index.js` — the worker (pages, accounts, settings, uploads, lyrics lookup)
- `public/` — the page itself
