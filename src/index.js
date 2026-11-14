// Cloudflare Worker: serves ./public and the API behind it.
//
// Every user has a page at /<username>; "/" is the admin's page. The admin's name is the
// ADMIN_USER var and their password is the ADMIN_PASSWORD secret, so the admin can never be
// locked out. Other users are created by the admin and live in KV.
//
// KV keys:  user:<name>      account (password hash, flags)
//           session:<token>  a login, expires after 30 days
//           invite:<token>   a one-use invite link (the token is the secret in the link)
//           config:<name>    that user's page settings        (admin: plain "config")
//           setups:<name>    that user's saved setups         (admin: plain "setups")
//           views:<name>     that page's view count           (admin: plain "views")
//           track:<v>, image:<v>   uploaded files
const MAX_CONFIG_BYTES = 400_000;
const MAX_SETUPS_BYTES = 4_000_000;
const SESSION_SECONDS = 30 * 24 * 3600;
const NAME = /^[a-z0-9_]{2,20}$/;
const RESERVED = new Set(["api", "admin", "login", "logout", "settings", "index", "app", "style", "config", "avatar",
  "assets", "static", "public", "favicon", "robots", "user", "users", "null", "undefined", "join", "invite", "invites"]);
const INVITE = /^[a-f0-9]{40}$/;
// Uploaded files, kept in KV under "<kind>:<version>" (KV values cap at 25 MB).
const BLOBS = {
  track: { type: "audio/", max: 20 * 1024 * 1024, wrong: "That is not an audio file.", big: "Song is too large (limit 20 MB)." },
  image: { type: "image/", max: 8 * 1024 * 1024, wrong: "That is not an image.", big: "Image is too large (limit 8 MB)." },
};

const adminName = (env) => String(env.ADMIN_USER || "afkp").toLowerCase();
// The admin's data predates accounts and stays under the original plain keys.
const keyFor = (env, kind, user) => (user === adminName(env) ? kind : `${kind}:${user}`);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(request, env, ctx, url); }
      catch (e) { console.error(e); return json({ error: "Something went wrong on the server." }, 500); }
    }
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

// Sends the page with that user's own title, description and preview picture written into it.
// Link previews (Discord, iMessage, …) read these tags without running the page's scripts.
async function servePage(request, env, url, user) {
  const res = await env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method }));
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  const cfg = (await env.KV.get(keyFor(env, "config", user), "json")) || {};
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
    let views = parseInt((await env.KV.get(key)) || "0", 10) || 0;
    if (method === "POST") { views += 1; await env.KV.put(key, String(views)); }
    return json({ views });
  }

  // ── accounts ──────────────────────────────────────────────
  if (path === "login" && method === "POST") {
    const b = (await body(2000)).value || {};
    const name = String(b.user || "").trim().toLowerCase().replace(/^@/, ""), given = String(b.password || "");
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
      await new Promise((r) => setTimeout(r, 600)); // slow down guessing
      return json({ error: "Wrong username or password." }, 401);
    }
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await env.KV.put(`session:${token}`, JSON.stringify({ user: name, sv }), { expirationTtl: SESSION_SECONDS });
    const out = json(await whoAmI(env, await session(new Request(url, { headers: { cookie: `sid=${token}` } }), env)));
    out.headers.set("set-cookie", `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
    return out;
  }
  if (path === "logout" && method === "POST") {
    if (me) await env.KV.delete(`session:${me.token}`);
    const out = json({ ok: true });
    out.headers.set("set-cookie", "sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    return out;
  }
  if (path === "me") return json(await whoAmI(env, me));
  if (path === "password" && method === "POST") {
    if (!me) return json({ error: "Log in first." }, 401);
    if (me.admin) return json({ error: "The admin password is set on the worker: npx wrangler secret put ADMIN_PASSWORD" }, 400);
    const b = (await body(2000)).value || {};
    const next = String(b.password || "");
    if (next.length < 8 || next.length > 200) return json({ error: "Use at least 8 characters." }, 400);
    const rec = me.rec;
    rec.salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    rec.hash = await hashPassword(next, rec.salt);
    rec.mustChange = false;
    rec.sv += 1; // signs out every other device
    await env.KV.put(`user:${me.user}`, JSON.stringify(rec));
    await env.KV.put(`session:${me.token}`, JSON.stringify({ user: me.user, sv: rec.sv }), { expirationTtl: SESSION_SECONDS });
    return json({ ok: true });
  }

  // The public list of everyone with a page, in UID order, for /users. Only what each page already shows.
  if (path === "directory" && read) {
    const names = [admin, ...(await env.KV.list({ prefix: "user:" })).keys.map((k) => k.name.slice(5))];
    const people = (await Promise.all(names.map(async (n) => {
      const cfg = (await env.KV.get(keyFor(env, "config", n), "json")) || {};
      const rec = n === admin ? { uid: 1 } : (await env.KV.get(`user:${n}`, "json")) || {};
      const av = typeof cfg.avatar === "string" ? cfg.avatar : "";
      // Pictures stored in the settings can be big, so only small ones travel in this list.
      const avatar = /^(\/api\/image\?v=[a-z0-9]+|\/(?!\/)[\w./-]+|https:\/\/[^\s"'()\\]+)$/.test(av) || (av.length < 60_000 && /^data:image\/(webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(av)) ? av : (n === admin && !av ? "/avatar.webp" : "");
      // Each person's own colours and background picture, so the list can look like their page.
      const hex = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
      const colours = Array.isArray(cfg.accent) && cfg.accent.length >= 3 && cfg.accent.slice(0, 3).every(hex) ? cfg.accent.slice(0, 3) : null;
      const bv = await env.KV.get(`bgthumbv:${n}`);
      return { uid: Number(rec.uid) || 0, accent: colours, bg: bv ? `/api/bgthumb?u=${n}&v=${bv}` : "", username: n, name: typeof cfg.displayName === "string" && cfg.displayName.trim() ? cfg.displayName.trim().slice(0, 60) : n, avatar };
    }))).filter((p) => p.uid).sort((x, y) => x.uid - y.uid);
    const adminCfg = (await env.KV.get(keyFor(env, "config", admin), "json")) || {};
    const accent = Array.isArray(adminCfg.accent) && /^#[0-9a-f]{6}$/i.test(adminCfg.accent[0]) ? adminCfg.accent : null;
    const res = json({ people, accent, host: url.host });
    res.headers.set("cache-control", "public, max-age=30");
    return res;
  }

  // ── invites ───────────────────────────────────────────────
  if (path === "invite" && read) {
    const t = String(url.searchParams.get("t") || "");
    const inv = INVITE.test(t) ? await env.KV.get(`invite:${t}`, "json") : null;
    if (!inv || inv.usedBy || inv.exp < Date.now()) {
      await new Promise((r) => setTimeout(r, 400));
      return json({ valid: false, reason: !inv ? "unknown" : inv.usedBy ? "used" : "expired" }, 404);
    }
    return json({ valid: true, note: inv.note || "", host: url.host });
  }
  if (path === "join" && method === "POST") {
    const b = (await body(2000)).value || {};
    const t = String(b.token || ""), name = String(b.name || "").trim().toLowerCase().replace(/^@/, ""), password = String(b.password || "");
    const inv = INVITE.test(t) ? await env.KV.get(`invite:${t}`, "json") : null;
    if (!inv || inv.usedBy || inv.exp < Date.now()) {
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
    await env.KV.put(`session:${token}`, JSON.stringify({ user: name, sv: rec.sv }), { expirationTtl: SESSION_SECONDS });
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
      const days = [1, 7, 30].includes(Number(b.days)) ? Number(b.days) : 7;
      const token = hex(crypto.getRandomValues(new Uint8Array(20)));
      const inv = { created: Date.now(), exp: Date.now() + days * 86400_000, note: String(b.note || "").slice(0, 60), usedBy: null };
      await env.KV.put(`invite:${token}`, JSON.stringify(inv), { expirationTtl: days * 86400 + 90 * 86400 });
      return json({ token, ...inv, host: url.host });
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
      await Promise.all(["user", "config", "setups", "views", "preview", "previewv", "bgthumb", "bgthumbv"].map((k) => env.KV.delete(`${k}:${name}`)));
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
      return json({ user: page, config: { ...saved, ...(await identity(env, page)) } });
    }
    if (method === "PUT") {
      const fail = mayEdit();
      if (fail) return fail;
      if (!(await exists(page))) return json({ error: "No such page." }, 404);
      const b = await body(MAX_CONFIG_BYTES);
      if (b.tooBig) return json({ error: "Settings are too large (try a smaller picture)." }, 413);
      if (b.bad || !b.value || typeof b.value !== "object" || Array.isArray(b.value)) return json({ error: "Invalid settings." }, 400);
      await env.KV.put(keyFor(env, "config", page), JSON.stringify({ ...b.value, ...(await identity(env, page)) }));
      ctx.waitUntil(sweep(env));
      return json({ ok: true });
    }
    return json({ error: "Method not allowed." }, 405);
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
      return new Response(method === "HEAD" ? null : value, { headers: { "content-type": metadata?.type || "image/jpeg", "cache-control": "public, max-age=86400" } });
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
      const type = (request.headers.get("content-type") || "").split(";")[0].trim();
      // No SVG: it can carry scripts, and these files are served from the site's own address.
      if (!type.startsWith(rule.type) || type.includes("svg")) return json({ error: rule.wrong }, 415);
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

  if (path === "lyrics") {
    const fail = signedIn();
    if (fail) return fail;
    const q = url.searchParams;
    return findLyrics(env, (q.get("title") || "").slice(0, 200), (q.get("artist") || "").slice(0, 200), Number(q.get("duration")) || 0);
  }

  return json({ error: "Not found." }, 404);
}

// ── auth helpers ────────────────────────────────────────────
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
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
  const s = await env.KV.get(`session:${token}`, "json");
  if (!s) return null;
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
    for (const prefix of ["config:", "setups:"]) {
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
