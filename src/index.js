// Cloudflare Worker: serves ./public and the API behind it.
//
// Every user has a page at /<username>; "/" is the admin's page. The admin's name is the
// ADMIN_USER var and their password is the ADMIN_PASSWORD secret, so the admin can never be
// locked out. Other users are created by the admin and live in KV.
//
// KV keys:  user:<name>      account (password hash, flags)
//           session:<hash>   a login (stored under a hash of the cookie token), expires after 30 days
//           invite:<token>   a one-use invite link (the token is the secret in the link)
//           discord:<name>   that user's linked Discord profile (id, name, avatar hash, public connections)
//           dtoken:<name>    the Discord login tokens for it, encrypted. Read-only scopes, never sent to any browser
//           dstate:<token>   a Discord login in progress (10 minutes)
//           botcfg           bot settings: { inviteUser } the Discord ID allowed to use /invite
//           config:<name>    that user's page settings        (admin: plain "config")
//           setups:<name>    that user's saved setups         (admin: plain "setups")
//           views:<name>     that page's view count           (admin: plain "views")
//           track:<v>, image:<v>   uploaded files
const MAX_CONFIG_BYTES = 400_000;
const MAX_SETUPS_BYTES = 4_000_000;
const SESSION_SECONDS = 30 * 24 * 3600;
import { withStore } from "./store.js";

const NAME = /^[a-z0-9_]{2,20}$/;
const RESERVED = new Set(["api", "admin", "login", "logout", "settings", "index", "app", "style", "config", "avatar",
  "assets", "static", "public", "favicon", "robots", "user", "users", "null", "undefined", "join", "invite", "invites"]);
const INVITE = /^[a-f0-9]{40}$/;
// Uploaded files, kept in KV under "<kind>:<version>" (KV values cap at 25 MB).
const BLOBS = {
  track: { type: "audio/", max: 20 * 1024 * 1024, wrong: "That is not an audio file.", big: "Song is too large (limit 20 MB)." },
  image: { type: "image/", max: 8 * 1024 * 1024, wrong: "That is not an image.", big: "Image is too large (limit 8 MB)." },
  font: { type: "font/", also: ["application/font-woff", "application/font-woff2", "application/x-font-ttf", "application/x-font-otf", "application/x-font-woff", "application/vnd.ms-opentype", "application/octet-stream"],
    max: 2 * 1024 * 1024, wrong: "That is not a font file (use .woff2, .woff, .ttf or .otf).", big: "Font is too large (limit 2 MB)." },
};

const viewPending = new Map(), viewFlushed = new Map(); // views counted since the last write, per page
const adminName = (env) => String(env.ADMIN_USER || "afkp").toLowerCase();
// The admin's data predates accounts and stays under the original plain keys.
const keyFor = (env, kind, user) => (user === adminName(env) ? kind : `${kind}:${user}`);

export default {
  async fetch(request, rawEnv, ctx) {
    const env = withStore(rawEnv); // small data lives in D1, uploads in KV (see store.js)
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, ctx, url); }
      catch (e) {
        console.error(e);
        if (/429|too many requests|limit exceeded|put.*limit/i.test(String((e && e.message) || e))) return json({ error: "The site has used up its free storage allowance for today, so changes can't be saved right now. It resets at midnight UTC." }, 503);
        return json({ error: "Something went wrong on the server." }, 500);
      }
    }
    if (url.pathname === "/manifest.webmanifest" && env.KV) return serveManifest(env, url);
    const jm = /^\/join\/([a-f0-9]{40})\/?$/.exec(url.pathname);
    if (jm && (request.method === "GET" || request.method === "HEAD")) return serveJoin(request, env, url);
    // /<username> shows that user's page: the same page files, which then load that user's settings.
    const seg = url.pathname.slice(1).replace(/\/$/, "").toLowerCase();
    if ((request.method === "GET" || request.method === "HEAD") && env.KV) {
      if (seg === "") return servePage(request, env, url, adminName(env));
      if (NAME.test(seg) && (seg === adminName(env) || await env.KV.get(`user:${seg}`))) return servePage(request, env, url, seg);
    }
    return env.ASSETS.fetch(request);
  },
};

// The web app manifest: installing a page as an app gives that person's name and address, and the site's icon.
async function serveManifest(env, url) {
  const admin = adminName(env), q = (url.searchParams.get("u") || admin).toLowerCase();
  const user = NAME.test(q) && (q === admin || (await env.KV.get(`user:${q}`))) ? q : admin;
  const cfg = (await env.KV.get(keyFor(env, "config", user), "json")) || {};
  const name = typeof cfg.displayName === "string" && cfg.displayName.trim() ? cfg.displayName.trim().slice(0, 40) : user;
  const start = user === admin ? "/" : `/${user}`;
  const manifest = {
    id: start, name: `@${user}`, short_name: name.slice(0, 12), description: `${name}'s page on ${url.host}`,
    start_url: start, scope: "/", display: "standalone", background_color: "#050505", theme_color: "#050505",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=300" } });
}

// Sends the page with that user's own title, description and preview picture written into it.
// Link previews (Discord, iMessage, …) read these tags without running the page's scripts.
async function servePage(request, env, url, user) {
  const res = await env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method }));
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  const cfg = await syncedConfig(env, user, (await env.KV.get(keyFor(env, "config", user), "json")) || {});
  const str = (v, d = "") => (typeof v === "string" && v.trim() ? v.trim() : d);
  const handle = str(cfg.username, user), name = str(cfg.displayName, handle);
  const title = name.toLowerCase() === handle.toLowerCase() ? `@${handle}` : `${name} (@${handle})`;
  const accent = Array.isArray(cfg.accent) && /^#[0-9a-f]{6}$/i.test(cfg.accent[0]) ? cfg.accent[0] : "#cbd5e1";
  // Best picture first: the stored snapshot of the page, else the profile picture when it is a plain link.
  const shot = await env.KV.get(`previewv:${user}`);
  const avatar = str(cfg.avatar, user === adminName(env) ? "/avatar.webp" : "");
  const image = shot ? `${url.origin}/api/preview?u=${user}&v=${shot}`
    : avatar.startsWith("https://") || (avatar.startsWith("/") && !avatar.startsWith("//")) ? new URL(avatar, url.origin).href : "";
  const set = (value) => ({ element(e) { if (value) e.setAttribute("content", value); else e.remove(); } });
  const out = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent(title); } })
    .on('meta[name="description"]', set(""))
    .on('meta[name="theme-color"]', set(accent)) // Discord colours the embed's edge with this
    .on('link[rel="manifest"]', { element(e) { e.setAttribute("href", `/manifest.webmanifest?u=${user}`); } }) // installing this page installs this person's page
    // Link previews show only "@user on host" and the picture: no bio text.
    .on('meta[property="og:title"]', set(`@${handle} on ${url.host}`))
    .on('meta[property="og:description"]', set(""))
    .on('meta[property="og:url"]', set(`${url.origin}/${user === adminName(env) ? "" : user}`))
    .on('meta[property="og:image"]', set(image))
    .on('meta[property="og:image:width"]', set(shot ? "1200" : ""))
    .on('meta[property="og:image:height"]', set(shot ? "630" : ""))
    .on('meta[name="twitter:card"]', set(shot ? "summary_large_image" : "summary"))
    .on('meta[name="twitter:image"]', set(image))
    .transform(res);
  // The file is shared by every user's page, so never let a cache hand one user's copy to another.
  const headers = new Headers(out.headers);
  headers.delete("etag"); headers.set("cache-control", "no-cache");
  return new Response(out.body, { status: out.status, headers });
}

// The invite page: the normal page files, told not to be indexed or previewed (the link is a secret).
async function serveJoin(request, env, url) {
  const res = await env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method }));
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  const drop = { element(e) { e.remove(); } };
  const out = new HTMLRewriter()
    .on("title", { element(e) { e.setInnerContent("You're invited"); } })
    .on('meta[property="og:title"]', { element(e) { e.setAttribute("content", `You're invited to ${url.host}`); } })
    .on('meta[name="description"], meta[property="og:description"], meta[property="og:image"], meta[property="og:image:width"], meta[property="og:image:height"], meta[name="twitter:image"], meta[property="og:url"]', drop)
    .on('meta[name="twitter:card"]', { element(e) { e.setAttribute("content", "summary"); } })
    .on("head", { element(e) { e.append('<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">', { html: true }); } })
    .transform(res);
  const headers = new Headers(out.headers);
  headers.delete("etag"); headers.set("cache-control", "no-store");
  return new Response(out.body, { status: out.status, headers });
}

// ── Discord ─────────────────────────────────────────────────
// Needs a Discord application: DISCORD_CLIENT_ID (a var) and DISCORD_CLIENT_SECRET (a secret).
// The *_API / *_AUTHORIZE / *_CDN vars only exist so tests can point at a stand-in.
const dApi = (env) => String(env.DISCORD_API || "https://discord.com/api/v10").replace(/\/$/, "");
const dAuthorize = (env) => env.DISCORD_AUTHORIZE || "https://discord.com/oauth2/authorize";
const dCdn = (env) => String(env.DISCORD_CDN || "https://cdn.discordapp.com").replace(/\/$/, "");
const discordReady = (env) => !!(env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET);
const avatarUrl = (user, rec) => `/api/discord/avatar?u=${user}&v=${rec.avatar || "d"}`;
const decorationUrl = (user, rec) => (rec.decoration ? `/api/discord/decoration?u=${user}&v=${rec.decoration}` : "");

// Public connections that turn into a link button, with the address each one points at.
const hostName = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const enc = encodeURIComponent;
const CONNECTIONS = {
  github: (c) => ({ title: "GitHub", url: `https://github.com/${enc(c.name)}`, icon: "simple-icons:github" }),
  twitch: (c) => ({ title: "Twitch", url: `https://twitch.tv/${enc(c.name)}`, icon: "simple-icons:twitch" }),
  twitter: (c) => ({ title: "X", url: `https://x.com/${enc(c.name)}`, icon: "simple-icons:x" }),
  instagram: (c) => ({ title: "Instagram", url: `https://instagram.com/${enc(c.name)}`, icon: "simple-icons:instagram" }),
  tiktok: (c) => ({ title: "TikTok", url: `https://tiktok.com/@${enc(c.name)}`, icon: "simple-icons:tiktok" }),
  reddit: (c) => ({ title: "Reddit", url: `https://reddit.com/user/${enc(c.name)}`, icon: "simple-icons:reddit" }),
  youtube: (c) => ({ title: "YouTube", url: `https://youtube.com/channel/${enc(c.id)}`, icon: "simple-icons:youtube" }),
  steam: (c) => ({ title: "Steam", url: `https://steamcommunity.com/profiles/${enc(c.id)}`, icon: "simple-icons:steam" }),
  spotify: (c) => ({ title: "Spotify", url: `https://open.spotify.com/user/${enc(c.id)}`, icon: "simple-icons:spotify" }),
  bluesky: (c) => ({ title: "Bluesky", url: `https://bsky.app/profile/${enc(c.name)}`, icon: "simple-icons:bluesky" }),
  facebook: (c) => ({ title: "Facebook", url: `https://facebook.com/${enc(c.id)}`, icon: "simple-icons:facebook" }),
  domain: (c) => (hostName.test(c.name) ? { title: c.name, url: `https://${c.name}`, icon: "lucide:globe" } : null),
  mastodon: (c) => { const m = /^([\w.-]+)@([a-z0-9.-]+\.[a-z]{2,})$/i.exec(c.name); return m ? { title: "Mastodon", url: `https://${m[2]}/@${enc(m[1])}`, icon: "simple-icons:mastodon" } : null; },
};
function suggestions(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    // Only what the person has chosen to show publicly on their Discord profile.
    if (!c || c.revoked || c.visibility !== 1 || typeof c.type !== "string" || !CONNECTIONS[c.type]) continue;
    const conn = { id: String(c.id || ""), name: String(c.name || "").slice(0, 100) };
    if (!conn.name && !conn.id) continue;
    const link = CONNECTIONS[c.type](conn);
    if (link) out.push({ key: `${c.type}:${conn.id}`.slice(0, 80), subtitle: c.type === "domain" ? "" : `@${conn.name}`, ...link });
  }
  return out.slice(0, 20);
}
async function discordToken(env, params, basic) {
  const r = await fetch(`${dApi(env)}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(basic ? { authorization: `Basic ${btoa(`${env.DISCORD_CLIENT_ID}:${env.DISCORD_CLIENT_SECRET}`)}` } : {}) },
    body: new URLSearchParams(basic ? params : { client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, ...params }),
  });
  if (!r.ok) throw new Error(`Discord refused the login (${r.status})`);
  return r.json();
}
async function discordProfile(env, access) {
  const h = { authorization: `Bearer ${access}` };
  const me = await fetch(`${dApi(env)}/users/@me`, { headers: h });
  if (!me.ok) throw new Error(`Could not read the Discord profile (${me.status})`);
  const u = await me.json();
  if (!/^\d{5,25}$/.test(String(u.id))) throw new Error("Discord sent an unexpected profile");
  let conns = [];
  try { const c = await fetch(`${dApi(env)}/users/@me/connections`, { headers: h }); if (c.ok) conns = await c.json(); } catch {}
  return {
    id: String(u.id), username: String(u.username || "").slice(0, 40), name: String(u.global_name || u.username || "").slice(0, 60),
    avatar: typeof u.avatar === "string" && /^(a_)?[a-f0-9]{16,40}$/i.test(u.avatar) ? u.avatar : "", connections: suggestions(conns),
    // The animated frame some people put around their picture (a Discord Nitro / shop item).
    decoration: u.avatar_decoration_data && typeof u.avatar_decoration_data.asset === "string" && /^[\w-]{3,80}$/.test(u.avatar_decoration_data.asset) ? u.avatar_decoration_data.asset : "",
  };
}
// Updates the stored profile from Discord. At most one attempt an hour per person, whatever the outcome.
async function refreshDiscord(env, user) {
  const rec = await env.KV.get(`discord:${user}`, "json"), tok = await getTokens(env, user);
  if (!rec || !tok) return rec;
  rec.refreshedAt = Date.now();
  await env.KV.put(`discord:${user}`, JSON.stringify(rec));
  try {
    let access = tok.access;
    if (!tok.exp || tok.exp < Date.now() + 60_000) {
      const t = await discordToken(env, { grant_type: "refresh_token", refresh_token: tok.refresh });
      access = t.access_token;
      await putTokens(env, user, { access, refresh: t.refresh_token || tok.refresh, exp: Date.now() + (Number(t.expires_in) || 604800) * 1000 });
    }
    const next = { ...rec, ...(await discordProfile(env, access)), refreshedAt: Date.now(), error: "" };
    await env.KV.put(`discord:${user}`, JSON.stringify(next));
    return next;
  } catch (e) {
    rec.error = String((e && e.message) || e).slice(0, 120);
    await env.KV.put(`discord:${user}`, JSON.stringify(rec));
    return rec;
  }
}
// What the public page may know: only the parts the owner has switched on.
async function publicDiscord(env, ctx, user, cfg) {
  const rec = await env.KV.get(`discord:${user}`, "json");
  if (!rec) return undefined;
  const sync = cfg.sync || {};
  if ((sync.pfp || sync.username || sync.presence) && (!rec.refreshedAt || rec.refreshedAt < Date.now() - 3_600_000)) ctx.waitUntil(refreshDiscord(env, user));
  const out = { linked: true };
  if (sync.presence) out.id = rec.id;
  if (sync.username && rec.name) out.name = rec.name;
  if (sync.pfp) out.avatar = avatarUrl(user, rec);
  if (sync.decoration && rec.decoration) out.decoration = decorationUrl(user, rec);
  return out;
}
// The saved settings with the synced name and picture applied, for link previews and the /users list.
async function syncedConfig(env, user, cfg) {
  const sync = cfg.sync || {};
  if (!sync.pfp && !sync.username) return cfg;
  const rec = await env.KV.get(`discord:${user}`, "json");
  if (!rec) return cfg;
  const out = { ...cfg };
  if (sync.username && rec.name) out.displayName = rec.name;
  if (sync.pfp) out.avatar = avatarUrl(user, rec);
  return out;
}

// A one-use invite link: valid for 1, 7 or 30 days, and gone the moment someone signs up with it.
async function createInvite(env, note, daysIn) {
  const days = [1, 7, 30].includes(Number(daysIn)) ? Number(daysIn) : 7;
  const token = hex(crypto.getRandomValues(new Uint8Array(20)));
  const inv = { created: Date.now(), exp: Date.now() + days * 86400_000, note: String(note || "").slice(0, 60), usedBy: null };
  await env.KV.put(`invite:${token}`, JSON.stringify(inv), { expirationTtl: days * 86400 + 90 * 86400 });
  return { token, ...inv };
}

// ── Discord bot: slash commands, answered over HTTP ─────────────────
// Discord posts each command to /api/discord/interactions, signed with the app's key. No bot token and
// no always-on connection: the worker checks the signature, looks things up, and replies.
// Needs DISCORD_PUBLIC_KEY (a var: the app's "Public Key" on Discord's developer page).
const COMMANDS = [
  { name: "page", description: "Show someone's page", type: 1, integration_types: [0, 1], contexts: [0, 1, 2],
    options: [{ type: 3, name: "user", description: "Their username on the site", required: true, autocomplete: true }] },
  { name: "users", description: "List everyone who has a page", type: 1, integration_types: [0, 1], contexts: [0, 1, 2] },
  { name: "me", description: "Show your own page (your Discord must be linked on the site)", type: 1, integration_types: [0, 1], contexts: [0, 1, 2] },
  { name: "invite", description: "Make a one-use invite link (owner only)", type: 1, integration_types: [0, 1], contexts: [0, 1, 2],
    options: [
      { type: 4, name: "days", description: "How long it works (default 7)", required: false, choices: [{ name: "1 day", value: 1 }, { name: "7 days", value: 7 }, { name: "30 days", value: 30 }] },
      { type: 3, name: "note", description: "Who it is for (saved in the admin panel)", required: false, max_length: 60 },
    ] },
];
async function verifyDiscord(request, env, text) {
  const sig = request.headers.get("x-signature-ed25519") || "", ts = request.headers.get("x-signature-timestamp") || "";
  if (!/^[a-f0-9]{64}$/i.test(String(env.DISCORD_PUBLIC_KEY || "")) || !/^[a-f0-9]{128}$/i.test(sig) || !/^\d{9,12}$/.test(ts)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // a captured request cannot be replayed later
  const raw = unhex(env.DISCORD_PUBLIC_KEY), data = new TextEncoder().encode(ts + text);
  for (const alg of [{ name: "Ed25519" }, { name: "NODE-ED25519", namedCurve: "NODE-ED25519" }]) {
    try {
      const key = await crypto.subtle.importKey("raw", raw, alg, false, ["verify"]);
      return await crypto.subtle.verify(alg.name, key, unhex(sig), data);
    } catch {}
  }
  return false;
}
async function listPeople(env) {
  const admin = adminName(env);
  const names = [admin, ...(await env.KV.list({ prefix: "user:" })).keys.map((k) => k.name.slice(5))];
  return (await Promise.all(names.map(async (n) => {
    const cfg = await syncedConfig(env, n, (await env.KV.get(keyFor(env, "config", n), "json")) || {});
    const rec = n === admin ? { uid: 1 } : (await env.KV.get(`user:${n}`, "json")) || {};
    return { uid: Number(rec.uid) || 0, username: n, name: typeof cfg.displayName === "string" && cfg.displayName.trim() ? cfg.displayName.trim().slice(0, 60) : n, cfg };
  }))).filter((p) => p.uid).sort((a, b) => a.uid - b.uid);
}
const pageLink = (env, origin, user) => `${origin}/${user === adminName(env) ? "" : user}`;
// A person's page as a Discord message: their picture and name, a line or two of bio, a few facts, their
// links, the preview picture, and buttons that open the page and their first few links.
async function pageCard(env, origin, person, mine) {
  const { username: user, name, uid, cfg } = person;
  const admin = adminName(env), host = new URL(origin).host;
  const link = pageLink(env, origin, user);
  const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  const md = (v) => clean(v, 80).replace(/([\\`*_~|>\[\]()])/g, "\\$1"); // text that can sit inside markdown without being read as markdown
  const absolute = (u) => (typeof u === "string" && u.startsWith("/") && !u.startsWith("//") ? origin + u : typeof u === "string" && /^https?:\/\/[^\s]{1,480}$/.test(u) ? u : "");
  const web = (u) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };
  const [v, views, rec] = await Promise.all([
    env.KV.get(`previewv:${user}`), env.KV.get(keyFor(env, "views", user)), user === admin ? null : env.KV.get(`user:${user}`, "json"),
  ]);
  const colour = Array.isArray(cfg.accent) && /^#[0-9a-f]{6}$/i.test(cfg.accent[0]) ? parseInt(cfg.accent[0].slice(1), 16) : 0xcbd5e1;
  const avatar = absolute(cfg.avatar);
  const bio = (Array.isArray(cfg.bio) ? cfg.bio : []).map((x) => clean(x, 160)).filter(Boolean).slice(0, 3).map((x) => `> ${x}`).join("\n");
  const tag = clean(cfg.tagline, 120);
  const fields = [{ name: "UID", value: `#${uid}`, inline: true }, { name: "Views", value: Number(views || 0).toLocaleString("en-US"), inline: true }];
  if (rec && rec.created) fields.push({ name: "Joined", value: `<t:${Math.floor(rec.created / 1000)}:D>`, inline: true });
  else if (user === admin) fields.push({ name: "Role", value: "Owner", inline: true });
  const place = clean(cfg.location, 60);
  if (place) fields.push({ name: "Location", value: md(place), inline: true });
  const links = (Array.isArray(cfg.links) ? cfg.links : []).map((l) => ({ title: clean(l && l.title, 40), url: web(l && l.url) })).filter((l) => l.title && l.url && l.url.length <= 512);
  if (links.length) fields.push({ name: "Links", value: links.slice(0, 6).map((l) => `[${md(l.title)}](<${l.url}>)`).join("  ·  ").slice(0, 1024), inline: false });
  const embed = {
    author: { name: `@${user}`, url: link, ...(avatar ? { icon_url: avatar } : {}) },
    title: clean(name, 120) || user, url: link, color: colour,
    description: [tag ? `*${md(tag)}*` : "", bio].filter(Boolean).join("\n") || undefined,
    fields, footer: { text: `${host}${user === admin ? "" : "/" + user}` },
  };
  embed.image = { url: `${origin}/api/preview?u=${user}${v ? `&v=${v}` : ""}` }; // without a version it is still tried: Discord just leaves it out if there is no picture
  if (avatar) embed.thumbnail = { url: avatar };
  // Buttons: open the page, then up to four of their own links.
  const buttons = [{ type: 2, style: 5, label: "Open page", url: link }, ...links.slice(0, 4).map((l) => ({ type: 2, style: 5, label: l.title.slice(0, 80), url: l.url }))];
  return { embeds: [embed], components: [{ type: 1, components: buttons }] };
}
const say = (data, hidden) => ({ type: 4, data: { allowed_mentions: { parse: [] }, ...(hidden ? { flags: 64 } : {}), ...data } });
async function runCommand(env, origin, it) {
  const who = String((it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || "");
  const data = it.data || {}, opt = (n) => ((data.options || []).find((o) => o.name === n) || {}).value;
  if (it.type === 4) { // autocomplete for /page
    const typed = String(((data.options || []).find((o) => o.focused) || {}).value || "").toLowerCase().replace(/^@/, "");
    const hits = (await listPeople(env)).filter((p) => p.username.includes(typed) || p.name.toLowerCase().includes(typed)).slice(0, 25);
    return { type: 8, data: { choices: hits.map((p) => ({ name: `${p.name} (@${p.username})`.slice(0, 100), value: p.username })) } };
  }
  if (data.name === "page") {
    const want = String(opt("user") || "").trim().toLowerCase().replace(/^@/, "");
    const person = (await listPeople(env)).find((p) => p.username === want);
    return person ? say(await pageCard(env, origin, person)) : say({ content: `There is no page for @${want.slice(0, 40)}.` }, true);
  }
  if (data.name === "users") {
    const people = await listPeople(env);
    let text = "", shown = 0;
    for (const p of people) {
      const line = `\`${p.uid}\` [${p.name.replace(/[\[\]]/g, "")}](${pageLink(env, origin, p.username)})${p.name.toLowerCase() === p.username ? "" : ` @${p.username}`}\n`;
      if (text.length + line.length > 3800) break;
      text += line; shown++;
    }
    if (shown < people.length) text += `…and ${people.length - shown} more`;
    return say({ embeds: [{ title: `Users on ${new URL(origin).host}`, url: `${origin}/users`, description: text || "Nobody yet.", color: 0xcbd5e1, footer: { text: `${people.length} ${people.length === 1 ? "page" : "pages"}` } }] });
  }
  if (data.name === "me") {
    // the site account whose linked Discord is this person
    const { keys } = await env.KV.list({ prefix: "discord:" });
    let user = "";
    for (const k of keys) { const rec = await env.KV.get(k.name, "json"); if (rec && who && rec.id === who) { user = k.name.slice(8); break; } }
    const person = user ? (await listPeople(env)).find((p) => p.username === user) : null;
    return person ? say(await pageCard(env, origin, person))
      : say({ content: `Your Discord isn't linked to a page. Log in at ${origin}, open the gear, then the Discord tab, and press Link my Discord.` }, true);
  }
  if (data.name === "invite") {
    const cfg = (await env.KV.get("botcfg", "json")) || {};
    if (!who || !cfg.inviteUser || who !== String(cfg.inviteUser)) return say({ content: "Only the person set up as the owner can make invites." }, true);
    const inv = await createInvite(env, opt("note"), opt("days"));
    return say({ content: `${origin}/join/${inv.token}` });
  }
  return say({ content: "I don't know that command." }, true);
}

// Makes an account: reserves the next UID and writes the user and their starting page.
async function createUser(env, name, password, mustChange) {
  // One more than the highest UID in use right now (the admin is 1). Numbers are never filled in
  // behind the highest, but the top one comes back if that account is deleted.
  const { keys } = await env.KV.list({ prefix: "user:" });
  let top = 1;
  for (const k of keys) { const u = await env.KV.get(k.name, "json"); if (u && Number(u.uid) > top) top = Number(u.uid); }
  const uid = top + 1;
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  await env.KV.put(`user:${name}`, JSON.stringify({ name, uid, salt, hash: await hashPassword(password, salt), mustChange, sv: 1, created: Date.now() }));
  await env.KV.put(`config:${name}`, JSON.stringify({ username: name, displayName: name, uid: String(uid), music: { track: "off" } }));
  return uid;
}

async function api(request, env, ctx, url) {
  const path = url.pathname.slice(5), method = request.method;
  const read = method === "GET" || method === "HEAD";
  if (!env.KV) return json({ error: "No KV namespace is bound, so nothing can be stored." }, 503);
  // Logins ride on a cookie, so refuse changes that another website tries to make with it.
  const origin = request.headers.get("origin");
  if (!read && origin && new URL(origin).host !== url.host) return json({ error: "Bad origin." }, 403);

  const me = await session(request, env);
  const admin = adminName(env);
  const exists = async (u) => u === admin || !!(await env.KV.get(`user:${u}`));
  // Which page a request is about: ?u=<name>, or the admin's when absent.
  const page = (url.searchParams.get("u") || admin).toLowerCase();
  if (!NAME.test(page)) return json({ error: "No such page." }, 404);
  const signedIn = () => (!me ? json({ error: "Log in first." }, 401)
    : me.mustChange ? json({ error: "Set your own password first." }, 403) : null);
  // A user may change only their own page; the admin may change any.
  const mayEdit = () => signedIn() || (me.admin || me.user === page ? null : json({ error: "You can only edit your own page." }, 403));
  const body = async (max) => {
    const text = await request.text();
    if (text.length > max) return { tooBig: true };
    try { return { value: JSON.parse(text) }; } catch { return { bad: true }; }
  };

  if (path === "views") {
    if (!(await exists(page))) return json({ views: null });
    const key = keyFor(env, "views", page);
    const stored = parseInt((await env.KV.get(key)) || "0", 10) || 0;
    if (method === "POST") {
      viewPending.set(key, (viewPending.get(key) || 0) + 1);
      if (Date.now() - (viewFlushed.get(key) || 0) > 120000) {
        viewFlushed.set(key, Date.now());
        const add = viewPending.get(key); viewPending.set(key, 0);
        ctx.waitUntil(env.KV.put(key, String(stored + add)).catch(() => viewPending.set(key, (viewPending.get(key) || 0) + add)));
      }
    }
    return json({ views: stored + (viewPending.get(key) || 0) });
  }

  // ── accounts ──────────────────────────────────────────────
  if (path === "login" && method === "POST") {
    const b = (await body(2000)).value || {};
    const name = String(b.user || "").trim().toLowerCase().replace(/^@/, ""), given = String(b.password || "");
    const ip = ipOf(request);
    { const w = Math.max(await rlWait(env, "login", `${ip}|${name}`, 6), await rlWait(env, "loginip", ip, 30)); if (w) return tooMany(w); }
    let ok = false, sv = 0;
    if (name === admin) {
      if (!env.ADMIN_PASSWORD) return json({ error: "ADMIN_PASSWORD is not set on the worker." }, 503);
      ok = await sameText(given, env.ADMIN_PASSWORD);
      sv = await adminStamp(env);
    } else if (NAME.test(name)) {
      const rec = await env.KV.get(`user:${name}`, "json");
      // Hash even when the user does not exist, so the reply takes the same time either way.
      const hash = await hashPassword(given, rec ? rec.salt : "00".repeat(16));
      ok = !!rec && sameHex(hash, rec.hash);
      sv = rec ? rec.sv : 0;
    }
    if (!ok) {
      await Promise.all([rlHit(env, "login", `${ip}|${name}`, 600), rlHit(env, "loginip", ip, 600)]);
      await new Promise((r) => setTimeout(r, 600)); // slow down guessing
      return json({ error: "Wrong username or password." }, 401);
    }
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.KV.put(await sessKey(token), JSON.stringify({ user: name, sv }), { expirationTtl: SESSION_SECONDS });
    const out = json(await whoAmI(env, await session(new Request(url, { headers: { cookie: `sid=${token}` } }), env)));
    out.headers.set("set-cookie", `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
    return out;
  }
  if (path === "logout" && method === "POST") {
    if (me) await Promise.all([env.KV.delete(await sessKey(me.token)), env.KV.delete(`session:${me.token}`)]);
    const out = json({ ok: true });
    out.headers.set("set-cookie", "sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    return out;
  }
  if (path === "me") return json(await whoAmI(env, me));
  if (path === "password" && method === "POST") {
    if (!me) return json({ error: "Log in first." }, 401);
    if (me.admin) return json({ error: "The admin password is set on the worker: npx wrangler secret put ADMIN_PASSWORD" }, 400);
    const b = (await body(2000)).value || {};
    { const w = memLimit("pw", me.user, 5, 3600); if (w) return tooMany(w); }
    const next = String(b.password || "");
    if (next.length < 8 || next.length > 200) return json({ error: "Use at least 8 characters." }, 400);
    const rec = me.rec;
    rec.salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    rec.hash = await hashPassword(next, rec.salt);
    rec.mustChange = false;
    rec.sv += 1; // signs out every other device
    await env.KV.put(`user:${me.user}`, JSON.stringify(rec));
    await env.KV.put(await sessKey(me.token), JSON.stringify({ user: me.user, sv: rec.sv }), { expirationTtl: SESSION_SECONDS });
    return json({ ok: true });
  }

  // The public list of everyone with a page, in UID order, for /users. Only what each page already shows.
  if (path === "directory" && read) {
    const names = [admin, ...(await env.KV.list({ prefix: "user:" })).keys.map((k) => k.name.slice(5))];
    const people = (await Promise.all(names.map(async (n) => {
      const cfg = await syncedConfig(env, n, (await env.KV.get(keyFor(env, "config", n), "json")) || {});
      const rec = n === admin ? { uid: 1 } : (await env.KV.get(`user:${n}`, "json")) || {};
      const av = typeof cfg.avatar === "string" ? cfg.avatar : "";
      // Pictures stored in the settings can be big, so only small ones travel in this list.
      const avatar = /^(\/api\/image\?v=[a-z0-9]+|\/api\/discord\/avatar\?u=[a-z0-9_]+&v=[\w-]+|\/(?!\/)[\w./-]+|https:\/\/[^\s"'()\\]+)$/.test(av) || (av.length < 60_000 && /^data:image\/(webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(av)) ? av : (n === admin && !av ? "/avatar.webp" : "");
      // Each person's own colours and background picture, so the list can look like their page.
      const hex = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
      const colours = Array.isArray(cfg.accent) && cfg.accent.length >= 3 && cfg.accent.slice(0, 3).every(hex) ? cfg.accent.slice(0, 3) : null;
      const bv = await env.KV.get(`bgthumbv:${n}`);
      return { uid: Number(rec.uid) || 0, accent: colours, bg: bv ? `/api/bgthumb?u=${n}&v=${bv}` : "", username: n, name: typeof cfg.displayName === "string" && cfg.displayName.trim() ? cfg.displayName.trim().slice(0, 60) : n, avatar };
    }))).filter((p) => p.uid).sort((x, y) => x.uid - y.uid);
    const adminCfg = (await env.KV.get(keyFor(env, "config", admin), "json")) || {};
    const accent = Array.isArray(adminCfg.accent) && /^#[0-9a-f]{6}$/i.test(adminCfg.accent[0]) ? adminCfg.accent : null;
    const upage = cleanUsersPage(await env.KV.get("userspage", "json"));
    // The admin editing the page sees everyone (the hidden ones too), always fresh.
    const all = url.searchParams.get("all") === "1" && !!me && me.admin;
    const shown = all ? people : people.filter((p) => !upage.hidden.includes(p.username));
    const res = json({ people: shown, accent, host: url.host, page: upage });
    res.headers.set("cache-control", all ? "private, no-store" : "public, max-age=30");
    return res;
  }

  // ── Discord bot ───────────────────────────────────────────
  if (path === "discord/interactions" && method === "POST") {
    const text = await request.text();
    if (!(await verifyDiscord(request, env, text))) return json({ error: "Bad signature." }, 401);
    let it; try { it = JSON.parse(text); } catch { return json({ error: "Bad request." }, 400); }
    if (it.type === 1) return json({ type: 1 }); // Discord's "are you there?" check
    try { return json(await runCommand(env, url.origin, it)); }
    catch (e) { console.error(e); return json(say({ content: "Something went wrong on my side. Try again in a moment." }, true)); }
  }
  if (path === "bot" || path === "bot/register") {
    if (!me || !me.admin) return json({ error: "Only the admin can manage the bot." }, 403);
    const cfg = (await env.KV.get("botcfg", "json")) || {};
    if (path === "bot" && read) {
      return json({
        interactionsUrl: `${url.origin}/api/discord/interactions`, publicKeySet: /^[a-f0-9]{64}$/i.test(String(env.DISCORD_PUBLIC_KEY || "")),
        appReady: discordReady(env), inviteUser: cfg.inviteUser || "", commands: COMMANDS.map((c) => c.name),
        installUrl: env.DISCORD_CLIENT_ID ? `https://discord.com/oauth2/authorize?client_id=${env.DISCORD_CLIENT_ID}&scope=applications.commands` : "",
      });
    }
    if (path === "bot" && method === "PUT") {
      const v = String(((await body(500)).value || {}).inviteUser || "").trim();
      if (v && !/^\d{5,25}$/.test(v)) return json({ error: "A Discord user ID is only digits (17–19 of them)." }, 400);
      await env.KV.put("botcfg", JSON.stringify({ ...cfg, inviteUser: v }));
      return json({ ok: true, inviteUser: v });
    }
    if (path === "bot/register" && method === "POST") {
      if (!discordReady(env)) return json({ error: "Discord login isn't set up yet (client ID and secret)." }, 503);
      try {
        const t = await discordToken(env, { grant_type: "client_credentials", scope: "applications.commands.update" }, true);
        const r = await fetch(`${dApi(env)}/applications/${env.DISCORD_CLIENT_ID}/commands`, { method: "PUT", headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/json" }, body: JSON.stringify(COMMANDS) });
        if (!r.ok) return json({ error: `Discord said ${r.status}: ${(await r.text()).slice(0, 200)}` }, 502);
        return json({ ok: true, registered: (await r.json()).length });
      } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 200) }, 502); }
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // ── Discord ───────────────────────────────────────────────
  if (path === "discord/avatar" && read) {
    const rec = await env.KV.get(`discord:${page}`, "json");
    const cfg = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
    const owner = !!me && (me.admin || me.user === page);
    if (!rec || (!(cfg.sync && cfg.sync.pfp) && !owner)) return json({ error: "No picture." }, 404);
    const cdn = dCdn(env);
    const from = rec.avatar ? `${cdn}/avatars/${rec.id}/${rec.avatar}.${rec.avatar.startsWith("a_") ? "gif" : "png"}?size=256`
      : `${cdn}/embed/avatars/${Number((BigInt(rec.id) >> 22n) % 6n)}.png`;
    const up = await fetch(from);
    if (!up.ok) return json({ error: "Discord has no picture." }, 502);
    // Served from here so the page can draw it (link previews) and the address never changes shape.
    return new Response(method === "HEAD" ? null : up.body, { headers: { "content-type": up.headers.get("content-type") || "image/png", "cache-control": cfg.sync && cfg.sync.pfp ? "public, max-age=3600" : "private, max-age=300" } });
  }
  if (path === "discord/decoration" && read) {
    const rec = await env.KV.get(`discord:${page}`, "json");
    const cfg = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
    const owner = !!me && (me.admin || me.user === page);
    if (!rec || !rec.decoration || (!(cfg.sync && cfg.sync.decoration) && !owner)) return json({ error: "No decoration." }, 404);
    // passthrough keeps the animation of animated decorations
    const up = await fetch(`${dCdn(env)}/avatar-decoration-presets/${rec.decoration}.png?size=240&passthrough=true`);
    if (!up.ok) return json({ error: "Discord has no decoration." }, 502);
    return new Response(method === "HEAD" ? null : up.body, { headers: { "content-type": up.headers.get("content-type") || "image/png", "cache-control": cfg.sync && cfg.sync.decoration ? "public, max-age=3600" : "private, max-age=300" } });
  }
  if (path === "discord/start" && read) {
    if (!me) return new Response(null, { status: 302, headers: { location: "/" } });
    if (!discordReady(env)) return json({ error: "Discord login is not set up on this site yet." }, 503);
    const state = hex(crypto.getRandomValues(new Uint8Array(16)));
    await env.KV.put(`dstate:${state}`, JSON.stringify({ user: me.user }), { expirationTtl: 600 });
    const to = new URL(dAuthorize(env));
    to.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: "code", scope: "identify connections", state, redirect_uri: `${url.origin}/api/discord/callback`, prompt: "consent" }).toString();
    return new Response(null, { status: 302, headers: { location: to.href, "cache-control": "no-store" } });
  }
  if (path === "discord/callback" && read) {
    const back = (me && !me.admin ? `/${me.user}` : "/");
    const fail = (why) => new Response(null, { status: 302, headers: { location: `${back}#discord=${enc(why)}`, "cache-control": "no-store" } });
    const code = url.searchParams.get("code") || "", state = url.searchParams.get("state") || "";
    const st = /^[a-f0-9]{32}$/.test(state) ? await env.KV.get(`dstate:${state}`, "json") : null;
    if (st) await env.KV.delete(`dstate:${state}`); // one use
    if (url.searchParams.get("error")) return fail("cancelled");
    if (!st || !code) return fail("expired");
    if (!me || me.user !== st.user) return fail("wrong-account");
    try {
      const t = await discordToken(env, { grant_type: "authorization_code", code, redirect_uri: `${url.origin}/api/discord/callback` });
      const prof = await discordProfile(env, t.access_token);
      await putTokens(env, me.user, { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + (Number(t.expires_in) || 604800) * 1000 });
      await env.KV.put(`discord:${me.user}`, JSON.stringify({ ...prof, linkedAt: Date.now(), refreshedAt: Date.now(), error: "" }));
      return new Response(null, { status: 302, headers: { location: `${back}#discord=ok`, "cache-control": "no-store" } });
    } catch (e) { console.error(e); return fail("failed"); }
  }
  if (path === "discord" || path === "discord/unlink" || path === "discord/refresh") {
    const fail = mayEdit();
    if (fail) return fail;
    if (path === "discord" && read) {
      const rec = await env.KV.get(`discord:${page}`, "json");
      const base = { configured: discordReady(env), canLink: me.user === page, linked: !!rec };
      if (!rec) return json(base);
      return json({ ...base, id: rec.id, username: rec.username, name: rec.name, avatar: avatarUrl(page, rec), decoration: decorationUrl(page, rec), connections: rec.connections || [], refreshedAt: rec.refreshedAt || 0, error: rec.error || "" });
    }
    if (path === "discord/unlink" && method === "POST") {
      if (me.user !== page && !me.admin) return json({ error: "Only the owner can unlink Discord." }, 403);
      await Promise.all([`discord:${page}`, `dtoken:${page}`].map((k) => env.KV.delete(k)));
      return json({ ok: true });
    }
    if (path === "discord/refresh" && method === "POST") {
      const rec = await refreshDiscord(env, page);
      if (!rec) return json({ error: "Discord is not linked." }, 404);
      return json({ ok: true, error: rec.error || "" });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // ── invites ───────────────────────────────────────────────
  if (path === "invite" && read) {
    const t = String(url.searchParams.get("t") || "");
    const ip = ipOf(request);
    { const w = await rlWait(env, "invite", ip, 40); if (w) return tooMany(w); }
    const inv = INVITE.test(t) ? await env.KV.get(`invite:${t}`, "json") : null;
    if (!inv || inv.usedBy || inv.exp < Date.now()) {
      await rlHit(env, "invite", ip, 600);
      await new Promise((r) => setTimeout(r, 400));
      return json({ valid: false, reason: !inv ? "unknown" : inv.usedBy ? "used" : "expired" }, 404);
    }
    return json({ valid: true, note: inv.note || "", host: url.host });
  }
  if (path === "join" && method === "POST") {
    const b = (await body(2000)).value || {};
    const jip = ipOf(request);
    { const w = await rlWait(env, "join", jip, 10); if (w) return tooMany(w); }
    const t = String(b.token || ""), name = String(b.name || "").trim().toLowerCase().replace(/^@/, ""), password = String(b.password || "");
    const inv = INVITE.test(t) ? await env.KV.get(`invite:${t}`, "json") : null;
    if (!inv || inv.usedBy || inv.exp < Date.now()) {
      await rlHit(env, "join", jip, 3600);
      await new Promise((r) => setTimeout(r, 600)); // slow down guessing
      return json({ error: "This invite link has already been used or has expired." }, 410);
    }
    if (!NAME.test(name)) return json({ error: "Usernames are 2–20 characters: letters, numbers or _." }, 400);
    if (RESERVED.has(name) || name === admin || (await env.KV.get(`user:${name}`))) return json({ error: "That username is taken. Try another." }, 409);
    if (password.length < 8 || password.length > 200) return json({ error: "Use at least 8 characters for the password." }, 400);
    // Burn the invite before anything else, so a repeat or parallel use finds it spent.
    inv.usedBy = name; inv.usedAt = Date.now();
    await env.KV.put(`invite:${t}`, JSON.stringify(inv), { expirationTtl: 90 * 86400 });
    const check = await env.KV.get(`invite:${t}`, "json");
    if (!check || check.usedBy !== name) return json({ error: "This invite link has already been used." }, 410);
    await createUser(env, name, password, false);
    const rec = await env.KV.get(`user:${name}`, "json");
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.KV.put(await sessKey(token), JSON.stringify({ user: name, sv: rec.sv }), { expirationTtl: SESSION_SECONDS });
    const out = json({ ok: true, user: name });
    out.headers.set("set-cookie", `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
    return out;
  }
  if (path === "invites") {
    if (!me || !me.admin) return json({ error: "Only the admin can manage invites." }, 403);
    if (method === "GET") {
      const { keys } = await env.KV.list({ prefix: "invite:" });
      const list = (await Promise.all(keys.map(async (k) => ({ token: k.name.slice(7), ...(await env.KV.get(k.name, "json")) }))))
        .filter((i) => i.created).sort((a, b) => b.created - a.created).slice(0, 40);
      return json({ host: url.host, invites: list });
    }
    if (method === "POST") {
      const b = (await body(2000)).value || {};
      return json({ ...(await createInvite(env, b.note, b.days)), host: url.host });
    }
    if (method === "DELETE") {
      const t = String(url.searchParams.get("token") || "");
      if (!INVITE.test(t)) return json({ error: "No such invite." }, 404);
      await env.KV.delete(`invite:${t}`);
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // ── admin: manage users ───────────────────────────────────
  if (path === "users" || path === "users/reset") {
    if (!me || !me.admin) return json({ error: "Only the admin can manage users." }, 403);
    if (path === "users" && method === "GET") {
      const { keys } = await env.KV.list({ prefix: "user:" });
      const users = (await Promise.all(keys.map((k) => env.KV.get(k.name, "json")))).filter(Boolean)
        .map((r) => ({ name: r.name, uid: r.uid, created: r.created, pending: !!r.mustChange }))
        .sort((a, b) => (a.created || 0) - (b.created || 0));
      return json({ admin, users });
    }
    if (path === "users" && method === "POST") {
      const name = String(((await body(2000)).value || {}).name || "").trim().toLowerCase().replace(/^@/, "");
      if (!NAME.test(name)) return json({ error: "Usernames are 2–20 characters: letters, numbers or _." }, 400);
      if (RESERVED.has(name) || name === admin) return json({ error: "That name is reserved." }, 400);
      if (await env.KV.get(`user:${name}`)) return json({ error: "That user already exists." }, 409);
      const password = tempPassword();
      await createUser(env, name, password, true);
      return json({ name, password });
    }
    if (path === "users/reset" && method === "POST") {
      const name = String(((await body(2000)).value || {}).name || "").toLowerCase();
      const rec = NAME.test(name) ? await env.KV.get(`user:${name}`, "json") : null;
      if (!rec) return json({ error: "No such user." }, 404);
      const password = tempPassword();
      rec.salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      rec.hash = await hashPassword(password, rec.salt);
      rec.mustChange = true;
      rec.sv += 1; // signs them out everywhere
      await env.KV.put(`user:${name}`, JSON.stringify(rec));
      return json({ name, password });
    }
    if (path === "users" && method === "DELETE") {
      const name = String(url.searchParams.get("name") || "").toLowerCase();
      if (!NAME.test(name) || !(await env.KV.get(`user:${name}`))) return json({ error: "No such user." }, 404);
      await Promise.all(["user", "config", "setups", "views", "preview", "previewv", "bgthumb", "bgthumbv", "discord", "dtoken", "seen", "histidx"].map((k) => env.KV.delete(`${k}:${name}`)));
      for (const k of (await env.KV.list({ prefix: `hist:${name}:` })).keys) await env.KV.delete(k.name);
      ctx.waitUntil(sweep(env));
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // ── page settings ─────────────────────────────────────────
  if (path === "config") {
    if (method === "GET") {
      if (!(await exists(page))) return json({ error: "No such page." }, 404);
      const saved = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
      return json({ user: page, config: { ...saved, ...(await identity(env, page)), discord: await publicDiscord(env, ctx, page, saved) } });
    }
    if (method === "PUT") {
      const fail = mayEdit();
      if (fail) return fail;
      if (!(await exists(page))) return json({ error: "No such page." }, 404);
      const b = await body(MAX_CONFIG_BYTES);
      if (b.tooBig) return json({ error: "Settings are too large (try a smaller picture)." }, 413);
      if (b.bad || !b.value || typeof b.value !== "object" || Array.isArray(b.value)) return json({ error: "Invalid settings." }, 400);
      // Never stored from the browser: the synced Discord details (the server keeps its own copy) and the page's address/UID.
      const keep = { ...b.value, ...(await identity(env, page)) };
      delete keep.discord; delete keep._own;
      const sy = keep.sync && typeof keep.sync === "object" ? keep.sync : {};
      keep.sync = { pfp: !!sy.pfp, username: !!sy.username, presence: !!sy.presence, decoration: !!sy.decoration };
      { const w = memLimit("save", me.user, 120, 3600); if (w) return tooMany(w); }
      const prev = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
      await env.KV.put(keyFor(env, "config", page), JSON.stringify(keep));
      ctx.waitUntil(recordHistory(env, page, me.user, prev, keep).catch((e) => console.error(e)));
      ctx.waitUntil(sweep(env));
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // Every save of this page, newest first, and any one of them to look at or bring back. Private to the owner (and the admin).
  if (path === "history" || path === "history/get") {
    const fail = mayEdit();
    if (fail) return fail;
    if (!(await exists(page))) return json({ error: "No such page." }, 404);
    const idx = (await env.KV.get(`histidx:${page}`, "json")) || [];
    if (path === "history") return json({ history: idx.map(({ id, t, by, what }) => ({ id, t, by, what })) });
    const id = String(url.searchParams.get("id") || "");
    if (!idx.some((e) => e.id === id)) return json({ error: "That moment isn't in the history any more." }, 404);
    const packed = await env.KV.get(`hist:${page}:${id}`);
    if (!packed) return json({ error: "That copy is missing." }, 404);
    try { return json({ config: JSON.parse(await gunzipB64(packed)) }); } catch { return json({ error: "That copy is damaged." }, 500); }
  }

  // The admin's settings for the /users page.
  if (path === "userspage") {
    if (read) { const r = json({ page: cleanUsersPage(await env.KV.get("userspage", "json")) }); r.headers.set("cache-control", "public, max-age=30"); return r; }
    if (!me || !me.admin) return json({ error: "Only the admin can change the users page." }, 403);
    if (method === "PUT") {
      const b = await body(6000);
      if (b.bad || b.tooBig || !b.value) return json({ error: "Invalid settings." }, 400);
      const clean = cleanUsersPage(b.value);
      await env.KV.put("userspage", JSON.stringify(clean));
      return json({ ok: true, page: clean });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // What this page's owner is playing on Steam right now (public: the page's visitors ask for it).
  if (path === "steam" && read) {
    if (!env.STEAM_API_KEY) return json({ configured: false });
    if (!(await exists(page))) return json({ error: "No such page." }, 404);
    const cfg = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
    const sid = cfg.steam && /^\d{17}$/.test(String(cfg.steam.id || "")) && cfg.steam.on ? String(cfg.steam.id) : "";
    if (!sid) return json({ configured: true, on: false });
    const ck = new Request(`https://steam.cache/${sid}`), hit = await caches.default.match(ck);
    if (hit) return hit;
    let out;
    try {
      const p = await steamPlayer(env, sid);
      const gid = p && p.gameid ? String(p.gameid) : "";
      out = { configured: true, on: true, state: p ? STEAM_STATE[p.personastate] || "online" : "offline",
        game: gid && /^\d{1,10}$/.test(gid) ? { id: gid, name: String(p.gameextrainfo || "a game").slice(0, 80), img: `https://cdn.cloudflare.steamstatic.com/steam/apps/${gid}/header.jpg` } : null };
    } catch (e) { console.error(e); return json({ configured: true, on: true, error: true }); }
    const res = json(out); res.headers.set("cache-control", "public, max-age=40");
    ctx.waitUntil(caches.default.put(ck, res.clone()));
    return res;
  }
  // What this page's owner is listening to on Last.fm right now (public, cached for a short while).
  if (path === "lastfm" && read) {
    if (!env.LASTFM_API_KEY) return json({ configured: false });
    if (!(await exists(page))) return json({ error: "No such page." }, 404);
    const cfg = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
    const who = cfg.lastfm && LF_USER.test(String(cfg.lastfm.user || "")) && cfg.lastfm.on ? String(cfg.lastfm.user) : "";
    if (!who) return json({ configured: true, on: false });
    const ck = new Request(`https://lastfm.cache/${who.toLowerCase()}`), hit = await caches.default.match(ck);
    if (hit) return hit;
    let out;
    try { out = { configured: true, on: true, track: await lfNowPlaying(env, who) }; } catch (e) { console.error(e); return json({ configured: true, on: true, error: true }); }
    const res = json(out); res.headers.set("cache-control", "public, max-age=25");
    ctx.waitUntil(caches.default.put(ck, res.clone()));
    return res;
  }
  if (path === "lastfm/resolve") {
    const fail = signedIn();
    if (fail) return fail;
    if (!env.LASTFM_API_KEY) return json({ configured: false });
    { const w = memLimit("lfr", me.user, 20, 600); if (w) return tooMany(w); }
    try {
      const q = String(url.searchParams.get("q") || "").trim(), m = /last\.fm\/(?:[a-z]{2}\/)?user\/([^/?#\s]+)/i.exec(q), name = m ? decodeURIComponent(m[1]) : q.replace(/^@/, "");
      const info = LF_USER.test(name) ? await lfUser(env, name) : null;
      return info ? json({ configured: true, ...info }) : json({ configured: true, error: "Couldn't find that Last.fm user. Paste your profile link or username." }, 404);
    } catch (e) { console.error(e); return json({ configured: true, error: "Last.fm didn't answer. Try again in a moment." }, 502); }
  }
  if (path === "steam/resolve") {
    const fail = signedIn();
    if (fail) return fail;
    if (!env.STEAM_API_KEY) return json({ configured: false });
    { const w = memLimit("steamr", me.user, 20, 600); if (w) return tooMany(w); }
    try {
      const r = await steamResolve(env, url.searchParams.get("q"));
      return r ? json({ configured: true, ...r }) : json({ configured: true, error: "Couldn't find that Steam profile. Paste its link, or the 17-digit number." }, 404);
    } catch (e) { console.error(e); return json({ configured: true, error: "Steam didn't answer. Try again in a moment." }, 502); }
  }

  // Is this page's owner live on Twitch right now (public: visitors ask for it).
  if (path === "twitch" && read) {
    if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return json({ configured: false });
    if (!(await exists(page))) return json({ error: "No such page." }, 404);
    const cfg = (await env.KV.get(keyFor(env, "config", page), "json")) || {};
    const login = cfg.twitch && cfg.twitch.on ? String(cfg.twitch.login || "").toLowerCase() : "";
    if (!TW_LOGIN.test(login)) return json({ configured: true, on: false });
    const ck = new Request(`https://twitch.cache/${login}`), hit = await caches.default.match(ck);
    if (hit) return hit;
    let out;
    try {
      const st = (await twGet(env, "streams", { user_login: login }))[0];
      const thumb = st ? String(st.thumbnail_url || "").replace("{width}", "440").replace("{height}", "248") : "";
      out = { configured: true, on: true, live: !!(st && st.type === "live"), url: `https://twitch.tv/${login}`,
        ...(st ? { title: String(st.title || "").slice(0, 140), game: String(st.game_name || "").slice(0, 80), viewers: Number(st.viewer_count) || 0, started: String(st.started_at || ""),
          thumb: /^https:\/\/[a-z0-9.-]+\.jtvnw\.net\/[^\s"'<>]+$/i.test(thumb) ? thumb : "" } : {}) };
    } catch (e) { console.error(e); return json({ configured: true, on: true, error: true }); }
    const res = json(out); res.headers.set("cache-control", "public, max-age=60");
    ctx.waitUntil(caches.default.put(ck, res.clone()));
    return res;
  }
  if (path === "twitch/resolve") {
    const fail = signedIn();
    if (fail) return fail;
    if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return json({ configured: false });
    { const w = memLimit("twr", me.user, 20, 600); if (w) return tooMany(w); }
    const q = String(url.searchParams.get("q") || "").trim(), m = /twitch\.tv\/([a-z0-9_]{3,25})/i.exec(q), login = (m ? m[1] : q.replace(/^@/, "")).toLowerCase();
    if (!TW_LOGIN.test(login)) return json({ configured: true, error: "Paste your channel link or its name." }, 400);
    try {
      const u = (await twGet(env, "users", { login }))[0];
      return u ? json({ configured: true, login: String(u.login), name: String(u.display_name || u.login).slice(0, 40) }) : json({ configured: true, error: "Couldn't find that Twitch channel." }, 404);
    } catch (e) { console.error(e); return json({ configured: true, error: "Twitch didn't answer. Try again in a moment." }, 502); }
  }

  // Saved setups: private to the page's owner, so they never travel to visitors.
  if (path === "setups") {
    const fail = mayEdit();
    if (fail) return fail;
    const key = keyFor(env, "setups", page);
    if (method === "GET") return json({ setups: (await env.KV.get(key, "json")) || [] });
    if (method === "PUT") {
      const b = await body(MAX_SETUPS_BYTES);
      if (b.tooBig) return json({ error: "Too many setups to store. Delete one first." }, 413);
      if (b.bad || !Array.isArray(b.value)) return json({ error: "Invalid setups." }, 400);
      await env.KV.put(key, JSON.stringify(b.value));
      ctx.waitUntil(sweep(env));
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // A small picture of just the page's background, drawn by the owner's browser, for the /users list.
  if (path === "bgthumb") {
    if (read) {
      const { value, metadata } = await env.KV.getWithMetadata(`bgthumb:${page}`, "arrayBuffer");
      if (!value) return json({ error: "No background picture yet." }, 404);
      // The address carries a version (?v=), so a given address never changes: let everything keep it, and say how big it is (Discord's image fetcher is picky).
      const versioned = /^[a-z0-9]{3,16}$/.test(url.searchParams.get("v") || "");
      return new Response(method === "HEAD" ? null : value, { headers: { "content-type": metadata?.type || "image/jpeg", "content-length": String(value.byteLength), "cache-control": versioned ? "public, max-age=31536000, immutable" : "public, max-age=3600" } });
    }
    if (method === "PUT") {
      const fail = mayEdit();
      if (fail) return fail;
      const type = (request.headers.get("content-type") || "").split(";")[0].trim();
      if (type !== "image/jpeg" && type !== "image/png") return json({ error: "That is not a picture." }, 415);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > 600 * 1024) return json({ error: "Background picture is too large." }, 413);
      const v = Date.now().toString(36);
      await env.KV.put(`bgthumb:${page}`, bytes, { metadata: { type } });
      await env.KV.put(`bgthumbv:${page}`, v);
      return json({ ok: true, v });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // A snapshot of the page, drawn by the owner's browser, used as the picture in link previews.
  if (path === "preview") {
    if (read) {
      const { value, metadata } = await env.KV.getWithMetadata(`preview:${page}`, "arrayBuffer");
      if (!value) return json({ error: "No preview yet." }, 404);
      return new Response(method === "HEAD" ? null : value, { headers: { "content-type": metadata?.type || "image/jpeg", "cache-control": "public, max-age=86400" } });
    }
    if (method === "PUT") {
      const fail = mayEdit();
      if (fail) return fail;
      const type = (request.headers.get("content-type") || "").split(";")[0].trim();
      if (type !== "image/jpeg" && type !== "image/png") return json({ error: "That is not a picture." }, 415);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > 2 * 1024 * 1024) return json({ error: "Preview picture is too large." }, 413);
      const v = Date.now().toString(36);
      await env.KV.put(`preview:${page}`, bytes, { metadata: { type } });
      await env.KV.put(`previewv:${page}`, v);
      return json({ ok: true, v });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  if (Object.hasOwn(BLOBS, path)) {
    const rule = BLOBS[path];
    if (read) return serveBlob(request, env, path);
    if (method === "PUT") {
      const fail = signedIn();
      if (fail) return fail;
      { const w = memLimit("upload", me.user, 40, 3600); if (w) return tooMany(w); }
      const type = (request.headers.get("content-type") || "").split(";")[0].trim();
      // No SVG: it can carry scripts, and these files are served from the site's own address.
      if (!(type.startsWith(rule.type) || (rule.also || []).includes(type)) || type.includes("svg")) return json({ error: rule.wrong }, 415);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0) return json({ error: "The file is empty." }, 400);
      if (bytes.byteLength > rule.max) return json({ error: rule.big }, 413);
      // Each upload gets its own version, so saved setups can keep pointing at older files,
      // and browsers can cache a file forever yet see a new upload at once.
      const v = Date.now().toString(36) + hex(crypto.getRandomValues(new Uint8Array(2)));
      await env.KV.put(`${path}:${v}`, bytes, { metadata: { type, v, by: me.user } });
      return json({ ok: true, src: `/api/${path}?v=${v}`, size: bytes.byteLength });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // A look at the site for the admin: which keys are set, what is stored where.
  if (path === "status" && read) {
    if (!me || !me.admin) return json({ error: "Only the admin can see this." }, 403);
    const has = (...names) => names.every((n) => !!env[n]);
    const secrets = [
      { name: "Admin password", set: has("ADMIN_PASSWORD"), needs: "ADMIN_PASSWORD", for: "logging in as admin" },
      { name: "Discord login and bot", set: has("DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"), needs: "DISCORD_CLIENT_SECRET", for: "linking Discord, /me and /page" },
      { name: "SoundCloud search", set: has("SOUNDCLOUD_CLIENT_ID", "SOUNDCLOUD_CLIENT_SECRET"), needs: "SOUNDCLOUD_CLIENT_ID and SOUNDCLOUD_CLIENT_SECRET", for: "searching songs in the editor" },
      { name: "Steam", set: has("STEAM_API_KEY"), needs: "STEAM_API_KEY", for: "the \"playing now\" card" },
      { name: "Twitch", set: has("TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"), needs: "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET", for: "the \"live now\" card" },
      { name: "Last.fm", set: has("LASTFM_API_KEY"), needs: "LASTFM_API_KEY", for: "the \"listening now\" card" },
    ];
    const count = async (prefix) => { const l = await (env.RAW_KV || env.KV).list({ prefix, limit: 1000 }); return l.keys.length + (l.list_complete ? "" : "+"); };
    const [tracks, images, fonts, users] = await Promise.all([count("track:"), count("image:"), count("font:"), env.KV.list({ prefix: "user:", limit: 1000 }).then((l) => l.keys.length + 1)]); // +1: the admin has no user: record
    let db = null;
    try { if (typeof env.KV.stats === "function") db = await env.KV.stats(); } catch (e) { console.error(e); }
    return json({ secrets, db, uploads: { tracks, images, fonts }, users, host: url.host });
  }

  // One-time copy of everything small from the old KV storage into D1 (admin only). Safe to run again.
  if (path === "migrate" && method === "POST") {
    if (!me || !me.admin) return json({ error: "Only the admin can run the migration." }, 403);
    if (!env.RAW_KV || typeof env.KV.migrate !== "function") return json({ error: "No D1 database is bound, so there is nothing to migrate to." }, 400);
    try { return json({ ok: true, ...(await env.KV.migrate()) }); }
    catch (e) { console.error(e); return json({ error: "The copy stopped part-way: " + (e && e.message ? e.message : e) }, 500); }
  }

  // Backups of the whole database, admin only. One JSON object per line: the key, its kind, its value (text, or base64 for
  // uploads), when it expires and its metadata. Logins and caches are left out: they come back by themselves.
  if (path === "backup" && method === "GET") {
    if (!me || !me.admin) return json({ error: "Only the admin can download backups." }, 403);
    const withUploads = url.searchParams.get("uploads") === "1", enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctrl) {
        try {
          ctrl.enqueue(enc.encode(JSON.stringify({ biolinkBackup: 1, at: new Date().toISOString(), uploads: withUploads }) + "\n"));
          let cursor;
          do {
            const page = await env.KV.list({ cursor, limit: 1000 });
            cursor = page.list_complete ? undefined : page.cursor;
            for (const k of page.keys) {
              if (BACKUP_SKIP.some((re) => re.test(k.name))) continue;
              const bin = BACKUP_BINARY.test(k.name);
              if (bin && !withUploads) continue;
              let line;
              if (bin) { const buf = await env.KV.get(k.name, "arrayBuffer"); if (!buf) continue; line = { k: k.name, t: "b64", v: bytesToB64(buf) }; }
              else { const v = await env.KV.get(k.name, "text"); if (v === null) continue; line = { k: k.name, t: "text", v }; }
              if (k.expiration) line.e = k.expiration;
              if (k.metadata) line.m = k.metadata;
              ctrl.enqueue(enc.encode(JSON.stringify(line) + "\n"));
            }
          } while (cursor);
          ctrl.close();
        } catch (e) { console.error(e); ctrl.error(e); }
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store",
      "content-disposition": `attachment; filename="biolink-backup-${new Date().toISOString().slice(0, 10)}${withUploads ? "-full" : ""}.ndjson"` } });
  }
  // Puts a backup file back. Anything in the file overwrites what is there; anything not in it is left alone.
  if (path === "restore" && method === "POST") {
    if (!me || !me.admin) return json({ error: "Only the admin can restore backups." }, 403);
    if (!request.body) return json({ error: "No file." }, 400);
    if (Number(request.headers.get("content-length") || 0) > 90_000_000) return json({ error: "That file is too large (90 MB limit)." }, 413);
    const reader = request.body.getReader(), dec = new TextDecoder();
    let buf = "", first = true, restored = 0, skipped = 0, bad = 0;
    const one = async (text) => {
      if (!text.trim()) return;
      let o; try { o = JSON.parse(text); } catch { bad++; return; }
      if (first) { first = false; if (!o || o.biolinkBackup !== 1) throw new Error("not a backup"); return; }
      if (!o || typeof o.k !== "string" || o.k.length > 512 || (o.t !== "text" && o.t !== "b64") || typeof o.v !== "string" || BACKUP_SKIP.some((re) => re.test(o.k))) { skipped++; return; }
      const opts = {};
      if (Number.isFinite(o.e)) { if (o.e < Date.now() / 1000 + 60) { skipped++; return; } opts.expiration = Math.floor(o.e); }
      if (o.m && typeof o.m === "object") opts.metadata = o.m;
      await env.KV.put(o.k, o.t === "b64" ? b64ToBytes(o.v) : o.v, opts);
      restored++;
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, nl); buf = buf.slice(nl + 1); await one(line); if (restored > 20000) throw new Error("too many keys"); }
        if (done) break;
      }
      await one(buf);
    } catch (e) {
      console.error(e);
      return json({ error: e.message === "not a backup" ? "That isn't a backup made by this site." : `Stopped part-way: ${e.message}`, restored }, 400);
    }
    return json({ ok: true, restored, skipped, bad });
  }

  // When each settings section was last opened by the logged-in person, for the "new" marks. Private to them.
  if (path === "seen") {
    const fail = signedIn();
    if (fail) return fail;
    const key = `seen:${me.user}`;
    // stored as { s: {section: time}, i: ["section|item", …] } (older records are just the first part)
    if (method === "GET") {
      const doc = (await env.KV.get(key, "json")) || {};
      return json(doc.s && typeof doc.s === "object" ? { seen: doc.s, items: Array.isArray(doc.i) ? doc.i : [] } : { seen: doc, items: [] });
    }
    if (method === "PUT") {
      const b = await body(30_000);
      if (b.bad || b.tooBig || !b.value || typeof b.value.seen !== "object" || !b.value.seen) return json({ error: "Invalid." }, 400);
      const s = {};
      for (const [k, v] of Object.entries(b.value.seen).slice(0, 60)) if (/^[a-z.]{1,30}$/.test(k) && typeof v === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v)) s[k] = v;
      const i = (Array.isArray(b.value.items) ? b.value.items : []).filter((x) => typeof x === "string" && /^[a-z.]{1,30}\|[\w :+*.-]{1,60}$/i.test(x)).slice(0, 500);
      await env.KV.put(key, JSON.stringify({ s, i }));
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
  }

  // Search SoundCloud from inside the editor. Needs an app's client ID and secret (see README); without them it says so.
  if (path === "sc/search") {
    const fail = signedIn();
    if (fail) return fail;
    if (!env.SOUNDCLOUD_CLIENT_ID || !env.SOUNDCLOUD_CLIENT_SECRET) return json({ configured: false });
    const q = (url.searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (q.length < 2) return json({ error: "Type at least two letters." }, 400);
    { const w = memLimit("scs", me.user, 20, 60); if (w) return tooMany(w); }
    try { return json({ configured: true, results: await scSearch(env, q) }); }
    catch (e) { console.error(e); return json({ configured: true, error: "SoundCloud search failed. Try again in a moment." }, 502); }
  }

  if (path === "lyrics") {
    const fail = signedIn();
    if (fail) return fail;
    const q = url.searchParams;
    return findLyrics(env, (q.get("title") || "").slice(0, 200), (q.get("artist") || "").slice(0, 200), Number(q.get("duration")) || 0);
  }

  return json({ error: "Not found." }, 404);
}

// ── rate limits: counted in KV for a window, so they hold across the whole worker ──
const ipOf = (request) => request.headers.get("cf-connecting-ip") || "local";
async function rlKey(name, who) { return "rl:" + hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name + "|" + who))).slice(0, 24); }
// Seconds until this is allowed again; 0 when it is allowed now.
async function rlWait(env, name, who, max) {
  const v = await env.KV.get(await rlKey(name, who), "json");
  return v && v.n >= max && v.until > Date.now() ? Math.max(1, Math.ceil((v.until - Date.now()) / 1000)) : 0;
}
async function rlHit(env, name, who, windowSec) {
  const key = await rlKey(name, who), now = Date.now(), v = await env.KV.get(key, "json");
  const cur = v && v.until > now ? v : { n: 0, until: now + windowSec * 1000 };
  cur.n++;
  await env.KV.put(key, JSON.stringify(cur), { expirationTtl: Math.max(60, Math.ceil((cur.until - now) / 1000)) });
}
const memHits = new Map();
// Counts this try and returns 0, or returns the seconds to wait once the limit is reached.
function memLimit(name, who, max, windowSec) {
  const k = name + "|" + who, now = Date.now();
  let v = memHits.get(k);
  if (!v || v.until <= now) { v = { n: 0, until: now + windowSec * 1000 }; memHits.set(k, v); if (memHits.size > 5000) for (const [kk, vv] of memHits) if (vv.until <= now) memHits.delete(kk); }
  if (v.n >= max) return Math.max(1, Math.ceil((v.until - now) / 1000));
  v.n++;
  return 0;
}
const tooMany = (secs) => {
  const r = json({ error: `Too many tries. Please wait ${secs >= 120 ? Math.ceil(secs / 60) + " minutes" : secs + " seconds"} and try again.` }, 429);
  r.headers.set("retry-after", String(secs));
  return r;
};

// ── history: every save keeps a compressed copy of the page, so any moment can be previewed or brought back ──
const HIST_MAX = 40;
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
async function gzipB64(text) { return bytesToB64(await new Response(new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()); }
async function gunzipB64(b) { return new Response(new Blob([b64ToBytes(b)]).stream().pipeThrough(new DecompressionStream("gzip"))).text(); }
// Which parts of the page differ between two saves, in plain words.
function whatChanged(a, b) {
  const diff = (x, y) => stable(x) !== stable(y), out = [];
  const top = (label, keys) => { if (keys.some((k) => diff(a[k], b[k]))) out.push(label); };
  const sty = (label, keys) => { if (keys.some((k) => diff((a.style || {})[k], (b.style || {})[k]))) out.push(label); };
  top("picture", ["avatar"]); top("name", ["displayName"]); top("tagline and bio", ["tagline", "bio", "location", "timezone"]);
  top("links", ["links", "socials"]); top("colours", ["accent", "colorways"]); top("background", ["background", "bgs", "tune", "bgImage"]);
  top("effects", ["fx", "amt"]); top("song and lyrics", ["music"]); top("what's shown", ["show"]); top("Discord", ["sync", "discordId", "decoration"]); top("Steam", ["steam"]); top("Last.fm", ["lastfm"]); top("Twitch", ["twitch"]);
  sty("card style", ["card", "corners", "border", "rCard", "rBtn", "rAv", "avatar", "ring", "react"]);
  sty("text style", ["name", "nameFont", "bodyFont", "nameFx", "taglineFx", "bioFx", "customFont"]);
  sty("buttons", ["links", "socials"]); sty("cursor and particles", ["cursor", "particles", "customCursor", "season"]); top("embeds", ["embeds"]);
  sty("intro and entrance", ["intro", "enter"]); sty("activity panel", ["act", "rAct", "actStripe", "actColor"]);
  return out.length ? out : ["small changes"];
}
async function recordHistory(env, page, by, prev, next) {
  if (stable(prev || {}) === stable(next)) return; // nothing changed
  const t = new Date().toISOString(), id = Date.now().toString(36);
  const text = JSON.stringify(next);
  const files = [...new Set([...text.matchAll(/\/api\/(image|track|font)\?v=([a-z0-9]+)/g)].map((m) => m[0]))];
  await env.KV.put(`hist:${page}:${id}`, await gzipB64(text));
  const idx = (await env.KV.get(`histidx:${page}`, "json")) || [];
  idx.unshift({ id, t, by, what: prev && Object.keys(prev).length ? whatChanged(prev, next) : ["first save"], files });
  for (const old of idx.splice(HIST_MAX)) await env.KV.delete(`hist:${page}:${old.id}`);
  await env.KV.put(`histidx:${page}`, JSON.stringify(idx));
}

// ── users page settings (the admin's), cleaned to known fields ──
const USERS_PAGE_DEFAULT = { title: "Users", blurb: "", sort: "uid", layout: "list", cardStyle: "glass", showUid: true, showHandle: true, showPicture: true, showBackground: true, ownColours: true, showCount: true, pinned: [], hidden: [], accent: null };
function cleanUsersPage(v) {
  v = v && typeof v === "object" ? v : {};
  const pick = (x, list, d) => (list.includes(x) ? x : d), bool = (x, d) => (typeof x === "boolean" ? x : d);
  const names = (a) => (Array.isArray(a) ? [...new Set(a.map((x) => String(x).toLowerCase().trim().replace(/^@/, "")).filter((x) => NAME.test(x)))].slice(0, 100) : []);
  const D = USERS_PAGE_DEFAULT, hexOk = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
  return {
    title: String(v.title == null ? D.title : v.title).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 40) || D.title,
    blurb: String(v.blurb || "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 140),
    sort: pick(v.sort, ["uid", "name", "newest"], D.sort), layout: pick(v.layout, ["list", "grid"], D.layout), cardStyle: pick(v.cardStyle, ["glass", "solid", "outline", "bare"], D.cardStyle),
    showUid: bool(v.showUid, D.showUid), showHandle: bool(v.showHandle, D.showHandle), showPicture: bool(v.showPicture, D.showPicture), showBackground: bool(v.showBackground, D.showBackground),
    ownColours: bool(v.ownColours, D.ownColours), showCount: bool(v.showCount, D.showCount), pinned: names(v.pinned), hidden: names(v.hidden),
    accent: Array.isArray(v.accent) && v.accent.length >= 3 && v.accent.slice(0, 3).every(hexOk) ? v.accent.slice(0, 3) : null,
  };
}

// ── Last.fm: the track someone is playing right now (their scrobbles). The public API, with a key set on the worker ──
const lfApi = (env) => String(env.LASTFM_API || "https://ws.audioscrobbler.com/2.0").replace(/\/$/, "");
const LF_USER = /^[A-Za-z][A-Za-z0-9_-]{1,14}$/;
async function lfCall(env, params) {
  const r = await fetch(`${lfApi(env)}/?${new URLSearchParams({ ...params, api_key: env.LASTFM_API_KEY, format: "json" })}`, { headers: { accept: "application/json" } });
  const d = await r.json().catch(() => null);
  if (!r.ok && !(d && d.error)) throw new Error(`Last.fm answered ${r.status}`);
  return d || {};
}
async function lfUser(env, name) {
  const d = await lfCall(env, { method: "user.getinfo", user: name });
  return d.user && d.user.name ? { user: String(d.user.name).slice(0, 15), playcount: Number(d.user.playcount) || 0 } : null;
}
// The track playing right now, or null (nothing playing, or a private/unknown profile).
async function lfNowPlaying(env, name) {
  const d = await lfCall(env, { method: "user.getrecenttracks", user: name, limit: "1" });
  let t = d.recenttracks && d.recenttracks.track; t = Array.isArray(t) ? t[0] : t;
  if (!t || !(t["@attr"] && String(t["@attr"].nowplaying) === "true")) return null;
  const imgs = Array.isArray(t.image) ? t.image : [], pick = imgs.slice().reverse().map((i) => String(i["#text"] || "")).find((u) => /^https:\/\//.test(u) && !u.includes("2a96cbd8b46e442fc41c2b86b821562f")) || ""; // the grey star is Last.fm's "no picture"
  const text = (v, n) => String(v && typeof v === "object" ? v["#text"] || v.name || "" : v || "").slice(0, n);
  const url = String(t.url || "");
  return { title: text(t.name, 120), artist: text(t.artist, 120), album: text(t.album, 120), art: pick, url: /^https:\/\/www\.last\.fm\//.test(url) ? url : "" };
}

// ── Steam: what someone is playing right now. The official Web API, with a key set on the worker ──
const steamApi = (env) => String(env.STEAM_API || "https://api.steampowered.com").replace(/\/$/, "");
const STEAM_STATE = ["offline", "online", "busy", "away", "snooze", "looking to trade", "looking to play"];
async function steamPlayer(env, id) {
  const r = await fetch(`${steamApi(env)}/ISteamUser/GetPlayerSummaries/v2/?${new URLSearchParams({ key: env.STEAM_API_KEY, steamids: id })}`, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`Steam answered ${r.status}`);
  const p = (((await r.json()) || {}).response || {}).players;
  return Array.isArray(p) && p[0] ? p[0] : null;
}
// A profile link, a custom name or a 17-digit ID, to the 17-digit ID.
async function steamResolve(env, q) {
  q = String(q || "").trim();
  const m = /steamcommunity\.com\/(profiles|id)\/([^/?#\s]+)/i.exec(q);
  let id = "", vanity = "";
  if (m && m[1].toLowerCase() === "profiles") id = m[2]; else if (m) vanity = m[2]; else if (/^\d{17}$/.test(q)) id = q; else if (/^[A-Za-z0-9_-]{2,32}$/.test(q)) vanity = q;
  if (!id && vanity) {
    const r = await fetch(`${steamApi(env)}/ISteamUser/ResolveVanityURL/v1/?${new URLSearchParams({ key: env.STEAM_API_KEY, vanityurl: vanity })}`, { headers: { accept: "application/json" } });
    const d = r.ok ? ((await r.json()) || {}).response || {} : {};
    id = d.success === 1 ? String(d.steamid || "") : "";
  }
  if (!/^\d{17}$/.test(id)) return null;
  const p = await steamPlayer(env, id);
  return p ? { id, name: String(p.personaname || "").slice(0, 60), isPublic: p.communityvisibilitystate === 3 } : null;
}

// ── Twitch: is a channel live right now. The official API, signed in as the site's own app ──
const twApi = (env) => String(env.TWITCH_API || "https://api.twitch.tv/helix").replace(/\/$/, "");
const twAuth = (env) => String(env.TWITCH_AUTH || "https://id.twitch.tv").replace(/\/$/, "");
async function twToken(env) {
  const hit = await env.KV.get("twtoken", "json");
  if (hit && hit.token && hit.exp > Date.now() + 60_000) return hit.token;
  const r = await fetch(`${twAuth(env)}/oauth2/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, grant_type: "client_credentials" }) });
  if (!r.ok) throw new Error(`Twitch refused the app login (${r.status})`);
  const t = await r.json();
  if (!t || typeof t.access_token !== "string") throw new Error("Twitch sent no token");
  await env.KV.put("twtoken", JSON.stringify({ token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 }), { expirationTtl: 3600 });
  return t.access_token;
}
async function twGet(env, path, params) {
  const call = async () => fetch(`${twApi(env)}/${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${await twToken(env)}`, "client-id": env.TWITCH_CLIENT_ID, accept: "application/json" } });
  let r = await call();
  if (r.status === 401) { await env.KV.delete("twtoken"); r = await call(); }
  if (!r.ok) throw new Error(`Twitch answered ${r.status}`);
  return ((await r.json()) || {}).data || [];
}
const TW_LOGIN = /^[a-z0-9_]{3,25}$/;

// ── backups ──
// Left out of a backup: logins, sign-in state, tokens and caches. Uploads (songs and pictures) are only included on request.
const BACKUP_SKIP = [/^session:/, /^dstate:/, /^sctoken$/, /^scq:/, /^lyr:/];
const BACKUP_BINARY = /^(track|image|font|preview|bgthumb):/;
function bytesToB64(buf) {
  const u = new Uint8Array(buf); let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b) {
  const s = atob(b), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

// ── SoundCloud search: the official API, signed in as the site's own app (client credentials) ──
const scApi = (env) => String(env.SOUNDCLOUD_API || "https://api.soundcloud.com").replace(/\/$/, "");
const scAuth = (env) => String(env.SOUNDCLOUD_AUTH || "https://secure.soundcloud.com").replace(/\/$/, "");
async function scToken(env) {
  const hit = await env.KV.get("sctoken", "json");
  if (hit && hit.token && hit.exp > Date.now() + 60_000) return hit.token;
  const r = await fetch(`${scAuth(env)}/oauth/token`, {
    method: "POST",
    headers: { authorization: `Basic ${btoa(`${env.SOUNDCLOUD_CLIENT_ID}:${env.SOUNDCLOUD_CLIENT_SECRET}`)}`, "content-type": "application/x-www-form-urlencoded", accept: "application/json; charset=utf-8" },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new Error(`SoundCloud refused the app login (${r.status})`);
  const t = await r.json();
  if (!t || typeof t.access_token !== "string") throw new Error("SoundCloud sent no token");
  await env.KV.put("sctoken", JSON.stringify({ token: t.access_token, exp: Date.now() + (Number(t.expires_in) || 3600) * 1000 }), { expirationTtl: 3600 });
  return t.access_token;
}
// What the editor needs from each result. "blocked" means SoundCloud won't play it on other sites (the usual
// case for big-label songs), "preview" means only a 30-second clip plays there.
async function scSearch(env, q) {
  const key = `scq:${hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(q.toLowerCase())))}`;
  const ck = new Request(`https://scsearch.cache/${key}`), hit = await caches.default.match(ck); // the free edge cache, not storage
  if (hit) return hit.json();
  const call = async () => fetch(`${scApi(env)}/tracks?${new URLSearchParams({ q, limit: "12", access: "playable,preview,blocked" })}`, { headers: { authorization: `OAuth ${await scToken(env)}`, accept: "application/json; charset=utf-8" } });
  let r = await call();
  if (r.status === 401) { await env.KV.delete("sctoken"); r = await call(); }
  if (!r.ok) throw new Error(`SoundCloud search failed (${r.status})`);
  const list = await r.json();
  const text = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
  const results = (Array.isArray(list) ? list : []).slice(0, 12).map((t) => {
    const url = text(t && t.permalink_url, 300);
    if (!/^https:\/\/(www\.)?soundcloud\.com\/[^\s"'<>]+$/.test(url)) return null;
    const art = text(t.artwork_url || (t.user && t.user.avatar_url), 300);
    const blocked = t.access === "blocked" || t.streamable === false || (t.embeddable_by && t.embeddable_by !== "all");
    return { title: text(t.title, 120), artist: text(t.user && t.user.username, 80), url, ms: Number(t.duration) || 0,
      art: /^https:\/\/[a-z0-9.-]+\.sndcdn\.com\/[^\s"'<>]+$/i.test(art) ? art : "", access: blocked ? "blocked" : t.access === "preview" ? "preview" : "playable" };
  }).filter(Boolean);
  await caches.default.put(ck, new Response(JSON.stringify(results), { headers: { "content-type": "application/json", "cache-control": "public, max-age=600" } }));
  return results;
}

// ── auth helpers ────────────────────────────────────────────
const hex =(bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

// Secrets at rest. Logins are stored under a hash of the cookie token, so reading the database can't
// give anyone a working login. Discord login tokens have to be usable later, so they can't be hashed;
// they're encrypted (AES-GCM) with a key made from a worker secret, so the database alone can't use them.
const sessKey = async (token) => `session:${hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`session|${token}`)))}`;
async function sealKey(env) {
  const material = env.DISCORD_CLIENT_SECRET || env.ADMIN_PASSWORD || "";
  if (!material) throw new Error("no secret to encrypt with");
  return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`biolink|dtoken|${material}`)), "AES-GCM", false, ["encrypt", "decrypt"]);
}
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function putTokens(env, user, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(env), new TextEncoder().encode(JSON.stringify(obj)));
  await env.KV.put(`dtoken:${user}`, `enc1:${b64(iv)}:${b64(ct)}`);
}
// Returns the tokens (decrypting, and encrypting in place if they were stored the old, readable way), or null.
async function getTokens(env, user) {
  const raw = await env.KV.get(`dtoken:${user}`);
  if (!raw) return null;
  try {
    if (!raw.startsWith("enc1:")) { const o = JSON.parse(raw); await putTokens(env, user, o); return o; }
    const [, iv, ct] = raw.split(":");
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await sealKey(env), unb64(ct))));
  } catch { return null; }
}
const unhex = (s) => new Uint8Array((s.match(/../g) || []).map((b) => parseInt(b, 16)));
const sameHex = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };
const sha = async (text) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
// Hash both sides so the comparison takes the same time whatever was sent.
const sameText = async (a, b) => sameHex(await sha(a), await sha(b));
// Changes whenever the admin password does, which signs the admin out everywhere.
const adminStamp = async (env) => (await sha(`stamp:${env.ADMIN_PASSWORD || ""}`)).slice(0, 16);

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations: 100_000 }, key, 256));
}

// A random 12-character password without look-alike characters (no 0/O, 1/l/I).
function tempPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let out = "";
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(24))) {
      if (b < abc.length * 4 && out.length < 12) out += abc[b % abc.length]; // skip values that would skew the odds
    }
  }
  return out;
}

// The parts of a page that come from the account and cannot be edited: the username is the
// page's address, and the UID is the order users joined in (the admin is 1).
async function identity(env, user) {
  if (user === adminName(env)) return { username: user, uid: "1" };
  const rec = (await env.KV.get(`user:${user}`, "json")) || {};
  return { username: user, uid: String(rec.uid || "") };
}

// Who the request's login cookie belongs to, or null.
async function session(request, env) {
  const token = (/(?:^|;\s*)sid=([a-f0-9]{64})/.exec(request.headers.get("cookie") || "") || [])[1];
  if (!token) return null;
  const key = await sessKey(token);
  let s = await env.KV.get(key, "json");
  if (!s) { // a login made before logins were hashed: move it over
    s = await env.KV.get(`session:${token}`, "json");
    if (!s) return null;
    await env.KV.put(key, JSON.stringify(s), { expirationTtl: SESSION_SECONDS });
    await env.KV.delete(`session:${token}`);
  }
  if (s.user === adminName(env)) {
    return env.ADMIN_PASSWORD && s.sv === (await adminStamp(env)) ? { token, user: s.user, admin: true, mustChange: false } : null;
  }
  const rec = await env.KV.get(`user:${s.user}`, "json");
  if (!rec || rec.sv !== s.sv) return null; // deleted, or password changed since
  return { token, user: s.user, admin: false, mustChange: !!rec.mustChange, rec };
}

// What the page needs to know about the logged-in user, including the picture for the corner.
async function whoAmI(env, me) {
  if (!me) return { user: null };
  const cfg = (await env.KV.get(keyFor(env, "config", me.user), "json")) || {};
  return {
    user: me.user, admin: me.admin, mustChange: me.mustChange,
    displayName: typeof cfg.displayName === "string" ? cfg.displayName : me.user,
    avatar: typeof cfg.avatar === "string" ? cfg.avatar : null,
  };
}

// Turns LRCLIB's "lyricsfile" (a simple YAML list of lines, each with timed words) into enhanced LRC.
function wordLrc(yaml) {
  const scalar = (v) => {
    v = String(v).trim();
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
    if (v.startsWith('"')) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
    return v;
  };
  const stamp = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${((ms % 60000) / 1000).toFixed(3).padStart(6, "0")}`;
  const lines = [];
  let line = null, word = null;
  for (const raw of String(yaml).split("\n")) {
    let m;
    if ((m = /^- text: (.*)$/.exec(raw))) { line = { text: scalar(m[1]), start: null, words: [] }; lines.push(line); word = null; }
    else if (!line) continue;
    else if ((m = /^  start_ms: (\d+)/.exec(raw))) line.start = +m[1];
    else if ((m = /^  - text: (.*)$/.exec(raw))) { word = { text: scalar(m[1]), start: null }; line.words.push(word); }
    else if (word && (m = /^    start_ms: (\d+)/.exec(raw))) word.start = +m[1];
  }
  const out = [];
  for (const l of lines) {
    const ws = l.words.filter((w) => w.start !== null && w.text.trim());
    if (l.start === null && ws.length) l.start = ws[0].start;
    if (l.start === null || !l.text.trim()) continue;
    out.push(ws.length ? `[${stamp(l.start)}] ${ws.map((w) => `<${stamp(w.start)}>${w.text}`).join("")}` : `[${stamp(l.start)}] ${l.text}`);
  }
  // Only worth using when most lines really carry word times.
  const timed = lines.filter((l) => l.words.some((w) => w.start !== null)).length;
  return out.length > 3 && timed >= out.length * 0.6 ? out.join("\n") : "";
}

// Finds the best lyrics available for a song, trying several services in turn:
//   1. LRCLIB    a time for every word, where it has them (open and reliable)
//   1b. NetEase  a time for every word   → "[00:18.94] <00:18.94>We're <00:19.21>no …" (enhanced LRC)
//   2. LRCLIB    a time for every line
//   3. NetEase   a time for every line
//   4. LRCLIB, then lyrics.ovh   plain text, no times
// NetEase sometimes refuses Cloudflare's addresses for a while, so its calls are retried, a
// word-timed hit is remembered for a month, and "busy" tells the page word timing may come back.
async function findLyrics(env, title, artist, duration) {
  if (!title.trim()) return json({ error: "Fill in the song title first." }, 400);
  const ua = { "user-agent": "Mozilla/5.0", referer: "https://music.163.com/" };
  const norm = (s) => String(s || "").toLowerCase().replace(/[(（\[].*?[)）\]]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
  const bare = (v) => String(v || "").replace(/[(（\[].*?[)）\]]/g, " ").replace(/\s+/g, " ").trim();
  // The version tag in a title, e.g. "live" from "Song (Live)": a different tag means a different recording.
  const tag = (v) => norm((/[(（\[](.*?)[)）\]]/.exec(String(v || "")) || [])[1]);
  const stamp = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${((ms % 60000) / 1000).toFixed(3).padStart(6, "0")}`;
  const credit = /^\s*(作词|作曲|编曲|制作人|混音|母带|录音|监制|出品|发行|lyrics?(\s+by)?|composed(\s+by)?|composer|produced(\s+by)?|producer|written(\s+by)?|arranged(\s+by)?)\s*[:：]/i;

  // Titles often arrive as file or upload names: "Artist - Song [Official Audio] - CHANNEL".
  // Strip the noise, then try each " - " piece that is not the artist as the song name.
  // Only whole phrases are removed, so a song really called "Video Games" keeps its name.
  const noise = /\bofficial\s+(music\s+)?(audio|video|visuali[sz]er|lyrics?\s*video)\b|\blyrics?\s+video\b|\b(hd|hq|4k)$/gi;
  const clean = (v) => String(v || "").replace(/[\[(（【][^\])）】]*(official|audio|video|lyric|visuali|hd|hq|4k|explicit|prod)[^\])）】]*[\])）】]/gi, " ")
    .replace(noise, " ").replace(/\.(mp3|wav|flac|m4a|ogg|opus|aac)$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  const pieces = clean(title).split(/\s+[-–—|]\s+/).map((p) => p.trim()).filter(Boolean);
  const guesses = [];
  const add = (t, a) => { if (t && !guesses.some((g) => norm(g.title) === norm(t) && norm(g.artist) === norm(a))) guesses.push({ title: t, artist: a }); };
  if (artist.trim()) {
    const who = norm(artist.split(",")[0]);
    pieces.filter((p) => norm(p) !== who).forEach((p) => add(p, artist));
  } else if (pieces.length > 1) {
    add(pieces[1], pieces[0]); add(pieces[0], pieces[1]); // "Artist - Song" is the usual order
  }
  add(clean(title), artist);
  add(title, artist);
  guesses.splice(4);

  const cacheKey = `lyr:${(await sha(`${norm(title)}|${norm(artist)}|${Math.round(duration / 5)}`)).slice(0, 32)}`;
  const cached = await env.KV.get(cacheKey, "json");
  if (cached) return json(cached);

  // A NetEase call, retried while it answers with its "prove you're human" page. Null = still refused.
  let busy = false;
  const trace = []; // what each step saw, shown to the owner when word timing is unavailable
  const netease = async (what, u) => {
    for (let i = 0; i < 3; i++) {
      let note = "";
      try {
        const r = await fetch(u, { headers: ua });
        const d = await r.json();
        if (d && d.code === 200) { trace.push(`${what}: ok`); return d; }
        note = `http ${r.status}, code ${d && d.code}${d && d.code === -462 ? " (asks for a human check)" : ""}`;
      } catch (e) { note = `error ${String(e && e.message || e).slice(0, 60)}`; }
      if (i === 2) trace.push(`${what}: ${note}`);
      await new Promise((r) => setTimeout(r, 350 * (i + 1)));
    }
    busy = true;
    return null;
  };
  const rank = (list, g, name, by, secs) => list.map((x) => {
    const n = norm(name(x)), who = norm(g.artist.split(",")[0]), want = norm(g.title);
    const gap = duration ? Math.abs(secs(x) - duration) : 0;
    const score = (n === want ? 3 : n.includes(want) || want.includes(n) ? 1.5 : -5)
      + (tag(name(x)) === tag(g.title) ? 0.5 : tag(name(x)) ? -2 : 0)
      + (who ? (norm(by(x)).includes(who) ? 2 : -1) : 0) + (duration ? (gap < 3 ? 2 : gap < 8 ? 1 : -1) : 0);
    return { x, score };
  }).filter((r) => r.score >= 1.5).sort((a, b) => b.score - a.score);

  // LRCLIB is an open lyrics database. Many songs carry a time for every word (in a "lyricsfile"),
  // which makes it the first stop; it also answers reliably from Cloudflare, unlike NetEase.
  let libLine = null, libPlain = null;
  try {
    for (const g of guesses) {
      const q = new URLSearchParams({ track_name: bare(g.title) });
      if (g.artist) q.set("artist_name", g.artist.split(",")[0].trim());
      const list = await (await fetch(`https://lrclib.net/api/search?${q}`, { headers: { "user-agent": "biolink (lyrics lookup)" } })).json();
      const ranked = rank(Array.isArray(list) ? list : [], g, (x) => x.trackName || x.name || "", (x) => x.artistName || "", (x) => x.duration || 0);
      const wordy = ranked.find((r) => r.x.hasWordSync && r.x.lyricsfile);
      if (wordy) {
        const text = wordLrc(wordy.x.lyricsfile);
        if (text) {
          trace.push(`LRCLIB: word-timed ${wordy.x.trackName}`);
          const hit = { title: wordy.x.trackName, artist: wordy.x.artistName, source: "LRCLIB", kind: "word", lyrics: text };
          await env.KV.put(cacheKey, JSON.stringify(hit), { expirationTtl: 30 * 86400 });
          return json(hit);
        }
      }
      const timed = ranked.find((r) => r.x.syncedLyrics), plain = ranked.find((r) => r.x.plainLyrics);
      const as = (r, kind, text) => ({ title: r.x.trackName, artist: r.x.artistName, source: "LRCLIB", kind, lyrics: text });
      if (timed && !libLine) libLine = as(timed, "line", timed.x.syncedLyrics);
      if (plain && !libPlain) libPlain = as(plain, "plain", plain.x.plainLyrics);
      if (libLine) break;
    }
  } catch (e) { trace.push(`LRCLIB: ${String(e && e.message || e).slice(0, 60)}`); }

  // 1 + 3. NetEase: word times if it has them, otherwise keep its line times as a fallback.
  let neLine = null;
  try {
    let ranked = [];
    for (const g of guesses) {
      const d = await netease(`search "${bare(g.title)}"`, `https://music.163.com/api/search/get?type=1&limit=10&s=${encodeURIComponent(`${bare(g.title)} ${g.artist}`.trim())}`);
      if (!d) break; // refused: more searches would only be refused too
      if (!((d.result || {}).songs || []).length) trace.push(`search "${bare(g.title)}": no songs`);
      ranked = rank((d.result || {}).songs || [], g, (x) => x.name, (x) => (x.artists || []).map((a) => a.name).join(" "), (x) => (x.duration || 0) / 1000).slice(0, 3);
      if (ranked.length) break;
    }
    for (const { x } of ranked) {
      const d = await netease(`lyrics for ${x.name}`, `https://music.163.com/api/song/lyric/v1?id=${x.id}&cp=false&lv=0&kv=0&tv=0&rv=0&yv=0&ytv=0&yrv=0`);
      if (!d) break;
      const found = { title: x.name, artist: (x.artists || []).map((a) => a.name).join(", "), source: "NetEase" };
      const lines = [];
      for (const row of String((d.yrc || {}).lyric || "").split("\n")) {
        const m = /^\[(\d+),(\d+)\](.*)$/.exec(row);
        if (!m) continue;
        const parts = m[3].split(/\((\d+),(\d+),-?\d+\)/); // ["", start, length, text, start, length, text, …]
        let text = "", out = "";
        for (let i = 1; i + 2 < parts.length; i += 3) { text += parts[i + 2]; out += `<${stamp(+parts[i])}>${parts[i + 2]}`; }
        if (text.trim() && !credit.test(text)) lines.push(`[${stamp(+m[1])}] ${out.trimEnd()}`);
      }
      trace.push(`lyrics for ${x.name}: ${lines.length > 3 ? "word-timed" : "no word timing (" + lines.length + " lines)"}`);
      if (lines.length > 3) {
        const hit = { ...found, kind: "word", lyrics: lines.join("\n") };
        await env.KV.put(cacheKey, JSON.stringify(hit), { expirationTtl: 30 * 86400 });
        return json(hit);
      }
      if (!neLine) {
        const lrc = String((d.lrc || {}).lyric || "").split("\n")
          .filter((l) => /^\[\d+:\d+/.test(l) && !credit.test(l.replace(/\[[^\]]*\]/g, ""))).join("\n");
        if (lrc.trim()) neLine = { ...found, kind: "line", lyrics: lrc };
      }
    }
  } catch { busy = true; }

  let best = libLine || neLine || libPlain;
  // 5. lyrics.ovh: plain text only, as a last resort.
  if (!best) {
    try {
      const g = guesses.find((x) => x.artist) || null;
      if (g) {
        const d = await (await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(g.artist.split(",")[0].trim())}/${encodeURIComponent(bare(g.title))}`)).json();
        if (d && typeof d.lyrics === "string" && d.lyrics.trim()) best = { title: g.title, artist: g.artist, source: "lyrics.ovh", kind: "plain", lyrics: d.lyrics.replace(/\r/g, "").replace(/\n{2,}/g, "\n") };
      }
    } catch {}
  }
  if (best) return json({ ...best, busy, trace });
  return json({ error: busy ? "The lyrics services are busy right now. Try again in a minute." : "No lyrics found for that song.", busy, trace }, busy ? 503 : 404);
}

// Deletes uploads that neither the live settings nor any saved setup still uses.
// Files from the last day are kept, since they may be uploaded but not saved yet.
async function sweep(env) {
  try {
    // Every user's settings and setups count as "in use".
    let used = ((await env.KV.get("config")) || "") + ((await env.KV.get("setups")) || "");
    for (const prefix of ["config:", "setups:", "histidx:"]) { // history entries list the uploads they use, so reverting finds them
      const { keys } = await env.KV.list({ prefix });
      for (const k of keys) used += (await env.KV.get(k.name)) || "";
    }
    for (const kind of Object.keys(BLOBS)) {
      const { keys } = await env.KV.list({ prefix: `${kind}:` });
      for (const { name } of keys) {
        const v = name.slice(kind.length + 1);
        const age = Date.now() - parseInt(v.slice(0, 8), 36); // the version starts with its upload time
        if (age > 86_400_000 && !used.includes(`/api/${kind}?v=${v}`)) await env.KV.delete(name);
      }
    }
  } catch {}
}

// Streams an uploaded file, honouring Range requests (Safari will not play audio without them).
async function serveBlob(request, env, kind) {
  const v = new URL(request.url).searchParams.get("v") || "";
  let found = /^[a-z0-9]{1,24}$/.test(v) ? await env.KV.getWithMetadata(`${kind}:${v}`, "arrayBuffer") : null;
  // Songs uploaded before versions existed live under the plain "track" key.
  if ((!found || !found.value) && kind === "track") found = await env.KV.getWithMetadata("track", "arrayBuffer");
  const { value, metadata } = found || {};
  if (!value) return json({ error: "No file uploaded." }, 404);
  const size = value.byteLength;
  const headers = {
    "content-type": metadata?.type || (kind === "track" ? "audio/mpeg" : "application/octet-stream"),
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=31536000, immutable",
    etag: `"${metadata?.v || size}"`,
  };
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (match && (match[1] || match[2])) {
    let start, end;
    if (match[1] === "") { start = Math.max(0, size - Number(match[2])); end = size - 1; } // last N bytes
    else { start = Number(match[1]); end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1); }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
    headers["content-length"] = String(end - start + 1);
    return new Response(request.method === "HEAD" ? null : value.slice(start, end + 1), { status: 206, headers });
  }
  headers["content-length"] = String(size);
  return new Response(request.method === "HEAD" ? null : value, { headers });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
