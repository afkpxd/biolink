// Cloudflare Worker: serves ./public, a view counter, and the saved page settings.
// Settings live in KV and can only be written with the ADMIN_PASSWORD secret.
const MAX_CONFIG_BYTES = 400_000;
const MAX_TRACK_BYTES = 20 * 1024 * 1024; // KV values cap at 25 MB

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/views") {
      if (!env.KV) return json({ views: null });
      let views = parseInt((await env.KV.get("views")) || "0", 10) || 0;
      if (request.method === "POST") {
        views += 1;
        await env.KV.put("views", String(views));
      }
      return json({ views });
    }

    if (pathname === "/api/login" && request.method === "POST") {
      const fail = await denied(request, env);
      return fail || json({ ok: true });
    }

    if (pathname === "/api/config") {
      if (request.method === "GET") {
        const saved = env.KV ? await env.KV.get("config", "json") : null;
        return json({ config: saved });
      }
      if (request.method === "PUT") {
        const fail = await denied(request, env);
        if (fail) return fail;
        if (!env.KV) return json({ error: "No KV namespace is bound, so settings cannot be saved." }, 503);
        const body = await request.text();
        if (body.length > MAX_CONFIG_BYTES) return json({ error: "Settings are too large (try a smaller picture)." }, 413);
        let parsed;
        try { parsed = JSON.parse(body); } catch { return json({ error: "Invalid JSON." }, 400); }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid settings." }, 400);
        await env.KV.put("config", JSON.stringify(parsed));
        return json({ ok: true });
      }
      return json({ error: "Method not allowed." }, 405);
    }

    if (pathname === "/api/track") {
      if (!env.KV) return json({ error: "No KV namespace is bound, so songs cannot be stored." }, 503);
      if (request.method === "GET" || request.method === "HEAD") return serveTrack(request, env);
      if (request.method === "PUT") {
        const fail = await denied(request, env);
        if (fail) return fail;
        const type = (request.headers.get("content-type") || "").split(";")[0].trim();
        if (!type.startsWith("audio/")) return json({ error: "That is not an audio file." }, 415);
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength === 0) return json({ error: "The file is empty." }, 400);
        if (bytes.byteLength > MAX_TRACK_BYTES) return json({ error: "Song is too large (limit 20 MB)." }, 413);
        const v = Date.now().toString(36);
        await env.KV.put("track", bytes, { metadata: { type, v } });
        // The version in the URL lets browsers cache the song forever yet see a new upload at once.
        return json({ ok: true, src: `/api/track?v=${v}`, size: bytes.byteLength });
      }
      return json({ error: "Method not allowed." }, 405);
    }

    if (pathname === "/api/spotify") return spotifyInfo(new URL(request.url).searchParams.get("id") || "");

    return env.ASSETS.fetch(request);
  },
};

// Looks up a track's title, artist and length from Spotify's public embed pages (no API key needed).
async function spotifyInfo(id) {
  if (!/^[A-Za-z0-9]{22}$/.test(id)) return json({ error: "That is not a Spotify track link." }, 400);
  const out = { id, title: "", artist: "", duration: 0, cover: "" };
  try {
    const r = await fetch(`https://open.spotify.com/oembed?url=https://open.spotify.com/track/${id}`);
    if (r.ok) { const d = await r.json(); out.title = d.title || ""; out.cover = d.thumbnail_url || ""; }
  } catch {}
  try {
    const r = await fetch(`https://open.spotify.com/embed/track/${id}`, { headers: { "user-agent": "Mozilla/5.0" } });
    const html = r.ok ? await r.text() : "";
    const artists = /"artists":\[(.*?)\]/.exec(html);
    if (artists) out.artist = [...artists[1].matchAll(/"name":"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`)).join(", ");
    const dur = /"duration":(\d+)/.exec(html);
    if (dur) out.duration = Number(dur[1]) / 1000;
  } catch {}
  if (!out.title) return json({ error: "Could not find that track on Spotify." }, 404);
  return json(out);
}

// Streams the uploaded song, honouring Range requests (Safari will not play audio without them).
async function serveTrack(request, env) {
  const { value, metadata } = await env.KV.getWithMetadata("track", "arrayBuffer");
  if (!value) return json({ error: "No song uploaded." }, 404);
  const size = value.byteLength;
  const headers = {
    "content-type": metadata?.type || "audio/mpeg",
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

// Returns an error Response when the request is not authorised, otherwise null.
async function denied(request, env) {
  if (!env.ADMIN_PASSWORD) return json({ error: "ADMIN_PASSWORD is not set on the worker." }, 503);
  const given = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  // Hash both sides so the comparison takes the same time whatever was sent.
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(env.ADMIN_PASSWORD)),
    crypto.subtle.digest("SHA-256", enc.encode(given)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  if (diff === 0) return null;
  await new Promise((r) => setTimeout(r, 600)); // slow down guessing
  return json({ error: "Wrong password." }, 401);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
