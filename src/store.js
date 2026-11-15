// Storage. Everything small lives in D1 (Cloudflare's database: a generous free tier for writes), behind the same calls the
// worker has always made to Workers KV (get, getWithMetadata, put, delete, list), so the rest of the code doesn't care.
// Big uploads (songs and pictures, up to 20 MB) stay in Workers KV: a D1 row holds at most 2 MB, and uploads are rarely written.
//
// Until the old KV data has been copied over (POST /api/migrate as admin), reads that miss in D1 fall back to KV,
// deletes go to both, and lists combine both, so nothing disappears during the changeover.

// Songs and pictures (and the one song stored under the plain "track" key by the very first version) stay in KV.
const IN_KV = (key) => key === "track" || key.startsWith("track:") || key.startsWith("image:") || key.startsWith("font:");
const MIGRATED = "__migrated";
const MAX_VALUE = 1_900_000; // characters: D1 rows are limited to 2 MB
const now = () => Math.floor(Date.now() / 1000);

const toB64 = (buf) => {
  const u = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b) => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };
const isBinary = (v) => v instanceof ArrayBuffer || ArrayBuffer.isView(v);

export class Store {
  constructor(db, kv) { this.db = db; this.kv = kv; this.ready = null; this.migrated = null; this.swept = 0; }

  async init() {
    if (!this.ready) {
      this.ready = this.db.batch([
        this.db.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, b INTEGER NOT NULL DEFAULT 0, m TEXT, e INTEGER)"),
      ]).catch((e) => { this.ready = null; throw e; });
    }
    await this.ready;
    if (this.migrated === null) {
      const r = await this.db.prepare("SELECT v FROM kv WHERE k = ?").bind(MIGRATED).first();
      this.migrated = !!r;
    }
  }

  async row(key) {
    await this.init();
    return this.db.prepare("SELECT v, b, m, e FROM kv WHERE k = ? AND (e IS NULL OR e > ?)").bind(key, now()).first();
  }

  async getWithMetadata(key, type) {
    if (IN_KV(key)) return this.kv.getWithMetadata(key, type);
    const r = await this.row(key);
    if (!r) {
      if (!this.migrated && this.kv) return this.kv.getWithMetadata(key, type); // not copied over yet
      return { value: null, metadata: null };
    }
    let value;
    if (type === "arrayBuffer") value = r.b ? fromB64(r.v) : new TextEncoder().encode(r.v).buffer;
    else if (type === "json") { try { value = JSON.parse(r.b ? atob(r.v) : r.v); } catch { value = null; } }
    else value = r.b ? new TextDecoder().decode(fromB64(r.v)) : r.v;
    let metadata = null; try { metadata = r.m ? JSON.parse(r.m) : null; } catch {}
    return { value, metadata };
  }

  async get(key, type) {
    if (IN_KV(key)) return this.kv.get(key, type);
    return (await this.getWithMetadata(key, type)).value;
  }

  async put(key, value, opts = {}) {
    if (IN_KV(key)) return this.kv.put(key, value, opts);
    await this.init();
    const binary = isBinary(value), v = binary ? toB64(value) : String(value);
    if (v.length > MAX_VALUE) throw new Error("That value is too large to store (2 MB limit).");
    const e = Number.isFinite(opts.expiration) ? Math.floor(opts.expiration) : Number.isFinite(opts.expirationTtl) ? now() + Math.floor(opts.expirationTtl) : null;
    await this.db.prepare("INSERT INTO kv (k, v, b, m, e) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(k) DO UPDATE SET v = ?2, b = ?3, m = ?4, e = ?5")
      .bind(key, v, binary ? 1 : 0, opts.metadata ? JSON.stringify(opts.metadata) : null, e).run();
    // now and then, drop what has expired
    if (Date.now() - this.swept > 600_000) { this.swept = Date.now(); await this.db.prepare("DELETE FROM kv WHERE e IS NOT NULL AND e <= ?").bind(now()).run().catch(() => {}); }
  }

  async delete(key) {
    if (IN_KV(key)) return this.kv.delete(key);
    await this.init();
    await this.db.prepare("DELETE FROM kv WHERE k = ?").bind(key).run();
    if (!this.migrated && this.kv) await this.kv.delete(key); // or the old copy would come back
  }

  // { prefix, limit, cursor } like KV. Songs and pictures are listed from KV; everything else from D1.
  async list({ prefix = "", limit = 1000, cursor } = {}) {
    // asking only about uploads: that is KV's
    if (prefix === "track" || prefix.startsWith("track:") || prefix.startsWith("image:") || prefix.startsWith("font:")) return this.kv.list({ prefix, limit, cursor });
    await this.init();
    const offset = cursor && cursor.startsWith("d:") ? parseInt(cursor.slice(2), 10) || 0 : 0;
    const inKvPhase = cursor && cursor.startsWith("k:");
    const out = [];
    let complete = false, next;
    if (!inKvPhase) {
      const rows = (await this.db.prepare("SELECT k, m, e FROM kv WHERE substr(k, 1, ?1) = ?2 AND k != ?3 AND (e IS NULL OR e > ?4) ORDER BY k LIMIT ?5 OFFSET ?6")
        .bind(prefix.length, prefix, MIGRATED, now(), limit + 1, offset).all()).results || [];
      for (const r of rows.slice(0, limit)) out.push({ name: r.k, ...(r.e ? { expiration: r.e } : {}), ...(r.m ? { metadata: safeJson(r.m) } : {}) });
      if (rows.length > limit) { next = `d:${offset + limit}`; }
    }
    if (!next && this.kv) {
      // then the uploads in KV (and, before the copy, anything not yet moved)
      const have = new Set(out.map((k) => k.name));
      const page = await this.kv.list({ prefix, limit, cursor: inKvPhase ? cursor.slice(2) : undefined });
      for (const k of page.keys) {
        if (!this.migrated || IN_KV(k.name)) { if (!have.has(k.name)) out.push(k); }
      }
      if (!page.list_complete) next = `k:${page.cursor}`; else complete = true;
    } else if (!next) complete = true;
    return { keys: out, list_complete: complete, cursor: next };
  }

  // How much is in the database, for the admin's status panel.
  async stats() {
    await this.init();
    const t = await this.db.prepare("SELECT count(*) AS n, coalesce(sum(length(k) + length(v)), 0) AS bytes FROM kv").first();
    const by = ((await this.db.prepare("SELECT substr(k, 1, instr(k || ':', ':') - 1) AS kind, count(*) AS n, coalesce(sum(length(v)), 0) AS bytes FROM kv GROUP BY kind ORDER BY bytes DESC LIMIT 8").all()).results || []);
    return { rows: t.n, bytes: t.bytes, kinds: by.map((r) => ({ kind: r.kind, rows: r.n, bytes: r.bytes })), migrated: !!this.migrated };
  }

  // Copies what is still in KV (everything but the uploads) into D1, then marks the copy as done.
  async migrate() {
    await this.init();
    let copied = 0, skipped = 0, cursor;
    do {
      const page = await this.kv.list({ cursor, limit: 500 });
      cursor = page.list_complete ? undefined : page.cursor;
      const stmts = [];
      for (const k of page.keys) {
        if (IN_KV(k.name) || k.name === MIGRATED) { skipped++; continue; }
        if (k.expiration && k.expiration <= now()) { skipped++; continue; }
        const { value, metadata } = await this.kv.getWithMetadata(k.name, "arrayBuffer");
        if (!value) { skipped++; continue; }
        // text is stored as text; anything that isn't valid text (a picture) as base64
        let text = null;
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(value); } catch {}
        const binary = text === null, v = binary ? toB64(value) : text;
        if (v.length > MAX_VALUE) { skipped++; continue; }
        stmts.push(this.db.prepare("INSERT OR IGNORE INTO kv (k, v, b, m, e) VALUES (?1, ?2, ?3, ?4, ?5)")
          .bind(k.name, v, binary ? 1 : 0, metadata ? JSON.stringify(metadata) : null, k.expiration || null));
        copied++;
      }
      for (let i = 0; i < stmts.length; i += 40) await this.db.batch(stmts.slice(i, i + 40));
    } while (cursor);
    await this.db.prepare("INSERT OR REPLACE INTO kv (k, v, b) VALUES (?, '1', 0)").bind(MIGRATED).run();
    this.migrated = true;
    return { copied, skipped };
  }
}

const safeJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

let cached = null;
// The environment with `KV` replaced by the combined store (when a D1 database is bound; otherwise nothing changes).
export function withStore(env) {
  if (!env.DB) return env;
  if (!cached || cached.db !== env.DB) cached = { db: env.DB, store: new Store(env.DB, env.KV) };
  return { ...env, KV: cached.store, RAW_KV: env.KV };
}
