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

The KV namespace (songs and pictures) is created automatically on first deploy. Everything small (accounts, pages, settings, history, limits) lives in a D1 database, `biolink`, bound as `DB` in `wrangler.jsonc` (create one with `npx wrangler d1 create biolink` and put its id there). The first time you deploy with D1 on a site that already has data, log in as admin and press **Admin panel → Backup → Copy old data into D1** (or `POST /api/migrate`): it copies the old KV data across. It is safe to press again, and until it has run, reads fall back to the old KV data, so nothing disappears in between.

## Tests

```bash
npm test
```

Unit tests for the colour and loudness maths, plus integration tests that start the worker locally (`wrangler dev`, with a throw-away database) and use it over HTTP: login and rate limits, saving and history, invites, permissions, the users page, backup and restore, uploads, the manifest and the D1 copy.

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

## Discord

Each user can link their Discord account (gear → Discord) and then choose, one switch each and all off by default, to copy their **profile picture**, their **username** and their **live status** onto their page. Their **avatar decoration** can be copied too (its own switch). The status dot uses Discord's own indicator shapes, and what they are playing or listening to appears in a panel beside the card, only while there is something to show (Spotify reads as "playing [song] on Spotify"). Their public Discord connections (GitHub, Twitch, YouTube…) also show up on the Links tab as suggested link buttons, each with its own switch. Live status still comes from [Lanyard](https://discord.gg/lanyard), so the person must be in that server.

The site needs a Discord application for the login. Once, as the owner:

1. Go to https://discord.com/developers/applications and make a **New Application**.
2. OAuth2 → **Redirects**: add `https://YOUR-DOMAIN/api/discord/callback` (add one for every address the site is used on, e.g. the workers.dev one too).
3. Put the **Client ID** in `wrangler.jsonc` as `DISCORD_CLIENT_ID`, and the **Client Secret** in a secret:

   ```bash
   npx wrangler secret put DISCORD_CLIENT_SECRET
   npm run deploy
   ```

### Slash-command bot

The same Discord app can answer slash commands, hosted on this worker (Discord sends each command here as a signed web request, so no bot token or always-on server is needed):

- `/page user` shows someone's page with its preview picture, `/users` lists everyone, `/me` shows the page linked to the Discord account that asks (visible to everyone in the channel).
- `/invite [days] [note]` makes a one-use invite link and posts just the link in the channel. Only the Discord user ID saved in the admin panel (shield → Discord bot) can use it.

To switch it on:

1. On the Discord app's General Information page, copy the **Public Key** into `wrangler.jsonc` as `DISCORD_PUBLIC_KEY` and deploy.
2. Paste the **Interactions Endpoint URL** shown in the admin panel (`https://YOUR-DOMAIN/api/discord/interactions`) into the same Discord page and save. Discord tests it, which only passes once step 1 is deployed.
3. In the admin panel, press **Register commands with Discord**, then use **Add the bot to a server**.

It only answers commands. It can't read ordinary messages or react to people joining, which needs a bot that stays connected.

Until the client ID and secret are set, the Connections tab says login isn't set up. Only the read-only `identify` and `connections` permissions are asked for. The login tokens are kept on the server and never sent to a browser, and the profile is refreshed from Discord at most once an hour.

## SoundCloud search

The Music tab can search SoundCloud and fill in the track link. It uses SoundCloud's official API, so the site needs a SoundCloud app of its own (https://soundcloud.com/you/apps, if your account can register one). Put its credentials in as secrets:

```bash
npx wrangler secret put SOUNDCLOUD_CLIENT_ID
npx wrangler secret put SOUNDCLOUD_CLIENT_SECRET
```

Without them the search box tells the editor so and offers SoundCloud's own search page instead. Results SoundCloud blocks on other sites (often big-label songs) are greyed out with a red icon, and 30-second previews get an amber one.

## Steam "playing now"

The activity panel can show the game someone is playing on Steam. It uses Steam's official Web API, so the site needs a key (free, https://steamcommunity.com/dev/apikey):

```bash
npx wrangler secret put STEAM_API_KEY
```

Each person then opens Settings → Connections → Steam, pastes their profile link (or custom name, or 17-digit ID), and turns the switch on. Their Steam **Game details** must be public. Without the key the Steam section says it isn't switched on.

## History, rate limits and the users page

- **History:** every Save keeps a compressed copy of that page (the last 40). Settings → History lists them with what changed; Preview shows one in the editor without saving, Revert puts it live (and the version it replaced stays in the list).
- **Rate limits:** login (6 wrong tries per person per 10 minutes, 30 per address), invite checks and sign-ups, password changes, uploads, SoundCloud and Steam lookups, and saves are all limited per person or address. The counters live in KV with an expiry.
- **Users page:** the admin edits the public `/users` page on the page itself: logged in as admin, move the mouse to the bottom-right corner, press the gear and a settings panel opens (title, line under it, order, list or grid, card style, what to show, pinned and hidden people, colours). The list changes live as you edit; Save publishes.

## Twitch "live now"

When someone's Twitch channel is live, a red "live now" card (title, game, viewers, how long) appears in the activity panel. It uses Twitch's official API, so the site needs a Twitch app: register one at https://dev.twitch.tv/console/apps (category: Website Integration; any redirect URL, e.g. `https://YOUR-DOMAIN`), then:

```bash
npx wrangler secret put TWITCH_CLIENT_ID
npx wrangler secret put TWITCH_CLIENT_SECRET
```

Each person opens Settings → Connections → Twitch, pastes their channel link or name, and turns the switch on. Without the secrets the Twitch section says it isn't switched on.

## Last.fm "listening now"

The activity panel can show the song someone is scrobbling to Last.fm right now (any player that scrobbles). It needs a free API key from https://www.last.fm/api/account/create:

```bash
npx wrangler secret put LASTFM_API_KEY
```

Each person opens Settings → Connections → Last.fm, pastes their profile link or username and turns the switch on. Their Last.fm privacy setting "Hide recent listening information" must be off. Without the key the section says it isn't switched on.

## Embeds, your own font and cursor, seasonal weather

- **Embedded players:** Settings → Links → Embedded players. Up to 3 YouTube (video or playlist), Spotify, Twitch or SoundCloud links are shown as players on the card. The player's address is built from the ID in the link; nothing else can be embedded.
- **Your own font:** Settings → Style → Name or Text font → Upload your own font (.woff2, .woff, .ttf, .otf up to 2 MB; one per page, usable as the name font and/or the text font).
- **Your own cursor:** Settings → Scene → Cursor → Your own cursor picture (shrunk to 32 px; the click point is the corner or the centre).
- **Seasonal weather:** Settings → Scene → Overlays and weather → Seasonal weather. Follows the season (snow, blossom, fireflies, falling leaves) or one of them fixed, or Off.
- **Phones:** swipe the card to the right to move the lyrics to the middle of the screen; swipe back (or press the round button) to return.

## Settings layout

Every settings tab is a short list of folds (one open at a time). **Profile** (identity, what's shown), **Links** (buttons, social icons, embeds, Discord suggestions), **Style** (the card's look: colours, card, corners, picture, name, text, buttons, activity panel), **Scene** (background, picture behind, overlays and weather, cursor, intro, entrance), **Music** (track, loudness, lyrics), **Connections** (Discord, Twitch, Steam, Last.fm), **Library** (setups, share, starter looks, history), **Account**. Style and Scene each have a search box.

## Backgrounds and particles

- **Backgrounds** live in `public/scenes.js`: one WebGL fragment shader per scene, on a shared toolkit (gradient noise, fbm, Voronoi with true edge distances, a star field) and a shared finish (soft highlight roll-off, edge darkening, dither). The comment at the top of that file lists what a scene can use. To add one, add an entry with a label, up to four sliders and a `vec3 scene(vec2 uv)`; it then appears in Settings → Scene by itself.
- **Particles** (embers, sparkles, bubbles, petals, ash, hearts, the seasonal weather, click sparks and the cursor trail) are drawn on one 2D canvas in `public/app.js`. Each shape is painted once per colour and stamped, things have depth (near ones bigger, faster, brighter), falling things share a slowly changing wind, and bubbles pop.
