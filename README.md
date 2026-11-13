# biolink

A bio-link page that runs on a Cloudflare Worker: animated WebGL backgrounds, synthesised or uploaded music, and a password-protected settings panel that edits the page live.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:8787. The settings password for local runs comes from `.dev.vars`:

```
ADMIN_PASSWORD=your-local-password
```

## Deploy

```bash
npx wrangler login
npx wrangler secret put ADMIN_PASSWORD
npm run deploy
```

The KV namespace that stores settings, the view count and the uploaded song is created automatically on first deploy.

## Editing the page

Click the gear in the bottom-right corner and enter the password. Changes preview instantly; **Save** makes them live for every visitor. Starting values live in `public/config.js`.

- `src/index.js` — the worker (static files, `/api/config`, `/api/track`, `/api/views`)
- `public/` — the page itself
