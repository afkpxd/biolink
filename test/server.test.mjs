// Integration tests: start the real worker locally (wrangler dev, with a throw-away database) and use it over HTTP.
// Run with:  npm test
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 8800 + Math.floor(Math.random() * 90), BASE = `http://localhost:${PORT}`;
let child, persist;
const PASSWORD = (() => { try { return /ADMIN_PASSWORD=(.*)/.exec(readFileSync(".dev.vars", "utf8"))[1].trim(); } catch { return "password"; } })();

// a tiny browser: keeps the login cookie between requests
class Client {
  constructor() { this.cookie = ""; }
  async call(path, { method = "GET", json, body, headers = {} } = {}) {
    const h = { ...headers, ...(this.cookie ? { cookie: this.cookie } : {}), origin: BASE };
    if (json !== undefined) { h["content-type"] = "application/json"; body = JSON.stringify(json); }
    const r = await fetch(BASE + path, { method, headers: h, body, redirect: "manual" });
    const set = r.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0];
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    return { status: r.status, data, text, headers: r.headers };
  }
}
const admin = new Client();

before(async () => {
  persist = mkdtempSync(join(tmpdir(), "biolink-test-"));
  child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", persist], { stdio: "pipe", shell: process.platform === "win32" });
  let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  const t0 = Date.now();
  for (;;) {
    try { const r = await fetch(BASE + "/api/me"); if (r.status === 200) break; } catch {}
    if (Date.now() - t0 > 90000) throw new Error("the worker didn't start:\n" + log.slice(-1500));
    await new Promise((r) => setTimeout(r, 500));
  }
  const login = await admin.call("/api/login", { method: "POST", json: { user: "afkp", password: PASSWORD } });
  assert.equal(login.status, 200, "admin login in the test setup");
});

after(() => {
  try { if (process.platform === "win32") execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" }); else child.kill("SIGTERM"); } catch {}
  try { rmSync(persist, { recursive: true, force: true }); } catch {}
});

test("the admin is logged in", async () => {
  const me = await admin.call("/api/me");
  assert.equal(me.data.user, "afkp");
  assert.equal(me.data.admin, true);
});

test("a wrong password is refused, and too many wrong tries are throttled", async () => {
  const c = new Client(), codes = [];
  for (let i = 0; i < 8; i++) codes.push((await c.call("/api/login", { method: "POST", json: { user: "nobodyhere", password: "wrong" + i } })).status);
  assert.deepEqual(codes.slice(0, 6), [401, 401, 401, 401, 401, 401]);
  assert.equal(codes[7], 429);
});

test("settings save, and each real change is kept in the history", async () => {
  const cfg = (await admin.call("/api/config")).data.config; delete cfg.discord;
  const one = { ...cfg, tagline: "test one" }, two = { ...cfg, tagline: "test two", accent: ["#112233", "#445566", "#778899"] };
  assert.equal((await admin.call("/api/config", { method: "PUT", json: one })).status, 200);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await admin.call("/api/config", { method: "PUT", json: two })).status, 200);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await admin.call("/api/config", { method: "PUT", json: two })).status, 200); // the same again: nothing new
  await new Promise((r) => setTimeout(r, 400));
  const h = (await admin.call("/api/history")).data.history;
  assert.equal(h.length, 2);
  assert.ok(h[0].what.includes("colours"));
  const old = (await admin.call(`/api/history/get?id=${h[1].id}`)).data.config;
  assert.equal(old.tagline, "test one");
  assert.equal((await admin.call("/api/history/get?id=nope")).status, 404);
});

test("an invite makes one account, once", async () => {
  const inv = (await admin.call("/api/invites", { method: "POST", json: { days: 1, note: "test" } })).data;
  assert.match(inv.token, /^[a-f0-9]{40}$/);
  assert.equal((await new Client().call(`/api/invite?t=${inv.token}`)).status, 200);
  const friend = new Client();
  const joined = await friend.call("/api/join", { method: "POST", json: { token: inv.token, name: "tester", password: "a-long-password" } });
  assert.equal(joined.status, 200);
  assert.equal((await friend.call("/api/me")).data.user, "tester");
  const again = await new Client().call("/api/join", { method: "POST", json: { token: inv.token, name: "tester2", password: "a-long-password" } });
  assert.equal(again.status, 410);
  const list = (await admin.call("/api/directory")).data.people;
  assert.deepEqual(list.map((p) => p.uid), [1, 2]);
});

test("someone can edit their own page but not another's", async () => {
  const friend = new Client();
  assert.equal((await friend.call("/api/login", { method: "POST", json: { user: "tester", password: "a-long-password" } })).status, 200);
  const own = (await friend.call("/api/config?u=tester")).data.config;
  assert.equal((await friend.call("/api/config?u=tester", { method: "PUT", json: { ...own, tagline: "mine" } })).status, 200);
  assert.equal((await friend.call("/api/config", { method: "PUT", json: { tagline: "not mine" } })).status, 403);
  assert.equal((await new Client().call("/api/config", { method: "PUT", json: { tagline: "anon" } })).status, 401);
});

test("the users page settings are cleaned, and hidden people drop off the public list", async () => {
  const bad = await admin.call("/api/userspage", { method: "PUT", json: { title: "  Crew  ", layout: "weird", sort: "name", hidden: ["TESTER", "x y", "ok_name"], accent: ["#fff", "#000000", "#111111"], bogus: 1 } });
  assert.equal(bad.status, 200);
  assert.equal(bad.data.page.title, "Crew");
  assert.equal(bad.data.page.layout, "list");
  assert.deepEqual(bad.data.page.hidden, ["tester", "ok_name"]);
  assert.equal(bad.data.page.accent, null);
  assert.equal(bad.data.page.bogus, undefined);
  const pub = (await new Client().call("/api/directory")).data;
  assert.equal(pub.page.title, "Crew");
  assert.ok(!pub.people.some((p) => p.username === "tester"));
  const all = (await admin.call("/api/directory?all=1")).data;
  assert.ok(all.people.some((p) => p.username === "tester"));
  assert.equal((await new Client().call("/api/userspage", { method: "PUT", json: {} })).status, 403);
});

test("a backup can be taken and put back", async () => {
  const backup = await admin.call("/api/backup");
  assert.equal(backup.status, 200);
  const lines = backup.text.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.shift().biolinkBackup, 1);
  assert.ok(lines.some((l) => l.k === "config"));
  assert.ok(!lines.some((l) => l.k.startsWith("session:")), "logins are not backed up");
  // change something, restore, and see it come back
  const cfg = (await admin.call("/api/config")).data.config; delete cfg.discord;
  await admin.call("/api/config", { method: "PUT", json: { ...cfg, tagline: "changed after the backup" } });
  const restored = await admin.call("/api/restore", { method: "POST", body: backup.text, headers: { "content-type": "application/x-ndjson" } });
  assert.equal(restored.status, 200);
  assert.ok(restored.data.restored > 0);
  assert.equal((await admin.call("/api/config")).data.config.tagline, "test two");
  assert.equal((await new Client().call("/api/restore", { method: "POST", body: backup.text })).status, 403);
  assert.equal((await admin.call("/api/restore", { method: "POST", body: '{"nope":1}\n' })).status, 400);
});

test("uploads are stored and served back byte for byte", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const up = await admin.call("/api/image", { method: "PUT", body: png, headers: { "content-type": "image/png" } });
  assert.equal(up.status, 200);
  const got = await fetch(BASE + up.data.src);
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), png);
  assert.equal((await admin.call("/api/image", { method: "PUT", body: "not an image", headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await new Client().call("/api/image", { method: "PUT", body: png, headers: { "content-type": "image/png" } })).status, 401);
});

test("a font can be uploaded and is served back; other file types are refused", async () => {
  const bytes = Buffer.from([0, 1, 0, 0, 0, 12, 0, 128, 0, 3]);
  const up = await admin.call("/api/font", { method: "PUT", body: bytes, headers: { "content-type": "font/woff2" } });
  assert.equal(up.status, 200);
  assert.match(up.data.src, /^\/api\/font\?v=[a-z0-9]+$/);
  const got = await fetch(BASE + up.data.src);
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), bytes);
  assert.equal((await admin.call("/api/font", { method: "PUT", body: "hi", headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await new Client().call("/api/font", { method: "PUT", body: bytes, headers: { "content-type": "font/woff2" } })).status, 401);
});

test("Last.fm says it is not configured when there is no key", async () => {
  assert.equal((await new Client().call("/api/lastfm")).data.configured, false);
  assert.equal((await admin.call("/api/lastfm/resolve?q=someone")).data.configured, false);
});

test("the admin's status shows which keys are set and what is stored; others are refused", async () => {
  const st = await admin.call("/api/status");
  assert.equal(st.status, 200);
  assert.ok(st.data.secrets.some((x) => x.name === "Admin password" && x.set === true));
  assert.ok(st.data.db && st.data.db.rows > 0);
  assert.ok(st.data.users >= 1);
  assert.equal((await new Client().call("/api/status")).status, 403);
});

test("view counts go up", async () => {
  const c = new Client();
  const a = (await c.call("/api/views")).data.views;
  await c.call("/api/views", { method: "POST" });
  await new Promise((r) => setTimeout(r, 500));
  const b = (await c.call("/api/views")).data.views;
  assert.equal(b, a + 1);
});

test("each page has its own installable manifest", async () => {
  const m = await new Client().call("/manifest.webmanifest?u=tester");
  assert.equal(m.status, 200);
  assert.match(m.headers.get("content-type"), /manifest\+json/);
  assert.equal(m.data.start_url, "/tester");
  assert.equal(m.data.display, "standalone");
  assert.equal((await new Client().call("/manifest.webmanifest?u=nosuchuser")).data.start_url, "/");
  const page = await new Client().call("/tester");
  assert.match(page.text, /manifest\.webmanifest\?u=tester/);
});

test("the copy from old storage into D1 runs and is safe to repeat", async () => {
  const one = await admin.call("/api/migrate", { method: "POST" });
  assert.equal(one.status, 200);
  const two = await admin.call("/api/migrate", { method: "POST" });
  assert.equal(two.status, 200);
  assert.equal((await admin.call("/api/config")).data.config.tagline, "test two");
  assert.equal((await new Client().call("/api/migrate", { method: "POST" })).status, 403);
});

test("the secrets never leave the server", async () => {
  const res = await admin.call("/api/backup");
  assert.ok(!res.text.includes(PASSWORD), "the admin password is not in a backup");
  const me = await new Client().call("/api/me");
  assert.equal(me.data.user, null);
});
