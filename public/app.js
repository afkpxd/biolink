(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(pointer: fine)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ── config ────────────────────────────────────────────────
  const DEFAULTS = {
    username: "", displayName: "", uid: "", avatar: "", tagline: "", bio: [], location: "", timezone: "",
    accent: ["#cbd5e1", "#64748b", "#ffffff"], background: "veins",
    fx: { scan: true, grain: true, embers: true, tilt: true, trail: true, click: true },
    tune: {}, // older saves kept one tuning for every background; still honoured as a fallback
    bgs: {}, // each background's own slider values, e.g. { veins: { speed: 1.4, thick: 2 } }
    bgImage: { on: false, src: "", dim: 0.6, blur: 0, cover: 2 },
    amt: { scan: 1, grain: 1, embers: 1, tilt: 1, glow: 1, react: 1, season: 1 },
    show: { embeds: true, uid: true, clock: true, avatar: true, handle: true, bio: true, socials: true, links: true, player: true, enter: true, views: true, presence: true, boot: true, lyrics: true },
    socials: [], links: [], discordId: "",
    decoration: "", // a Discord avatar decoration (only ever set by the sync switch)
    steam: { id: "", name: "", on: false }, // show what is being played on Steam
    twitch: { login: "", name: "", on: false }, // show when the channel is live on Twitch
    sync: { pfp: false, username: false, presence: false, decoration: false }, // what to copy from a linked Discord account; all off by default
    style: { card: "glass", corners: true, avatar: "circle", ring: "spin", name: "glow", links: "slide", socials: "square",
      nameFont: "Space Grotesk", bodyFont: "JetBrains Mono", enter: "blur", intro: "terminal", particles: "embers", act: "same", nameFx: "glitch", taglineFx: "plain", bioFx: "typed", react: "soft", season: "auto", border: "spin", glitch: "#00e5ff", rCard: 4, rBtn: 2, rAv: 50, cursor: "cross" },
    colorways: [], // the colour sets this person saved: [{ name, c: [main, secondary, highlight] }]
    music: { track: "phonk", title: "", artist: "", src: "", soundcloud: "", gainDb: 0, lufs: null, lyrics: "", lyricOffset: 0 },
    boot: [], enterText: "click to enter",
  };
  // One level deep: nested objects (show, fx, music) merge, arrays and scalars replace.
  function merge(base, over) {
    const out = clone(base);
    for (const k in over || {}) {
      const v = over[k];
      if (v === undefined || v === null) continue;
      const nested = typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]);
      out[k] = nested ? { ...out[k], ...v } : v;
    }
    return out;
  }
  // Every user has a page at /<username>; "/" is the admin's page, which config.js describes.
  // Other users start from the same look with a blank profile.
  // /join/<secret> is an invite link: a blank page with the sign-up steps on top.
  const JOIN = (/^\/join\/([a-f0-9]{40})\/?$/.exec(location.pathname) || [])[1] || "";
  if (JOIN) document.documentElement.classList.add("joining");
  // ?embed=1 inside a frame: the page runs and animates as normal, but is look-only: no sound,
  // no login, no view count, and nothing on it can be clicked through.
  const EMBED = /[?&]embed=1\b/.test(location.search) && window.top !== window.self;
  if (EMBED) document.documentElement.classList.add("embed");
  const PAGE = JOIN ? "" : (location.pathname.split("/")[1] || "").toLowerCase();
  const OWNER = String(window.PROFILE.username || "").toLowerCase();
  const Q = PAGE ? `?u=${encodeURIComponent(PAGE)}` : "";
  let pageName = PAGE || OWNER;
  let pageUid = null; // set by the server once the page's settings arrive
  const BASE = merge(DEFAULTS, JOIN || (PAGE && PAGE !== OWNER)
    ? { ...window.PROFILE, username: JOIN ? "you" : PAGE, displayName: JOIN ? "your name" : PAGE, avatar: "", uid: "", tagline: "", bio: [], location: "",
      socials: [], links: [], discordId: "", music: { track: JOIN ? "off" : "phonk" }, ...(JOIN ? { show: { enter: false, presence: false } } : {}) }
    : window.PROFILE);
  let P = clone(BASE);
  let me = { user: null }; // who is logged in, filled from /api/me
  let accent = P.accent;
  let level = 0; // smoothed bass hit level 0..1, shared by shader + CSS
  let viewCount = null;
  const TUNE = { speed: 1, bright: 1, zoom: 1, react: 1, mouse: 1, vignette: 0.7, blur: 0 };
  const bgOwn = () => (P.bgs || {})[P.background] || {};
  // A shared tuning value (speed, zoom, …) for the background in use.
  function tv(k, max = 5) {
    let v = Number(bgOwn()[k]);
    if (!Number.isFinite(v)) v = Number((P.tune || {})[k]);
    if (!Number.isFinite(v)) v = TUNE[k];
    return Math.min(max, Math.max(0, v));
  }
  // The background's own option number i (each has up to four), clamped to its range.
  function sv(i) {
    const o = ((SCENES[P.background] || SCENES.veins).opts || [])[i];
    if (!o) return 1;
    const v = Number(bgOwn()[o[0]]);
    return Number.isFinite(v) ? Math.min(o[3], Math.max(o[2], v)) : o[4];
  }
  // Only our own uploads or a plain https address may be used as the picture behind the effect.
  const imageSrc = () => { const u = String((P.bgImage || {}).src || ""); return /^(\/api\/image\?v=[a-z0-9]+|https:\/\/[^"'()\s\\]+)$/.test(u) ? u : ""; };
  const imageOn = () => !!((P.bgImage || {}).on && imageSrc());
  // A saved slider value, kept inside sane bounds whatever the stored settings say.
  const amount = (key, k, max = 5) => {
    const v = Number((P[key] || {})[k]);
    return Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : DEFAULTS[key][k];
  };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  // Embedded players: only these sites, and the player's address is built here from the ID in the link, never copied from it.
  const EMBED_HELP = "YouTube, Spotify, Twitch or SoundCloud link";
  function embedFor(raw) {
    let u; try { u = new URL(String(raw).trim()); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, ""), parts = u.pathname.split("/").filter(Boolean), id = /^[\w-]{3,64}$/;
    if (host === "youtube.com" || host === "youtu.be") {
      const list = u.searchParams.get("list"), v = host === "youtu.be" ? parts[0] : parts[0] === "watch" ? u.searchParams.get("v") : ["shorts", "embed", "live"].includes(parts[0]) ? parts[1] : "";
      if (v && id.test(v)) return { kind: "video", label: "YouTube video", src: `https://www.youtube-nocookie.com/embed/${v}` };
      if (list && id.test(list)) return { kind: "video", label: "YouTube playlist", src: `https://www.youtube-nocookie.com/embed/videoseries?list=${list}` };
      return null;
    }
    if (host === "open.spotify.com") {
      const i = parts[0] && parts[0].startsWith("intl-") ? 1 : 0, type = parts[i], pid = parts[i + 1];
      if (!["track", "album", "playlist", "episode", "show", "artist"].includes(type) || !pid || !/^[A-Za-z0-9]{10,40}$/.test(pid)) return null;
      return { kind: type === "track" || type === "episode" ? "spotify-s" : "spotify-l", label: `Spotify ${type}`, src: `https://open.spotify.com/embed/${type}/${pid}` };
    }
    if (host === "twitch.tv") {
      if (parts[0] === "videos" && /^\d{3,12}$/.test(parts[1] || "")) return { kind: "video", label: "Twitch video", src: `https://player.twitch.tv/?video=${parts[1]}&parent=${location.hostname}&autoplay=false` };
      if (/^[A-Za-z0-9_]{3,25}$/.test(parts[0] || "")) return { kind: "video", label: `Twitch: ${parts[0]}`, src: `https://player.twitch.tv/?channel=${parts[0]}&parent=${location.hostname}&muted=true&autoplay=false` };
      return null;
    }
    if (host === "soundcloud.com" && parts.length >= 1 && parts.every((x) => /^[\w.%-]{1,100}$/.test(x))) {
      return { kind: "soundcloud", label: "SoundCloud", src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(`https://soundcloud.com/${parts.join("/")}`)}&visual=false&show_teaser=false` };
    }
    return null;
  }
  const safeUrl = (u) => {
    try { const x = new URL(u, location.href); return /^https?:$/.test(x.protocol) ? x.href : "#"; } catch { return "#"; }
  };
  // Icons are named "set:name" (any of the 150+ icon sets on Iconify: brands, Lucide, Tabler,
  // Phosphor, Material, Font Awesome…). A bare name is an older Simple Icons brand name.
  const iconUrl = (name) => {
    const m = /^([a-z0-9-]+):([a-z0-9-]+)$/.exec(name);
    return m ? `https://api.iconify.design/${m[1]}/${m[2]}.svg?color=%23ffffff` : `https://cdn.simpleicons.org/${encodeURIComponent(name)}/ffffff`;
  };
  const icon = (name) => {
    if (!name) return el("span", "fallback-ico", "↗");
    const img = new Image();
    img.alt = ""; img.loading = "lazy";
    img.src = iconUrl(name);
    img.onerror = () => img.replaceWith(el("span", "fallback-ico", name.split(":").pop().slice(0, 2)));
    return img;
  };
  // A likely icon for a link, from its address: youtube.com → the YouTube logo.
  const guessIcon = (url) => {
    try {
      const h = new URL(url).hostname.replace(/^www\./, "");
      const known = { "youtu.be": "youtube", "x.com": "x", "twitter.com": "x", "t.me": "telegram", "discord.gg": "discord", "open.spotify.com": "spotify",
        "music.apple.com": "applemusic", "cash.app": "cashapp", "on.soundcloud.com": "soundcloud" };
      const n = known[h] || h.split(".").slice(-2, -1)[0];
      return n ? `simple-icons:${n}` : "";
    } catch { return ""; }
  };

  // ── look: card, picture, name, buttons, fonts, entrance ───
  const STYLE_OPTS = {
    cursor: [["cross", "Crosshair"], ["dot", "Dot"], ["ring", "Ring"], ["target", "Target"], ["plus", "Plus"], ["diamond", "Diamond"], ["square", "Square"],
      ["star", "Sparkle"], ["heart", "Heart"], ["orb", "Orb"], ["dagger", "Dagger"], ["arrow", "Arrow"], ["system", "System"], ["none", "Hidden"]],
    border: [["spin", "Spin"], ["comet", "Comet"], ["dashes", "Dashes"], ["flow", "Flow"], ["pulse", "Pulse"], ["static", "Still"], ["none", "Off"]],
    card: [["glass", "Glass"], ["solid", "Solid"], ["outline", "Outline"], ["neon", "Neon"], ["soft", "Soft"], ["aqua", "Aqua gloss"], ["bubble", "Y2K bubble"], ["paper", "Paper (light)"], ["gothic", "Gothic"], ["bare", "No card"]],
    avatar: [["circle", "Normal"], ["hex", "Hexagon"]],
    ring: [["spin", "Spinning"], ["solid", "Solid"], ["none", "None"]],
    name: [["glow", "Glow"], ["gradient", "Gradient"], ["chrome", "Chrome"], ["gloss", "Gloss"], ["shadow", "Soft shadow"], ["outline", "Outline"], ["plain", "Plain"]],
    links: [["slide", "Slide fill"], ["outline", "Outline"], ["solid", "Solid"], ["ghost", "Minimal"], ["gel", "Gel"], ["bevel", "Bevel"], ["plain", "Clean"]],
    socials: [["square", "Boxed"], ["bare", "Icon only"]],
    enter: [["blur", "Flash"], ["rise", "Rise"], ["drop", "Drop"], ["zoom", "Zoom"], ["flip", "Flip"], ["glitch", "Glitch"], ["spin", "Spin"], ["fade", "Fade"], ["soft", "Soft"], ["pop", "Pop"]],
    // What the floating particles are.
    // Falling weather for the time of year, on top of the particles above.
    season: [["auto", "Follow the season"], ["snow", "Snow"], ["leaves", "Autumn leaves"], ["blossom", "Spring blossom"], ["fireflies", "Summer fireflies"], ["off", "Off"]],
    particles: [["embers", "Embers"], ["sparkles", "Sparkles"], ["bubbles", "Bubbles"], ["petals", "Petals"], ["ash", "Ash"], ["hearts", "Hearts"]],
    // how the name, the tagline and the bio move, and how the card moves with the beat
    nameFx: [["glitch", "Glitch"], ["shimmer", "Shimmer"], ["wave", "Wave"], ["pulse", "Beat pulse"], ["none", "Still"]],
    taglineFx: [["plain", "Plain"], ["shimmer", "Shimmer"], ["glow", "Glow"], ["flicker", "Flicker"], ["typed", "Typed"]],
    bioFx: [["typed", "Typed"], ["fade", "Fade"], ["decode", "Decode"], ["static", "Still"]],
    react: [["soft", "Soft"], ["off", "Off"], ["pulse", "Pulse"], ["glow", "Glow"], ["bounce", "Bounce"], ["border", "Border flash"], ["all", "Everything"]],
    // The Discord activity panel's own look ("same" follows the card).
    act: [["same", "Like the card"], ["glass", "Glass"], ["solid", "Solid"], ["outline", "Outline"], ["neon", "Neon"], ["soft", "Soft"], ["bare", "No card"]],
    // What plays on the "click to enter" screen before the button appears.
    intro: [["terminal", "Terminal"], ["decode", "Decode"], ["type", "Typewriter"], ["bar", "Loading bar"], ["hex", "Access granted"], ["glitch", "Glitch"], ["matrix", "Code rain"], ["scan", "Radar"], ["welcome", "Welcome"], ["blocks", "Loading window"], ["bubbles", "Bubbles"], ["candle", "Candlelight"], ["none", "None"]],
  };
  // Google Fonts, fetched only when chosen. The value is the font's address on fonts.googleapis.com.
  const FONTS = {
    "Space Grotesk": "Space+Grotesk:wght@700", "Inter": "Inter:wght@400;700;800", "Syne": "Syne:wght@700;800", "Unbounded": "Unbounded:wght@700",
    "Orbitron": "Orbitron:wght@700;900", "Bebas Neue": "Bebas+Neue", "Archivo Black": "Archivo+Black", "Playfair Display": "Playfair+Display:wght@700",
    "Righteous": "Righteous", "Monoton": "Monoton", "Rubik Mono One": "Rubik+Mono+One", "Press Start 2P": "Press+Start+2P", "VT323": "VT323", "Caveat": "Caveat:wght@700",
    "JetBrains Mono": "JetBrains+Mono:wght@400;600;800", "Space Mono": "Space+Mono:wght@400;700", "IBM Plex Mono": "IBM+Plex+Mono:wght@400;600;700",
    "Share Tech Mono": "Share+Tech+Mono", "DM Sans": "DM+Sans:wght@400;700;800",
    "Syncopate": "Syncopate:wght@700", "Michroma": "Michroma", "Audiowide": "Audiowide", "Bungee": "Bungee", "Fredoka": "Fredoka:wght@500;700",
    "Quicksand": "Quicksand:wght@500;700", "Nunito": "Nunito:wght@600;800", "Comfortaa": "Comfortaa:wght@500;700", "Poppins": "Poppins:wght@500;700",
    "Manrope": "Manrope:wght@500;800", "Cinzel": "Cinzel:wght@600;800", "Cinzel Decorative": "Cinzel+Decorative:wght@700", "UnifrakturCook": "UnifrakturCook:wght@700",
    "Pirata One": "Pirata+One", "IM Fell English": "IM+Fell+English", "Cormorant Garamond": "Cormorant+Garamond:wght@500;700",
  };
  const NAME_FONTS = ["Space Grotesk", "Inter", "Syne", "Unbounded", "Orbitron", "Bebas Neue", "Archivo Black", "Playfair Display", "Righteous", "Monoton", "Rubik Mono One", "Press Start 2P", "VT323", "Caveat",
    "Syncopate", "Michroma", "Audiowide", "Bungee", "Fredoka", "Quicksand", "Nunito", "Comfortaa", "Poppins", "Manrope", "Cinzel", "Cinzel Decorative", "UnifrakturCook", "Pirata One"];
  const BODY_FONTS = ["JetBrains Mono", "Space Mono", "IBM Plex Mono", "Share Tech Mono", "VT323", "Inter", "DM Sans", "Space Grotesk",
    "Quicksand", "Nunito", "Comfortaa", "Poppins", "Manrope", "Fredoka", "Cormorant Garamond", "IM Fell English", "Cinzel"];
  const fontsLoaded = new Set(["Space Grotesk", "JetBrains Mono"]); // these two come with the page
  function useFont(name) {
    if (!FONTS[name]) return false;
    if (!fontsLoaded.has(name)) {
      fontsLoaded.add(name);
      const l = document.createElement("link");
      l.rel = "stylesheet"; l.href = `https://fonts.googleapis.com/css2?family=${FONTS[name]}&display=swap`;
      document.head.append(l);
    }
    return true;
  }
  // A font the page's owner uploaded (one per page): picked as the name font or the text font with the value "__custom".
  const CUSTOM_FONT = "__custom";
  const customFontSrc = (st) => (st && st.customFont && /^\/api\/font\?v=[a-z0-9]+$/.test(String(st.customFont.src)) ? st.customFont.src : "");
  let customFace = null, customFaceSrc = "";
  function loadCustomFont(src) {
    if (customFaceSrc === src) return;
    customFaceSrc = src;
    if (customFace) { try { document.fonts.delete(customFace); } catch {} }
    const f = new FontFace("BioCustom", `url(${src})`, { display: "swap" });
    customFace = f;
    f.load().then(() => { if (customFace === f) document.fonts.add(f); }).catch(() => {});
  }
  // Saves from before the corner sliders encoded roundness in the style names (soft, rounded,
  // pill, round…). Turn those into slider values so nothing changes shape when they load.
  // The blank starting profile every non-admin page begins from (the admin's comes from config.js).
  const blankFor = (name) => ({ ...window.PROFILE, username: name, displayName: name, avatar: "", uid: "", tagline: "", bio: [], location: "",
    socials: [], links: [], discordId: "", music: { track: "phonk" } });
  const baseFor = (name) => merge(DEFAULTS, name === OWNER ? window.PROFILE : blankFor(name));
  function fromSaved(cfg, base = BASE) {
    // The terminal intro used to be an on/off switch; a page that had it off keeps "no intro".
    if (cfg && cfg.show && cfg.show.boot === false && !(cfg.style && cfg.style.intro)) cfg.style = { ...(cfg.style || {}), intro: "none" };
    const st = cfg && cfg.style;
    if (st && typeof st === "object" && st.rCard === undefined && st.rBtn === undefined && st.rAv === undefined) {
      st.rCard = st.card === "soft" ? 24 : 4;
      st.rBtn = st.links === "pill" || st.socials === "round" ? 28 : 2;
      st.rAv = st.avatar === "rounded" ? 26 : st.avatar === "square" ? 8 : 50;
    }
    return merge(base, cfg);
  }
  const radius = (v, d, max) => { v = Number(v); return Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : d; };
  function applyStyle() {
    const st = P.style || {};
    root.style.setProperty("--r-card", `${radius(st.rCard, 4, 48)}px`);
    root.style.setProperty("--r-btn", `${radius(st.rBtn, 2, 32)}px`);
    root.style.setProperty("--r-av", `${radius(st.rAv, 50, 50)}%`);
    for (const k of Object.keys(STYLE_OPTS)) document.body.dataset[k] = STYLE_OPTS[k].some((o) => o[0] === st[k]) ? st[k] : DEFAULTS.style[k];
    document.body.classList.toggle("no-corners", st.corners === false);
    // the Discord activity panel's own corners, accent colour and stripe
    if (st.rAct !== undefined && st.rAct !== null && st.rAct !== "" && Number.isFinite(Number(st.rAct))) root.style.setProperty("--r-act", `${radius(st.rAct, 2, 32)}px`);
    else root.style.removeProperty("--r-act");
    if (/^#[0-9a-f]{6}$/i.test(st.actColor)) root.style.setProperty("--act-c", st.actColor); else root.style.removeProperty("--act-c");
    document.body.classList.toggle("no-act-stripe", st.actStripe === false);
    root.style.setProperty("--glitch", /^#[0-9a-f]{6}$/i.test(st.glitch) ? st.glitch : DEFAULTS.style.glitch);
    const fam = (n, d) => (n === CUSTOM_FONT && customFontSrc(st) ? (loadCustomFont(customFontSrc(st)), "BioCustom") : useFont(n) ? n : d);
    root.style.setProperty("--display", `"${fam(st.nameFont, "Space Grotesk")}", sans-serif`);
    root.style.setProperty("--mono", `"${fam(st.bodyFont, "JetBrains Mono")}", ui-monospace, monospace`);
  }
  // Plays the card's entrance again, to preview it from settings.
  function replayEnter() {
    const c = document.querySelector(".card");
    c.style.animation = "none"; void c.offsetWidth; c.style.animation = "";
  }

  // ── intros: what plays on the "click to enter" screen before the button shows up ──
  const introKind = () => { const k = (P.style || {}).intro; return STYLE_OPTS.intro.some((o) => o[0] === k) ? k : "terminal"; };
  const introName = () => String(P.displayName || P.username || "anon").slice(0, 24);
  const INTROS = {
    async terminal(box) {
      const lines = (P.boot && P.boot.length ? P.boot : ["establishing connection", "bypassing firewall", "loading profile"]).slice(0, 8);
      for (const text of lines) {
        const row = el("div", "", `> ${text}`);
        box.append(row);
        for (let i = 0; i < 3; i++) { await sleep(110); row.textContent += "."; }
        row.append(" ", el("b", "", "OK"));
        await sleep(90);
      }
    },
    async decode(box) {
      const t = el("div", "intro-big"), s = introName().toUpperCase();
      box.append(t);
      for (let f = 0; f <= s.length * 3 + 6; f++) {
        const solved = Math.floor(f / 3);
        t.textContent = [...s].map((c, i) => (i < solved || c === " " ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join("");
        await sleep(45);
      }
      t.textContent = s; await sleep(350);
    },
    async type(box) {
      const t = el("div", "intro-big"), caret = el("span", "intro-caret", "_");
      box.append(t);
      for (const ch of `@${P.username || introName()}`) { t.textContent += ch; t.append(caret); await sleep(75); }
      await sleep(450);
    },
    async bar(box) {
      const label = el("div", "intro-small", "loading profile"), track = el("div", "intro-bar"), fill = el("i"), pct = el("div", "intro-small", "0%");
      track.append(fill); box.append(label, track, pct);
      for (let p = 0; p < 100; p += 3 + Math.floor(Math.random() * 9)) { fill.style.width = `${p}%`; pct.textContent = `${p}%`; await sleep(35 + Math.random() * 55); }
      fill.style.width = "100%"; pct.textContent = "100%"; label.textContent = "ready"; await sleep(350);
    },
    async hex(box) {
      for (let i = 0; i < 6; i++) {
        box.append(el("div", "intro-small", Array.from({ length: 6 }, () => Math.floor(Math.random() * 65536).toString(16).padStart(4, "0")).join(" ")));
        await sleep(75);
      }
      box.append(el("div", "intro-big", "ACCESS GRANTED")); await sleep(650);
    },
    async glitch(box) {
      const n = introName(), t = el("div", "intro-big intro-glitch", n);
      t.dataset.text = n; box.append(t);
      for (let i = 0; i < 16; i++) {
        t.classList.toggle("on", i % 2 === 0);
        t.style.transform = i % 2 === 0 ? `translateX(${((Math.random() - 0.5) * 14).toFixed(1)}px)` : "";
        await sleep(55 + Math.random() * 45);
      }
      t.classList.remove("on"); t.style.transform = ""; await sleep(300);
    },
    async matrix(box) {
      const W = 330, H = 130, c = document.createElement("canvas");
      c.width = W; c.height = H; c.className = "intro-canvas"; box.append(c);
      const x = c.getContext("2d"), col = getComputedStyle(root).getPropertyValue("--c1").trim() || "#39ff14";
      const drops = Array.from({ length: Math.floor(W / 10) }, () => -Math.random() * 14);
      const end = performance.now() + 1800;
      while (performance.now() < end) {
        x.fillStyle = "rgba(0,0,0,.2)"; x.fillRect(0, 0, W, H);
        x.fillStyle = col; x.font = "10px monospace";
        drops.forEach((y, i) => { x.fillText(String.fromCharCode(0x30a0 + ((Math.random() * 60) | 0)), i * 10, y * 10); drops[i] = y * 10 > H && Math.random() > 0.85 ? 0 : y + 1; });
        await sleep(55);
      }
      x.fillStyle = "#000"; x.fillRect(0, 0, W, H); x.fillStyle = col; x.font = "800 22px monospace"; x.textAlign = "center";
      x.fillText(introName().toUpperCase(), W / 2, H / 2 + 8); await sleep(550);
    },
    async welcome(box) {
      box.append(el("div", "intro-small", "welcome to")); await sleep(500);
      box.append(el("div", "intro-big", introName())); await sleep(1500);
    },
    async blocks(box) {
      const win = el("div", "intro-win"), bar = el("div", "intro-win-bar", `${introName()}.exe`), body = el("div", "intro-win-body"), track = el("div", "intro-blocks");
      for (let i = 0; i < 14; i++) track.append(el("i"));
      body.append(el("div", "", "loading…"), track); win.append(bar, body); box.append(win);
      for (const b of track.children) { b.classList.add("on"); await sleep(70 + Math.random() * 90); }
      bar.textContent = `${introName()}.exe ✦ ready`; await sleep(450);
    },
    async bubbles(box) {
      const f = el("div", "intro-bubbles");
      for (let i = 0; i < 18; i++) {
        const b = el("i"), z = 10 + Math.random() * 26;
        b.style.cssText = `left:${(Math.random() * 92).toFixed(1)}%;width:${z.toFixed(0)}px;height:${z.toFixed(0)}px;animation-delay:${(Math.random() * 1.1).toFixed(2)}s;animation-duration:${(1.5 + Math.random() * 1.3).toFixed(2)}s`;
        f.append(b);
      }
      box.append(f, el("div", "intro-big", introName())); await sleep(2400);
    },
    async candle(box) {
      const t = el("div", "intro-big intro-candle", `† ${introName()} †`); t.style.opacity = "0.2"; box.append(t);
      for (let i = 0; i < 14; i++) { t.style.opacity = String(0.25 + Math.random() * 0.75); await sleep(70 + Math.random() * 100); }
      t.style.opacity = "1"; await sleep(650);
    },
    async scan(box) {
      const r = el("div", "intro-radar"), label = el("div", "intro-small", "scanning…");
      r.append(el("i")); box.append(r, label);
      await sleep(1500); label.textContent = "1 profile found"; await sleep(550);
    },
  };
  // Plays the chosen intro over the page, to preview it from settings.
  async function previewIntro() {
    const kind = introKind();
    document.getElementById("intro-demo")?.remove();
    const o = el("div", "intro-demo"), b = el("span", `boot intro-${kind}`);
    o.id = "intro-demo"; o.append(b); document.body.append(o);
    o.addEventListener("click", () => o.remove());
    if (kind === "none") { b.textContent = "no intro: straight to “click to enter”"; await sleep(1400); }
    else await INTROS[kind](b);
    await sleep(500);
    o.classList.add("out"); setTimeout(() => o.remove(), 400);
  }

  // ── render: rebuilds everything that comes from the config ─
  const nameEl = $("name");
  let display = "", titleStr = "", bioKey = null, typeGen = 0, fmt;
  const setName = (s) => {
    nameEl.dataset.text = s;
    if (document.body.dataset.nameFx === "wave" && !reduced) { // each letter on its own, so they can bob one after another
      nameEl.textContent = "";
      [...s].forEach((ch, i) => { const sp = document.createElement("span"); sp.className = "ch"; sp.style.setProperty("--i", i); sp.textContent = ch === " " ? "\u00a0" : ch; nameEl.append(sp); });
    } else nameEl.textContent = s;
  };

  // ── text effects: how the name, tagline and bio move ──────
  const fxKind = (key, d) => { const k = (P.style || {})[key]; return STYLE_OPTS[key].some((o) => o[0] === k) ? k : d; };
  const bioFxKind = () => fxKind("bioFx", "typed");
  const tagFxKind = () => fxKind("taglineFx", "plain");
  // Bio other than typing: lines fade into one another, decode out of noise, or simply all show.
  function startBio(lines) {
    const kind = bioFxKind();
    if (kind === "typed") { startTyping(lines); return; }
    const gen = ++typeGen, typed = $("typed");
    typed.textContent = ""; typed.classList.remove("bio-in");
    if (!lines.length) return;
    if (kind === "static") { typed.textContent = lines.join("\n"); return; }
    if (reduced) { typed.textContent = lines[0]; return; }
    if (kind === "fade") {
      let i = 0;
      const show = () => {
        if (gen !== typeGen) return;
        typed.classList.remove("bio-in"); void typed.offsetWidth;
        typed.textContent = lines[i]; typed.classList.add("bio-in");
        if (lines.length > 1) { i = (i + 1) % lines.length; setTimeout(show, 3600); }
      };
      show();
      return;
    }
    (async () => { // decode
      let li = 0;
      while (gen === typeGen) {
        const target = lines[li];
        for (let f = 0; f <= target.length * 2 + 6 && gen === typeGen; f++) {
          const solved = Math.floor(f / 2);
          typed.textContent = [...target].map((ch, i) => (i < solved || ch === " " ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join("");
          await sleep(34);
        }
        if (gen !== typeGen) return;
        typed.textContent = target;
        if (lines.length === 1) return;
        await sleep(2600); li = (li + 1) % lines.length;
      }
    })();
  }
  // The handle and tagline line, typed out when that effect is chosen.
  let handleGen = 0, handleKey = "";
  function setHandle(text) {
    const h = $("handle"), kind = tagFxKind(), key = `${kind}|${text}`;
    if (key === handleKey) return;
    handleKey = key;
    const gen = ++handleGen;
    if (kind === "typed" && !reduced && text) {
      h.textContent = "";
      let i = 0;
      const step = () => { if (gen !== handleGen) return; i++; h.textContent = text.slice(0, i); if (i < text.length) setTimeout(step, 38); };
      setTimeout(step, 600);
    } else h.textContent = text;
  }

  function render() {
    const sh = P.show;
    display = P.displayName || P.username || "anon";
    setName(display);
    nameEl.setAttribute("aria-label", display);
    titleStr = `@${P.username || display} // `;
    if (reduced) document.title = `@${P.username || display}`;

    $("uid").hidden = !(sh.uid && P.uid);
    $("uid").textContent = `UID ${P.uid}`;
    $("views").hidden = !(sh.views && viewCount != null);
    $("clock").hidden = !sh.clock;
    $("loc").textContent = P.location || "";
    $("top").hidden = $("uid").hidden && $("views").hidden && $("clock").hidden;
    try { fmt = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", ...(P.timezone ? { timeZone: P.timezone } : {}) }); }
    catch { fmt = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit" }); }
    tick();

    $("avatar-wrap").hidden = !sh.avatar;
    const av = $("avatar");
    av.className = "avatar"; av.textContent = ""; av.style.backgroundImage = "";
    if (P.avatar) av.style.backgroundImage = `url("${String(P.avatar).replace(/["\\\n\r]/g, "")}")`;
    else { av.classList.add("gen"); av.textContent = display[0]; }
    const deco = $("avatar-deco");
    deco.hidden = !(sh.avatar && P.decoration);
    if (P.decoration) deco.src = P.decoration;
    drawMe();

    const handle = [P.username && `@${P.username}`, P.tagline].filter(Boolean).join("  //  ");
    setHandle(handle);
    $("handle").hidden = !sh.handle || !handle;

    const socials = $("socials");
    socials.replaceChildren();
    socials.hidden = !sh.socials;
    (P.socials || []).forEach((s) => {
      const a = el("a");
      a.href = safeUrl(s.url); a.target = "_blank"; a.rel = "noopener noreferrer";
      a.title = s.label || s.icon; a.setAttribute("aria-label", s.label || s.icon);
      a.append(icon(s.icon));
      socials.append(a);
    });

    const links = $("links");
    links.replaceChildren();
    links.hidden = !sh.links;
    (P.links || []).forEach((l) => {
      const a = el("a", "link");
      a.href = safeUrl(l.url); a.target = "_blank"; a.rel = "noopener noreferrer";
      const ico = el("span", "ico"); ico.append(icon(l.icon));
      const txt = el("span"); txt.append(el("b", "", l.title), el("span", "sub", l.subtitle || ""));
      a.append(ico, txt, el("span", "arrow", "↗"));
      links.append(a);
    });

    // embedded players: rebuilt only when the list changes, so a playing video is not restarted by an unrelated edit
    const embs = sh.embeds === false || EMBED ? [] : (P.embeds || []).slice(0, 3).map((e) => embedFor(e && e.url)).filter(Boolean);
    const ek = embs.map((e) => e.src).join("|"), box = $("embeds");
    if (box.dataset.key !== ek) {
      box.dataset.key = ek; box.replaceChildren();
      embs.forEach((e) => {
        const f = document.createElement("iframe");
        f.src = e.src; f.title = e.label; f.loading = "lazy"; f.dataset.kind = e.kind;
        f.allow = "encrypted-media; fullscreen; picture-in-picture; clipboard-write"; f.setAttribute("allowfullscreen", ""); f.referrerPolicy = "strict-origin-when-cross-origin";
        box.append(f);
      });
    }
    box.hidden = embs.length === 0;

    const lines = (P.bio || []).filter(Boolean);
    $("bio").hidden = !sh.bio || lines.length === 0;
    const bioNow = `${bioFxKind()}|${lines.join("\n")}`;
    if (bioKey !== bioNow) { bioKey = bioNow; startBio(lines); }

    $("player").hidden = !sh.player;
    renderLyrics();
    const m = P.music, t = TRACKS[m.track];
    $("track-title").textContent = t ? t.title : m.track === "off" ? "no music" : m.title || "custom track";
    const broken = sc && sc.error; // SoundCloud refused the track: say so where the artist would be
    $("track-artist").textContent = broken ? sc.error : t ? t.artist : m.track === "off" ? "" : m.artist || "";
    $("track-artist").classList.toggle("bad", !!broken);
    $("enter-text").textContent = P.enterText || "click to enter";
    const wantSteam = steamWanted(), wantLive = wantSteam || twitchWanted() || lastfmWanted();
    if (!sh.presence) { $("status").hidden = true; if (!wantLive) $("activity").hidden = true; }
    else if (presenceData) drawActivity();
    else if (P.discordId && presenceTimer === null) loadPresence();
    const sk = wantSteam ? String(P.steam.id) : "";
    if (sk !== steamKey) { steamKey = sk; loadSteam(); } else if (wantLive && !sh.presence) drawActivity();
    const tk = twitchWanted() ? String(P.twitch.login).toLowerCase() : "";
    if (tk !== twitchKey) { twitchKey = tk; loadTwitch(); }
    const fk = lastfmWanted() ? String(P.lastfm.user).toLowerCase() : "";
    if (fk !== lastfmKey) { lastfmKey = fk; loadLastfm(); }
  }

  function tick() { if (fmt) $("time").textContent = fmt.format(new Date()); }
  setInterval(tick, 15000);

  function startTyping(lines) {
    const gen = ++typeGen, typed = $("typed");
    typed.textContent = "";
    if (!lines.length) return;
    if (reduced) { typed.textContent = lines[0]; return; }
    let li = 0, ci = 0, dir = 1;
    const step = () => {
      if (gen !== typeGen) return;
      const line = lines[li];
      ci += dir;
      typed.textContent = line.slice(0, ci);
      let wait = dir > 0 ? 30 + Math.random() * 45 : 14;
      if (dir > 0 && ci >= line.length) {
        if (lines.length === 1) return; // one line: type it once and leave it
        dir = -1; wait = 2200;
      }
      else if (dir < 0 && ci <= 0) { dir = 1; li = (li + 1) % lines.length; wait = 300; }
      setTimeout(step, wait);
    };
    step();
  }

  // ── name scramble + tab title ─────────────────────────────
  const GLYPHS = "#$%&@!?/\\<>[]{}=+*^";
  let scrambling = false;
  function scramble() {
    if (reduced || scrambling || document.body.dataset.nameFx !== "glitch") return;
    scrambling = true;
    nameEl.classList.add("glitch");
    const target = display;
    let f = 0;
    const total = target.length * 3 + 8;
    const id = setInterval(() => {
      f++;
      const solved = Math.floor((f / total) * target.length);
      setName([...target].map((ch, i) => (i < solved || ch === " " ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join(""));
      if (f >= total) { clearInterval(id); setName(display); nameEl.classList.remove("glitch"); scrambling = false; }
    }, 38);
  }
  nameEl.addEventListener("pointerenter", scramble);
  if (!reduced) {
    setInterval(scramble, 7000);
    setInterval(() => { if (titleStr) { titleStr = titleStr.slice(1) + titleStr[0]; document.title = titleStr; } }, 380);
  }

  // ── view counter ──────────────────────────────────────────
  (async () => {
    try {
      if (JOIN || EMBED) return; // the invite page is nobody's page, and examples are not visits
      let last = 0; try { last = +localStorage.getItem(`viewed:${PAGE}`) || 0; } catch {}
      const seen = Date.now() - last < 6 * 3600 * 1000; // counted already in the last six hours
      const r = await fetch(`/api/views${Q}`, { method: seen ? "GET" : "POST" });
      const { views } = await r.json();
      if (typeof views !== "number") return;
      if (!seen) { try { localStorage.setItem(`viewed:${PAGE}`, String(Date.now())); } catch {} }
      viewCount = views;
      $("views").hidden = !P.show.views;
      $("top").hidden = false;
      const t0 = performance.now();
      const run = (now) => {
        const k = Math.min(1, (now - t0) / 1200);
        $("view-count").textContent = Math.round(views * (1 - Math.pow(1 - k, 3))).toLocaleString();
        if (k < 1) requestAnimationFrame(run);
      };
      requestAnimationFrame(run);
    } catch {}
  })();

  // ── discord presence via Lanyard ──────────────────────────
  // Lanyard (api.lanyard.rest) publishes a Discord account's status and activities for people who are
  // in its server. The status dot uses Discord's own indicator shapes; what the person is doing goes
  // in a panel to the right of the card, which only exists while there is something to show.
  const LANYARD = "https://api.lanyard.rest/v1/users/";
  let presenceData = null, presenceTimer = null, clockTimer = null;
  const STATUS_LABEL = { online: "Online", idle: "Idle", dnd: "Do not disturb", offline: "Offline", streaming: "Streaming" };
  // Discord's indicators: a plain dot, a crescent for idle, a bar for do-not-disturb, a ring for offline,
  // a play triangle for streaming, and a phone when the person is only on mobile.
  function statusIcon(kind, mobile) {
    const colour = { online: "#23a55a", idle: "#f0b232", dnd: "#f23f43", offline: "#80848e", streaming: "#593695" }[kind] || "#80848e";
    const cut = (id, shape) => `<mask id="st-${id}"><rect width="20" height="20" fill="#fff"/>${shape}</mask>`;
    if (mobile && kind !== "offline" && kind !== "streaming") {
      return `<svg viewBox="0 0 20 20">${cut("ph", '<rect x="6.500" y="4" width="7" height="9.500" rx="1" fill="#000"/><circle cx="10" cy="15.800" r="1" fill="#000"/>')}<rect x="4.500" y="0.500" width="11" height="19" rx="3" fill="${colour}" mask="url(#st-ph)"/></svg>`;
    }
    const body = {
      online: `<circle cx="10" cy="10" r="10" fill="${colour}"/>`,
      idle: `${cut("idle", '<circle cx="5.500" cy="5.500" r="5.500" fill="#000"/>')}<circle cx="10" cy="10" r="10" fill="${colour}" mask="url(#st-idle)"/>`,
      dnd: `${cut("dnd", '<rect x="4.500" y="7.500" width="11" height="5" rx="2.500" fill="#000"/>')}<circle cx="10" cy="10" r="10" fill="${colour}" mask="url(#st-dnd)"/>`,
      offline: `${cut("off", '<circle cx="10" cy="10" r="5" fill="#000"/>')}<circle cx="10" cy="10" r="10" fill="${colour}" mask="url(#st-off)"/>`,
      streaming: `<circle cx="10" cy="10" r="10" fill="${colour}"/><path d="M7.800 5.800v8.400l6.800-4.200z" fill="#fff"/>`,
    }[kind] || "";
    return `<svg viewBox="0 0 20 20">${body}</svg>`;
  }
  // The address of an activity's picture, from the way Discord names it.
  function assetUrl(act, key) {
    const a = act.assets && act.assets[key];
    if (typeof a !== "string") return "";
    if (a.startsWith("mp:external/")) return `https://media.discordapp.net/external/${a.slice(12)}`;
    if (a.startsWith("mp:")) return `https://media.discordapp.net/${a.slice(3)}`;
    if (a.startsWith("spotify:")) return `https://i.scdn.co/image/${a.slice(8)}`;
    if (/^\d+$/.test(a) && act.application_id) return `https://cdn.discordapp.com/app-assets/${act.application_id}/${a}.png`;
    return "";
  }
  const clockText = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`; };
  const VERB = { 0: "playing", 1: "streaming", 2: "listening to", 3: "watching", 5: "competing in" };

  // sample: made-up details, to style the panel when there is nothing real to show
  function drawActivity(sample) {
    const d = sample || (P.show.presence ? presenceData : null);
    const steam = !sample && steamWanted() && steamData && steamData.game ? steamData : null;
    const live = !sample && twitchWanted() && twitchData && twitchData.live ? twitchData : null;
    const fm = !sample && lastfmWanted() && lastfmData && lastfmData.track ? lastfmData.track : null;
    if (!d && !steam && !live && !fm) { const b = $("activity"); b.replaceChildren(); b.hidden = true; return; }
    const acts = d && Array.isArray(d.activities) ? d.activities : [];
    // status dot
    if (!sample && d) {
      const st = $("status");
      const streaming = acts.some((a) => a.type === 1);
      const kind = streaming ? "streaming" : d.discord_status || "offline";
      const mobile = !!d.active_on_mobile && !d.active_on_desktop && !d.active_on_web;
      st.hidden = false; st.className = `status ${kind}`; st.innerHTML = statusIcon(kind, mobile);
      st.title = `${STATUS_LABEL[kind] || "Offline"}${mobile ? " on mobile" : ""}`;
    }
    // the panel
    const box = $("activity"), cards = [];
    const line = (cls, text) => el("span", cls, text);
    const card = (head, art, small, lines, timing) => {
      const c = el("div", "act"), h = el("div", "act-head"), body = el("div", "act-body");
      h.innerHTML = head; // built from text we escape below
      if (art) { const w = el("div", "act-art"), i = new Image(); i.alt = ""; i.src = art; i.onerror = () => w.remove(); w.append(i);
        if (small) { const sm = new Image(); sm.alt = ""; sm.className = "act-small"; sm.src = small; sm.onerror = () => sm.remove(); w.append(sm); } body.append(w); }
      const t = el("div", "act-text"); lines.filter(Boolean).forEach((x, i) => t.append(line(i ? "dim" : "main", x)));
      body.append(t); c.append(h, body); if (timing) c.append(timing);
      return c;
    };
    const esc = (v) => String(v).replace(/[&<>"]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));
    const timer = (start, end) => {
      const t = el("div", "act-time");
      t.dataset.start = start || ""; t.dataset.end = end || "";
      if (end) { const bar = el("div", "act-bar"); bar.append(el("i")); const nums = el("div", "act-nums"); nums.append(el("span"), el("span")); t.append(bar, nums); }
      else t.append(el("span", "act-elapsed"));
      return t;
    };
    // being live on Twitch comes first
    if (live) {
      const lc = card(`<span class="live-dot"></span><b>live now</b> on Twitch`, live.thumb, "", [live.title || "Streaming", [live.game, `${(live.viewers || 0).toLocaleString()} watching`].filter(Boolean).join(" · ")], live.started ? timer(Date.parse(live.started)) : null);
      lc.classList.add("act-live"); cards.push(lc);
    }
    // music on Spotify: "playing <song> on Spotify"
    if (d && d.listening_to_spotify && d.spotify && d.spotify.song) {
      const sp = d.spotify, ts = sp.timestamps || {};
      cards.push(card(`playing <b>${esc(sp.song)}</b> on Spotify`, sp.album_art_url, "", [`by ${(sp.artist || "").replace(/;/g, ",")}`, sp.album ? `on ${sp.album}` : ""], timer(ts.start, ts.end)));
    }
    // a song scrobbled to Last.fm, unless Discord already shows the same one from Spotify
    if (fm && !(d && d.listening_to_spotify && d.spotify && String(d.spotify.song || "").toLowerCase() === fm.title.toLowerCase())) {
      const fc = card(`listening to <b>${esc(fm.title)}</b> on Last.fm`, fm.art, "", [fm.artist ? `by ${fm.artist}` : "", fm.album ? `on ${fm.album}` : ""], null);
      cards.push(fc);
    }
    // everything else they are doing
    acts.filter((a) => a.type !== 4 && !(a.id === "spotify:1" || (a.type === 2 && a.name === "Spotify"))).slice(0, 2).forEach((a) => {
      const ts = a.timestamps || {};
      cards.push(card(`${VERB[a.type] || "playing"} <b>${esc(a.name || "")}</b>`, assetUrl(a, "large_image"), assetUrl(a, "small_image"), [a.details, a.state], ts.start || ts.end ? timer(ts.start, ts.end) : null));
    });
    // a game on Steam, unless Discord already shows the same one
    if (steam && !acts.some((a) => String(a.name || "").toLowerCase() === String(steam.game.name).toLowerCase())) {
      cards.push(card(`playing <b>${esc(steam.game.name)}</b> on Steam`, steam.game.img, "", [steam.state && steam.state !== "offline" ? `Steam: ${steam.state}` : ""], null));
    }
    box.replaceChildren(...cards);
    box.hidden = cards.length === 0;
    tickActivity();
    if (cards.length && clockTimer === null) clockTimer = setInterval(tickActivity, 1000);
    if (!cards.length && clockTimer !== null) { clearInterval(clockTimer); clockTimer = null; }
  }
  // Keeps the elapsed clocks and the song's progress bar moving between refreshes.
  function tickActivity() {
    const now = Date.now();
    document.querySelectorAll("#activity .act-time").forEach((t) => {
      const start = Number(t.dataset.start) || 0, end = Number(t.dataset.end) || 0;
      if (end) {
        const total = end - start, at = Math.min(total, Math.max(0, now - start));
        t.querySelector("i").style.width = `${total ? (at / total) * 100 : 0}%`;
        const n = t.querySelectorAll(".act-nums span"); n[0].textContent = clockText(at); n[1].textContent = clockText(total);
      } else if (start) t.querySelector(".act-elapsed").textContent = `${clockText(now - start)} elapsed`;
    });
  }
  // Shows made-up activity for a few seconds, so the panel's style can be seen without being on Discord.
  let sampleTimer = 0;
  function previewActivity() {
    const now = Date.now();
    drawActivity({ activities: [{ type: 0, name: "Example Game", details: "In a match", state: "Rank 3 · 2 players", timestamps: { start: now - 754000 } }],
      listening_to_spotify: true, spotify: { song: "Example Song", artist: "Someone", album: "Example Album", album_art_url: "", timestamps: { start: now - 62000, end: now + 148000 } } });
    clearTimeout(sampleTimer);
    sampleTimer = setTimeout(() => {
      if (presenceData && P.show.presence) drawActivity();
      else { const b = $("activity"); b.replaceChildren(); b.hidden = true; }
    }, 20000);
  }
  async function pullPresence() {
    try {
      const r = await fetch(LANYARD + encodeURIComponent(P.discordId));
      const { data } = await r.json();
      if (!data) return;
      presenceData = data;
      drawActivity();
    } catch {}
  }
  async function loadPresence() {
    clearInterval(presenceTimer); presenceTimer = null;
    clearInterval(clockTimer); clockTimer = null;
    if (!P.discordId || !P.show.presence) { presenceData = null; $("status").hidden = true; if (steamData || twitchData || lastfmData) drawActivity(); else $("activity").hidden = true; return; }
    presenceData = null;
    await pullPresence();
    // Lanyard is asked again every 20 seconds, while the page is in view (examples on another page don't poll).
    if (!EMBED) presenceTimer = setInterval(() => { if (!document.hidden && P.discordId) pullPresence(); }, 20000);
    else presenceTimer = 0;
  }

  // ── Steam: what the page's owner is playing right now (asked of the worker, which asks Steam) ──
  let steamData = null, steamTimer = null, steamKey = "";
  const steamWanted = () => !!(P.steam && P.steam.on && /^\d{17}$/.test(String(P.steam.id || "")));
  async function pullSteam() {
    try {
      const r = await fetch(`/api/steam${Q}`);
      const d = await r.json().catch(() => null);
      steamData = d && d.on && !d.error ? d : null;
      drawActivity();
    } catch {}
  }
  function loadSteam() {
    clearInterval(steamTimer); steamTimer = null;
    if (!steamWanted() || EMBED) { steamData = null; if (!P.show.presence && !twitchWanted() && !lastfmWanted()) $("activity").hidden = true; else drawActivity(); return; }
    pullSteam();
    steamTimer = setInterval(() => { if (!document.hidden) pullSteam(); }, 30000);
  }
  // ── Twitch: is the page's owner live right now ──
  let twitchData = null, twitchTimer = null, twitchKey = "";
  const twitchWanted = () => !!(P.twitch && P.twitch.on && /^[a-z0-9_]{3,25}$/i.test(String(P.twitch.login || "")));
  async function pullTwitch() {
    try {
      const r = await fetch(`/api/twitch${Q}`);
      const d = await r.json().catch(() => null);
      twitchData = d && d.on && !d.error ? d : null;
      drawActivity();
    } catch {}
  }
  function loadTwitch() {
    clearInterval(twitchTimer); twitchTimer = null;
    if (!twitchWanted() || EMBED) { twitchData = null; if (!P.show.presence && !steamWanted() && !lastfmWanted()) $("activity").hidden = true; else drawActivity(); return; }
    pullTwitch();
    twitchTimer = setInterval(() => { if (!document.hidden) pullTwitch(); }, 60000);
  }
  // ── Last.fm: the song the page's owner is scrobbling right now ──
  let lastfmData = null, lastfmTimer = null, lastfmKey = "";
  const lastfmWanted = () => !!(P.lastfm && P.lastfm.on && /^[A-Za-z][A-Za-z0-9_-]{1,14}$/.test(String(P.lastfm.user || "")));
  async function pullLastfm() {
    try {
      const r = await fetch(`/api/lastfm${Q}`);
      const d = await r.json().catch(() => null);
      lastfmData = d && d.on && !d.error ? d : null;
      drawActivity();
    } catch {}
  }
  function loadLastfm() {
    clearInterval(lastfmTimer); lastfmTimer = null;
    if (!lastfmWanted() || EMBED) { lastfmData = null; if (!P.show.presence && !steamWanted() && !twitchWanted()) $("activity").hidden = true; else drawActivity(); return; }
    pullLastfm();
    lastfmTimer = setInterval(() => { if (!document.hidden) pullLastfm(); }, 30000);
  }

  // ── WebGL backgrounds ─────────────────────────────────────
  const mouse = { x: 0.5, y: 0.5, sx: 0.5, sy: 0.5 };
  const SCENES = {
    veins: { label: "Veins", opts: [["glow","Vein glow",0,3,1],["thick","Vein thickness",0.3,3,1],["haze","Background haze",0,3,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.7+(m-.5)*.4;float tt=t*.07;
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
vec2 w=vec2(fbm(p+3.*q+vec2(1.7,9.2)+tt*1.3),fbm(p+3.*q+vec2(8.3,2.8)-tt));
float f=fbm(p+3.5*w);
vec3 col=vec3(.006)+(c1*smoothstep(.4,1.05,f)*.28+vec3(.05)*smoothstep(.3,.9,length(w))*.6)*K.z;
float v=1.-abs(2.*fbm(p*1.25+2.6*w+vec2(0.,tt*2.))-1.);
col+=(mix(c1,c2,pow(v,30./K.y))*pow(v,14./K.y)*(.55+2.2*a)+c3*pow(v,60./K.y)*(.25+1.4*a))*K.x;
return col+c1*a*.1;}` },
    nebula: { label: "Nebula", opts: [["dense","Cloud density",0.2,2.5,1],["stars","Stars",0,4,1],["swirl","Swirl",0,2,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.5+(m-.5)*.35;float tt=t*.05;
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
vec2 w=vec2(fbm(p+3.*K.z*q+vec2(1.7,9.2)+tt*1.4),fbm(p+3.*K.z*q+vec2(8.3,2.8)-tt*1.1));
float f=fbm(p+3.5*w);
vec3 col=vec3(.012,.012,.03);
col=mix(col,c1,min(1.,smoothstep(.25,.95,f)*.7*K.x));
col=mix(col,c2,min(1.,smoothstep(.45,1.1,length(w))*.45*K.x));
col=mix(col,c3,smoothstep(.3,.8,q.x*f*1.8)*.18);
col*=.35+.5*f+.7*a;
float s=hash(floor(gl_FragCoord.xy/2.));
return col+step(.9982,s)*(.45+.55*sin(t*1.7+s*90.))*.7*K.y;}` },
    smoke: { label: "Smoke", opts: [["thick","Thickness",0.5,1.8,1],["strands","Glowing strands",0,3,1],["rise","Rise speed",0,4,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.3+(m-.5)*.3;float tt=t*.06;
vec2 q=vec2(fbm(p*1.2+vec2(0.,-tt*2.*K.z)),fbm(p*1.2+vec2(4.1,2.7)+tt));
vec2 w=vec2(fbm(p+2.5*q+vec2(1.7,9.2)-vec2(0.,tt*3.*K.z)),fbm(p+2.5*q+vec2(8.3,2.8)+tt));
float d=fbm(p*1.5+3.*w-vec2(0.,tt*4.*K.z));
float wisp=smoothstep(.32,.95,d*K.x);
float thin=pow(1.-abs(2.*fbm(p*2.+2.*w+vec2(tt,-tt*5.*K.z))-1.),7.);
vec3 col=vec3(.006)+vec3(.2,.2,.22)*wisp*wisp*(.4+d);
col+=c1*wisp*(.16+.9*length(q-.5));
col+=mix(c1,c2,d)*thin*(.15+wisp)*(.55+1.4*a)*K.y+c3*pow(wisp,5.)*.3;
return col;}` },
    magma: { label: "Magma", opts: [["width","Crack width",0.3,3,1],["plates","Plate size",0.5,2.5,1],["heat","Heat",0,2.5,1]], src: `vec3 voro(vec2 p,float tt){vec2 g=floor(p),f=fract(p);float d1=8.,d2=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));
vec2 h=vec2(hash(g+o),hash(g+o+17.3));vec2 c=.5+.4*sin(tt+6.2832*h);
float d=length(o+c-f);if(d<d1){d2=d1;d1=d;id=h.x;}else if(d<d2)d2=d;}
return vec3(d1,d2,id);}
vec3 scene(vec2 uv){
vec2 p=uv*2.4/K.y+(m-.5)*.3;float tt=t*.04;
vec2 w=vec2(fbm(p+vec2(tt,0.)),fbm(p+vec2(5.2,1.3)-tt));
vec2 pp=p+1.5*w;vec3 v=voro(pp,tt*5.);
float crack=v.y-v.x;float heat=fbm(pp*.8-tt*3.)*K.z;
float glow=smoothstep((.2+.14*heat)*K.x,0.,crack);
float core=smoothstep(.05*K.x,0.,crack);
vec3 crust=vec3(.022,.018,.018)*(.5+1.2*fbm(pp*5.))*smoothstep(0.,.3,crack);
vec3 col=crust+c1*glow*glow*(.3+1.1*heat+a)+c2*core*(.5+1.2*heat)+c3*core*core*heat*.9;
return col+c1*.07*smoothstep(.35,.95,heat);}` },
    storm: { label: "Storm", opts: [["rate","Strike rate",0.2,3,1],["clouds","Cloud glow",0,2.5,1],["bolts","Bolt brightness",0,3,1]], src: `float bolt(vec2 p,float sd){
float x=p.x+(fbm(vec2(p.y*1.4+sd*7.,sd))-.5)*1.2+(fbm(vec2(p.y*7.+sd*3.,sd*2.))-.5)*.16;
return .0035/(abs(x)+.0035);}
vec3 scene(vec2 uv){
vec2 p=uv+(m-.5)*.15;float tt=t*.05;
vec2 q=vec2(fbm(p*1.4+tt),fbm(p*1.4+vec2(5.2,1.3)-tt));
float cl=fbm(p*1.6+2.5*q+vec2(tt*2.,0.));
float edge=pow(1.-abs(2.*fbm(p*2.2+2.*q-tt)-1.),5.);
vec3 col=vec3(.006)+(mix(vec3(.07,.07,.1),c1*.55,cl)*smoothstep(.25,.95,cl)+mix(c1,c2,cl)*edge*(.14+.5*a))*K.y;
for(int i=0;i<3;i++){float fi=float(i);
float ph=t*(.3+fi*.11)*K.x+fi*3.7;float k=floor(ph),fr=fract(ph);
float sd=hash(vec2(k,fi*9.1));
float on=step(.4,sd)*exp(-fr*4.5);
float b=bolt(vec2(p.x-(sd-.5)*1.7,p.y),sd*10.+fi);
col+=(mix(c1,c3,.65)*b+c1*b*b*.4)*K.z*(on+.07+a*.5*step(.5,sd));
col+=mix(c1,c2,.3)*on*.22*cl;}
return col;}` },
    silk: { label: "Silk", opts: [["ribbons","Ribbon count",0.3,3,1],["sheen","Sheen",0,3,1],["wave","Waviness",0,2.5,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.4+(m-.5)*.3;float tt=t*.08;
vec2 w=vec2(fbm(p*.9+tt),fbm(p*.9+vec2(3.1,7.7)-tt));
float f=p.y*1.2+2.4*K.z*w.x+.6*sin(p.x*1.3+tt*2.+w.y*3.);
float bands=sin(f*13.*K.x+w.y*6.);
float sheen=pow(.5+.5*bands,10.);
float fold=.5+.5*sin(f*3.-tt*3.);
vec3 col=vec3(.006)+c1*(.03+.2*fold*fold)*(.5+.5*bands);
col+=(mix(c1,c2,fold)*sheen*(.3+.9*a)+c3*pow(sheen,5.)*.4)*K.y;
return col*(.45+.8*fbm(p*2.+w*2.));}` },
    ink: { label: "Ink", opts: [["lines","Line count",0.3,3,1],["weight","Line weight",0.3,3,1],["fill","Colour fill",0,4,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.6+(m-.5)*.3;float tt=t*.05;
for(int i=1;i<4;i++){float fi=float(i);
p+=.35/fi*vec2(sin(p.y*1.7*fi+tt*3.+fi),cos(p.x*1.5*fi-tt*2.+fi*2.));}
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
float d=fbm(p*1.2+2.2*q);
float iso=abs(fract(d*7.*K.x-tt)-.5);
float line=pow(smoothstep(.1*K.y,0.,iso),2.);
float hot=smoothstep(.4,.8,d);
vec3 col=vec3(.006)+c1*hot*hot*.26*K.z+c2*(1.-hot)*d*.05;
col+=mix(c1,c2,q.x)*line*(.32+1.1*hot+a)+c3*line*pow(hot,2.)*.8;
return col;}` },
    web: { label: "Neurons", opts: [["cells","Cell size",0.5,2.5,1],["lines","Line glow",0,3,1],["nodes","Node glow",0,3,1]], src: `vec3 voro(vec2 p,float tt){vec2 g=floor(p),f=fract(p);float d1=8.,d2=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));
vec2 h=vec2(hash(g+o),hash(g+o+17.3));vec2 c=.5+.4*sin(tt+6.2832*h);
float d=length(o+c-f);if(d<d1){d2=d1;d1=d;id=h.x;}else if(d<d2)d2=d;}
return vec3(d1,d2,id);}
vec3 scene(vec2 uv){
vec2 p=uv*3.2/K.x+(m-.5)*.4;float tt=t*.05;
p+=.6*vec2(fbm(p*.6+tt),fbm(p*.6+vec2(5.2,1.3)-tt));
vec3 v=voro(p,tt*8.);float e=v.y-v.x;
float line=smoothstep(.09,0.,e),fine=smoothstep(.018,0.,e);
float pulse=pow(.5+.5*sin(t*(.5+v.z)+v.z*40.),8.);
float flow=pow(.5+.5*sin(v.x*18.-t*2.+v.z*20.),6.);
vec3 col=vec3(.006)+(c1*line*(.1+.35*a)+mix(c1,c3,.55)*fine*(.35+.5*flow+a))*K.y;
col+=mix(c1,c2,v.z)*smoothstep(.3,0.,v.x)*(.04+.5*pulse)*K.z;
return col+c3*smoothstep(.06,0.,v.x)*(.25+pulse)*K.z;}` },
    caustics: { label: "Deep water", opts: [["size","Ripple size",0.5,2.5,1],["sharp","Sharpness",0.4,2,1],["tint","Water tint",0,5,1]], src: `vec3 scene(vec2 uv){
vec2 p=mod(uv*3.6/K.x+(m-.5)*.6,6.2832)-250.;vec2 i=p;float c=1.,tt=t*.3;
for(int n=0;n<5;n++){float tn=tt*(1.-3.5/float(n+1));
i=p+vec2(cos(tn-i.x)+sin(tn+i.y),sin(tn-i.y)+cos(tn+i.x));
c+=1./length(vec2(p.x/(sin(i.x+tn)/.005),p.y/(cos(i.y+tn)/.005)));}
c=1.17-pow(c/5.,1.4);float k=pow(abs(c),8.*K.y);
float depth=.6+.4*fbm(uv*1.5+t*.03);
vec3 col=vec3(.006)+c1*(.05*K.z+k*(.45+a))*depth+c2*k*k*.25+c3*pow(k,3.)*.45;
return col;}` },
    galaxy: { label: "Galaxy", opts: [["twist","Arm twist",0,3,1],["core","Core glow",0,3,1],["stars","Stars",0,4,1],["size","Size",0.5,2.5,1]], src: `vec3 scene(vec2 uv){
vec2 u=(uv-(m-.5)*.2)/K.w;float rad=length(u),ang=atan(u.y,u.x),tt=t*.03;
float sw=ang+rad*5.*K.x-tt*4.;
vec2 sp=vec2(cos(sw),sin(sw))*rad*2.2;
float dust=fbm(sp*2.+fbm(sp*3.+tt)*1.5);
float arms=pow(.5+.5*cos(sw*2.),2.);
float fall=exp(-rad*2.4);
vec3 col=vec3(.005,.005,.012)+mix(c1,c2,dust)*arms*dust*fall*1.7*(.7+a);
col+=(c3*exp(-rad*rad*160.)*(.5+.6*a)+mix(c1,c3,.3)*exp(-rad*9.)*.4)*K.y;
col*=1.-.7*smoothstep(.5,.8,fbm(sp*4.-tt))*arms;
float st=hash(floor(gl_FragCoord.xy/2.));
return col+step(.997,st)*(.4+.6*sin(t*2.+st*80.))*.7*K.z;}` },
    eclipse: { label: "Eclipse", opts: [["disc","Disc size",0.3,2.2,1],["corona","Corona length",0.3,3,1],["ring","Ring brightness",0,3,1]], src: `vec3 scene(vec2 uv){
vec2 u=uv-(m-.5)*.15;float rad=length(u),tt=t*.05;
float R=.2*K.x+.012*a;vec2 pc=u/max(rad,1e-4);
float rays=fbm(pc*3.+vec2(tt,-tt)+fbm(pc*6.-tt)*.8);
float fine=fbm(pc*14.+rad*2.-tt*2.);
float o=max(rad-R,0.);
float corona=exp(-o*(5.5-3.5*rays)/K.y)*(.3+.95*rays)*(.55+.45*fine);
float ring=.005/(abs(rad-R)+.004);
vec3 col=c1*corona*(.5+.8*a)+c2*corona*corona*.45+c3*ring*(.4+.6*rays)*K.z;
col*=smoothstep(R-.004,R+.004,rad);
float st=hash(floor(gl_FragCoord.xy/2.));
return col+vec3(.004)+c1*.03*exp(-rad*2.)+step(.9985,st)*.5*smoothstep(R+.2,R+.6,rad);}` },
    rain: { label: "Rain", opts: [["amount","Rain amount",0.2,2.5,1],["wind","Wind slant",-1.5,1.5,0],["mist","Mist",0,3,1],["len","Streak length",0.4,2.5,1]], src: `vec3 scene(vec2 uv){
vec2 q=uv+(m-.5)*.12;
float mist=fbm(q*1.4+vec2(t*.03,-t*.01))*.6+fbm(q*2.8-vec2(t*.05,0.))*.4;
vec3 col=vec3(.005,.006,.011)+c1*.08*smoothstep(.1,.9,mist)*K.z*(.45+smoothstep(.4,-.6,q.y));
col+=mix(c1,c2,.4)*.07*K.z*smoothstep(0.,-.6,q.y)*fbm(q*vec2(1.,3.)+t*.04);
float sl=K.y*.35+.04;
for(int i=0;i<4;i++){float fi=float(i);
vec2 p=vec2(q.x+q.y*sl,q.y);
float cols=16.+fi*20.;
float x=p.x*cols,id=floor(x),fx=fract(x);
float h=hash(vec2(id,fi*3.7));
float yy=p.y*(.55+fi*.2)+t*(1.1+h*.9)*(.7+fi*.45)*.45+h*9.;
float cell=floor(yy),y=fract(yy);
float h2=hash(vec2(id*1.3+cell*7.1,fi+h*5.));
float show=step(1.-.3*K.x*(1.+.12*fi),h2);
float xc=.5+(h2-.5)*.4;
float line=smoothstep(.05,0.,abs(fx-xc));
float trail=exp(-y*6.5/K.w)*smoothstep(0.,.02,y);
float ra=line*trail*show;
col+=mix(c1,c3,.55)*ra*(.3+.22*fi)*(1.+a*.8);}
return col;}` },
    clouds: { label: "Clouds", opts: [["cover","Cloud cover",0.3,1.8,1],["wind","Wind speed",0,4,1],["sun","Sun glow",0,3,1],["size","Cloud size",0.5,2.5,1]], src: `vec3 scene(vec2 uv){
vec2 par=(m-.5)*.18;
vec3 col=mix(vec3(.004,.005,.015),mix(c1,c2,.5)*.3,smoothstep(.5,-.45,uv.y));
vec2 sp=vec2(.35,-.3)+par*.5;
float sd=length(uv-sp);
col+=c2*exp(-sd*3.2)*.5*K.z*(1.+a*.4)+c3*exp(-sd*sd*60.)*.55*K.z;
vec2 ld=normalize(sp-uv+1e-3);
for(int i=0;i<3;i++){float fi=float(i);
vec2 p=(uv+par*(1.+fi))*((1.05+fi*.85)/K.w)+vec2(t*.018*K.y*(1.+fi*.7),fi*5.3);
float wr=fbm(p*.7+7.);
float d=fbm(p+.6*wr),d2=fbm(p+ld*.09+.6*wr);
float thr=.56-.2*(K.x-1.)+fi*.012;
float dens=smoothstep(thr,thr+.2,d);
float lit=clamp(.5+(d-d2)*11.,0.,1.);
vec3 cc=mix(c1*.05+vec3(.004),mix(c2,c3,.55)*.95,lit*lit*(3.-2.*lit));
cc+=c3*exp(-sd*2.)*.25*K.z*lit;
float rim=smoothstep(0.,.35,dens)*(1.-smoothstep(.35,.8,dens));
col=mix(col,cc+c3*rim*lit*.4*K.z,dens*(.9-fi*.12));}
return col;}` },
    mesh: { label: "Soft gradient", opts: [["flow","Movement",0,3,1],["soft","Softness",0.4,2,1],["light","Top light",0,2,1]], src: `vec3 scene(vec2 uv){
float tt=t*.13*K.x;vec2 p=uv*.9+(m-.5)*.25;
vec2 a1=vec2(sin(tt*1.1)*.5,cos(tt*.9)*.28)+vec2(-.2,.12),a2=vec2(cos(tt*.8+2.)*.5,sin(tt*1.2+1.)*.3)+vec2(.32,-.1),a3=vec2(sin(tt*.7+4.)*.45,cos(tt*1.)*.3)+vec2(-.05,-.22);
float k=2./K.y;vec2 d1=p-a1,d2=p-a2,d3=p-a3;
float w1=exp(-dot(d1,d1)*k),w2=exp(-dot(d2,d2)*k),w3=exp(-dot(d3,d3)*k);
vec3 col=(c1*w1+c2*w2+c3*w3*.8)/(w1+w2+w3*.8+.0001);
col+=(fbm(p*2.5+tt)-.5)*.05;
col+=vec3(1.)*.12*K.z*smoothstep(-.1,.6,uv.y);
return col;}` },
    gradient: { label: "Gradient", opts: [["angle","Angle",0,6.28,1.2],["mix","Colour mix",0.3,1.8,1],["light","Light spot",0,2,1]], src: `vec3 scene(vec2 uv){
vec2 d=vec2(cos(K.x),sin(K.x));float g=clamp(dot(uv,d)*K.y*.9+.5,0.,1.);
vec3 col=mix(c1,c2,smoothstep(0.,1.,g));
float s=length(uv-(m-.5)*vec2(r.x/r.y,1.)*.8);col=mix(col,c3,exp(-s*s*3.)*.32*K.z);
return col+(fbm(uv*3.)-.5)*.015;}` },
    bubbles: { label: "Bubbles", opts: [["rise","Rise speed",0,3,1],["size","Bubble size",0.5,2,1],["rays","Light rays",0,2,1]], src: `vec3 scene(vec2 uv){
vec3 col=mix(c2*.5,c1*.95,smoothstep(-.6,.6,uv.y));
float ray=sin((uv.x+uv.y*.55)*7.+t*.2)*.5+.5;ray*=exp(-pow((uv.x*.9+uv.y*.3),2.)*2.2);
col+=c3*(.05+.08*ray)*K.z;
for(int L=0;L<3;L++){float fl=float(L);float sc=(2.2+fl*1.8)/K.y;
float x=uv.x*sc,id=floor(x);float h=hash(vec2(id,fl*7.1)),h2=hash(vec2(id+3.3,fl+1.7));
float rad=(.12+.14*h2)/sc;float cx=(id+.3+.4*h)/sc+sin(t*.6+h*6.)*.012;
float sp=(.05+.07*h2)*K.x*(1.-fl*.15);float cy=mod(t*sp+h*5.,1.5)-.75;
vec2 q=uv-vec2(cx,cy);float d=length(q);
float fill=smoothstep(rad,rad-.006,d);float rim=smoothstep(rad-.025/sc,rad,d)*fill;
float hl=smoothstep(rad*.3,0.,length(q-vec2(-rad*.35,rad*.42)));
float lit=1.-fl*.22;
col+=(c3*rim*.75+c3*hl*.9+c1*fill*.12+c2*smoothstep(rad*.6,rad,d)*fill*.1)*lit*step(.3,h2+.25);}
return col;}` },
    sparkle: { label: "Sparkle", opts: [["stars","Star amount",0.3,2,1],["twinkle","Twinkle speed",0,3,1],["haze","Haze",0,2,1]], src: `vec3 scene(vec2 uv){
vec3 col=mix(c2*.32,c1*.5,smoothstep(-.6,.6,uv.y+.12*sin(uv.x*2.+t*.15)));
col*=.7+.3*K.z+.15*fbm(uv*2.+t*.04);
for(int L=0;L<3;L++){float fl=float(L);float sc=4.2+fl*3.4;
vec2 p=uv*sc+vec2(fl*7.3,-t*.02*(fl+1.)),id=floor(p),f=fract(p)-.5;
float h=hash(id+fl*13.1),h2=hash(id+fl*5.7+9.1);
if(h>1.-.34*K.x){vec2 o=(vec2(hash(id+1.3),hash(id+2.9))-.5)*.5;vec2 q=abs(f-o);
float line=exp(-q.x*q.x*1100.)*exp(-q.y*(11.-fl*2.))+exp(-q.y*q.y*1100.)*exp(-q.x*(11.-fl*2.));
float core=exp(-dot(q,q)*520.);float tw=.45+.55*sin(t*K.y*(1.+h2*2.5)+h2*40.);
col+=mix(c3,c1,h2)*(line*.9+core)*tw*(1.1-fl*.25);}}
return col;}` },
    grid: { label: "Retro grid", opts: [["scroll","Scroll speed",0,3,1],["glow","Grid glow",0,3,1],["sun","Sun size",0.4,2,1]], src: `vec3 scene(vec2 uv){
float hz=-.06;vec3 col=mix(c1*.85,c2*.22,smoothstep(hz,.6,uv.y));
vec2 sp=vec2(0.,hz+.2);float sr=.2*K.z;float sd=length(uv-sp);
float sun=smoothstep(sr,sr-.005,sd);
float cut=step(sp.y,uv.y)+step(.5,fract((uv.y-hz)*(24.-14.*smoothstep(hz,hz+.4,uv.y))+t*.05))*step(uv.y,sp.y);
vec3 sc=mix(c1,c3,smoothstep(sp.y-sr,sp.y+sr,uv.y));
col=mix(col,sc,sun*min(1.,cut));
col+=c1*exp(-sd*sd*14./(K.z*K.z))*.18;
if(uv.y<hz){float z=1./(hz-uv.y);float X=uv.x*z,Z=z+t*K.x*.6;
float gx=abs(fract(X*1.6)-.5),gz=abs(fract(Z*.5)-.5);
float w=.05+.4/(1.+z*3.);float line=max(smoothstep(w,0.,gx),smoothstep(w,0.,gz));
float fade=exp(-z*.07)*(1.-exp(-z*2.));
vec3 g=mix(c2*.12,c1,line*fade*K.y);col=g+c1*line*fade*K.y*.4;col+=c1*exp(-(hz-uv.y)*14.)*.2*K.y;}
return col;}` },
    void: { label: "Void (off)", opts: [["glow","Glow",0,4,1],["size","Glow size",0.3,3,1],["fog","Fog",0,5,1]], src: `vec3 scene(vec2 uv){
float d=length(uv-(m-.5)*vec2(r.x/r.y,1.));
return vec3(.004)+c1*(.05+.12*a)*K.x*exp(-d*d*5./(K.y*K.y))+c2*.03*K.z*fbm(uv*2.+t*.05);}` },
  };
  const bg = (() => {
    const cv = $("bg");
    const gl = cv.getContext("webgl", { antialias: false, powerPreference: "high-performance" });
    if (!gl) { cv.style.background = "#050505"; return { set() {}, colors() {}, snap() {}, thumb() { return ""; } }; }
    const head = `precision highp float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform float a;uniform vec3 c1,c2,c3;uniform float zm,br,vg,im;uniform vec4 K;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,s=.5;for(int i=0;i<5;i++){v+=s*noise(p);p=p*2.02+vec2(1.7,9.2);s*=.5;}return v;}
`;
    const tail = `
void main(){vec2 uv=(gl_FragCoord.xy-.5*r)/r.y;vec3 col=max(scene(uv/zm),0.)*br;
col=col*1.15/(1.+.25*col);col*=max(0.,1.-vg*dot(uv,uv));
col+=(hash(gl_FragCoord.xy+fract(t))-.5)/255.;
// With an image behind, dark areas turn see-through and the light stays on top.
float al=im>0.?clamp(max(col.r,max(col.g,col.b))*im,0.,1.):1.;gl_FragColor=vec4(min(col,vec3(al)),al);}`; // soft highlights + dither against banding
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vsh = sh(gl.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const cache = {};
    let cur = null, curName = "";
    const rgb = (h) => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
    let scale = 0.7; // below native res keeps phones cool; lowered further if frames run slow
    function sync() {
      if (!cur) return;
      gl.uniform2f(cur.u.r, cv.width, cv.height);
      ["c1", "c2", "c3"].forEach((n, i) => gl.uniform3fv(cur.u[n], rgb(accent[i])));
    }
    function resize() {
      cv.width = Math.max(1, innerWidth * scale | 0);
      cv.height = Math.max(1, innerHeight * scale | 0);
      gl.viewport(0, 0, cv.width, cv.height);
      sync();
    }
    let fadeTimer = 0;
    function set(name) {
      if (!SCENES[name]) name = "veins";
      if (name === curName) return;
      // Switching from one background to another dips through black instead of cutting.
      if (cur && !reduced && !document.hidden) {
        clearTimeout(fadeTimer);
        cv.style.transition = "opacity .16s ease"; cv.style.opacity = "0";
        fadeTimer = setTimeout(() => { swap(name); cv.style.opacity = ""; setTimeout(() => (cv.style.transition = ""), 260); }, 170);
        curName = name; // so repeated calls during the fade don't queue more
        return;
      }
      swap(name);
    }
    function swap(name) {
      if (!cache[name]) {
        const pr = gl.createProgram();
        gl.attachShader(pr, vsh);
        gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, head + SCENES[name].src + tail));
        gl.bindAttribLocation(pr, 0, "p");
        gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn(name, gl.getProgramInfoLog(pr)); curName = ""; return; }
        const u = {};
        ["r", "t", "m", "a", "c1", "c2", "c3", "zm", "br", "vg", "im", "K"].forEach((n) => (u[n] = gl.getUniformLocation(pr, n)));
        cache[name] = { pr, u };
      }
      cur = cache[name]; curName = name;
      gl.useProgram(cur.pr);
      sync();
      if (reduced) frame(performance.now());
    }
    let clock = 0, last = 0, slow = 0;
    function frame(now, once) {
      // Our own clock, so the speed slider slows or stops time without a jump.
      const dms = Math.min(100, now - last);
      clock += dms / 1000 * tv("speed");
      last = now;
      // A machine that can't keep up gets a lower resolution rather than a stuttering page.
      if (once !== true && !reduced && dms > 0) {
        slow = dms > 26 ? slow + 1 : Math.max(0, slow - 2);
        if (slow > 70 && scale > 0.45) { scale = Math.max(0.45, scale - 0.1); slow = 0; resize(); }
      }
      if (cur) {
        const pull = tv("mouse"), follow = 1 - Math.exp(-dms / 320);
        mouse.sx += (mouse.x - mouse.sx) * follow;
        mouse.sy += (mouse.y - mouse.sy) * follow;
        gl.uniform1f(cur.u.t, clock);
        gl.uniform2f(cur.u.m, 0.5 + (mouse.sx - 0.5) * pull, 0.5 + (0.5 - mouse.sy) * pull);
        gl.uniform1f(cur.u.a, level * tv("react"));
        gl.uniform1f(cur.u.zm, Math.max(0.2, tv("zoom")));
        gl.uniform1f(cur.u.br, tv("bright"));
        gl.uniform1f(cur.u.vg, tv("vignette"));
        gl.uniform4f(cur.u.K, sv(0), sv(1), sv(2), sv(3));
        gl.uniform1f(cur.u.im, imageOn() ? Math.max(0.2, Math.min(8, Number(P.bgImage.cover) || 2)) : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (!reduced && once !== true) requestAnimationFrame(frame);
    }
    addEventListener("resize", resize);
    resize();
    if (!reduced) requestAnimationFrame(frame);
    // Copies the current frame onto a 2D canvas, cropped to fill w×h. The frame is redrawn first
    // because a WebGL canvas can only be read straight after drawing.
    function snap(to, w, h) {
      if (!cur) return;
      frame(performance.now(), true); // a full frame, so it works even if the page has been idle
      const k = Math.max(w / cv.width, h / cv.height), dw = cv.width * k, dh = cv.height * k;
      to.drawImage(cv, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    // A still picture of one background in the current colours, for the settings tiles.
    let tcv = null, tgl = null;
    const thumbs = {};
    function thumb(name) {
      const key = name + accent.join("");
      if (thumbs[key] !== undefined) return thumbs[key];
      thumbs[key] = "";
      try {
        if (!tcv) {
          tcv = document.createElement("canvas"); tcv.width = 240; tcv.height = 135;
          tgl = tcv.getContext("webgl", { antialias: false, preserveDrawingBuffer: true });
          if (tgl) {
            tgl.bindBuffer(tgl.ARRAY_BUFFER, tgl.createBuffer());
            tgl.bufferData(tgl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), tgl.STATIC_DRAW);
            tgl.enableVertexAttribArray(0);
            tgl.vertexAttribPointer(0, 2, tgl.FLOAT, false, 0, 0);
            tgl.viewport(0, 0, tcv.width, tcv.height);
          }
        }
        const g = tgl, scene = SCENES[name];
        if (!g || !scene) return "";
        const make = (type, src) => { const x = g.createShader(type); g.shaderSource(x, src); g.compileShader(x); return x; };
        const pr = g.createProgram(), vs = make(g.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}"), fs = make(g.FRAGMENT_SHADER, head + scene.src + tail);
        g.attachShader(pr, vs); g.attachShader(pr, fs); g.bindAttribLocation(pr, 0, "p"); g.linkProgram(pr);
        if (g.getProgramParameter(pr, g.LINK_STATUS)) {
          g.useProgram(pr);
          const u = (n) => g.getUniformLocation(pr, n), o = scene.opts || [];
          g.uniform2f(u("r"), tcv.width, tcv.height); g.uniform1f(u("t"), 23.7); g.uniform2f(u("m"), 0.5, 0.5); g.uniform1f(u("a"), 0.25);
          ["c1", "c2", "c3"].forEach((n, i) => g.uniform3fv(u(n), rgb(accent[i])));
          g.uniform1f(u("zm"), 1); g.uniform1f(u("br"), 1.25); g.uniform1f(u("vg"), 0.4); g.uniform1f(u("im"), 0);
          g.uniform4f(u("K"), ...[0, 1, 2, 3].map((i) => (o[i] ? o[i][4] : 1)));
          g.drawArrays(g.TRIANGLES, 0, 3);
          thumbs[key] = tcv.toDataURL("image/jpeg", 0.82);
        }
        g.deleteProgram(pr); g.deleteShader(vs); g.deleteShader(fs);
      } catch {}
      return thumbs[key];
    }
    return { set, colors: sync, snap, thumb };
  })();

  // ── tilt + glare + sparks + embers ────────────────────────
  const tilt = $("tilt"), panel = $("panel");
  const fx = $("fx"), fxc = fx.getContext("2d");
  const parts = [];
  let dpr = 1;
  const fxResize = () => { dpr = Math.min(2, devicePixelRatio || 1); fx.width = Math.round(innerWidth * dpr); fx.height = Math.round(innerHeight * dpr); };
  addEventListener("resize", fxResize); fxResize();
  // The card's tilt eases toward where the pointer wants it, instead of jumping with every move.
  const tl = { rx: 0, ry: 0, tx: 0, ty: 0 };
  const flat = () => { tl.tx = 0; tl.ty = 0; };

  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX / innerWidth; mouse.y = e.clientY / innerHeight;
    if (reduced || !finePointer) return;
    const b = tilt.getBoundingClientRect();
    if (P.fx.tilt) {
      const dx = (e.clientX - (b.left + b.width / 2)) / innerWidth;
      const dy = (e.clientY - (b.top + b.height / 2)) / innerHeight;
      const k = amount("amt", "tilt");
      tl.ty = dx * 20 * k; tl.tx = -dy * 18 * k;
    } else flat();
    root.style.setProperty("--mx", `${((e.clientX - b.left) / b.width) * 100}%`);
    root.style.setProperty("--my", `${((e.clientY - b.top) / b.height) * 100}%`);
    if (P.fx.trail !== false && parts.length < 220 && !panel.contains(e.target)) burst(e.clientX, e.clientY, 1, 0.8, true);
  });
  addEventListener("pointerdown", (e) => { if (!reduced && P.fx.click !== false && !panel.contains(e.target)) burst(e.clientX, e.clientY, 26, 6); });
  document.addEventListener("pointerleave", flat);

  // A soft glow dot per colour, drawn once and stamped, which is much cheaper than a blurred shadow per particle.
  const glow = {};
  const hexA = (h, a) => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  const sprite = (col) => glow[col] || (glow[col] = (() => {
    const z = 48, k = document.createElement("canvas"); k.width = k.height = z;
    const g = k.getContext("2d"), r = g.createRadialGradient(z / 2, z / 2, 0, z / 2, z / 2, z / 2);
    r.addColorStop(0, "rgba(255,255,255,.95)"); r.addColorStop(0.14, hexA(col, 0.95)); r.addColorStop(0.4, hexA(col, 0.32)); r.addColorStop(1, hexA(col, 0));
    g.fillStyle = r; g.fillRect(0, 0, z, z);
    return k;
  })());
  // trail: tiny and quick; spark: a click; the rest of the burst is a ring that opens from the click
  function burst(x, y, n, speed, trail) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (trail ? 0.25 + Math.random() * 0.75 : 0.3 + Math.random() * 0.7) * speed;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (trail ? 0.15 : 0.5), g: trail ? 0.02 : 0.07, drag: trail ? 0.93 : 0.955, life: 1,
        decay: trail ? 0.03 + Math.random() * 0.02 : 0.016 + Math.random() * 0.012, c: accent[trail ? [0, 0, 2][(Math.random() * 3) | 0] : (Math.random() * 3) | 0], s: trail ? 0.7 + Math.random() * 1.2 : 1 + Math.random() * 2.2 });
    }
    if (n >= 20) parts.push({ ring: true, x, y, r: 4, vr: speed * 1.6, life: 1, decay: 0.035, c: accent[0] });
  }
  // One floating particle of the chosen kind. They share the ember motion (sway, twinkle, fade-in) with their own start and shape.
  function spawn(kind) {
    const W = innerWidth, H = innerHeight, depth = 0.5 + Math.random(), col = () => accent[(Math.random() * 3) | 0];
    const base = { g: 0, drag: 1, life: 1, ember: true, ph: Math.random() * 6.283, age: 0, rot: Math.random() * 6.283, vr: (Math.random() - 0.5) * 0.04 };
    if (kind === "sparkles") parts.push({ ...base, x: Math.random() * W, y: Math.random() * H, vx: 0, vy: -0.05, decay: 0.006 + Math.random() * 0.006, c: col(), s: 2 + Math.random() * 4, shape: "star", still: true });
    else if (kind === "bubbles") parts.push({ ...base, x: Math.random() * W, y: H + 20, vx: 0, vy: -(0.35 + Math.random() * 0.9) * depth, decay: 0.0016 + Math.random() * 0.002, c: col(), s: 5 + Math.random() * 13 * depth, shape: "bubble", still: true });
    else if (kind === "petals") parts.push({ ...base, x: Math.random() * (W + 120) - 60, y: -14, vx: 0.3 + Math.random() * 0.5, vy: (0.5 + Math.random() * 0.9) * depth, decay: 0.0022 + Math.random() * 0.002, c: Math.random() < 0.7 ? accent[0] : accent[2], s: 4 + Math.random() * 5, shape: "petal", vr: (Math.random() - 0.5) * 0.08 });
    else if (kind === "ash") parts.push({ ...base, x: Math.random() * (W + 80) - 40, y: -8, vx: 0.15 + Math.random() * 0.3, vy: (0.25 + Math.random() * 0.6) * depth, decay: 0.002 + Math.random() * 0.002, c: accent[2], s: 0.8 + Math.random() * 1.8, shape: "ash" });
    else if (kind === "hearts") parts.push({ ...base, x: Math.random() * W, y: H + 20, vx: 0, vy: -(0.4 + Math.random() * 0.8) * depth, decay: 0.002 + Math.random() * 0.002, c: Math.random() < 0.6 ? accent[0] : accent[1], s: 4 + Math.random() * 6 * depth, shape: "heart", vr: 0 });
    else parts.push({ ...base, x: Math.random() * W, y: H + 8, vx: (Math.random() - 0.5) * 0.4, vy: -(0.5 + Math.random() * 1.4) * depth,
      decay: 0.0025 + Math.random() * 0.0035, c: col(), s: (0.7 + Math.random() * 1.4) * depth });
  }
  // Seasonal weather: natural colours (not the page's), falling or drifting on its own, separate from the chosen particles.
  const seasonNow = () => { const m = new Date().getMonth(); return m === 11 || m < 2 ? "snow" : m < 5 ? "blossom" : m < 8 ? "fireflies" : "leaves"; };
  const seasonKind = () => { const k = document.body.dataset.season || "auto"; return k === "off" ? "" : k === "auto" ? seasonNow() : k; };
  function spawnSeason(kind) {
    const W = innerWidth, H = innerHeight, depth = 0.5 + Math.random();
    const base = { g: 0, drag: 1, life: 1, ember: true, season: true, ph: Math.random() * 6.283, age: 0, rot: Math.random() * 6.283, vr: (Math.random() - 0.5) * 0.05 };
    if (kind === "snow") parts.push({ ...base, x: Math.random() * (W + 80) - 40, y: -10, vx: 0.1 + Math.random() * 0.25, vy: (0.35 + Math.random() * 0.8) * depth, decay: 0.0016 + Math.random() * 0.0014, c: "#ffffff", s: 1.2 + Math.random() * 2.6 * depth, shape: "snow" });
    else if (kind === "leaves") parts.push({ ...base, x: Math.random() * (W + 160) - 40, y: -14, vx: 0.5 + Math.random() * 0.7, vy: (0.5 + Math.random() * 0.9) * depth, decay: 0.002 + Math.random() * 0.0016,
      c: ["#d9531e", "#e8a317", "#b5381f", "#8c5a1c", "#c97a2b"][(Math.random() * 5) | 0], s: 5 + Math.random() * 5 * depth, shape: "leaf", vr: (Math.random() - 0.5) * 0.1 });
    else if (kind === "blossom") parts.push({ ...base, x: Math.random() * (W + 120) - 60, y: -12, vx: 0.3 + Math.random() * 0.5, vy: (0.4 + Math.random() * 0.8) * depth, decay: 0.002 + Math.random() * 0.0018,
      c: ["#ffc2d6", "#ffd9e6", "#ffffff", "#f7a8c4"][(Math.random() * 4) | 0], s: 3.5 + Math.random() * 4, shape: "petal" });
    else parts.push({ ...base, x: Math.random() * W, y: H * (0.35 + Math.random() * 0.65), vx: (Math.random() - 0.5) * 0.3, vy: (Math.random() - 0.5) * 0.25, decay: 0.0028 + Math.random() * 0.002, c: Math.random() < 0.8 ? "#d8ff5a" : "#fff2a0", s: 0.9 + Math.random() * 1.1 }); // fireflies glow in place
  }
  function drawShape(p, alpha) {
    const r = p.s;
    fxc.save(); fxc.translate(p.x, p.y); fxc.rotate(p.rot || 0); fxc.globalAlpha = alpha;
    if (p.shape === "star") {
      fxc.drawImage(sprite(p.c), -r * 2.2, -r * 2.2, r * 4.4, r * 4.4);
      fxc.fillStyle = "#fff"; fxc.beginPath(); fxc.moveTo(0, -r * 1.5);
      fxc.quadraticCurveTo(r * 0.14, -r * 0.14, r * 1.5, 0); fxc.quadraticCurveTo(r * 0.14, r * 0.14, 0, r * 1.5);
      fxc.quadraticCurveTo(-r * 0.14, r * 0.14, -r * 1.5, 0); fxc.quadraticCurveTo(-r * 0.14, -r * 0.14, 0, -r * 1.5); fxc.fill();
    } else if (p.shape === "bubble") {
      fxc.strokeStyle = p.c; fxc.lineWidth = 1.3; fxc.beginPath(); fxc.arc(0, 0, r, 0, 6.283); fxc.stroke();
      fxc.fillStyle = hexA(p.c, 0.07); fxc.fill();
      fxc.strokeStyle = "rgba(255,255,255,.85)"; fxc.lineWidth = 1.5; fxc.beginPath(); fxc.arc(0, 0, r * 0.68, 3.5, 4.5); fxc.stroke();
      fxc.fillStyle = "rgba(255,255,255,.7)"; fxc.beginPath(); fxc.arc(-r * 0.4, -r * 0.42, Math.max(1, r * 0.13), 0, 6.283); fxc.fill();
    } else if (p.shape === "petal") {
      fxc.fillStyle = p.c; fxc.beginPath(); fxc.ellipse(0, 0, r, r * 0.55, 0, 0, 6.283); fxc.fill();
      fxc.fillStyle = "rgba(255,255,255,.18)"; fxc.beginPath(); fxc.ellipse(-r * 0.2, -r * 0.1, r * 0.5, r * 0.2, 0, 0, 6.283); fxc.fill();
    } else if (p.shape === "ash") {
      fxc.fillStyle = p.c; fxc.beginPath(); fxc.ellipse(0, 0, r, r * 0.7, 0, 0, 6.283); fxc.fill();
    } else if (p.shape === "snow") {
      fxc.fillStyle = "#fff"; fxc.globalAlpha = alpha * 0.85; fxc.beginPath(); fxc.arc(0, 0, r, 0, 6.283); fxc.fill();
    } else if (p.shape === "leaf") {
      fxc.fillStyle = p.c; fxc.beginPath(); fxc.moveTo(-r, 0); fxc.quadraticCurveTo(0, -r * 0.95, r, 0); fxc.quadraticCurveTo(0, r * 0.95, -r, 0); fxc.fill();
      fxc.strokeStyle = "rgba(0,0,0,.28)"; fxc.lineWidth = 0.8; fxc.beginPath(); fxc.moveTo(-r, 0); fxc.lineTo(r * 0.85, 0); fxc.stroke();
    } else if (p.shape === "heart") {
      fxc.fillStyle = p.c; fxc.beginPath(); fxc.moveTo(0, r * 0.9);
      fxc.bezierCurveTo(-r * 1.3, r * 0.1, -r * 0.8, -r * 0.9, 0, -r * 0.35); fxc.bezierCurveTo(r * 0.8, -r * 0.9, r * 1.3, r * 0.1, 0, r * 0.9); fxc.fill();
      fxc.fillStyle = "rgba(255,255,255,.35)"; fxc.beginPath(); fxc.arc(-r * 0.45, -r * 0.35, r * 0.18, 0, 6.283); fxc.fill();
    }
    fxc.restore();
  }
  let lastFx = performance.now();
  function drawFx(now) {
    const dt = Math.min(3, (now - lastFx) / 16.667 || 1); lastFx = now;
    // tilt eases toward its target
    const ease = 1 - Math.exp(-dt * 0.17);
    if (Math.abs(tl.tx - tl.rx) > 0.005 || Math.abs(tl.ty - tl.ry) > 0.005) {
      tl.rx += (tl.tx - tl.rx) * ease; tl.ry += (tl.ty - tl.ry) * ease;
      root.style.setProperty("--rx", `${tl.rx.toFixed(2)}deg`); root.style.setProperty("--ry", `${tl.ry.toFixed(2)}deg`);
    }
    fxc.setTransform(dpr, 0, 0, dpr, 0, 0);
    fxc.clearRect(0, 0, innerWidth, innerHeight);
    fxc.globalCompositeOperation = "lighter";
    // embers drift up from the bottom, thicker on the beat; each sways on its own and twinkles
    const emb = amount("amt", "embers"), kind = document.body.dataset.particles || "embers";
    const want = (0.18 + level * 0.6) * emb * dt * (kind === "embers" ? 1 : 0.6);
    for (let n = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0); n > 0 && !reduced && P.fx.embers && parts.length < 220 * Math.max(1, emb); n--) spawn(kind);
    const season = reduced ? "" : seasonKind(), sAmt = amount("amt", "season");
    if (season && sAmt > 0) { const w = 0.1 * sAmt * dt; for (let n = Math.floor(w) + (Math.random() < w % 1 ? 1 : 0); n > 0 && parts.length < 260 * Math.max(1, sAmt); n--) spawnSeason(season); }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= p.decay * dt;
      if (p.life <= 0 || (p.ember && !p.season && !P.fx.embers)) { parts.splice(i, 1); continue; }
      if (p.ring) {
        p.r += p.vr * dt; p.vr *= Math.pow(0.93, dt);
        fxc.globalAlpha = Math.max(0, p.life) * 0.7; fxc.strokeStyle = p.c; fxc.lineWidth = 1 + p.life * 2;
        fxc.beginPath(); fxc.arc(p.x, p.y, p.r, 0, 6.283); fxc.stroke();
        continue;
      }
      let alpha = Math.min(1, p.life * 1.5);
      if (p.ember) {
        p.age += dt;
        p.vx += Math.sin(p.age * 0.035 + p.ph) * (p.shape ? 0.012 : 0.018) * dt;
        p.rot += (p.vr || 0) * dt;
        alpha *= Math.min(1, p.age / 24) * (p.shape === "star" ? 0.5 + 0.5 * Math.sin(p.age * 0.12 + p.ph) : p.shape ? 0.9 : 0.7 + 0.3 * Math.sin(p.age * 0.13 + p.ph));
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt; const d = Math.pow(p.drag, dt); p.vx *= d; if (!p.ember) p.vy *= d;
      if (p.shape) {
        if (p.still) { p.vx *= 0.9; p.vy = p.shape === "star" ? -0.03 : p.vy; }
        fxc.globalCompositeOperation = p.shape === "petal" || p.shape === "ash" || p.shape === "leaf" || p.shape === "snow" ? "source-over" : "lighter";
        drawShape(p, alpha);
        continue;
      }
      const r = p.s * (p.ember ? 3.4 : 2.4 + p.life * 2);
      fxc.globalCompositeOperation = "lighter";
      fxc.globalAlpha = alpha;
      fxc.drawImage(sprite(p.c), p.x - r, p.y - r, r * 2, r * 2);
    }
    fxc.globalAlpha = 1; fxc.globalCompositeOperation = "source-over";
    requestAnimationFrame(drawFx);
  }
  requestAnimationFrame(drawFx);

  // ── swipe the card to the right: the page's focus moves to the lyrics, which grow to fill the space the card leaves ──
  let lyricFocus = false, sw = null;
  const wideEnough = () => innerWidth >= 1041;
  // wide screens: the card moves to sit close against the right edge; phones: it slides right off the screen
  const cardShift = () => wideEnough() ? Math.max(0, innerWidth / 2 - 246) : innerWidth;
  // phones: how far the lyrics must travel down/up to sit in the middle of the screen (measured with the page at rest)
  function aimLyrics() {
    if (wideEnough()) return;
    const el = $("lyrics"), p = parseFloat(getComputedStyle(root).getPropertyValue("--lyric-p")) || 0, cur = parseFloat(root.style.getPropertyValue("--ly-dy")) || 0;
    const r = el.getBoundingClientRect(), restCenter = r.top + r.height / 2 - cur * p;
    root.style.setProperty("--ly-dy", Math.round(innerHeight / 2 - restCenter) + "px");
  }
  function setLyricFocus(on) {
    if (on && (EMBED || JOIN || $("lyrics").hidden)) on = false; // no lyrics: nothing to focus on
    if (on) { if (!wideEnough()) scrollTo(0, 0); aimLyrics(); }
    lyricFocus = on;
    document.body.classList.toggle("lyric-focus", on);
    root.style.setProperty("--lyric-p", on ? "1" : "0"); // the page eases there on its own
  }
  setInterval(() => { if (lyricFocus && $("lyrics").hidden) setLyricFocus(false); }, 400);
  const startSwipe = (e) => {
    if (EMBED || JOIN || e.button > 0 || $("lyrics").hidden || e.target.closest("a, button, input, textarea, select, canvas, #play")) return;
    if (!wideEnough()) aimLyrics();
    sw = { id: e.pointerId, x: e.clientX, y: e.clientY, drag: false, dx: 0 };
  };
  tilt.addEventListener("pointerdown", startSwipe);
  // on a phone the card is off screen while the lyrics are up, so a swipe anywhere on the page brings it back
  addEventListener("pointerdown", (e) => { if (lyricFocus && !wideEnough() && !tilt.contains(e.target) && !panel.contains(e.target)) startSwipe(e); });
  $("lyric-close").addEventListener("click", () => setLyricFocus(false));
  addEventListener("pointermove", (e) => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (!sw.drag) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) { sw.drag = true; document.body.classList.add("dragging-card"); root.classList.add("dragging-card"); if (getSelection) getSelection().removeAllRanges(); }
      else if (Math.abs(dy) > 16) { sw = null; return; } // mostly vertical: a scroll, not a swipe
    }
    if (sw.drag) { sw.dx = dx; root.style.setProperty("--lyric-p", String(Math.min(1, Math.max(0, (lyricFocus ? 1 : 0) + dx / Math.max(1, cardShift()))))); } // the card and the lyrics follow the finger
  });
  const endSwipe = (e) => {
    if (!sw || (e && e.pointerId !== sw.id)) return;
    const s = sw; sw = null;
    document.body.classList.remove("dragging-card"); root.classList.remove("dragging-card");
    if (!s.drag) return;
    setLyricFocus(s.dx > 70 ? true : s.dx < -70 ? false : lyricFocus); // a short drag snaps back
  };
  addEventListener("pointerup", endSwipe); addEventListener("pointercancel", endSwipe);
  $("card-back").addEventListener("click", () => setLyricFocus(false));
  addEventListener("keydown", (e) => { // the arrow keys do the same
    if ((e.key !== "ArrowRight" && e.key !== "ArrowLeft") || !panel.hidden || (e.target.closest && e.target.closest("input, textarea, select"))) return;
    setLyricFocus(e.key === "ArrowRight");
  });

  // ── music: three synthesised tracks, or a custom file ─────
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  // Calls fn(step, time) slightly ahead of the audio clock; returns a stop function.
  function sequencer(ctx, stepDur, fn) {
    let step = 0, next = ctx.currentTime + 0.1;
    const id = setInterval(() => {
      if (next < ctx.currentTime - 0.5) next = ctx.currentTime + 0.05; // tab was asleep: skip ahead
      while (next < ctx.currentTime + 0.3) { fn(step, next); step++; next += stepDur; }
    }, 80);
    return () => clearInterval(id);
  }
  function noiseBuffer(ctx) {
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function kit(ctx, out) {
    const nb = noiseBuffer(ctx);
    return {
      kick(t, v = 1) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.setValueAtTime(170, t);
        o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
        g.gain.setValueAtTime(v, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + 0.32);
      },
      noise(t, dur, type, f, v) {
        const s = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), g = ctx.createGain();
        s.buffer = nb; s.loop = true;
        flt.type = type; flt.frequency.value = f;
        g.gain.setValueAtTime(v, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        s.connect(flt); flt.connect(g); g.connect(out);
        s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
      },
    };
  }
  function echo(ctx, out, time, feedback, mix) {
    const d = ctx.createDelay(1.5), fb = ctx.createGain(), wet = ctx.createGain();
    d.delayTime.value = time; fb.gain.value = feedback; wet.gain.value = mix;
    d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(out);
    return d;
  }

  function phonk(ctx, dest) {
    const s16 = 60 / 126 / 4, _ = null;
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -16; out.ratio.value = 8; out.attack.value = 0.003; out.release.value = 0.12;
    out.connect(dest);
    const drive = ctx.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 512 - 1) * 3.2);
    drive.curve = curve;
    const driveOut = ctx.createGain(); driveOut.gain.value = 0.55;
    drive.connect(driveOut); driveOut.connect(out);
    const delay = echo(ctx, out, s16 * 3, 0.38, 0.32), k = kit(ctx, out);

    const bass = (midi, t, dur) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), f = mtof(midi);
      o.frequency.setValueAtTime(f * 1.6, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.9, t + 0.012);
      g.gain.setValueAtTime(0.9, t + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(drive);
      o.start(t); o.stop(t + dur + 0.02);
    };
    const cowbell = (midi, t, v) => {
      const f = mtof(midi), g = ctx.createGain(), bp = ctx.createBiquadFilter();
      bp.type = "bandpass"; bp.frequency.value = f * 1.9; bp.Q.value = 2.2;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.004);
      g.gain.exponentialRampToValueAtTime(v * 0.3, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      [1, 1.4983].forEach((r) => {
        const o = ctx.createOscillator();
        o.type = "square"; o.frequency.value = f * r;
        o.connect(bp); o.start(t); o.stop(t + 0.36);
      });
      bp.connect(g); g.connect(out); g.connect(delay);
    };
    const kicks = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0];
    const bassRoot = [37, 37, 33, 35];
    const riffs = [
      [12, _, _, 12, _, _, 10, _, 8, _, _, 7, _, _, 3, _],
      [12, _, _, 12, _, _, 10, _, 8, _, 7, _, 8, _, 10, _],
      [8, _, _, 8, _, _, 7, _, 3, _, _, 5, _, _, 7, _],
      [10, _, _, 10, _, 8, _, 7, _, 3, _, 2, _, 0, _, _],
    ];
    return sequencer(ctx, s16, (step, t) => {
      const bar = Math.floor(step / 16), i = step % 16, full = bar >= 2, last = bar % 4 === 3;
      const note = riffs[bar % 4][i];
      if (note != null) cowbell(73 + note, t, 0.2);
      if (!full) { if (i % 4 === 0) k.noise(t, 0.035, "highpass", 8500, 0.1); return; }
      if (kicks[i] || (last && i === 14)) {
        k.kick(t);
        let len = 1; // 808 rings until the next kick
        while (len < 6 && !kicks[(i + len) % 16]) len++;
        bass(bassRoot[bar % 4], t, len * s16 * 0.95);
      }
      if (i === 4 || i === 12) { k.noise(t, 0.17, "bandpass", 1700, 0.55); k.noise(t, 0.09, "highpass", 5000, 0.2); }
      if (i % 2 === 0) k.noise(t, 0.035, "highpass", 8500, i % 4 === 2 ? 0.16 : 0.1);
      if (last && i >= 12) k.noise(t + s16 / 2, 0.03, "highpass", 8500, 0.09);
      if (i === 6 && bar % 2 === 1) k.noise(t, 0.2, "highpass", 6500, 0.1);
    });
  }

  function ambient(ctx, out) {
    const beat = 60 / 84, bar = beat * 4;
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [48, 52, 55, 59], [55, 59, 62, 64]];
    const padBus = ctx.createBiquadFilter();
    padBus.type = "lowpass"; padBus.frequency.value = 850; padBus.Q.value = 0.7;
    const lfo = ctx.createOscillator(), lfoGain = ctx.createGain();
    lfo.frequency.value = 0.07; lfoGain.gain.value = 420;
    lfo.connect(lfoGain); lfoGain.connect(padBus.frequency); lfo.start();
    padBus.connect(out);
    const delay = echo(ctx, out, beat * 0.75, 0.48, 0.55), k = kit(ctx, out);
    const pad = (midi, t, dur) => [-7, 7].forEach((det) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sawtooth"; o.frequency.value = mtof(midi); o.detune.value = det;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 1.1);
      g.gain.setValueAtTime(0.05, t + dur - 0.4);
      g.gain.linearRampToValueAtTime(0, t + dur + 1.4);
      o.connect(g); g.connect(padBus);
      o.start(t); o.stop(t + dur + 1.5);
    });
    const pluck = (midi, t, v) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle"; o.frequency.value = mtof(midi);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);
      o.connect(g); g.connect(out); g.connect(delay);
      o.start(t); o.stop(t + 0.6);
    };
    const sub = (midi, t, dur) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = mtof(midi - 24);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.3);
      g.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(g); g.connect(out);
      o.start(t); o.stop(t + dur + 0.05);
    };
    const stop = sequencer(ctx, beat / 2, (step, t) => {
      const b = Math.floor(step / 8), ch = chords[b % 4], i = step % 8;
      if (i === 0) { ch.forEach((n) => pad(n, t, bar)); sub(ch[0], t, bar); }
      if (i % 2 === 0 && b >= 2) k.kick(t, 0.5);
      if (Math.random() < 0.72) pluck(ch[(Math.random() * ch.length) | 0] + (Math.random() < 0.4 ? 24 : 12), t, 0.07 + Math.random() * 0.06);
    });
    return () => { stop(); try { lfo.stop(); } catch {} };
  }

  function synthwave(ctx, dest) {
    const s16 = 60 / 104 / 4;
    const out = ctx.createDynamicsCompressor();
    out.threshold.value = -18; out.ratio.value = 5;
    out.connect(dest);
    const delay = echo(ctx, out, s16 * 3, 0.42, 0.4), k = kit(ctx, out);
    const roots = [45, 41, 36, 43]; // Am F C G
    const thirds = [3, 4, 4, 4];
    const voice = (type, midi, t, dur, v, cutoff, toDelay) => {
      const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = type; o.frequency.value = mtof(midi);
      f.type = "lowpass"; f.Q.value = 4;
      f.frequency.setValueAtTime(cutoff * 3, t);
      f.frequency.exponentialRampToValueAtTime(cutoff, t + dur);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(f); f.connect(g); g.connect(out);
      if (toDelay) g.connect(delay);
      o.start(t); o.stop(t + dur + 0.02);
    };
    return sequencer(ctx, s16, (step, t) => {
      const bar = Math.floor(step / 16), i = step % 16, root = roots[bar % 4], third = thirds[bar % 4];
      if (i % 2 === 0) voice("sawtooth", root - 12, t, s16 * 1.8, 0.34, 260, false);
      const arp = [0, 7, 12, 12 + third, 19, 12 + third, 12, 7][i % 8];
      voice("square", root + 12 + arp, t, s16 * 1.5, 0.06, 1400, true);
      if (bar >= 1) {
        if (i % 4 === 0) k.kick(t, 0.9);
        if (i === 4 || i === 12) { k.noise(t, 0.22, "bandpass", 1900, 0.4); k.noise(t, 0.3, "highpass", 4000, 0.12); }
        if (i % 2 === 0) k.noise(t, 0.03, "highpass", 9000, 0.07);
      }
      if (i === 0 && bar >= 2) [0, third, 7].forEach((n) => voice("sawtooth", root + 12 + n, t, s16 * 16, 0.05, 700, false));
    });
  }

  const TRACKS = {
    phonk: { title: "phonk.exe", artist: "synthesised live // no file", make: phonk },
    synthwave: { title: "night drive", artist: "synthesised live // no file", make: synthwave },
    ambient: { title: "midnight drift", artist: "synthesised live // no file", make: ambient },
  };

  let ctx, master, analyser, freq, playing = false, stopTrack = null, media = null, trackKey = null;
  const vol = $("mini-vol");
  try { const v = parseFloat(localStorage.getItem("vol")); if (v >= 0 && v <= 1) vol.value = v; } catch {}
  let sc = null; // state of the hidden SoundCloud player, when that is the track
  let scInfo = null; // settings hook: called with the track's details once it loads
  let scStatus = null; // settings hook: called with a message about the track (problem = true when it cannot play)
  const SC_BLOCKED = "SoundCloud can't play this track here: it is missing, private, or blocked on other sites (common for big-label songs). Upload the file instead.";
  const scUrl = (v) => {
    try { const u = new URL(String(v || "").trim()); return u.protocol === "https:" && /(^|\.)soundcloud\.com$/.test(u.hostname) && u.pathname.length > 1 ? u.href : ""; }
    catch { return ""; }
  };
  // Search SoundCloud without leaving the editor. Tracks SoundCloud won't play on other sites carry an icon.
  function scSearchBox(startQuery, onPick) {
    const wrap = el("div", "scs"), find = el("input"), go = el("button", "btn", "Search"), row = el("div", "pair");
    find.type = "text"; find.placeholder = "song or artist to look for"; find.maxLength = 120; go.type = "button";
    const note = el("small", "", ""), list = el("div", "scs-list");
    const NO = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.600 5.600l12.800 12.800"/></svg>';
    const CLIP = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const open = () => window.open(`https://soundcloud.com/search/sounds?q=${encodeURIComponent(find.value.trim() || (startQuery && startQuery()) || "")}`, "_blank", "noopener");
    const clock = (ms) => { const t = Math.round(ms / 1000); return t ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}` : ""; };
    const run = async () => {
      const q = find.value.trim() || (startQuery && startQuery()) || "";
      if (q.length < 2) { note.className = ""; note.textContent = "Type a song or artist first."; return; }
      note.className = ""; note.textContent = "searching…"; list.replaceChildren(); go.disabled = true;
      try {
        const r = await fetch(`/api/sc/search?q=${encodeURIComponent(q)}`), d = await r.json().catch(() => ({}));
        if (d.configured === false) {
          note.textContent = "Built-in search isn't switched on for this site yet (it needs a SoundCloud app, see the README). Search on SoundCloud's own site instead and paste the link above.";
          const b = el("button", "btn", "Search on SoundCloud ↗"); b.type = "button"; b.addEventListener("click", open); list.append(b);
          return;
        }
        if (!r.ok) { note.className = "bad"; note.textContent = d.error || "Search failed."; return; }
        const res = Array.isArray(d.results) ? d.results : [];
        note.textContent = res.length ? "" : "Nothing found for that.";
        res.forEach((t) => {
          const b = el("button", `scs-row${t.access === "blocked" ? " blocked" : ""}`), art = el("span", "scs-art"), txt = el("span", "scs-txt");
          b.type = "button";
          if (t.art) { const i = new Image(); i.alt = ""; i.referrerPolicy = "no-referrer"; i.src = t.art; i.onerror = () => i.remove(); art.append(i); }
          txt.append(el("b", "", t.title || "Untitled"), el("small", "", [t.artist, clock(t.ms)].filter(Boolean).join(" · ")));
          b.append(art, txt);
          if (t.access !== "playable") {
            const tag = el("span", `scs-tag ${t.access}`); tag.innerHTML = t.access === "blocked" ? NO : CLIP;
            tag.title = t.access === "blocked" ? "SoundCloud blocks this song outside soundcloud.com, so it can't play here. Upload the file instead." : "SoundCloud only plays a 30-second preview of this song on other sites.";
            b.title = tag.title; b.append(tag);
          }
          if (t.access === "blocked") b.disabled = true;
          else b.addEventListener("click", () => { onPick(t); note.className = ""; note.textContent = `Picked ${t.title}.`; });
          list.append(b);
        });
        if (res.some((t) => t.access !== "playable")) {
          const key = el("small", "scs-key", ""); key.innerHTML = `<span class="scs-tag blocked">${NO}</span> blocked outside soundcloud.com (often big-label songs) &nbsp; <span class="scs-tag preview">${CLIP}</span> 30-second preview only`;
          list.append(key);
        }
      } catch { note.className = "bad"; note.textContent = "Network error."; }
      finally { go.disabled = false; }
    };
    go.addEventListener("click", run);
    find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
    row.append(find, go); wrap.append(row, note, list);
    return wrap;
  }
  const wantKey = () => `${P.music.track}|${P.music.src || ""}|${P.music.track === "soundcloud" ? scUrl(P.music.soundcloud) : ""}`;
  let scApi; // SoundCloud's widget script, loaded on first use
  const loadSC = () => scApi || (scApi = new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "https://w.soundcloud.com/player/api.js";
    el.onload = () => resolve(window.SC); el.onerror = reject;
    document.head.append(el);
  }));
  // Where the current song is, in seconds, for the lyrics. Null when the track has no timeline.
  function songTime() {
    // Between SoundCloud's position reports, coast for at most half a second, so the lyrics
    // stop when the sound does even if the pause was never announced.
    if (sc) return sc.w ? { t: sc.pos + (sc.paused ? 0 : Math.min(0.5, (performance.now() - sc.at) / 1000)), d: sc.dur } : null;
    if (P.music.track === "custom" && media) return { t: media.currentTime, d: media.duration || 0 };
    return null;
  }
  function restartSong() {
    if (sc && sc.w) { sc.pos = 0; sc.at = performance.now(); sc.w.seekTo(0); sc.w.play(); }
    else if (media) { media.currentTime = 0; setPlaying(true); }
  }

  // ── loudness ──────────────────────────────────────────────
  const TARGET_LUFS = -14;
  // Integrated loudness of a song (ITU-R BS.1770: K-weighting, 400 ms blocks, two-stage gating).
  // Decoded at 48 kHz because the standard's filter coefficients are given for that rate.
  async function measureLoudness(bytes) {
    const buf = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes);
    return loudnessOf([...Array(Math.min(2, buf.numberOfChannels)).keys()].map((c) => buf.getChannelData(c)));
  }
  // The same measurement on raw samples (one or two channels of 48 kHz audio).
  const { loudnessOf } = window.BioLib; // the same measurement on raw samples (public/lib.js)
  // SoundCloud's player lives in another site's frame, so its sound can't be reached from the page. The one honest way to
  // measure it is to let the visitor share this tab's audio with the page for a moment: it is measured, never stored or sent.
  // begin() starts the song once sharing is on; tick(n) reports each second. Throws "unsupported", "declined" or "noaudio".
  async function captureTabLoudness({ seconds, begin, tick }) {
    const md = navigator.mediaDevices;
    if (!md || !md.getDisplayMedia) throw new Error("unsupported");
    let stream;
    try {
      stream = await md.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: true, selfBrowserSurface: "include", systemAudio: "exclude" });
    } catch { throw new Error("declined"); }
    const track = stream.getAudioTracks()[0];
    if (!track) { stream.getTracks().forEach((t) => t.stop()); throw new Error("noaudio"); }
    const ac = new AudioContext({ sampleRate: 48000 }); // the measurement's filters are defined for 48 kHz
    try {
      const L = [], R = [], sp = ac.createScriptProcessor(4096, 2, 2), mute = ac.createGain();
      mute.gain.value = 0;
      sp.onaudioprocess = (e) => {
        const a = e.inputBuffer.getChannelData(0), b = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : a;
        L.push(new Float32Array(a)); R.push(new Float32Array(b));
      };
      ac.createMediaStreamSource(new MediaStream([track])).connect(sp); sp.connect(mute); mute.connect(ac.destination);
      await ac.resume();
      if (begin) await begin();
      for (let n = 1; n <= seconds; n++) { await sleep(1000); if (tick) tick(n); }
      const join = (parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
      return loudnessOf([join(L), join(R)]);
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      ac.close().catch(() => {});
    }
  }
  // The gain that brings a measured song to the target, held back if it would clip.
  const gainFor = (m) => Math.round(Math.min(TARGET_LUFS - m.lufs, -1 - m.peakDb) * 10) / 10;
  const trimDb = () => { const v = Number(P.music.gainDb); return Number.isFinite(v) ? Math.max(-30, Math.min(20, v)) : 0; };
  let trackOut = null;
  function applyGain() {
    const lin = Math.pow(10, trimDb() / 20);
    if (trackOut && P.music.track === "custom") trackOut.gain.value = lin;
    if (sc && sc.w) sc.w.setVolume(+vol.value * 100 * Math.min(1, lin)); // SoundCloud can only be turned down
  }

  function initAudio() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = +vol.value;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512; analyser.smoothingTimeConstant = 0.6;
    analyser.minDecibels = -75; analyser.maxDecibels = -6; // default -30 ceiling clips on a loud 808
    freq = new Uint8Array(analyser.frequencyBinCount);
    // The visualiser listens before the volume control, so it shows the same at any volume.
    master.connect(ctx.destination);
    const quiet = ctx.createGain(); quiet.gain.value = 0; analyser.connect(quiet); quiet.connect(ctx.destination); // keeps the analyser running without adding sound
  }
  function loadTrack() {
    if (stopTrack) stopTrack();
    stopTrack = null; media = null;
    trackKey = wantKey();
    const m = P.music;
    if (m.track === "off") return;
    const out = ctx.createGain();
    out.connect(master); out.connect(analyser);
    trackOut = out;
    if (m.track === "custom") out.gain.value = Math.pow(10, trimDb() / 20);
    if (m.track === "soundcloud") {
      // SoundCloud streams the whole track, but only through its own player. Keep that player
      // out of sight and drive it from ours.
      const url = scUrl(m.soundcloud);
      if (!url) return;
      const st = sc = { pos: 0, dur: 0, at: 0, paused: true, w: null, want: playing, dead: false };
      const fr = document.createElement("iframe");
      fr.className = "sc-frame"; fr.allow = "autoplay"; fr.title = "SoundCloud player"; fr.tabIndex = -1;
      fr.setAttribute("aria-hidden", "true");
      fr.src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&auto_play=false&show_artwork=false&visual=false`;
      document.body.append(fr);
      const mark = (on) => { st.paused = !on; st.at = performance.now(); if (sc === st) { playing = on; document.body.classList.toggle("playing", on); } };
      const fail = (msg) => {
        if (st.dead || st.error) return;
        st.error = msg;
        if (sc === st) { playing = false; document.body.classList.remove("playing"); render(); }
        if (scStatus) scStatus(msg, true);
      };
      setTimeout(() => { if (!st.w && !st.dead && !st.error && scStatus) scStatus("Still loading… SoundCloud is slow to answer. It keeps trying.", false); }, 6000);
      const slow = setTimeout(() => { if (!st.w) fail("SoundCloud didn't load this link. Check that it is a public track."); }, 12000);
      loadSC().then((SC) => {
        if (st.dead) return;
        const w = SC.Widget(fr), E = SC.Widget.Events;
        w.bind(E.READY, () => {
          if (st.dead) return;
          st.w = w;
          applyGain();
          w.getDuration((d) => (st.dur = d / 1000));
          w.getCurrentSound((snd) => {
            if (!snd) return fail("That link isn't a playable SoundCloud track.");
            if (snd.policy === "BLOCK" || snd.streamable === false) return fail(SC_BLOCKED);
            if (scInfo) scInfo(snd);
            if (snd.policy === "SNIP" && scStatus) scStatus("SoundCloud only allows a 30-second preview of this track on other sites. Upload the file for the full song.", true);
          });
          if (st.want) w.play();
          // Asked to play but nothing ever arrives: most likely blocked. Only the owner is told,
          // since a browser that refuses to start sound by itself looks the same.
          setTimeout(() => { if (!st.dead && st.want && !st.got && !st.error && scStatus) scStatus("SoundCloud hasn't started this track. If it never plays, it is probably blocked outside soundcloud.com.", true); }, 9000);
        });
        w.bind(E.PLAY_PROGRESS, (e) => { st.pos = (e.currentPosition || 0) / 1000; st.at = performance.now(); st.got = true; });
        w.bind(E.ERROR, () => fail(SC_BLOCKED));
        w.bind(E.PLAY, () => mark(true));
        w.bind(E.PAUSE, () => mark(false));
        w.bind(E.FINISH, () => { st.pos = 0; w.seekTo(0); w.play(); }); // loop, like the other tracks
      }).catch(() => console.warn("SoundCloud player failed to load"));
      stopTrack = () => { st.dead = true; clearTimeout(slow); fr.remove(); if (sc === st) sc = null; out.disconnect(); };
      return;
    }
    if (m.track === "custom") {
      if (!m.src) return;
      const a = new Audio();
      a.loop = true; a.preload = "auto";
      if (/^https?:/i.test(m.src)) a.crossOrigin = "anonymous"; // uploads are same-origin
      a.src = m.src;
      const node = ctx.createMediaElementSource(a);
      node.connect(out);
      media = a;
      stopTrack = () => { a.pause(); node.disconnect(); out.disconnect(); };
    } else {
      const stop = (TRACKS[m.track] || TRACKS.phonk).make(ctx, out);
      stopTrack = () => {
        stop();
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        setTimeout(() => out.disconnect(), 500);
      };
    }
  }
  async function setPlaying(on) {
    if (EMBED) return;
    initAudio();
    if (trackKey !== wantKey()) loadTrack();
    if (P.music.track === "off") on = false;
    playing = on;
    document.body.classList.toggle("playing", on);
    try {
      if (sc) {
        // SoundCloud plays in its own frame; our audio graph stays idle.
        sc.want = on;
        if (!on) sc.paused = true; // freeze the lyrics at once, without waiting for SoundCloud to confirm
        if (sc.w) { if (on) sc.w.play(); else sc.w.pause(); }
        await ctx.suspend();
      } else if (on) { await ctx.resume(); if (media) await media.play(); }
      else { if (media) media.pause(); await ctx.suspend(); }
    } catch (e) {
      playing = false; document.body.classList.remove("playing");
      console.warn("audio failed", e);
    }
  }
  // Called after settings change: swap tracks without interrupting playback state.
  function syncMusic() { if (ctx && trackKey !== wantKey()) setPlaying(playing); applyGain(); }
  $("play").addEventListener("click", () => setPlaying(!playing));
  $("mini-btn").addEventListener("click", () => setPlaying(!playing));
  vol.addEventListener("input", () => { try { localStorage.setItem("vol", vol.value); } catch {} applyGain(); if (master) master.gain.setTargetAtTime(+vol.value, ctx.currentTime, 0.03); });

  // ── lyrics: timed lines that scroll beside the card ───────
  const lyBox = $("lyrics");
  let ly = { lines: [], synced: false }, lyKey = null, lyIdx = -2, lyLine = null, lyWords = [], lyShown = -1;
  // Accepts LRC ("[01:23.45] line"), enhanced LRC with a time per word
  // ("[01:23.45] <01:23.45>two <01:23.90>words"), or plain text, which is spread evenly over the song.
  // Ad-libs and asides in brackets, like "(yeah)" or "(ooh, ooh)", are dropped.
  function parseLyrics(text) {
    const timed = [], plain = [];
    const secs = (m, sec) => +m * 60 + parseFloat(String(sec).replace(":", "."));
    String(text || "").split("\n").forEach((raw) => {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      const rest = raw.replace(/\[[^\]]*\]/g, "");
      const parts = rest.split(/<(\d+):(\d+(?:\.\d+)?)>/); // [lead, min, sec, text, min, sec, text, …]
      const full = parts.filter((_, i) => i % 3 === 0).join("").replace(/\s+/g, " ").trim();
      let words = null, body;
      if (parts.length > 3) {
        words = [];
        let depth = 0; // brackets can open on one word and close on a later one
        for (let i = 1; i + 2 < parts.length; i += 3) {
          const piece = parts[i + 2], next = parts[i + 5];
          let keep = "";
          for (const ch of piece) {
            if (ch === "(" || ch === "（") depth++;
            else if (ch === ")" || ch === "）") depth = Math.max(0, depth - 1);
            else if (!depth) keep += ch;
          }
          // glue: this piece is a syllable that joins straight onto the next one
          if (keep.trim()) words.push({ t: secs(parts[i], parts[i + 1]), w: keep.trim(), glue: next !== undefined && !/\s$/.test(piece) && !/^\s/.test(next) });
        }
        body = words.map((w) => w.w + (w.glue ? "" : " ")).join("").trim();
        if (!words.length) words = null;
      } else {
        body = full.replace(/\s*[(（][^)）]*[)）]/g, "").replace(/\s+([,.!?])/g, "$1").replace(/\s+/g, " ").trim();
      }
      if (full && !body) return; // the line was nothing but an ad-lib
      if (stamps.length) stamps.forEach((m, k) => timed.push({ t: secs(m[1], m[2]), text: body, words: k ? null : words }));
      else if (body) plain.push({ t: 0, text: body, words: null });
    });
    return timed.length ? { lines: timed.sort((a, b) => a.t - b.t), synced: true } : { lines: plain, synced: false };
  }
  function renderLyrics() {
    const on = P.show.lyrics && (P.music.track === "custom" || P.music.track === "soundcloud");
    const key = on ? P.music.lyrics || "" : "";
    if (key !== lyKey) { lyKey = key; ly = parseLyrics(key); lyIdx = -2; }
    lyBox.hidden = !ly.lines.length;
  }
  // Swap the line on screen: the old one drifts out, the new one is built word by word.
  function showLine(i, start, end) {
    if (lyLine) { const old = lyLine; old.classList.add("out"); setTimeout(() => old.remove(), 600); }
    lyLine = null; lyWords = []; lyShown = -1;
    const line = i >= 0 ? ly.lines[i] : null;
    const real = line && line.words; // per-word times, when the lyrics carry them
    const words = real ? real.map((w) => w.w) : line ? line.text.split(" ").filter(Boolean) : [];
    if (!words.length) return;
    lyLine = el("p", "ly-line");
    lyLine.style.setProperty("--tilt", `${(((i * 7) % 5) - 2) * 0.8}deg`);
    // Without per-word times, pace the words across the line by their length,
    // without dragging a short line out over a long instrumental gap.
    const span = Math.max(0.4, Math.min(end - start, 0.9 + words.length * 0.55)) * 0.9;
    const total = words.reduce((n, w) => n + w.length + 2, 0);
    let acc = 0;
    lyWords = words.map((w, k) => {
      const e = el("span", "", w);
      e.style.setProperty("--r", `${((k * 13) % 7) - 3}deg`);
      lyLine.append(e);
      if (!(real && real[k].glue)) lyLine.append(" ");
      const at = real ? real[k].t : start + (span * acc) / total;
      acc += w.length + 2;
      return { e, at };
    });
    lyLine.dataset.end = (real ? real[real.length - 1].t + 1.2 : start + span) + 2.5;
    lyBox.append(lyLine);
  }
  addEventListener("resize", () => (lyIdx = -2));
  (function lyLoop() {
    requestAnimationFrame(lyLoop);
    const n = ly.lines.length, s = n ? songTime() : null;
    let idx = -1, t = 0, a = 0, b = 0;
    if (s) {
      t = s.t + (Number(P.music.lyricOffset) || 0);
      const at = (i) => (ly.synced ? ly.lines[i].t : s.d ? (i / n) * s.d : Infinity);
      for (let i = 0; i < n && at(i) <= t; i++) idx = i;
      if (idx >= 0) { a = at(idx); b = idx + 1 < n ? at(idx + 1) : a + 6; }
    }
    if (idx !== lyIdx) { lyIdx = idx; showLine(idx, a, b); }
    if (!lyLine) return;
    let shown = -1;
    for (let k = 0; k < lyWords.length && lyWords[k].at <= t; k++) shown = k;
    if (shown !== lyShown) {
      lyShown = shown;
      lyWords.forEach((w, k) => { w.e.classList.toggle("in", k <= shown); w.e.classList.toggle("now", k === shown); });
    }
    lyLine.classList.toggle("rest", t > +lyLine.dataset.end); // fade during long gaps
  })();

  // ── visualiser + beat-reactive CSS ────────────────────────
  const viz = $("viz"), vc = viz.getContext("2d");
  let grad, bassAvg = 0, lastViz = 0;
  (function drawViz(now) {
    const W = viz.width, H = viz.height, N = 16, bw = W / N;
    const live = analyser && playing && !sc;
    vc.clearRect(0, 0, W, H);
    vc.fillStyle = grad || "#fff";
    if (live) analyser.getByteFrequencyData(freq);
    for (let i = 0; i < N; i++) {
      const bin = Math.floor(Math.pow(i / N, 1.7) * 110);
      const v = live ? freq[bin] / 255
        : sc && playing ? 0.18 + 0.3 * Math.abs(Math.sin(now / 260 + i * 1.3) * Math.sin(now / 410 + i * 0.7))
        : 0.06 + 0.05 * Math.sin(now / 500 + i * 0.6);
      const h = Math.max(3, v * H); // total height; half goes above the middle, half below
      vc.fillRect(i * bw + 1.5, (H - h) / 2, bw - 3, h);
    }
    // react to hits, not sustained bass: compare the bass against its own slow average
    const bass = live ? (freq[0] + freq[1]) / 510 : 0;
    const dt = Math.min(250, now - lastViz); lastViz = now;
    bassAvg += (bass - bassAvg) * (1 - Math.exp(-dt / 400));
    const target = Math.min(1, Math.max(0, (bass - bassAvg) * 5 + bass * 0.2));
    level += (target - level) * (1 - Math.exp(-dt / (target > level ? 18 : 130)));
    root.style.setProperty("--beat", level.toFixed(3));
    requestAnimationFrame(drawViz);
  })(0);

  // ── apply: push the whole config onto the page ────────────
  const THEMES = {
    "Blood": ["#ff1a3c", "#ff6a00", "#ffffff"],
    "Violet": ["#8b5cf6", "#22d3ee", "#f5d0fe"],
    "Toxic": ["#39ff14", "#00ffa3", "#eaffea"],
    "Ice": ["#38bdf8", "#818cf8", "#ffffff"],
    "Gold": ["#fbbf24", "#f97316", "#fff7e0"],
    "Sakura": ["#fb7185", "#c084fc", "#ffffff"],
    "Mono": ["#ffffff", "#9ca3af", "#ffffff"],
    "Cyber": ["#ff2bd6", "#00e5ff", "#ffffff"],
    "Sunset": ["#ff5e62", "#ffb347", "#fff1d6"],
    "Ocean": ["#0ea5e9", "#14b8a6", "#e0f7ff"],
    "Emerald": ["#10b981", "#a3e635", "#ecfdf5"],
    "Royal": ["#7c3aed", "#fbbf24", "#f5f3ff"],
    "Lava": ["#ff3d00", "#ffd000", "#fff3c4"],
    "Bubblegum": ["#ff6ec7", "#7df9ff", "#fff0fa"],
    "Midnight": ["#3b5bff", "#9d4edd", "#dbe4ff"],
    "Peach": ["#ff9a76", "#ffd3b6", "#fffaf5"],
    "Mint": ["#5eead4", "#86efac", "#f0fdfa"],
    "Crimson": ["#dc143c", "#7a0019", "#ffd6dd"],
    "Vapor": ["#c77dff", "#ff8fab", "#caffff"],
    "Hazard": ["#facc15", "#ef4444", "#ffffff"],
    "Ghost": ["#cbd5e1", "#64748b", "#ffffff"],
    "Y2K": ["#ff5fd2", "#5ad8ff", "#f4eaff"],
    "Aqua": ["#3aa8ff", "#79e6ff", "#ffffff"],
    "Cotton": ["#ffb3d9", "#b5d8ff", "#fff7fb"],
    "Retro": ["#ff4fa3", "#7a5cff", "#ffe66d"],
    "Gothic": ["#b3122b", "#4a0a16", "#e8dcc8"],
    "Rose": ["#e11d74", "#9d174d", "#ffe4ef"],
    "Slate": ["#4f46e5", "#c7d2fe", "#111827"],
    "Sage": ["#5f8f6b", "#cfe3d3", "#14281b"],
  };
  // A cursor drawn as a small SVG in the page's colours. Returns the picture and where its "tip" is.
  function cursorSvg(kind, c1, c3) {
    const wrap = (inner, x = 12, y = 12) => ({ x, y, svg: `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'>${inner}</svg>` });
    const dot = `<circle cx='12' cy='12' r='1.5' fill='#fff'/>`;
    switch (kind) {
      case "dot": return wrap(`<circle cx='12' cy='12' r='5' fill='${c1}' stroke='#fff' stroke-width='1.5'/>`);
      case "ring": return wrap(`<circle cx='12' cy='12' r='8' fill='none' stroke='${c1}' stroke-width='2'/>${dot}`);
      case "target": return wrap(`<circle cx='12' cy='12' r='9' fill='none' stroke='${c1}' stroke-width='2'/><circle cx='12' cy='12' r='2.6' fill='${c3}'/>`);
      case "plus": return wrap(`<path d='M12 3v18M3 12h18' stroke='${c1}' stroke-width='2.4' stroke-linecap='round'/>${dot}`);
      case "diamond": return wrap(`<path d='M12 2 22 12 12 22 2 12Z' fill='none' stroke='${c1}' stroke-width='2' stroke-linejoin='round'/>${dot}`);
      case "square": return wrap(`<rect x='4' y='4' width='16' height='16' fill='none' stroke='${c1}' stroke-width='2'/>${dot}`);
      case "star": return wrap(`<path d='M12 1 14.600 9.400 23 12 14.600 14.600 12 23 9.400 14.600 1 12 9.400 9.400Z' fill='${c1}' stroke='#fff' stroke-width='1' stroke-linejoin='round'/>`);
      case "heart": return wrap(`<path d='M12 21C4 14.500 2 10.500 2 7.500 2 4.800 4 3 6.500 3 8.700 3 10.800 4.300 12 6.300 13.200 4.300 15.300 3 17.500 3 20 3 22 4.800 22 7.500 22 10.500 20 14.500 12 21Z' fill='${c1}' stroke='#fff' stroke-width='1.200' stroke-linejoin='round'/>`, 12, 20);
      case "orb": return wrap(`<defs><radialGradient id='g' cx='.35' cy='.3' r='.8'><stop offset='0' stop-color='#fff'/><stop offset='.35' stop-color='${c1}'/><stop offset='1' stop-color='${c1}' stop-opacity='.55'/></radialGradient></defs><circle cx='12' cy='12' r='8.500' fill='url(#g)' stroke='#fff' stroke-opacity='.8' stroke-width='1.200'/>`);
      case "dagger": return wrap(`<path d='M12 1.500 14 12.500 12 22.500 10 12.500Z' fill='${c1}' stroke='#000' stroke-opacity='.5' stroke-width='.8' stroke-linejoin='round'/><path d='M7 9.500h10' stroke='${c3}' stroke-width='2.200' stroke-linecap='round'/>`, 12, 3);
      case "arrow": return wrap(`<path d='M3.500 2.500v17l4.600-4.200 3.400 6.700 2.700-1.300-3.300-6.700h6.600Z' fill='${c1}' stroke='#fff' stroke-width='1.300' stroke-linejoin='round'/>`, 3, 2);
      default: return wrap(`<g stroke='${c1}' stroke-width='2'><path d='M12 1v7M12 16v7M1 12h7M16 12h7'/></g>${dot}`);
    }
  }
  const cursorCss = (kind, c1, c3) => {
    if (kind === "system") return "auto";
    if (kind === "none") return "none";
    const c = cursorSvg(kind, c1, c3);
    return `url("data:image/svg+xml,${encodeURIComponent(c.svg)}") ${c.x} ${c.y}, crosshair`;
  };
  function applyTheme() {
    const ok = (c, d) => (/^#[0-9a-f]{6}$/i.test(c) ? c : d);
    accent = [0, 1, 2].map((i) => ok((P.accent || [])[i], DEFAULTS.accent[i]));
    accent.forEach((c, i) => root.style.setProperty(`--c${i + 1}`, c));
    if (!JOIN) tintFavicon(accent[0]);
    const ck = (P.style || {}).cursor;
    const cc = (P.style || {}).customCursor;
    if (cc && /^\/api\/image\?v=[a-z0-9]+$/.test(String(cc.src)) && ck !== "none" && ck !== "system") { // the owner's own picture, kept small so every browser accepts it
      const w = Math.max(8, Math.min(64, Number(cc.w) || 32)), h = Math.max(8, Math.min(64, Number(cc.h) || 32));
      root.style.setProperty("--cursor", `url("${cc.src}") ${cc.hot === "c" ? Math.round(w / 2) : 0} ${cc.hot === "c" ? Math.round(h / 2) : 0}, auto`);
    } else root.style.setProperty("--cursor", cursorCss(STYLE_OPTS.cursor.some((o) => o[0] === ck) ? ck : "cross", accent[0], accent[2]));
    grad = vc.createLinearGradient(0, 0, 0, viz.height); // bright at the tips, main colour at the middle
    grad.addColorStop(0, accent[2]); grad.addColorStop(0.5, accent[0]); grad.addColorStop(1, accent[2]);
    bg.colors();
  }
  // The owner's full Discord details (including suggested links), loaded once they are known to be the owner.
  let discordFull = null, lastPresenceId = null;
  async function loadDiscord() {
    try {
      const r = await fetch(`/api/discord${Q}`);
      discordFull = r.ok ? await r.json() : {};
    } catch { discordFull = {}; }
    applyAll();
  }
  // Copies the switched-on Discord details over the page's own picture, name and status. The page's own
  // values are set aside in P._own and put back when a switch goes off, or before anything is saved.
  function syncApply(publicOnly) {
    const owner = !publicOnly && !!me.user && !me.mustChange && (me.admin || me.user === pageName);
    const d = (owner && discordFull && discordFull.linked ? discordFull : null) || P.discord || null, s = P.sync || {};
    const own = P._own || (P._own = {});
    const put = (key, value, active) => {
      if (active) { if (!(key in own)) own[key] = P[key]; P[key] = value; }
      else if (key in own) { P[key] = own[key]; delete own[key]; }
    };
    put("avatar", d && d.avatar, !!(s.pfp && d && d.avatar));
    put("displayName", d && d.name, !!(s.username && d && d.name));
    put("decoration", d && d.decoration, !!(s.decoration && d && d.decoration));
    put("discordId", d && (s.presence ? d.id : ""), !!(d && d.linked && (s.presence ? d.id : true)));
    if (!Object.keys(own).length) delete P._own;
    if (!publicOnly && P.discordId !== lastPresenceId) { lastPresenceId = P.discordId; loadPresence(); }
  }
  // The page as it should be stored: own picture, name and Discord ID back in place, nothing copied from Discord.
  function ownP() {
    const o = clone(P);
    if (o._own) Object.assign(o, o._own);
    delete o._own; delete o.discord;
    return o;
  }

  // ── readable colours: text, icons and fills follow what is actually on screen ──
  // Whatever the colours and background, text must stay readable: it flips to dark on a light backdrop, accent colours
  // that would vanish are moved toward light or dark, and text on an accent fill picks black or white.
  const { lin, rgbOf, lumHex, ratio, readable } = window.BioLib; // (public/lib.js)
  // [brightness, how opaque] of each card style, to work out what the text actually sits on
  const CARD_BEHIND = { glass: [0.002, 0.72], solid: [0.003, 1], outline: [0, 0.28], neon: [0.002, 0.72], soft: [0.007, 0.64], bare: [0, 0], aqua: [1, 0.24], bubble: [1, 0.1], gothic: [0.002, 0.95], paper: [1, 1] };
  const probe = document.createElement("canvas"); probe.width = 16; probe.height = 9;
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  const avgLum = (data) => { let sum = 0; for (let i = 0; i < data.length; i += 4) sum += 0.2126 * lin(data[i]) + 0.7152 * lin(data[i + 1]) + 0.0722 * lin(data[i + 2]); return sum / (data.length / 4); };
  let imgLum = null, imgLumFor = "";
  function measureImage() {
    const src = imageOn() ? imageSrc() : "";
    if (src === imgLumFor) return;
    imgLumFor = src; imgLum = null;
    if (!src) return;
    const i = new Image(); i.crossOrigin = "anonymous";
    i.onload = () => { try { pctx.clearRect(0, 0, 16, 9); pctx.drawImage(i, 0, 0, 16, 9); imgLum = avgLum(pctx.getImageData(0, 0, 16, 9).data); } catch { imgLum = 0.25; } contrastSoon(); };
    i.onerror = () => { imgLum = 0.25; contrastSoon(); }; // can't read it (another site's picture): assume middling
    i.src = src;
  }
  // How bright the page background is right now, from a tiny copy of the frame (and the picture behind it, if any).
  function backgroundLum() {
    let L = 0.02;
    try {
      pctx.globalCompositeOperation = "source-over"; pctx.fillStyle = "#000"; pctx.fillRect(0, 0, 16, 9);
      bg.snap(pctx, 16, 9);
      L = avgLum(pctx.getImageData(0, 0, 16, 9).data);
    } catch {}
    if (imageOn() && imgLum !== null) { const dim = Number((P.bgImage || {}).dim); L = Math.max(L, imgLum * Math.pow(Number.isFinite(dim) ? Math.min(1.5, Math.max(0, dim)) : 0.6, 2.2)); }
    return L;
  }
  const ink = { card: false, act: false, ly: false }; // true = dark text
  let contrastTimer = 0;
  function contrastSoon() { clearTimeout(contrastTimer); contrastTimer = setTimeout(applyContrast, 220); }
  function applyContrast() {
    measureImage();
    const st = P.style || {}, Lbg = backgroundLum();
    const kind = CARD_BEHIND[st.card] ? st.card : "glass";
    const behind = (k) => { const [lc, a] = CARD_BEHIND[k] || CARD_BEHIND.glass; return a * lc + (1 - a) * Lbg; };
    // dark text only when it is clearly the better choice, and back again only when light clearly is (no flicker on a borderline background)
    const pick = (cur, Yb) => { const light = ratio(0.89, Yb), dark = ratio(0.006, Yb); return cur ? !(light > dark * 1.15) : dark > light * 1.15; };
    const actKind = st.act && st.act !== "same" && CARD_BEHIND[st.act] ? st.act : kind;
    const Yc = behind(kind);
    ink.card = kind === "paper" ? false : pick(ink.card, Yc);
    ink.act = actKind === "paper" ? false : pick(ink.act, behind(actKind));
    ink.ly = pick(ink.ly, Lbg);
    const wrap = $("tilt");
    wrap.classList.toggle("ink-dark", ink.card);
    $("activity").classList.toggle("ink-dark", ink.act);
    $("lyrics").classList.toggle("ink-dark", ink.ly);
    wrap.style.setProperty("--icon-base", ink.card ? "invert(1)" : "none");
    // accent colours: one that reads on the page, one that reads on the settings panel, and black or white for text on it
    const a1 = accent[0], onLight = lumHex(a1) > 0.179;
    root.style.setProperty("--c1t", readable(a1, Yc, 2.6));
    root.style.setProperty("--c1p", readable(a1, 0.004, 3));
    root.style.setProperty("--c1l", readable(a1, 0.94, 3)); // the same, for a light settings panel
    root.style.setProperty("--on-c1", onLight ? "#000" : "#fff");
    root.style.setProperty("--icon-hover", onLight ? "invert(1)" : "none");
    // the name: its look is fine unless it would disappear into what is behind it
    const weak = ratio(lumHex(accent[0]), Yc) < 2.2 || ratio(lumHex(accent[1]), Yc) < 2.2, usesAccent = st.name === "gradient" || st.name === "outline";
    let fix = "";
    if (kind !== "paper") { if (ink.card && (!usesAccent || weak)) fix = "dark"; else if (!ink.card && usesAccent && weak) fix = "light"; }
    wrap.dataset.namefix = fix;
  }
  setInterval(() => { if (!document.hidden) applyContrast(); }, 4000); // animated backgrounds change brightness

  function applyAll() {
    syncApply();
    // The username is the page's address and the UID comes from the account; neither is a setting.
    P.username = pageName;
    if (pageUid !== null) P.uid = pageUid;
    applyTheme();
    bg.set(P.background);
    document.body.classList.toggle("no-scan", !P.fx.scan);
    document.body.classList.toggle("no-grain", !P.fx.grain);
    if (!P.fx.tilt) flat();
    root.style.setProperty("--scan", amount("amt", "scan"));
    root.style.setProperty("--grain", amount("amt", "grain"));
    root.style.setProperty("--glow", amount("amt", "glow"));
    root.style.setProperty("--react-amt", amount("amt", "react", 3));
    const blur = tv("blur", 40);
    const pic = $("bgimg");
    pic.hidden = !imageOn();
    if (imageOn()) {
      const dim = Number(P.bgImage.dim), soft = Number(P.bgImage.blur) || 0;
      pic.style.backgroundImage = `url("${imageSrc()}")`;
      pic.style.filter = `brightness(${Number.isFinite(dim) ? Math.max(0, Math.min(1.5, dim)) : 0.6}) blur(${Math.max(0, Math.min(40, soft))}px)`;
    }
    $("bg").style.filter = blur ? `blur(${blur}px)` : "";
    applyStyle();
    render();
    syncMusic();
    contrastSoon();
  }
  applyAll();

  // ── load saved settings, then run the splash ──────────────
  const remote = (JOIN ? Promise.resolve(null) : fetch(`/api/config${Q}`)).then((r) => (r ? r.json() : null)).then((d) => {
    if (d && d.user) pageName = d.user;
    if (d && d.config && typeof d.config.uid === "string") pageUid = d.config.uid;
    if (d && d.config) { P = fromSaved(d.config); applyAll(); }
  }).catch(() => {});
  // show the page once its saved look is applied (and the first frame drawn); never leave it hidden if the request is slow or fails
  const unboot = () => { if (root.classList.contains("booting")) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("booting"))); };
  remote.then(unboot); setTimeout(unboot, 2500);

  (async () => {
    await Promise.race([remote, sleep(1500)]);
    loadPresence();
    if (pendingLook && !EMBED && !JOIN) setTimeout(() => { if (panel.hidden) $("gear").click(); }, 900); // a shared-look link: open the editor so it can be loaded
    // Get the SoundCloud player ready now, so the click to enter can start it straight away
    // (browsers only allow sound to start during a click).
    if (P.music.track === "soundcloud" && !EMBED) { initAudio(); loadTrack(); }
    const boot = $("boot");
    const noSplash = location.hash === "#welcome" || EMBED; // the setup guide and examples never show an intro
    const noButton = P.show.enter === false; // the intro still plays, then the page appears by itself
    const kind = introKind();
    if (!reduced && kind !== "none" && !noSplash) {
      boot.classList.add(`intro-${kind}`);
      await INTROS[kind](boot);
      boot.classList.add("done");
      if (noButton) await sleep(250);
    } else boot.hidden = true;
    if (noSplash || noButton) { enterNow(false); return; } // no button: show the page straight away
    $("enter").classList.add("ready");
  })();

  function enterNow(clicked, x, y) {
    if (document.body.classList.contains("entered")) return;
    document.body.classList.add("entered");
    if (!reduced && clicked) burst(x || innerWidth / 2, y || innerHeight / 2, 80, 9);
    scramble();
    if (clicked) { setPlaying(true); return; }
    if (EMBED) return; // an example never starts sound
    // Browsers refuse to start sound until the visitor does something, so with no splash
    // the music starts on their first click or key press on the page.
    const start = (e) => {
      if (e.target && e.target.closest && e.target.closest("#panel, #dock, #mini, #play, #me")) return;
      removeEventListener("pointerdown", start, true); removeEventListener("keydown", start, true);
      if (!playing) setPlaying(true);
    };
    addEventListener("pointerdown", start, true); addEventListener("keydown", start, true);
  }
  $("enter").addEventListener("click", (e) => enterNow(true, e.clientX, e.clientY), { once: true });

  // Three random pages scroll upward on the left of the invite page, as examples of what a page can
  // look like. Each is the real page in a frame (so everything animates), in look-only embed mode.
  async function showcase(box, card) {
    if (innerWidth < 900) return;
    let people = [];
    try { people = (await (await fetch("/api/directory")).json()).people || []; } catch {}
    const real = people.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    if (!real.length) return;
    const side = el("div", "join-side"), track = el("div", "demo-track");
    side.append(track, el("div", "demo-cap", "Pages made here · click one to look around"));
    box.prepend(side);
    const src = (p) => `${p.uid === 1 ? "/" : `/${p.username}`}?embed=1`;
    const frame = (p, extra) => {
      const f = document.createElement("iframe");
      f.src = src(p); f.title = `@${p.username}'s page (example)`; f.tabIndex = -1;
      f.setAttribute("sandbox", "allow-scripts allow-same-origin"); // no popups, no leaving the frame
      f.setAttribute("referrerpolicy", "no-referrer");
      if (extra) f.className = extra;
      return f;
    };
    const FW = 1120, FH = 630, GAP = 10; // each example is a 16:9 window onto the page
    const sizeFor = (W, V) => { const fit = Math.round(((V / 2 - GAP) * FW) / FH); const w = Math.max(260, Math.min(W - 40, Math.max(520, fit))); return { w, h: Math.round((w * FH) / FW) }; };
    // as many examples as it takes for the column to stay full with only a small gap between them (repeating pages if need be)
    const count = Math.max(3, Math.ceil(side.clientHeight / (sizeFor(side.clientWidth, side.clientHeight).h + GAP)) + 1);
    const picks = Array.from({ length: count }, (_, i) => real[i % real.length]);
    let hover = false, speed = 1, zoomed = false, off = 0, w = 320, h = 270, pitch = 330;
    const items = picks.map((p) => {
      const d = el("div", "demo"); d.tabIndex = 0; d.setAttribute("role", "button"); d.setAttribute("aria-label", `Look around @${p.username}'s page`);
      d.append(frame(p, "demo-frame"), el("span", "demo-label", `@${p.username}`));
      d.addEventListener("click", () => zoom(p, d));
      d.addEventListener("pointerenter", () => (hover = true)); d.addEventListener("pointerleave", () => (hover = false)); // the scroll only pauses over an example
      d.addEventListener("keydown", (e) => { if (e.key === "Enter") zoom(p, d); });
      track.append(d);
      return d;
    });
    const layout = () => {
      const V = side.clientHeight, W = side.clientWidth;
      ({ w, h } = sizeFor(W, V));
      pitch = Math.max(h + GAP, Math.ceil(V / (items.length - 1)) + 2); // keeps the wrap-around out of sight // keeps the wrap-around out of sight
      items.forEach((d) => { d.style.width = `${w}px`; d.style.height = `${h}px`; d.firstChild.style.transform = `scale(${w / FW})`; });
    };
    layout(); addEventListener("resize", layout);
    let last = performance.now();
    const tick = (now) => {
      if (!box.isConnected) return;
      const dt = Math.min(64, now - last); last = now;
      const L = items.length * pitch;
      speed += ((hover || zoomed || reduced ? 0 : 1) - speed) * Math.min(1, dt / 160); // eases to a stop and back
      off = (off + dt * 0.03 * speed) % L;
      // Items are only moved with transforms, never re-inserted, so the frames never reload.
      items.forEach((d, i) => { const y = ((((i * pitch - off) % L) + L) % L) - pitch; d.style.transform = `translate(-50%, ${y.toFixed(1)}px)`; });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Click: the example grows out of its place to a centred window of 75% of the screen, still live,
    // and the invitation slides up or down onto that window's top or bottom edge.
    function zoom(p, srcEl) {
      if (zoomed) return;
      zoomed = true;
      const dim = el("div", "demo-dim"), z = el("div", "demo-zoom"), back = el("button", "btn demo-back", "← Back"); back.type = "button";
      z.append(frame(p, "demo-big"), back, el("span", "demo-note", "Example only · its links are switched off"));
      box.append(dim, z);
      const toItem = () => {
        const r0 = srcEl.getBoundingClientRect(), r1 = z.getBoundingClientRect();
        z.style.transform = `translate(${r0.left - r1.left}px, ${r0.top - r1.top}px) scale(${r0.width / r1.width}, ${r0.height / r1.height})`;
        return r0;
      };
      z.style.transition = "none";
      const r0 = toItem();
      void z.offsetWidth; z.style.transition = "";
      // Clicked in the upper half: the invitation goes to the bottom edge, otherwise to the top edge.
      const r1 = { top: box.clientHeight * 0.125, bottom: box.clientHeight * 0.875 }, H = box.clientHeight, hc = card.offsetHeight / 2;
      const edge = r0.top + r0.height / 2 < H / 2 ? r1.bottom : r1.top;
      card.style.transform = `translateY(${Math.min(H - hc - 10, Math.max(hc + 10, edge)) - H / 2}px)`;
      let opened = false;
      const open = () => { if (opened) return; opened = true; z.classList.add("on"); dim.classList.add("on"); z.style.transform = "none"; };
      requestAnimationFrame(() => requestAnimationFrame(open)); setTimeout(open, 80); // the timer covers a page whose frames are paused
      let closing = false;
      const close = () => {
        if (closing) return; closing = true;
        z.classList.remove("on"); z.classList.add("out"); dim.classList.remove("on");
        toItem(); card.style.transform = "";
        removeEventListener("keydown", esc);
        setTimeout(() => { z.remove(); dim.remove(); zoomed = false; }, 520);
      };
      const esc = (e) => { if (e.key === "Escape") close(); };
      back.addEventListener("click", close); dim.addEventListener("click", close); addEventListener("keydown", esc);
      back.focus();
    }
  }

  // ── invite page: three short steps, then straight into the welcome guide ──
  async function runJoin() {
    const box = el("div", "join"), main = el("div", "join-main"), card = el("div", "join-card");
    main.append(card); box.append(main); document.body.append(box);
    const say = (title, text, ...kids) => card.replaceChildren(el("h2", "", title), ...(text ? [el("p", "muted", text)] : []), ...kids);
    say("One moment…", "Checking your invite.");
    let info;
    try {
      const r = await fetch(`/api/invite?t=${JOIN}`);
      info = await r.json().catch(() => ({}));
      if (!r.ok || !info.valid) {
        const why = info.reason === "used" ? "This invite has already been used." : info.reason === "expired" ? "This invite has expired." : "This invite link isn't valid.";
        say("Invite unavailable", `${why} Ask for a new one.`);
        return;
      }
    } catch { say("Can't reach the site", "Check your connection and reload."); return; }
    showcase(box, card); // examples on the left, now that the invite is known to be good
    const state = { name: "", password: "" };
    const dots = (n) => { const d = el("div", "steps"); ["Welcome", "Username", "Password"].forEach((l, i) => d.append(el("span", i === n ? "on" : i < n ? "done" : "", `${i + 1}`))); return d; };
    const nav = (okLabel, onNext, onBack) => {
      const next = el("button", "btn primary", okLabel); next.type = "submit";
      const items = [next];
      if (onBack) { const b = el("button", "btn", "Back"); b.type = "button"; b.addEventListener("click", onBack); items.unshift(b); }
      return pair(...items);
    };
    const form = (n, title, text, fields, okLabel, onNext, onBack) => {
      const f = el("form", "join-form"), msg = el("p", "status-line");
      f.append(dots(n), el("h2", "", title), el("p", "muted", text), ...fields, nav(okLabel, onNext, onBack), msg);
      f.addEventListener("submit", async (e) => {
        e.preventDefault(); msg.textContent = ""; msg.className = "status-line";
        try { const err = await onNext(); if (err) { msg.textContent = err; msg.className = "status-line bad"; } }
        catch { msg.textContent = "Network error."; msg.className = "status-line bad"; }
      });
      card.replaceChildren(f);
      if (fields[0] && fields[0].focus) fields[0].focus();
    };
    const welcome = () => form(0, `You're invited to ${info.host}`, `${info.note ? `Invite for ${info.note}. ` : ""}Make your own page in about a minute: pick a username, set a password, then style it your way.`, [], "Let's go", () => step1());
    const step1 = () => {
      const name = field("text", "username", "username"); name.value = state.name; name.maxLength = 20;
      const url = el("small", "url-preview", ""); const show = () => (url.textContent = `${info.host}/${name.value.trim().toLowerCase() || "username"}`); show();
      name.addEventListener("input", show);
      form(1, "Choose a username", "This becomes your page's address. Letters, numbers and _ only (2–20).", [name, url], "Next", () => {
        const v = name.value.trim().toLowerCase().replace(/^@/, "");
        if (!/^[a-z0-9_]{2,20}$/.test(v)) return "Usernames are 2–20 characters: letters, numbers or _.";
        state.name = v; step2();
      }, welcome);
    };
    const step2 = () => {
      const a = field("password", "password (8+ characters)", "new-password"), b = field("password", "repeat it", "new-password");
      form(2, "Set a password", "You'll use it to log in and edit your page. Nobody else sees it.", [a, b], "Create my page", async () => {
        if (a.value.length < 8) return "Use at least 8 characters.";
        if (a.value !== b.value) return "The two passwords don't match.";
        const r = await api("/api/join", "POST", { token: JOIN, name: state.name, password: a.value });
        const d = await r.json().catch(() => ({}));
        if (r.status === 409) { step1(); setTimeout(() => { const m = card.querySelector(".status-line"); if (m) { m.textContent = d.error; m.className = "status-line bad"; } }, 0); return ""; }
        if (!r.ok) return d.error || "Could not create the account.";
        say("Welcome!", "Taking you to your new page…");
        location.replace(`/${d.user}#welcome`);
      }, step1);
    };
    welcome();
  }
  if (JOIN) runJoin();

  if (EMBED) {
    // Links, buttons and forms do nothing in an example, whatever the visitor presses.
    document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("a, button, input, summary")) { e.preventDefault(); e.stopPropagation(); } }, true);
    document.addEventListener("submit", (e) => e.preventDefault(), true);
    document.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }, true);
  }

  // ── account: who is logged in ─────────────────────────────
  const mayEdit = () => !!me.user && !me.mustChange && (me.admin || me.user === pageName);
  // Picture and name in the top-right corner while logged in; nothing when logged out.
  function drawMe() {
    const chip = $("me");
    chip.hidden = !me.user;
    $("admin").hidden = !me.admin;
    if (!me.user) return;
    const mine = me.user === pageName; // on your own page, follow unsaved edits live
    const name = (mine ? P.displayName || P.username : me.displayName) || me.user;
    const pic = mine ? P.avatar : me.avatar === null && me.user === OWNER ? window.PROFILE.avatar : me.avatar;
    chip.href = me.user === OWNER ? "/" : `/${me.user}`;
    chip.title = `Logged in as @${me.user}`;
    $("me-name").textContent = name;
    const av = $("me-pic");
    av.textContent = ""; av.style.backgroundImage = "";
    if (pic) av.style.backgroundImage = `url("${String(pic).replace(/["\\\n\r]/g, "")}")`;
    else av.textContent = name[0];
  }
  (EMBED ? Promise.resolve({ user: null }) : fetch("/api/me").then((r) => r.json())).then(async (d) => {
    if (!d || !d.user) return;
    me = d; drawMe();
    if (location.hash === "#welcome" && mayEdit()) { await remote; runWelcome(); }
    await remote; await sleep(2500); // let the saved settings and the background settle first
    if (mayEdit()) loadDiscord();
    if (mayEdit() && /^#discord=/.test(location.hash)) {
      discordNote = decodeURIComponent(location.hash.slice(9));
      history.replaceState(null, "", location.pathname);
      activeTab = "discord"; await remote; openPanel();
    }
    if (mayEdit() && (await previewMissing())) savePreview();
  }).catch(() => {});
  async function logout() {
    try { await api("/api/logout", "POST"); } catch {}
    me = { user: null }; setups = []; setupsLoaded = false; news.loaded = false; news.seen = {}; news.items = new Set();
    drawMe();
    panel.hidden = true;
  }

  // ── colours from a picture: the three accent colours (main, secondary, highlight) ──
  const hslToHex = (h, s, l) => {
    h = ((h % 360) + 360) % 360; s = Math.min(1, Math.max(0, s)); l = Math.min(1, Math.max(0, l));
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return "#" + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  };
  const rgbToHsl = (r, g, b) => {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1)), h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  };
  // Looks at the colours that make up most of the picture, weighting lively ones over greys, and picks a main colour, one that
  // differs from it, and a light highlight. Returns three #rrggbb colours, or null for a picture with no colour to speak of.
  function paletteFrom(img) {
    const N = 48, c = document.createElement("canvas"); c.width = c.height = N;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data, bins = new Map();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
      if (l < 0.12 || l > 0.93 || s < 0.18) continue; // near black, near white or grey: not a colour to build a theme on
      const key = Math.round(h / 20) % 18, b = bins.get(key) || { n: 0, w: 0, h: 0, hx: 0, hy: 0, s: 0, l: 0 };
      const w = 0.25 + s; // lively colours count for more
      b.n++; b.w += w; b.hx += Math.cos((h * Math.PI) / 180) * w; b.hy += Math.sin((h * Math.PI) / 180) * w; b.s += s * w; b.l += l * w;
      bins.set(key, b);
    }
    const list = [...bins.values()].map((b) => ({ w: b.w, h: ((Math.atan2(b.hy, b.hx) * 180) / Math.PI + 360) % 360, s: b.s / b.w, l: b.l / b.w })).sort((a, b) => b.w - a.w);
    if (!list.length) return null;
    const main = list[0], dist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    const other = list.slice(1).find((x) => dist(x.h, main.h) >= 35 && x.w > main.w * 0.15);
    const c1 = hslToHex(main.h, Math.max(0.55, Math.min(0.95, main.s)), Math.min(0.68, Math.max(0.52, main.l)));
    const c2 = other ? hslToHex(other.h, Math.max(0.45, Math.min(0.9, other.s)), Math.min(0.6, Math.max(0.38, other.l))) : hslToHex(main.h + 40, 0.6, 0.45);
    const c3 = hslToHex(main.h, 0.75, 0.9);
    return [c1, c2, c3];
  }
  // The little "af" on the browser tab, tinted to the page's main colour: the same picture, with every visible pixel recoloured.
  let favSrc = null, favFor = "";
  async function tintFavicon(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color) || favFor === color) return;
    favFor = color;
    try {
      favSrc = favSrc || (await loadImage("/favicon.png"));
      if (!favSrc) return;
      const c = document.createElement("canvas"), w = (c.width = favSrc.naturalWidth || 64), h = (c.height = favSrc.naturalHeight || 64), g = c.getContext("2d");
      g.drawImage(favSrc, 0, 0, w, h);
      g.globalCompositeOperation = "source-atop";
      const grad = g.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, color); grad.addColorStop(1, color);
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      document.querySelectorAll('link[rel="icon"]').forEach((l) => l.remove());
      const l = document.createElement("link"); l.rel = "icon"; l.type = "image/png"; l.href = c.toDataURL("image/png");
      document.head.append(l);
    } catch {}
  }

  // ── link preview: a picture of this page for Discord and other embeds ──
  const loadImage = (src) => new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    if (/^https?:/i.test(src)) img.crossOrigin = "anonymous"; // without this a foreign picture would block saving the canvas
    img.onload = () => resolve(img); img.onerror = () => resolve(null);
    img.src = src;
  });
  // The card is drawn from the page's own choices: card style, corner roundness, picture shape and ring, name effect, fonts
  // (including an uploaded one), button style and the first few link buttons, so the picture matches what visitors see.
  async function makePreview() {
    const W = 1200, H = 630, c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = W; c.height = H;
    const st = P.style || {}, pick = (k) => (STYLE_OPTS[k].some((o) => o[0] === st[k]) ? st[k] : DEFAULTS.style[k]);
    const cardK = pick("card"), nameK = pick("card") === "paper" ? "plain" : pick("name"), // the paper card always uses plain text
       linkK = pick("links"), ringK = pick("ring"), avK = pick("avatar");
    const cover = (img) => { const k = Math.max(W / img.width, H / img.height); x.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k); };
    // fonts: the chosen ones, waited for (a page being drawn for someone else may not have loaded them yet)
    const famOf = (n, d) => (n === CUSTOM_FONT && customFontSrc(st) ? (loadCustomFont(customFontSrc(st)), "BioCustom") : useFont(n) ? n : d);
    const nameFam = famOf(st.nameFont, "Space Grotesk"), bodyFam = famOf(st.bodyFont, "JetBrains Mono");
    for (const [fam, w] of [[nameFam, 700], [bodyFam, 700], [bodyFam, 400]]) {
      for (let i = 0; i < 15; i++) { let got = []; try { got = await document.fonts.load(`${w} 24px "${fam}"`); } catch {} if (got.length || FONTS[fam] === undefined && fam !== "BioCustom") break; await sleep(200); }
    }
    const nameFont = (px) => `700 ${px}px "${nameFam}", sans-serif`, bodyFont = (w, px) => `${w} ${px}px "${bodyFam}", monospace`;
    x.fillStyle = "#050505"; x.fillRect(0, 0, W, H);
    if (imageOn()) {
      const pic = await loadImage(imageSrc());
      if (pic) { const dim = Number(P.bgImage.dim); x.filter = `brightness(${Number.isFinite(dim) ? dim : 0.6})`; cover(pic); x.filter = "none"; }
    }
    bg.snap(x, W, H);
    const [c1, c2, c3] = accent, sh = P.show, light = cardK === "paper";
    const text = light ? "#14161a" : "#f2f2f2", dim = light ? "rgba(20,22,26,.58)" : "rgba(242,242,242,.6)", line = light ? "rgba(20,22,26,.12)" : "rgba(255,255,255,.14)";
    const lighter = (h) => { const v = parseInt(String(h).replace("#", ""), 16) || 0, f = (s) => Math.round(((v >> s) & 255) * 0.55 + 255 * 0.45); return `rgb(${f(16)},${f(8)},${f(0)})`; };
    const onC1 = lumHex(c1) > 0.4 ? "#000" : "#fff";
    const rr = (px, py, w, h, r) => { x.beginPath(); x.roundRect(px, py, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };
    const S = 1.2, rCard = radius(st.rCard, 4, 48) * S, rBtn = radius(st.rBtn, 2, 32) * S, rAv = radius(st.rAv, 50, 50);
    // what goes on the card, so its height can follow
    const name = P.displayName || P.username || "?";
    const showAv = !!sh.avatar, showUid = !!(sh.uid && P.uid), showHandle = !!(sh.handle && P.username);
    const line1 = sh.bio ? (P.bio || []).find(Boolean) : "";
    const allLinks = sh.links ? (P.links || []).filter((l) => l && l.title) : [];
    const R = 54, cw = 560;
    const base = 26 + (showUid ? 14 : 0) + (showAv ? R * 2 + 32 : 40) + 76 + (showHandle ? 32 : 0) + (line1 ? 32 : 0) + 22;
    let nLinks = Math.min(3, allLinks.length);
    while (nLinks > 0 && base + 14 + nLinks * 58 > 584) nLinks--;
    const ch = base + (nLinks ? 14 + nLinks * 58 : 0), cx = (W - cw) / 2, cy = Math.round((H - ch) / 2);
    // the card itself, in its style
    const hideCorners = ["soft", "bare", "aqua", "bubble", "paper"].includes(cardK) || st.corners === false;
    x.save();
    if (cardK === "bare") { /* nothing behind the content */ }
    else if (cardK === "paper") { x.shadowColor = "rgba(15,23,42,.45)"; x.shadowBlur = 50; x.shadowOffsetY = 18; x.fillStyle = "#fff"; rr(cx, cy, cw, ch, rCard); x.fill(); x.shadowColor = "transparent"; x.strokeStyle = "rgba(0,0,0,.08)"; x.lineWidth = 1; x.stroke(); }
    else if (cardK === "aqua") {
      const g = x.createLinearGradient(0, cy, 0, cy + ch); g.addColorStop(0, "rgba(255,255,255,.34)"); g.addColorStop(0.46, "rgba(255,255,255,.10)"); g.addColorStop(1, hexA(c1, 0.3));
      x.shadowColor = c1; x.shadowBlur = 60; x.fillStyle = "rgba(8,12,20,.45)"; rr(cx, cy, cw, ch, rCard); x.fill(); x.shadowColor = "transparent"; x.fillStyle = g; x.fill();
      x.strokeStyle = "rgba(255,255,255,.65)"; x.lineWidth = 1.5; x.stroke();
      const gl = x.createLinearGradient(0, cy, 0, cy + ch * 0.34); gl.addColorStop(0, "rgba(255,255,255,.45)"); gl.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = gl; rr(cx + cw * 0.03, cy + ch * 0.015, cw * 0.94, ch * 0.34, rCard); x.fill();
    } else if (cardK === "bubble") {
      const g = x.createLinearGradient(cx, cy, cx + cw * 0.6, cy + ch); g.addColorStop(0, "rgba(255,255,255,.22)"); g.addColorStop(0.55, "rgba(255,255,255,.05)"); g.addColorStop(1, hexA(c2, 0.28));
      x.shadowColor = c1; x.shadowBlur = 50; x.fillStyle = "rgba(8,10,18,.4)"; rr(cx, cy, cw, ch, rCard); x.fill(); x.shadowColor = "transparent"; x.fillStyle = g; x.fill();
      x.strokeStyle = hexA(c1, 0.6); x.lineWidth = 4; rr(cx - 5, cy - 5, cw + 10, ch + 10, rCard + 5); x.stroke();
      x.strokeStyle = "rgba(255,255,255,.8)"; x.lineWidth = 2.5; rr(cx, cy, cw, ch, rCard); x.stroke();
      x.strokeStyle = hexA(c1, 0.45); x.lineWidth = 3; rr(cx + 4, cy + 4, cw - 8, ch - 8, Math.max(0, rCard - 4)); x.stroke();
    } else if (cardK === "gothic") {
      const g = x.createLinearGradient(0, cy, 0, cy + ch); g.addColorStop(0, "rgba(14,6,8,.94)"); g.addColorStop(1, "rgba(6,3,4,.97)");
      x.shadowColor = c1; x.shadowBlur = 40; x.fillStyle = g; rr(cx, cy, cw, ch, rCard); x.fill(); x.shadowColor = "transparent";
      x.strokeStyle = hexA(c1, 0.75); x.lineWidth = 1.5; x.stroke();
      x.strokeStyle = hexA(c1, 0.55); x.lineWidth = 1; rr(cx + 6, cy + 6, cw - 12, ch - 12, Math.max(0, rCard - 4)); x.stroke();
    } else {
      const fill = { glass: "rgba(6,6,8,.78)", solid: "#0b0b0f", outline: "rgba(0,0,0,.28)", neon: "rgba(6,6,8,.78)", soft: "rgba(18,18,24,.64)" }[cardK] || "rgba(6,6,8,.78)";
      if (cardK !== "outline") { x.shadowColor = c1; x.shadowBlur = cardK === "neon" ? 60 : cardK === "soft" ? 44 : 70; }
      x.fillStyle = fill; rr(cx, cy, cw, ch, rCard); x.fill(); x.shadowColor = "transparent";
      if (cardK === "outline" || cardK === "neon") { x.strokeStyle = c1; x.lineWidth = cardK === "neon" ? 3 : 1.5; x.stroke(); }
      else if (cardK === "glass" || cardK === "solid") { const edge = x.createLinearGradient(cx, cy, cx + cw, cy + ch); edge.addColorStop(0, c1); edge.addColorStop(0.5, "rgba(255,255,255,.08)"); edge.addColorStop(1, c2); x.strokeStyle = edge; x.lineWidth = 2; x.stroke(); }
    }
    x.restore();
    if (!hideCorners) { // corner brackets
      x.save(); x.strokeStyle = c3; x.lineWidth = 3;
      [[cx - 6, cy - 6, 1, 1], [cx + cw + 6, cy - 6, -1, 1], [cx - 6, cy + ch + 6, 1, -1], [cx + cw + 6, cy + ch + 6, -1, -1]]
        .forEach(([px, py, dx, dy]) => { x.beginPath(); x.moveTo(px + 20 * dx, py); x.lineTo(px, py); x.lineTo(px, py + 20 * dy); x.stroke(); });
      x.restore();
    }
    x.textBaseline = "middle";
    if (showUid) {
      x.font = bodyFont(800, 15);
      const t = `UID ${P.uid}`, tw = x.measureText(t).width + 16;
      x.fillStyle = c1; x.fillRect(cx + 26, cy + 22, tw, 24);
      x.fillStyle = onC1; x.textAlign = "left"; x.fillText(t, cx + 34, cy + 35);
    }
    // picture: round, rounded or hexagon, with its ring
    let top = cy + 26 + (showUid ? 14 : 0);
    if (showAv) {
      const ax = W / 2, ay = top + R;
      const shape = (pad) => {
        const r = R + pad;
        if (avK === "hex") { x.beginPath(); [[0.5, 0], [0.93, 0.25], [0.93, 0.75], [0.5, 1], [0.07, 0.75], [0.07, 0.25]].forEach(([u, v], i) => (i ? x.lineTo : x.moveTo).call(x, ax - r + u * 2 * r, ay - r + v * 2 * r)); x.closePath(); }
        else rr(ax - r, ay - r, r * 2, r * 2, r * 2 * (rAv / 100));
      };
      if (ringK !== "none") {
        x.save(); x.shadowColor = c1; x.shadowBlur = 30; shape(5);
        if (ringK === "solid") x.fillStyle = c1; else { const g = x.createLinearGradient(ax - R, ay - R, ax + R, ay + R); g.addColorStop(0, c1); g.addColorStop(1, c2); x.fillStyle = g; }
        x.fill(); x.restore();
      }
      x.save(); shape(0); x.clip();
      x.fillStyle = "#0a0a0a"; x.fillRect(ax - R, ay - R, R * 2, R * 2);
      const av = await loadImage(P.avatar);
      if (av) { const k = Math.max((R * 2) / av.width, (R * 2) / av.height); x.drawImage(av, ax - (av.width * k) / 2, ay - (av.height * k) / 2, av.width * k, av.height * k); }
      else { x.fillStyle = c1; x.font = nameFont(60); x.textAlign = "center"; x.fillText(name[0], ax, ay + 3); }
      x.restore();
      if (P.decoration) { const dec = await loadImage(P.decoration); if (dec) x.drawImage(dec, ax - R * 1.2, ay - R * 1.2, R * 2.4, R * 2.4); }
      top = ay + R + 22;
    } else top += 40;
    // name in the chosen effect, shrunk to fit
    x.textAlign = "center";
    let size = 64;
    do { x.font = nameFont(size); size -= 4; } while (x.measureText(name).width > cw - 60 && size > 26);
    const ny = top + 32, nw = x.measureText(name).width;
    x.save();
    if (nameK === "outline") { x.shadowColor = c1; x.shadowBlur = 22; x.strokeStyle = c3; x.lineWidth = 2; x.strokeText(name, W / 2, ny); }
    else {
      const grad = (stops, vertical = true) => { const g = vertical ? x.createLinearGradient(0, ny - 30, 0, ny + 30) : x.createLinearGradient(W / 2 - nw / 2, 0, W / 2 + nw / 2, 0); stops.forEach(([o, col]) => g.addColorStop(o, col)); return g; };
      if (nameK === "gradient") { x.shadowColor = hexA(c1, 0.5); x.shadowBlur = 18; x.fillStyle = grad([[0, c1], [1, c2]], false); }
      else if (nameK === "chrome") { x.shadowColor = "rgba(0,0,0,.6)"; x.shadowOffsetY = 2; x.fillStyle = grad([[0.18, "#fff"], [0.5, "#8a8a96"], [0.55, "#fff"], [1, "#b9b9c4"]]); }
      else if (nameK === "gloss") { x.shadowColor = "rgba(0,50,110,.45)"; x.shadowBlur = 4; x.shadowOffsetY = 2; x.fillStyle = grad([[0, "#fff"], [0.46, "#fff"], [0.52, c1], [1, c1]]); }
      else if (nameK === "plain") x.fillStyle = text;
      else if (nameK === "shadow") { x.shadowColor = hexA(c1, 0.35); x.shadowBlur = 10; x.shadowOffsetY = 4; x.fillStyle = text; }
      else { x.shadowColor = c1; x.shadowBlur = 26; x.fillStyle = light ? text : grad([[0.35, "#fff"], [1, "#b9b9c4"]]); } // glow
      x.fillText(name, W / 2, ny);
    }
    x.restore();
    top += 78;
    if (showHandle) {
      x.font = bodyFont(800, 18); x.fillStyle = dim; x.textAlign = "center";
      x.fillText([`@${P.username}`, P.tagline].filter(Boolean).join("  //  ").slice(0, 44), W / 2, top);
      top += 32;
    }
    if (line1) {
      x.font = bodyFont(400, 19);
      let t = line1; while (x.measureText(`> ${t}`).width > cw - 60 && t.length > 4) t = `${t.slice(0, -2).trimEnd()}…`;
      const tw = x.measureText(`> ${t}`).width;
      x.textAlign = "left"; x.fillStyle = c1; x.fillText(">", W / 2 - tw / 2, top);
      x.fillStyle = text; x.fillText(` ${t}`, W / 2 - tw / 2 + x.measureText(">").width, top);
      top += 32;
    }
    // the first few link buttons, in the chosen button style
    if (nLinks) {
      top += 2;
      const icons = await Promise.all(allLinks.slice(0, nLinks).map((l) => loadImage(l.icon ? iconUrl(l.icon) : "")));
      for (let i = 0; i < nLinks; i++) {
        const l = allLinks[i], bx = cx + 28, bw = cw - 56, bh = 48, by = top + i * 58;
        const darkText = linkK === "solid" ? onC1 === "#000" : false;
        x.save();
        if (linkK === "outline") { x.strokeStyle = c1; x.lineWidth = 1.5; rr(bx, by, bw, bh, rBtn); x.stroke(); }
        else if (linkK === "solid") { x.fillStyle = c1; rr(bx, by, bw, bh, rBtn); x.fill(); }
        else if (linkK === "ghost") { x.strokeStyle = line; x.lineWidth = 1; x.beginPath(); x.moveTo(bx, by + bh); x.lineTo(bx + bw, by + bh); x.stroke(); }
        else if (linkK === "gel") {
          const g = x.createLinearGradient(0, by, 0, by + bh); g.addColorStop(0, lighter(c1)); g.addColorStop(0.48, c1); g.addColorStop(0.52, hexA(c1, 0.78)); g.addColorStop(1, c1);
          x.shadowColor = c1; x.shadowBlur = 12; x.fillStyle = g; rr(bx, by, bw, bh, rBtn); x.fill(); x.shadowColor = "transparent";
          x.strokeStyle = "rgba(0,0,0,.35)"; x.lineWidth = 1; x.stroke();
          x.fillStyle = "rgba(255,255,255,.35)"; rr(bx + 3, by + 2, bw - 6, bh * 0.45, Math.max(0, rBtn - 2)); x.fill();
        } else if (linkK === "bevel") {
          x.fillStyle = "rgba(255,255,255,.14)"; rr(bx, by, bw, bh, rBtn); x.fill();
          x.lineWidth = 2; x.strokeStyle = "rgba(0,0,0,.55)"; rr(bx, by, bw, bh, rBtn); x.stroke();
          x.strokeStyle = "rgba(255,255,255,.7)"; x.beginPath(); x.moveTo(bx + 1, by + bh - 1); x.lineTo(bx + 1, by + 1); x.lineTo(bx + bw - 1, by + 1); x.stroke();
        } else if (linkK === "plain") { x.fillStyle = light ? "rgba(20,22,26,.06)" : "rgba(255,255,255,.07)"; rr(bx, by, bw, bh, rBtn); x.fill(); x.strokeStyle = line; x.lineWidth = 1; x.stroke(); }
        else { x.fillStyle = light ? "rgba(20,22,26,.04)" : "rgba(255,255,255,.04)"; rr(bx, by, bw, bh, rBtn); x.fill(); x.strokeStyle = line; x.lineWidth = 1; x.stroke(); x.fillStyle = c1; x.fillRect(bx, by + Math.min(rBtn, 8) * 0.4, 3, bh - Math.min(rBtn, 8) * 0.8); } // slide fill
        // icon, title, arrow
        const tcol = linkK === "solid" ? onC1 : linkK === "gel" ? "#fff" : text;
        x.fillStyle = linkK === "solid" ? (darkText ? "rgba(0,0,0,.14)" : "rgba(255,255,255,.2)") : linkK === "gel" ? "rgba(255,255,255,.22)" : light ? "rgba(20,22,26,.05)" : "rgba(255,255,255,.07)";
        rr(bx + 8, by + 7, 34, 34, rBtn * 0.6); x.fill();
        if (icons[i]) { x.save(); if (light || darkText) x.filter = "invert(1)"; x.drawImage(icons[i], bx + 16, by + 15, 18, 18); x.restore(); }
        x.font = bodyFont(700, 17); x.textAlign = "left"; x.fillStyle = tcol;
        let tt = String(l.title); while (x.measureText(tt).width > bw - 120 && tt.length > 3) tt = `${tt.slice(0, -2).trimEnd()}…`;
        x.fillText(tt, bx + 54, by + bh / 2 + 1);
        x.textAlign = "right"; x.fillStyle = linkK === "solid" ? onC1 : dim; x.fillText("↗", bx + bw - 14, by + bh / 2 + 1);
        x.restore();
      }
    }
    return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.9));
  }
  // Best effort: a missing preview only means link embeds fall back to the profile picture.
  // Just the background, as a wide strip, for the row behind each person on /users.
  async function makeBgThumb() {
    const W = 960, H = 240, c = document.createElement("canvas"), x = c.getContext("2d");
    c.width = W; c.height = H;
    x.fillStyle = "#050505"; x.fillRect(0, 0, W, H);
    if (imageOn()) {
      const pic = await loadImage(imageSrc());
      if (pic) {
        const k = Math.max(W / pic.width, H / pic.height), dim = Number(P.bgImage.dim);
        x.filter = `brightness(${Number.isFinite(dim) ? dim : 0.6})`;
        x.drawImage(pic, (W - pic.width * k) / 2, (H - pic.height * k) / 2, pic.width * k, pic.height * k);
        x.filter = "none";
      }
    }
    bg.snap(x, W, H);
    return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.78));
  }
  // Every picture the site keeps about a page, drawn from the page's own look. To add another kind
  // (one more image for some new feature), add it here: it is then saved with the page, created for
  // pages that lack it, and included when the admin regenerates previews.
  const PREVIEW_KINDS = [
    { label: "link preview", path: "/api/preview", make: () => makePreview() },
    { label: "list background", path: "/api/bgthumb", make: () => makeBgThumb() },
  ];
  async function putPreview(kind, user) {
    const blob = await kind.make();
    if (!blob) throw new Error(`could not draw the ${kind.label}`);
    const r = await fetch(`${kind.path}${user ? `?u=${encodeURIComponent(user)}` : Q}`, { method: "PUT", headers: { "content-type": blob.type || "image/jpeg" }, body: blob });
    if (!r.ok) throw new Error(`${kind.label}: ${(await r.json().catch(() => ({}))).error || r.status}`);
  }
  async function savePreview() {
    try { for (const k of PREVIEW_KINDS) await putPreview(k); }
    catch (e) { console.warn("preview not saved", e); }
  }
  const previewMissing = async () => { for (const k of PREVIEW_KINDS) if ((await fetch(`${k.path}${Q}`, { method: "HEAD" })).status === 404) return true; return false; };
  // Admin: draw one person's pictures here, from their saved page, as if they were looking at it.
  async function renderPreviewsFor(name) {
    const d = await (await fetch(`/api/config?u=${encodeURIComponent(name)}`)).json().catch(() => ({}));
    if (!d || !d.config) throw new Error("that page has no saved settings");
    const mine = P;
    document.documentElement.classList.add("rendering"); // hides the page while it borrows its own background canvas
    try {
      P = fromSaved(d.config, baseFor(name));
      P.username = name; if (typeof d.config.uid === "string") P.uid = d.config.uid;
      syncApply(true); // their synced picture and name, from what the page publishes
      applyTheme(); bg.set(P.background);
      for (const k of PREVIEW_KINDS) await putPreview(k, name);
    } finally {
      P = mine; document.documentElement.classList.remove("rendering"); applyAll();
    }
  }

  // ── starter looks: ready-made styles, loaded through the same pick-what-to-take dialog ──
  const LOOKS = [
    ["Y2K", "chrome bubbles, sparkles and bevelled buttons", { accent: ["#ff5fd2", "#5ad8ff", "#f4eaff"], background: "sparkle", bgs: {},
      style: { card: "bubble", corners: false, avatar: "circle", ring: "solid", name: "gloss", links: "bevel", socials: "square", border: "none", rCard: 28, rBtn: 10, rAv: 50, nameFont: "Syncopate", bodyFont: "Quicksand", cursor: "star", intro: "blocks", enter: "pop", particles: "sparkles" },
      fx: { scan: false, grain: false, embers: true, tilt: true, trail: true, click: true }, amt: { scan: 0, grain: 0, embers: 1, tilt: 1, glow: 1.2 } }],
    ["Frutiger Aero", "glossy glass, bubbles and gel buttons", { accent: ["#3aa8ff", "#79e6ff", "#ffffff"], background: "bubbles", bgs: { bubbles: { vignette: 0.15 } },
      style: { card: "aqua", corners: false, avatar: "circle", ring: "solid", name: "gloss", links: "gel", socials: "square", border: "none", rCard: 26, rBtn: 14, rAv: 50, nameFont: "Nunito", bodyFont: "Nunito", cursor: "orb", intro: "bubbles", enter: "soft", particles: "bubbles" },
      fx: { scan: false, grain: false, embers: true, tilt: true, trail: false, click: true }, amt: { scan: 0, grain: 0, embers: 1, tilt: 1, glow: 1 } }],
    ["Clean", "simple, light and professional, like a link page", { accent: ["#4f46e5", "#c7d2fe", "#111827"], background: "gradient", bgs: { gradient: { vignette: 0 } },
      style: { card: "paper", corners: false, avatar: "circle", ring: "none", name: "plain", links: "plain", socials: "square", border: "none", rCard: 18, rBtn: 12, rAv: 50, nameFont: "Inter", bodyFont: "Inter", cursor: "system", intro: "none", enter: "soft", particles: "embers" },
      fx: { scan: false, grain: false, embers: false, tilt: false, trail: false, click: false }, amt: { scan: 0, grain: 0, embers: 0, tilt: 0, glow: 0 } }],
    ["Gothic", "blackletter, candlelight and falling ash", { accent: ["#b3122b", "#4a0a16", "#e8dcc8"], background: "smoke", bgs: {},
      style: { card: "gothic", corners: true, avatar: "circle", ring: "solid", name: "plain", links: "outline", socials: "bare", border: "none", rCard: 2, rBtn: 2, rAv: 50, nameFont: "UnifrakturCook", bodyFont: "Cormorant Garamond", cursor: "dagger", intro: "candle", enter: "fade", particles: "ash" },
      fx: { scan: false, grain: true, embers: true, tilt: true, trail: false, click: true }, amt: { scan: 0, grain: 1.2, embers: 0.7, tilt: 0.6, glow: 0.8 } }],
    ["Vaporwave", "retro sunset grid in pink and violet", { accent: ["#ff4fa3", "#7a5cff", "#ffe66d"], background: "grid", bgs: {},
      style: { card: "soft", corners: false, avatar: "circle", ring: "spin", name: "gradient", links: "outline", socials: "square", border: "flow", rCard: 6, rBtn: 4, rAv: 50, nameFont: "Righteous", bodyFont: "Space Mono", cursor: "diamond", intro: "bar", enter: "zoom", particles: "sparkles" },
      fx: { scan: true, grain: false, embers: true, tilt: true, trail: true, click: true }, amt: { scan: 0.6, grain: 0, embers: 0.8, tilt: 1, glow: 1.2 } }],
    ["Cotton candy", "a light, soft card with pastels, hearts and round corners", { accent: ["#ffb3d9", "#b5d8ff", "#fff7fb"], background: "mesh", bgs: { mesh: { vignette: 0.1 } },
      style: { card: "paper", corners: false, avatar: "circle", ring: "solid", name: "shadow", links: "plain", socials: "square", border: "none", rCard: 34, rBtn: 18, rAv: 50, nameFont: "Fredoka", bodyFont: "Quicksand", cursor: "heart", intro: "welcome", enter: "pop", particles: "hearts" },
      fx: { scan: false, grain: false, embers: true, tilt: true, trail: true, click: true }, amt: { scan: 0, grain: 0, embers: 1, tilt: 1, glow: 1 } }],
  ];

  // ── sharing a look: a short code (or a link) for the chosen parts of this page ──
  const b64url = (u8) => { let t = ""; for (let i = 0; i < u8.length; i += 0x8000) t += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const unb64url = (t) => { t = t.replace(/-/g, "+").replace(/_/g, "/"); while (t.length % 4) t += "="; const r = atob(t), o = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) o[i] = r.charCodeAt(i); return o; };
  async function packLook(obj) {
    const raw = new TextEncoder().encode(JSON.stringify(obj));
    if (typeof CompressionStream === "undefined") return "bl0." + b64url(raw);
    return "bl1." + b64url(new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()));
  }
  async function unpackLook(text) {
    const m = /(bl[01])\.([A-Za-z0-9_-]+)/.exec(String(text || ""));
    if (!m) throw new Error("That doesn't look like a shared look.");
    const bytes = unb64url(m[2]);
    if (bytes.length > 400000) throw new Error("That code is too large.");
    let raw = bytes;
    if (m[1] === "bl1") {
      if (typeof DecompressionStream === "undefined") throw new Error("This browser can't open that code.");
      const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")).getReader(), parts = []; let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > 2000000) throw new Error("That code is too large."); parts.push(value); }
      raw = new Uint8Array(n); let at = 0; for (const p of parts) { raw.set(p, at); at += p.length; }
    }
    let obj; try { obj = JSON.parse(new TextDecoder().decode(raw)); } catch { throw new Error("That code is damaged."); }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("That code is damaged.");
    return obj;
  }
  // The chosen parts of the current page as a plain object. Things that only exist on this site (uploads) are left out.
  function lookData(ids) {
    const d = ownP(), out = {};
    for (const [id, , , spec] of SETUP_PARTS) {
      if (!ids.includes(id)) continue;
      (spec.top || []).forEach((k) => { if (d[k] !== undefined) out[k] = clone(d[k]); });
      ["style", "show"].forEach((g) => (spec[g] || []).forEach((k) => { if (d[g] && d[g][k] !== undefined) (out[g] = out[g] || {})[k] = clone(d[g][k]); }));
    }
    if (out.bgImage && String(out.bgImage.src || "").startsWith("/api/")) out.bgImage = { ...out.bgImage, on: false, src: "" };
    if (out.music && out.music.track === "custom") out.music = { ...out.music, track: "off", src: "" };
    if (typeof out.avatar === "string" && out.avatar.startsWith("/api/")) delete out.avatar;
    return out;
  }
  function exportLookDialog() {
    const back = el("div", "pop"), card = el("div", "pop-card");
    back.setAttribute("role", "dialog"); back.setAttribute("aria-modal", "true");
    const OFF = ["profile", "links", "music"]; // personal, so not ticked unless asked for
    const boxes = SETUP_PARTS.map(([id, label, hint]) => {
      const cb = el("input"); cb.type = "checkbox"; cb.dataset.id = id; cb.checked = !OFF.includes(id);
      const row = el("label", "pop-item"), txt = el("span", ""); txt.append(el("b", "", label), el("small", "", hint)); row.append(cb, txt);
      return { id, cb, row };
    });
    const list = el("div", "pop-list"); list.append(...boxes.map((b) => b.row));
    const out = el("textarea"), note = el("small", "", ""), make = el("button", "btn primary", "Make the code"), close = el("button", "btn", "Close");
    const copyCode = el("button", "btn", "Copy code"), copyLink = el("button", "btn", "Copy link");
    out.readOnly = true; out.rows = 4; out.hidden = true; out.className = "share-out"; out.setAttribute("aria-label", "Shared look code");
    [make, close, copyCode, copyLink].forEach((b) => (b.type = "button")); copyCode.hidden = copyLink.hidden = true;
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); shut(); } };
    const shut = () => { back.remove(); removeEventListener("keydown", esc, true); };
    addEventListener("keydown", esc, true); close.addEventListener("click", shut);
    back.addEventListener("pointerdown", (e) => { if (e.target === back) shut(); });
    const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); note.textContent = `${what} copied.`; } catch { out.focus(); out.select(); note.textContent = "Press Ctrl+C to copy."; } };
    let code = "";
    make.addEventListener("click", async () => {
      const ids = boxes.filter((b) => b.cb.checked).map((b) => b.id);
      if (!ids.length) { note.textContent = "Tick at least one part."; return; }
      code = await packLook(lookData(ids));
      out.value = code; out.hidden = copyCode.hidden = copyLink.hidden = false;
      note.textContent = code.length > 3000 ? `${code.length.toLocaleString()} characters: long for a chat message. Untick the profile picture or the background picture to shorten it.` : `${code.length.toLocaleString()} characters. Anyone with this can load your look from Settings → Setups → Import.`;
    });
    copyCode.addEventListener("click", () => copy(code, "Code"));
    copyLink.addEventListener("click", () => copy(`${location.origin}/#theme=${code}`, "Link"));
    const acts = el("div", "pop-acts"); acts.append(close, make);
    const tools = el("div", "pop-tools"); tools.append(copyCode, copyLink);
    card.append(el("h3", "", "Share your look"), el("p", "muted", "Pick what to include. The code carries only these settings, never your password or uploads."), list, out, tools, note, acts);
    back.append(card); document.body.append(back);
  }
  // Opens the pick-what-to-take dialog for a code someone shared.
  async function importLook(text, done) {
    try { const data = await unpackLook(text); loadSetupDialog({ name: "Shared look", data }, done); return true; }
    catch (e) { done(null, e.message || "Could not read that code."); return false; }
  }
  // A link like https://site/#theme=CODE: remembered until the person is logged in and the editor is open
  let pendingLook = (/^#theme=(bl[01]\.[A-Za-z0-9_-]+)$/.exec(location.hash) || [])[1] || null;

  // ── loading a setup: choose which parts of it to take ─────
  // Each part is some top-level settings plus some keys inside style / show.
  const SETUP_PARTS = [
    ["profile", "Profile", "picture, name, tagline, bio, location", { top: ["avatar", "displayName", "tagline", "bio", "location", "timezone"] }],
    ["links", "Links and socials", "your link buttons and social icons", { top: ["links", "socials"] }],
    ["music", "Song and lyrics", "the track, its title and its lyrics", { top: ["music"] }],
    ["colours", "Colours", "the colour theme", { top: ["accent"] }],
    ["card", "Card style", "card, corners, picture shape, ring, name effect, buttons, border", { style: ["card", "corners", "avatar", "ring", "name", "links", "socials", "border", "glitch", "rCard", "rBtn", "rAv"] }],
    ["fonts", "Fonts", "name font and text font", { style: ["nameFont", "bodyFont"] }],
    ["bg", "Background", "the effect, its sliders and the picture behind it", { top: ["background", "bgs", "tune", "bgImage"] }],
    ["fx", "Effects and cursor", "scanlines, grain, particles, tilt, glow, sparks and the cursor", { top: ["fx", "amt"], style: ["cursor", "particles"] }],
    ["intro", "Intro and entrance", "intro animation, click to enter, how the card appears", { top: ["boot", "enterText"], style: ["intro", "enter"], show: ["enter"] }],
    ["act", "Discord activity panel", "its own style, corners and colour", { style: ["act", "rAct", "actStripe", "actColor"] }],
    ["show", "What's shown", "which cards and parts are switched on", { show: ["uid", "clock", "avatar", "handle", "bio", "badges", "socials", "links", "player", "views", "presence", "lyrics"] }],
  ];
  const partHas = (spec, data) => (spec.top || []).some((k) => data[k] !== undefined) || ["style", "show"].some((g) => (spec[g] || []).some((k) => data[g] && data[g][k] !== undefined));
  // The current page with just the chosen parts of a setup laid over it.
  function withSetupParts(data, ids) {
    const next = ownP(); next.style = next.style || {}; next.show = next.show || {};
    for (const [id, , , spec] of SETUP_PARTS) {
      if (!ids.includes(id)) continue;
      (spec.top || []).forEach((k) => { if (data[k] !== undefined) next[k] = clone(data[k]); });
      ["style", "show"].forEach((g) => (spec[g] || []).forEach((k) => { if (data[g] && data[g][k] !== undefined) next[g][k] = clone(data[g][k]); }));
    }
    return next;
  }
  function loadSetupDialog(su, done) {
    const data = su.data || {};
    let saved = null; try { saved = JSON.parse(localStorage.getItem("biolink.setupParts") || "null"); } catch {}
    const back = el("div", "pop"), card = el("div", "pop-card");
    back.setAttribute("role", "dialog"); back.setAttribute("aria-modal", "true");
    const boxes = SETUP_PARTS.map(([id, label, hint, spec]) => {
      const has = partHas(spec, data), cb = el("input"); cb.type = "checkbox"; cb.dataset.id = id;
      cb.checked = has && (!Array.isArray(saved) || saved.includes(id)); cb.disabled = !has;
      const row = el("label", `pop-item${has ? "" : " off"}`), txt = el("span", "");
      txt.append(el("b", "", label), el("small", "", has ? hint : "not saved in this setup"));
      row.append(cb, txt);
      return { id, cb, row };
    });
    const list = el("div", "pop-list"); list.append(...boxes.map((b) => b.row));
    const load = el("button", "btn primary", "Load"), cancel = el("button", "btn", "Cancel"), all = el("button", "btn", "All"), none = el("button", "btn", "None");
    [load, cancel, all, none].forEach((b) => (b.type = "button"));
    const sync = () => { const n = boxes.filter((b) => b.cb.checked).length; load.disabled = n === 0; load.textContent = n ? `Load ${n} ${n === 1 ? "part" : "parts"}` : "Load"; };
    boxes.forEach((b) => b.cb.addEventListener("change", sync));
    all.addEventListener("click", () => { boxes.forEach((b) => { if (!b.cb.disabled) b.cb.checked = true; }); sync(); });
    none.addEventListener("click", () => { boxes.forEach((b) => (b.cb.checked = false)); sync(); });
    const close = () => { back.remove(); removeEventListener("keydown", esc, true); };
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    cancel.addEventListener("click", close);
    back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
    addEventListener("keydown", esc, true);
    load.addEventListener("click", () => {
      const ids = boxes.filter((b) => b.cb.checked).map((b) => b.id);
      try { localStorage.setItem("biolink.setupParts", JSON.stringify(ids)); } catch {}
      P = fromSaved(withSetupParts(data, ids)); buildSettings(); changed();
      close(); done(ids.length === SETUP_PARTS.filter(([, , , s]) => partHas(s, data)).length ? "everything" : `${ids.length} ${ids.length === 1 ? "part" : "parts"}`);
    });
    const tools = el("div", "pop-tools"); tools.append(all, none);
    const acts = el("div", "pop-acts"); acts.append(cancel, load);
    card.append(el("h3", "", `Load “${su.name}”`), el("p", "muted", "Pick what to take from this setup. Everything you leave unticked stays as it is now."), tools, list, acts);
    back.append(card); document.body.append(back); sync(); load.focus();
  }

  // ── settings panel ────────────────────────────────────────
  let dirty = false, statusEl;
  // The login lives in a cookie the browser sends by itself, so requests need no password.
  const api = (path, method, body) => fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  function changed() {
    dirty = true;
    if (statusEl) { statusEl.textContent = "unsaved changes"; statusEl.className = "status-line warn"; }
    applyAll();
  }
  const row = (label, control, hint) => {
    const l = el("label", "f");
    l.append(el("span", "", label), control);
    if (hint) l.append(el("small", "", hint));
    return l;
  };
  const text = (get, set, ph) => {
    const i = el("input");
    i.type = "text"; i.value = get() || ""; i.placeholder = ph || ""; i.spellcheck = false;
    i.addEventListener("input", () => { set(i.value); changed(); });
    return i;
  };
  const area = (get, set, ph, rows = 3) => {
    const i = el("textarea");
    i.value = get() || ""; i.placeholder = ph || ""; i.rows = rows; i.spellcheck = false;
    i.addEventListener("input", () => { set(i.value); changed(); });
    return i;
  };
  const toggle = (label, get, set) => {
    const l = el("label", "tg"), i = el("input");
    i.type = "checkbox"; i.checked = !!get();
    i.addEventListener("change", () => { set(i.checked); changed(); });
    l.append(i, el("span", "", label));
    return l;
  };
  const choices = (opts, get, set) => {
    const box = el("div", "chips");
    opts.forEach(([value, label]) => {
      const b = el("button", "chip", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(get() === value));
      b.addEventListener("click", () => {
        set(value);
        [...box.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
        changed();
      });
      box.append(b);
    });
    return box;
  };
  const group = (label, ...kids) => {
    const d = el("div", "f");
    d.append(el("span", "", label), ...kids.map((k) => k.box || k));
    return d;
  };
  const pair = (...kids) => { const d = el("div", "pair"); d.append(...kids); return d; };
  // A themed button standing in for the browser's own file picker.
  const upload = (label, accept, onFile) => {
    const box = el("div", "upload"), input = el("input"), b = el("button", "btn up", `↑ ${label}`), note = el("span", "upload-note");
    input.type = "file"; input.accept = accept; input.hidden = true;
    b.type = "button";
    b.addEventListener("click", () => input.click());
    input.addEventListener("change", () => { const f = input.files[0]; input.value = ""; if (f) onFile(f, note); });
    box.append(input, b, note);
    return { box, note };
  };
  const slider = (label, get, set, min, max, step = 0.05, unit = "×") => {
    const l = el("label", "sl"), i = el("input"), out = el("output");
    i.type = "range"; i.min = min; i.max = max; i.step = step; i.value = get();
    const show = () => (out.textContent = `${(+i.value).toFixed(step < 1 ? 2 : 0)}${unit}`);
    i.addEventListener("input", () => { set(+i.value); show(); changed(); });
    show();
    l.append(el("span", "", label), i, out);
    return l;
  };
  // ── the settings panel's own look: dark, light, or whatever the device uses ──
  const UI_KEY = "biolink.ui";
  const uiMode = () => { try { return localStorage.getItem(UI_KEY) || "auto"; } catch { return "auto"; } };
  const lightQuery = matchMedia("(prefers-color-scheme: light)");
  const applyUi = () => { const m = uiMode(); document.body.dataset.ui = m === "auto" ? (lightQuery.matches ? "light" : "dark") : m === "light" ? "light" : "dark"; };
  applyUi();
  if (lightQuery.addEventListener) lightQuery.addEventListener("change", applyUi);

  // ── install as an app (desktop and phone): the browser offers it once the page qualifies, and we keep that offer for a button ──
  let installOffer = null;
  const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installOffer = e; document.dispatchEvent(new Event("installoffer")); });
  addEventListener("appinstalled", () => { installOffer = null; document.dispatchEvent(new Event("installoffer")); });
  if ("serviceWorker" in navigator && !EMBED && !JOIN && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("/sw.js").catch(() => {});

  // ── what's new ─────────────────────────────────────────────
  // Each entry: a settings section, when its items were added, and which items ("*" = the whole section). An item is new for
  // someone while it was added after the last time they opened that section; before they have opened it, after their
  // starting point (everybody 6am on 14 Nov 2026 UTC, except the admin, who only gets what came with the new styles).
  const T_STYLES = "2026-11-14T16:10:00Z", T_AFTER = "2026-11-14T16:25:00Z", T_SHARE = "2026-11-14T17:40:00Z", T_NEW3 = "2026-11-14T21:38:00Z", T_NEW4 = "2026-11-14T21:50:00Z", T_NEW5 = "2026-11-15T01:20:00Z", T_NEW6 = "2026-11-15T01:40:00Z";
  const NAME_FONTS_NEW = ["Syncopate", "Michroma", "Audiowide", "Bungee", "Fredoka", "Quicksand", "Nunito", "Comfortaa", "Poppins", "Manrope", "Cinzel", "Cinzel Decorative", "UnifrakturCook", "Pirata One"];
  const TEXT_FONTS_NEW = ["Quicksand", "Nunito", "Comfortaa", "Poppins", "Manrope", "Fredoka", "Cormorant Garamond", "IM Fell English", "Cinzel"];
  const NEWS = [
    ["discord", "2026-11-14T14:37:00Z", ["*"]],
    ["links", "2026-11-14T14:37:00Z", ["feat:suggested"]],
    ["style.intro", "2026-11-14T15:41:00Z", ["*"]],
    ["style.act", "2026-11-14T16:01:00Z", ["*"]],
    ["style.intro", T_STYLES, ["intro:welcome", "intro:blocks", "intro:bubbles", "intro:candle"]],
    ["style.colours", T_STYLES, ["Y2K", "Aqua", "Cotton", "Retro", "Gothic", "Rose", "Slate", "Sage"].map((n) => `theme:${n}`)],
    ["style.colours", T_AFTER, ["feat:colourways"]],
    ["style.card", T_STYLES, ["card:aqua", "card:bubble", "card:paper", "card:gothic"]],
    ["style.name", T_STYLES, ["name:gloss", "name:shadow", ...NAME_FONTS_NEW.map((n) => `font:${n}`)]],
    ["style.text", T_STYLES, TEXT_FONTS_NEW.map((n) => `font:${n}`)],
    ["style.buttons", T_STYLES, ["links:gel", "links:bevel", "links:plain"]],
    ["style.cursor", T_STYLES, ["cursor:heart", "cursor:orb", "cursor:dagger"]],
    ["style.entrance", T_STYLES, ["enter:soft", "enter:pop"]],
    ["bg", T_STYLES, ["mesh", "gradient", "bubbles", "sparkle", "grid"].map((n) => `bg:${n}`).concat(["embers", "sparkles", "bubbles", "petals", "ash", "hearts"].map((n) => `particles:${n}`))],
    ["music", T_AFTER, ["feat:scsearch"]],
    ["setups", T_STYLES, ["feat:looks"]],
    ["setups", T_SHARE, ["feat:share"]],
    ["account", T_SHARE, ["feat:uimode"]],
    ["style.texteffects", T_NEW3, ["*"]],
    ["style.name", "2026-11-14T21:58:00Z", ["nameFx:glitch", "nameFx:shimmer", "nameFx:wave", "nameFx:pulse", "nameFx:none"]],
    ["style.card", T_NEW3, ["react:soft", "react:off", "react:pulse", "react:glow", "react:bounce", "react:border", "react:all"]],
    ["discord", T_NEW3, ["feat:steam"]],
    ["discord", T_NEW4, ["feat:twitch"]],
    ["account", T_NEW5, ["feat:install"]],
    ["history", T_NEW3, ["feat:history"]],
    ["discord", T_NEW6, ["feat:lastfm"]],
    ["links", T_NEW6, ["feat:embeds"]],
    ["style.cursor", T_NEW6, ["feat:customcursor"]],
    ["style.name", T_NEW6, ["feat:customfont"]],
    ["style.text", T_NEW6, ["feat:customfont"]],
    ["bg", T_NEW6, ["feat:season"]],
  ];
  const FOLD_ID = { "Colours": "style.colours", "Card": "style.card", "Name": "style.name", "Text font": "style.text", "Buttons": "style.buttons",
    "Discord activity": "style.act", "Text effects": "style.texteffects", "Cursor": "style.cursor", "Intro": "style.intro", "Entrance": "style.entrance", "Background": "bg" };
  const PICK_SECTION = { card: "style.card", border: "style.card", name: "style.name", links: "style.buttons", socials: "style.buttons", cursor: "style.cursor",
    enter: "style.entrance", intro: "style.intro", act: "style.act", particles: "bg", react: "style.card", nameFx: "style.name" };
  const news = { seen: {}, items: new Set(), base: {}, loaded: false, folds: {}, tabs: {}, bar: null, putTimer: 0 };
  // Where "new" starts for this person: the fixed starting point, or the last time they pressed "Clear all new".
  const newsStart = () => { const b = me.admin ? "2026-11-14T16:05:00Z" : "2026-11-14T06:00:00Z", a = news.seen.all; return a && a > b ? a : b; };
  const newsSections = [...new Set(NEWS.map((e) => e[0]))];
  // Which settings tab a "what's new" section lives in.
  const SCENE_SECS = new Set(["bg", "style.cursor", "style.intro", "style.entrance"]), LIB_SECS = new Set(["setups", "history"]);
  const newsTab = (sec) => (SCENE_SECS.has(sec) ? "scene" : LIB_SECS.has(sec) ? "library" : sec.startsWith("style.") ? "style" : sec);
  // An item stays marked new until the person uses it (or presses Clear all new), however many times they come back.
  const isNewItem = (sec, key) => NEWS.some(([s, t, keys]) => s === sec && t > newsStart() && keys.includes(key)) && !news.items.has(`${sec}|${key}`);
  // The "!" on a section and the dot on a tab clear as soon as the section has been opened.
  const liveNew = (sec) => NEWS.some(([s, t, keys]) => s === sec && t > (news.seen[sec] || newsStart()) && keys.some((k) => !news.items.has(`${s}|${k}`)));
  const anyMarks = () => NEWS.some(([sec, t, keys]) => t > newsStart() && keys.some((k) => !news.items.has(`${sec}|${k}`)));
  const newTag = () => el("em", "new-tag", "NEW");
  // Using a tagged item (or anything inside a tagged section) is how somebody finds it, so its tag goes away and stays away.
  const dismissNew = (sec, key, tag, node) => {
    news.items.add(`${sec}|${key}`); putSeen();
    if (tag) tag.remove(); if (node) node.classList.remove("is-new");
    refreshMarks();
  };
  const tagItem = (node, sec, key) => {
    if (!isNewItem(sec, key)) return node;
    const tag = newTag(); node.classList.add("is-new"); node.append(tag);
    node.addEventListener("click", () => dismissNew(sec, key, tag, node), { once: true });
    return node;
  };
  const tagFeat = (node, sec, key) => {
    if (!isNewItem(sec, key) || !node.firstChild) return node;
    const tag = newTag(); node.firstChild.append(" ", tag);
    node.addEventListener("click", () => dismissNew(sec, key, tag), { once: true });
    return node;
  };
  // What each person has seen is kept in their browser (the server stays out of it, so opening a section costs no storage write).
  // The first time on a browser, an older record kept on the server is read once and copied over.
  const newsKey = () => `biolink.news.${me.user || ""}`;
  async function loadSeen() {
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem(newsKey()) || "null"); } catch {}
    if (!rec) {
      try { const r = await fetch("/api/seen"); const d = await r.json().catch(() => ({})); rec = r.ok && d.seen && typeof d.seen === "object" ? { seen: d.seen, items: Array.isArray(d.items) ? d.items : [] } : { seen: {}, items: [] }; } catch { rec = { seen: {}, items: [] }; }
      try { localStorage.setItem(newsKey(), JSON.stringify(rec)); } catch {}
    }
    news.seen = rec.seen && typeof rec.seen === "object" ? rec.seen : {}; news.items = new Set(Array.isArray(rec.items) ? rec.items : []);
    news.loaded = true;
  }
  const putSeen = () => { try { localStorage.setItem(newsKey(), JSON.stringify({ seen: news.seen, items: [...news.items].slice(-500) })); } catch {} };
  function refreshMarks() {
    Object.entries(news.folds).forEach(([id, d]) => { const m = d.querySelector(":scope > summary .fold-new"); if (m) m.hidden = !liveNew(id); });
    Object.entries(news.tabs).forEach(([id, t]) => t.classList.toggle("has-new", newsSections.some((sec) => newsTab(sec) === id && liveNew(sec))));
    if (news.bar) news.bar.hidden = !anyMarks();
  }
  // Opening a section counts as having seen what is new in it.
  function markSeen(sec) {
    if (!liveNew(sec) && news.seen[sec]) return;
    news.seen[sec] = new Date().toISOString(); putSeen(); refreshMarks();
  }
  function clearAllNew() {
    const now = new Date().toISOString();
    newsSections.forEach((sec) => (news.seen[sec] = now));
    news.seen.all = now; news.items = new Set(); putSeen();
  }
  const tiles = (opts, get, set, tag) => {
    const box = el("div", "tiles");
    box.mark = () => { const v = get(); [...box.children].forEach((c, i) => c.setAttribute("aria-pressed", String(opts[i][0] === v))); };
    opts.forEach(([value, label, sw]) => {
      const b = el("button", "tile");
      b.type = "button";
      const prev = el("i"); if (sw) prev.style.background = sw;
      b.append(prev, el("span", "", label));
      if (tag) tag(b, value);
      b.addEventListener("click", () => { set(value); changed(); box.mark(); });
      box.append(b);
    });
    box.mark();
    return box;
  };
  // A collapsible block, so a long tab reads as a short list of headings.
  const fold = (title, open, ...kids) => {
    const d = el("details", "fold"), box = el("div", "fold-body");
    d.open = open;
    box.append(...kids.map((k) => k.box || k));
    const sum = el("summary", "", title);
    d.append(sum, box);
    const sec = FOLD_ID[title];
    if (sec) {
      news.folds[sec] = d;
      if (isNewItem(sec, "*")) { const tag = newTag(); sum.append(" ", tag); sum.addEventListener("click", () => dismissNew(sec, "*", tag), { once: true }); }
      const bang = el("span", "fold-new", "!"); bang.title = "Something new in here"; bang.hidden = !liveNew(sec);
      sum.append(bang);
      d.addEventListener("toggle", () => { if (d.open) markSeen(sec); });
    }
    // Opening one section closes the others and scrolls the panel so the new one is in the middle of the view.
    d.addEventListener("toggle", () => {
      if (!d.open || !foldReady || styleSearching) return;
      d.parentElement && d.parentElement.querySelectorAll(":scope > details.fold").forEach((o) => { if (o !== d && o.open) o.open = false; });
      const pb = d.closest(".panel-body");
      if (!pb) return;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const top = d.getBoundingClientRect().top - pb.getBoundingClientRect().top + pb.scrollTop;
        const room = pb.clientHeight - d.offsetHeight;
        pb.scrollTo({ top: Math.max(0, room > 120 ? top - room / 2 : top - 64), behavior: "smooth" }); // taller than the view: line its top up under the search bar
      }));
    });
    return d;
  };
  // A titled section as a fold: its heading becomes the fold's title (new-tags included) and the section itself is the body.
  const foldFrom = (node, open = false) => {
    if (!node || !node.classList || !node.classList.contains("sec")) return node;
    const h = node.firstElementChild, d = fold(h.firstChild.textContent, open, node);
    [...h.childNodes].slice(1).forEach((n) => d.firstChild.insertBefore(n, d.firstChild.querySelector(".fold-new")));
    h.hidden = true;
    return d;
  };
  // A list of sections as folds, the first section open (paragraphs and notices in the list stay as they are).
  const foldAll = (list) => { let first = true; return list.map((n) => { const f = foldFrom(n, first); if (f !== n) first = false; return f; }); };
  let foldReady = false, styleSearching = false; // folds only react to being opened once the panel is built, and not while a search opens several at once
  const COMMON_ICONS = ["discord", "youtube", "twitch", "instagram", "tiktok", "x", "spotify", "soundcloud", "github", "steam", "telegram", "snapchat",
    "roblox", "kick", "paypal", "cashapp", "applemusic", "reddit"].map((n) => `simple-icons:${n}`)
    .concat(["lucide:mail", "lucide:link", "lucide:globe", "lucide:music", "lucide:shopping-bag", "lucide:heart"]);
  const ICON_SETS = [["", "All"], ["simple-icons", "Brands"], ["lucide", "Lucide"], ["tabler", "Tabler"], ["ph", "Phosphor"], ["mdi", "Material"],
    ["fa6-brands,fa6-solid", "Font Awesome"], ["logos", "Colour logos"]];
  let pickerEl = null;
  // Search box and grid of icons, opened under the row being edited.
  function openIconPicker(after, onPick) {
    if (pickerEl) pickerEl.remove();
    const box = (pickerEl = el("div", "icon-picker")), grid = el("div", "icon-grid"), note = el("small", "", "");
    const q = el("input"); q.type = "text"; q.placeholder = "search icons, e.g. discord, mail, star"; q.spellcheck = false;
    let prefixes = "", timer, gen = 0;
    const done = (name) => { onPick(name); box.remove(); pickerEl = null; };
    const show = (names) => grid.replaceChildren(...names.map((n) => {
      const b = el("button", "icon-cell"); b.type = "button"; b.title = n;
      b.append(icon(n));
      b.addEventListener("click", () => done(n));
      return b;
    }));
    const run = async () => {
      const term = q.value.trim(), mine = ++gen;
      if (!term) { note.textContent = ""; show(COMMON_ICONS); return; }
      note.textContent = "searching…";
      try {
        const u = new URLSearchParams({ query: term, limit: "64" });
        if (prefixes) u.set("prefixes", prefixes);
        const d = await (await fetch(`https://api.iconify.design/search?${u}`)).json();
        if (mine !== gen) return;
        show(d.icons || []);
        note.textContent = (d.icons || []).length ? "" : "No icons found. Try another word or source.";
      } catch { note.textContent = "Icon search is unavailable right now."; }
    };
    const sets = el("div", "chips");
    ICON_SETS.forEach(([p, label]) => {
      const b = el("button", "chip", label); b.type = "button";
      b.setAttribute("aria-pressed", String(p === ""));
      b.addEventListener("click", () => { prefixes = p; [...sets.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b))); run(); });
      sets.append(b);
    });
    q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 250); });
    const none = el("button", "btn", "No icon"); none.type = "button"; none.addEventListener("click", () => done(""));
    const shut = el("button", "btn", "Cancel"); shut.type = "button"; shut.addEventListener("click", () => { box.remove(); pickerEl = null; });
    box.append(q, sets, grid, note, pair(none, shut));
    after.after(box);
    show(COMMON_ICONS);
    q.focus();
  }
  // An editable list of links or social icons: one card per entry, with icon, fields, move and delete.
  const listEditor = (key, kind, addLabel) => {
    const box = el("div", "rows"), wrap = el("div", "sub");
    const draw = () => {
      const arr = (P[key] = Array.isArray(P[key]) ? P[key] : []);
      box.replaceChildren(...arr.map((it, i) => {
        const r = el("div", "erow"), main = el("div", "erow-main"), acts = el("div", "erow-acts");
        const ib = el("button", "icon-pick"); ib.type = "button"; ib.title = "Choose icon";
        const drawIcon = () => ib.replaceChildren(icon(it.icon));
        const setIcon = (n) => { it.icon = n; if (kind === "social") it.label = n.split(":").pop(); drawIcon(); changed(); };
        ib.addEventListener("click", () => openIconPicker(r, setIcon));
        drawIcon();
        const url = text(() => it.url, (v) => (it.url = v.trim()), "https://…");
        url.addEventListener("change", () => { if (!it.icon && it.url) setIcon(guessIcon(it.url)); }); // pick the site's logo by itself
        if (kind === "link") main.append(pair(text(() => it.title, (v) => (it.title = v), "title"), text(() => it.subtitle, (v) => (it.subtitle = v), "small text (optional)")), url);
        else main.append(url);
        const mk = (label, tip, fn, off) => { const b = el("button", "btn icon", label); b.type = "button"; b.title = tip; b.disabled = !!off; b.addEventListener("click", () => { fn(); draw(); changed(); }); return b; };
        acts.append(
          mk("↑", "Move up", () => arr.splice(i - 1, 0, arr.splice(i, 1)[0]), i === 0),
          mk("↓", "Move down", () => arr.splice(i + 1, 0, arr.splice(i, 1)[0]), i === arr.length - 1),
          mk("✕", "Remove", () => arr.splice(i, 1)),
        );
        r.append(ib, main, acts);
        return r;
      }));
      if (!arr.length) box.append(el("p", "muted", kind === "link" ? "No link buttons yet." : "No social icons yet."));
    };
    const add = el("button", "btn up", `+ ${addLabel}`); add.type = "button";
    add.addEventListener("click", () => { P[key].push(kind === "link" ? { title: "", subtitle: "", url: "", icon: "" } : { icon: "", label: "", url: "" }); draw(); changed(); box.lastElementChild.querySelector("input").focus(); });
    draw();
    wrap.append(box, add);
    return wrap;
  };
  // A small live mock of one option, built from the same colours as the page.
  const PREVIEW = {
    card: (v) => { const d = el("div", `pv-card pv-card-${v}`); d.append(el("i", "pv-dot"), el("i", "pv-bar"), el("i", "pv-bar short")); return d; },
    border: (v) => el("div", `pv-card pv-border pv-border-${v}`),
    avatar: (v) => el("div", `pv-av pv-av-${v}`),
    ring: (v) => { const d = el("div", `pv-ring pv-ring-${v}`); d.append(el("i")); return d; },
    name: (v) => el("div", `pv-name pv-name-${v}`, "Aa"),
    links: (v) => { const d = el("div", `pv-link pv-link-${v}`); d.append(el("i"), el("span", "", "Link")); return d; },
    socials: (v) => { const d = el("div", `pv-soc pv-soc-${v}`); d.append(el("i")); return d; },
    cursor: (v) => {
      const d = el("div", "pv-cursor");
      if (v === "none") { d.append(el("span", "", "off")); return d; }
      const img = new Image(); img.alt = "";
      img.src = v === "system"
        ? `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><path d='M3.500 2.500v17l4.600-4.200 3.400 6.700 2.700-1.300-3.300-6.700h6.600Z' fill='#fff' stroke='#000' stroke-width='1.300' stroke-linejoin='round'/></svg>")}`
        : `data:image/svg+xml,${encodeURIComponent(cursorSvg(v, accent[0], accent[2]).svg)}`;
      d.append(img);
      return d;
    },
    enter: (v) => { const d = el("div", "pv-stage"); d.append(el("div", `pv-card pv-card-glass pv-enter pv-enter-${v}`)); return d; },
    nameFx: (v) => el("div", `pv-name pv-fx pv-fx-${v}`, "Aa"),
    taglineFx: (v) => el("div", `pv-tag pv-tag-${v}`, "@you // hi"),
    bioFx: (v) => el("div", `pv-bio pv-bio-${v}`, "> hello"),
    react: (v) => { const d = el("div", "pv-stage"); d.append(el("div", `pv-card pv-card-glass pv-react pv-react-${v}`)); return d; },
    season: (v) => { const d = el("div", "pv-stage"); d.append(el("div", "pv-part", { auto: "❅ ❀ ✦ ❦", snow: "❄ ❅ ❆", leaves: "🍂 🍁", blossom: "❀ ✿", fireflies: "✦ ·  ✦", off: "none" }[v])); return d; },
    particles: (v) => { const d = el("div", "pv-stage"); d.append(el("div", `pv-part pv-part-${v}`, { embers: "· ∙ ·", sparkles: "✦ ✧", bubbles: "○ ◦", petals: "❀", ash: "· ˙", hearts: "♥ ♡" }[v])); return d; },
    act: (v) => PREVIEW.card(v === "same" ? ((P.style || {}).card || "glass") : v),
    intro: (v) => {
      const d = el("div", "pv-stage");
      d.append(el("div", `pv-intro pv-intro-${v}`, { terminal: "> ok", decode: "a#f?", type: "@af_", bar: "", hex: "4F A2", glitch: "AFKP", matrix: "ｱ01ｦ", scan: "", welcome: "hi ♡", blocks: "▮▮▯", bubbles: "○ °", candle: "†", none: "off" }[v]));
      return d;
    },
  };
  const pickTiles = (key, after) => {
    const box = el("div", "ptiles");
    const cur = () => (P.style || {})[key] || DEFAULTS.style[key];
    STYLE_OPTS[key].forEach(([value, label]) => {
      const b = el("button", "ptile"); b.type = "button";
      const stage = el("div", "pv"); stage.append(PREVIEW[key](value));
      b.append(stage, el("span", "", label));
      if (PICK_SECTION[key]) tagItem(b, PICK_SECTION[key], `${key}:${value}`);
      b.setAttribute("aria-pressed", String(cur() === value));
      b.addEventListener("click", () => {
        (P.style = P.style || clone(DEFAULTS.style))[key] = value;
        [...box.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
        changed();
        if (after) setTimeout(after, 40);
      });
      box.append(b);
    });
    return box;
  };
  // One button per font, each written in that font.
  const fontTiles = (key, names) => {
    const box = el("div", "font-tiles");
    const cur = () => (P.style || {})[key] || DEFAULTS.style[key];
    names.forEach((n) => {
      useFont(n);
      const b = el("button", "ftile", n); b.type = "button"; b.style.fontFamily = `"${n}", sans-serif`;
      tagItem(b, key === "nameFont" ? "style.name" : "style.text", `font:${n}`);
      b.setAttribute("aria-pressed", String(cur() === n));
      b.addEventListener("click", () => { (P.style = P.style || clone(DEFAULTS.style))[key] = n; [...box.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b))); changed(); });
      box.append(b);
    });
    return box;
  };
  // Upload your own font (.woff2, .woff, .ttf, .otf up to 2 MB): one per page, then used as the name font and/or the text font.
  const FONT_TYPES = { woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf" };
  const unpressTiles = (box) => { const t = box.parentElement && box.parentElement.querySelectorAll(".font-tiles .ftile"); if (t) t.forEach((x) => x.setAttribute("aria-pressed", "false")); };
  const customFontRow = (key) => {
    const box = el("div", "custom-font");
    const draw = () => {
      box.replaceChildren();
      const st = P.style = P.style || clone(DEFAULTS.style), src = customFontSrc(st);
      const file = el("input"); file.type = "file"; file.accept = ".woff2,.woff,.ttf,.otf,font/*"; file.hidden = true;
      const note = el("small", "", "");
      const up = el("button", "btn", src ? "Replace your font…" : "Upload your own font…"); up.type = "button"; up.addEventListener("click", () => file.click());
      file.addEventListener("change", async () => {
        const f = file.files[0]; if (!f) return;
        const ext = (f.name.split(".").pop() || "").toLowerCase(), type = FONT_TYPES[ext];
        if (!type) { note.textContent = "Use a .woff2, .woff, .ttf or .otf file."; return; }
        if (f.size > 2 * 1024 * 1024) { note.textContent = "Fonts can be up to 2 MB."; return; }
        note.textContent = "uploading…";
        try {
          const r = await fetch("/api/font", { method: "PUT", headers: { "content-type": type }, body: f }), d = await r.json().catch(() => ({}));
          if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
          st.customFont = { src: d.src, name: f.name.replace(/\.[^.]+$/, "").slice(0, 40) };
          st[key] = CUSTOM_FONT;
          changed(); applyStyle(); const holder = box.parentElement; draw(); if (holder) unpressTiles(box);
        } catch { note.textContent = "Upload failed."; }
      });
      box.append(file, up);
      if (src) {
        const use = el("button", "ftile", `Use: ${st.customFont.name || "your font"}`); use.type = "button"; use.style.fontFamily = `"BioCustom", sans-serif`; loadCustomFont(src);
        use.setAttribute("aria-pressed", String(st[key] === CUSTOM_FONT));
        use.addEventListener("click", () => { st[key] = CUSTOM_FONT; changed(); applyStyle(); draw(); unpressTiles(box); });
        const rm = el("button", "btn", "Remove"); rm.type = "button";
        rm.addEventListener("click", () => { delete st.customFont; if (st.nameFont === CUSTOM_FONT) st.nameFont = DEFAULTS.style.nameFont; if (st.bodyFont === CUSTOM_FONT) st.bodyFont = DEFAULTS.style.bodyFont; changed(); applyStyle(); draw(); });
        box.append(use, rm);
      }
      box.append(note);
    };
    draw();
    return box;
  };
  // Your own cursor: any picture, shrunk to a small PNG (browsers only accept small cursors), used instead of the style above.
  const customCursorRow = () => {
    const box = el("div", "custom-font");
    const draw = () => {
      box.replaceChildren();
      const st = P.style = P.style || clone(DEFAULTS.style), cc = st.customCursor;
      const file = el("input"); file.type = "file"; file.accept = "image/png,image/jpeg,image/webp,image/gif"; file.hidden = true;
      const note = el("small", "", "A small picture works best (it is shrunk to 32 pixels). Transparent PNGs look cleanest.");
      const up = el("button", "btn", cc ? "Replace picture…" : "Upload a cursor picture…"); up.type = "button"; up.addEventListener("click", () => file.click());
      file.addEventListener("change", async () => {
        const f = file.files[0]; if (!f) return;
        note.textContent = "uploading…";
        try {
          const bmp = await createImageBitmap(f), k = Math.min(1, 32 / Math.max(bmp.width, bmp.height));
          const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
          const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(bmp, 0, 0, w, h);
          const blob = await new Promise((res) => c.toBlob(res, "image/png"));
          const r = await fetch("/api/image", { method: "PUT", headers: { "content-type": "image/png" }, body: blob }), d = await r.json().catch(() => ({}));
          if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
          st.customCursor = { src: d.src, w, h, hot: (cc && cc.hot) || "tl" };
          changed(); applyTheme(); draw();
        } catch { note.textContent = "That picture could not be read."; }
      });
      box.append(file, up);
      if (cc) {
        const hot = el("select"); [["tl", "Click point: top-left corner"], ["c", "Click point: centre"]].forEach(([v, l]) => { const o = el("option", "", l); o.value = v; hot.append(o); });
        hot.value = cc.hot === "c" ? "c" : "tl"; hot.addEventListener("change", () => { cc.hot = hot.value; changed(); applyTheme(); });
        const rm = el("button", "btn", "Remove"); rm.type = "button"; rm.addEventListener("click", () => { delete st.customCursor; changed(); applyTheme(); draw(); });
        const prev = el("img", "cc-prev"); prev.src = cc.src; prev.alt = "";
        box.append(prev, hot, rm);
      }
      box.append(note);
    };
    draw();
    return box;
  };
  const embedsEditor = () => {
    const box = el("div", "embeds-ed");
    const draw = () => {
      box.replaceChildren();
      const list = P.embeds = Array.isArray(P.embeds) ? P.embeds : [];
      list.forEach((e, i) => {
        const row = el("div", "embed-row"), inp = el("input"), note = el("small", "", ""), rm = el("button", "btn icon", "✕");
        inp.type = "url"; inp.placeholder = "https://www.youtube.com/watch?v=…"; inp.value = (e && e.url) || ""; inp.setAttribute("aria-label", `Embed ${i + 1} link`);
        rm.type = "button"; rm.title = "Remove"; rm.setAttribute("aria-label", "Remove this embed");
        const check = () => { const f = inp.value.trim() ? embedFor(inp.value) : null; note.textContent = !inp.value.trim() ? "" : f ? `✓ ${f.label}` : `Not recognised: use a ${EMBED_HELP}.`; note.classList.toggle("bad", !!inp.value.trim() && !f); };
        inp.addEventListener("input", () => { list[i] = { url: inp.value.trim() }; check(); changed(); });
        rm.addEventListener("click", () => { list.splice(i, 1); changed(); draw(); });
        check(); row.append(inp, rm, note); box.append(row);
      });
      if (list.length < 3) { const add = el("button", "btn", "Add embed"); add.type = "button"; add.addEventListener("click", () => { list.push({ url: "" }); changed(); draw(); }); box.append(add); }
    };
    draw();
    return box;
  };
  const section = (title, ...kids) => {
    const s = el("section", "sec");
    s.append(el("h3", "", title), ...kids);
    return s;
  };
  const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const cols = (s) => s.split("|").map((x) => x.trim());

  const closeBtn = (label = "Close") => { const b = el("button", "btn", label); b.type = "button"; b.addEventListener("click", () => (panel.hidden = true)); return b; };
  const field = (type, ph, auto) => { const i = el("input"); i.type = type; i.placeholder = ph; i.autocomplete = auto; i.setAttribute("aria-label", ph); i.spellcheck = false; return i; };
  // A small centred form: title, a line of help, fields, buttons, and a status line.
  function card(icon, title, help, fields, okLabel, onSubmit, extra = []) {
    panel.replaceChildren();
    const form = el("form", "login"), msg = el("p", "status-line");
    const go = el("button", "btn primary", okLabel); go.type = "submit";
    const lock = el("div", "lock", icon); lock.setAttribute("aria-hidden", "true");
    form.append(lock, el("h2", "", title), el("p", "muted", help), ...fields, pair(go, closeBtn()), ...extra, msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.textContent = "checking…"; msg.className = "status-line";
      try { const err = await onSubmit(); if (!err) return; msg.textContent = err; }
      catch { msg.textContent = "Network error."; }
      msg.className = "status-line bad";
    });
    panel.append(form);
    if (fields[0]) fields[0].focus();
  }
  function buildLogin() {
    const user = field("text", "username", "username"), pass = field("password", "password", "current-password");
    card("🔒", "Log in", "Log in to edit your page.", [user, pass], "Log in", async () => {
      const r = await api("/api/login", "POST", { user: user.value, password: pass.value });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error || "Could not log in.";
      me = d; setups = []; setupsLoaded = false; news.loaded = false;
      drawMe(); openPanel();
    });
  }
  // First login with a password the admin handed out: it must be replaced before anything else.
  function buildNewPassword(first) {
    const a = field("password", "new password", "new-password"), b = field("password", "repeat it", "new-password");
    card("🔑", first ? "Choose a password" : "Change password",
      first ? "The password you were given only works once. Pick your own to continue." : "Changing it logs you out on your other devices.",
      [a, b], "Save password", async () => {
        if (a.value !== b.value) return "The two passwords don't match.";
        const r = await api("/api/password", "POST", { password: a.value });
        if (!r.ok) return (await r.json().catch(() => ({}))).error || "Could not save the password.";
        me.mustChange = false;
        openPanel();
      });
  }
  // Logged in, but looking at somebody else's page.
  function buildNotYours() {
    panel.replaceChildren();
    const box = el("div", "login"), lock = el("div", "lock", "👤");
    const mine = el("a", "btn primary", "Go to my page"); mine.href = me.user === OWNER ? "/" : `/${me.user}`;
    const out = el("button", "btn", "Log out"); out.type = "button"; out.addEventListener("click", logout);
    box.append(lock, el("h2", "", "Not your page"), el("p", "muted", `You're logged in as @${me.user}. This is @${pageName}'s page, and you can only edit your own.`), pair(mine, out), closeBtn());
    panel.append(box);
  }
  function openPanel() {
    panel.hidden = false;
    if (!me.user) buildLogin();
    else if (me.mustChange) buildNewPassword(true);
    else if (!mayEdit()) buildNotYours();
    else if (!news.loaded) loadSeen().then(() => { if (!panel.hidden) { news.base = { ...news.seen }; buildSettings(); takePendingLook(); } });
    else { news.base = { ...news.seen }; buildSettings(); takePendingLook(); }
  }
  function takePendingLook() {
    if (!pendingLook) return;
    const code = pendingLook; pendingLook = null;
    history.replaceState(null, "", location.pathname + location.search);
    activeTab = "library"; buildSettings();
    importLook(code, (n, err) => { if (statusEl) { statusEl.textContent = err ? err : `loaded ${n} from the shared look · Save to publish`; statusEl.className = `status-line ${err ? "bad" : "warn"}`; } });
  }

  // ── welcome guide: five short steps that set up a new page ──
  function runWelcome() {
    panel.hidden = false;
    const STEPS = ["Name", "Picture", "Look", "Song", "Links", "Done"];
    let step = 0;
    const draw = () => {
      panel.replaceChildren();
      const head = el("div", "panel-head"), x = el("button", "btn icon", "✕");
      x.type = "button"; x.setAttribute("aria-label", "Close guide"); x.title = "Close (your changes stay until you leave the page)";
      x.addEventListener("click", () => (panel.hidden = true));
      head.append(el("h2", "", "Welcome"), x);
      const dots = el("div", "steps");
      STEPS.forEach((n, i) => { const d = el("span", i === step ? "on" : i < step ? "done" : "", `${i + 1}`); d.title = n; dots.append(d); });
      const body = el("div", "panel-body"), pane = el("div", "pane");
      const next = el("button", "btn primary", step === STEPS.length - 1 ? "Save and finish" : "Next"); next.type = "button";
      const back = el("button", "btn", "Back"); back.type = "button"; back.disabled = step === 0;
      const msg = el("p", "status-line", "");
      back.addEventListener("click", () => { step--; draw(); });
      next.addEventListener("click", async () => {
        if (step < STEPS.length - 1) { step++; draw(); return; }
        msg.textContent = "saving…"; msg.className = "status-line";
        try {
          const r = await api(`/api/config${Q}`, "PUT", ownP());
          if (!r.ok) { msg.textContent = (await r.json().catch(() => ({}))).error || "Could not save."; msg.className = "status-line bad"; return; }
          dirty = false; savePreview();
          history.replaceState(null, "", location.pathname);
          panel.hidden = true;
        } catch { msg.textContent = "Network error."; msg.className = "status-line bad"; }
      });
      if (step === 0) {
        pane.append(
          el("h3", "wiz-title", `Hi @${pageName}, let's set up your page`),
          el("p", "muted", "Everything updates live on the page behind this panel. You can change all of it later from the gear."),
          row("Your name", text(() => P.displayName, (v) => (P.displayName = v)), "Shown big on your card."),
          row("A few words about you", area(() => (P.bio || []).join("\n"), (v) => (P.bio = lines(v)), "one line per row, typed out in turn", 3)),
        );
      } else if (step === 1) {
        const { avatarUrl, pic } = avatarControls();
        pane.append(el("h3", "wiz-title", "Add a picture"), el("p", "muted", "A photo or a GIF. You can skip this and add one later."), group("Picture", avatarUrl, pic));
      } else if (step === 2) {
        const same = (c) => c.every((v, i) => v.toLowerCase() === accent[i].toLowerCase());
        const themes = tiles(Object.entries(THEMES).map(([n, c]) => [n, n, `linear-gradient(90deg, ${c[0]} 0 45%, ${c[1]} 45% 85%, ${c[2]} 85%)`]),
          () => (Object.entries(THEMES).find(([, c]) => same(c)) || [])[0], (n) => { P.accent = THEMES[n].slice(); });
        const scenes = tiles(Object.entries(SCENES).map(([k, sc]) => [k, sc.label, SW[k]]), () => P.background, (v) => (P.background = v));
        scenes.classList.add("big");
        Object.keys(SCENES).forEach((k, i) => setTimeout(() => {
          const url = bg.thumb(k), cell = scenes.children[i];
          if (url && cell && cell.isConnected) cell.firstChild.style.background = `center / cover url("${url}")`;
        }, 80 + i * 45));
        pane.append(el("h3", "wiz-title", "Pick a look"), el("p", "muted", "Colours first, then a moving background."), section("Colours", themes), section("Background", scenes));
        // choosing a colour changes the background thumbnails, so redraw them when it changes
        themes.addEventListener("click", () => setTimeout(() => Object.keys(SCENES).forEach((k, i) => { const url = bg.thumb(k), cell = scenes.children[i]; if (url && cell) cell.firstChild.style.background = `center / cover url("${url}")`; }), 60));
      } else if (step === 3) {
        const TRACK_CHOICES = [["off", "No music"], ["phonk", "phonk.exe"], ["synthwave", "Night drive"], ["ambient", "Midnight drift"], ["soundcloud", "SoundCloud"], ["custom", "Your upload"]];
        // SoundCloud link
        const scNote = el("small", "", "Paste the link to a public SoundCloud track.");
        const scIn = text(() => P.music.soundcloud, (v) => {
          P.music.soundcloud = v.trim(); scNote.classList.remove("bad");
          scNote.textContent = !v.trim() ? "" : scUrl(v) ? "loading track…" : "That doesn't look like a SoundCloud track link.";
        }, "https://soundcloud.com/artist/track");
        scStatus = (msg, problem) => { scNote.textContent = msg; scNote.classList.toggle("bad", !!problem); };
        scInfo = (snd) => { P.music.title = snd.title || ""; P.music.artist = (snd.user && snd.user.username) || ""; scNote.classList.remove("bad"); scNote.textContent = `Loaded ${P.music.title}.`; changed(); };
        const scBox = el("div", "sub");
        scBox.append(row("SoundCloud track link", scIn), scNote, group("Search SoundCloud", scSearchBox(() => P.music.title, (t) => { scIn.value = t.url; scIn.dispatchEvent(new Event("input", { bubbles: true })); })));
        // their own file
        const up = upload("Upload a song", "audio/*", async (f, note) => {
          if (f.size > 20 * 1024 * 1024) { note.textContent = "Too large — the limit is 20 MB."; return; }
          note.textContent = `uploading ${f.name}…`;
          try {
            const r = await fetch("/api/track", { method: "PUT", headers: { "content-type": f.type || "audio/mpeg" }, body: f });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
            P.music.track = "custom"; P.music.src = d.src;
            const bits = f.name.replace(/\.[^.]+$/, "").replace(/_/g, " ").split(/\s+[-–—]\s+/).map((b) => b.trim()).filter(Boolean);
            P.music.title = bits.length > 1 ? bits[1] : bits[0] || f.name;
            if (bits.length > 1) P.music.artist = bits[0];
            try { const ms = await measureLoudness(await f.arrayBuffer()); P.music.lufs = Math.round(ms.lufs * 10) / 10; P.music.gainDb = gainFor(ms); } catch {}
            changed(); setPlaying(true); draw();
          } catch { note.textContent = "Network error during upload."; }
        });
        if (P.music.src) up.note.textContent = P.music.title ? `Uploaded: ${P.music.title}` : "A song is uploaded.";
        const upBox = el("div", "sub"); upBox.append(group("Your song", up), el("small", "", "Up to 20 MB. It is levelled to a standard loudness automatically."));
        const showBoxes = () => { scBox.hidden = P.music.track !== "soundcloud"; upBox.hidden = P.music.track !== "custom"; };
        const kind = choices(TRACK_CHOICES, () => P.music.track, (v) => { P.music.track = v; showBoxes(); if (v !== "off") setPlaying(true); });
        showBoxes();
        pane.append(el("h3", "wiz-title", "Pick a song"),
          el("p", "muted", "Nothing plays until you choose something. After that, the speaker in the top left corner pauses it and sets the volume."),
          section("Track", kind), scBox, upBox,
          el("small", "", "Lyrics and more tracks are in the gear → Music later."));
      } else if (step === 4) {
        pane.append(el("h3", "wiz-title", "Add your links"), el("p", "muted", "Paste a link and the icon is picked for you. Skip it if you want."),
          section("Link buttons", listEditor("links", "link", "Add link button")), section("Social icons", listEditor("socials", "social", "Add social icon")));
      } else {
        const link = el("a", "", `${location.origin}/${pageName}`); link.href = `/${pageName}`;
        pane.append(el("h3", "wiz-title", "You're all set"), el("p", "muted", "Press Save and finish to put your page live. This is its address, to share anywhere:"), link,
          el("p", "muted", "Later, open the gear (bottom right corner, appears when you move the mouse there) to change anything: songs, lyrics, fonts, cursors and more."));
      }
      body.append(pane);
      const foot = el("div", "panel-foot"); foot.append(back, next, msg);
      panel.append(head, dots, body, foot);
    };
    draw();
  }

  // ── admin: create users, reset passwords ──────────────────
  async function buildAdmin() {
    panel.hidden = false;
    panel.replaceChildren();
    const headRow = el("div", "panel-head"), close = el("button", "btn icon", "✕");
    close.type = "button"; close.setAttribute("aria-label", "Close"); close.addEventListener("click", () => (panel.hidden = true));
    headRow.append(el("h2", "", "Users"), close);
    const body = el("div", "panel-body"), pane = el("div", "pane");
    const note = el("small", "", ""), handout = el("div", "handout"), list = el("div", "setups");
    handout.hidden = true;
    // Show a freshly made password once, with a copy button, for the admin to pass on.
    const show = (d, what) => {
      const code = el("code", "", d.password), copy = el("button", "btn", "Copy"); copy.type = "button";
      copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(d.password); copy.textContent = "Copied"; } catch { copy.textContent = "Select it by hand"; } });
      const linkEl = el("a", "", `${location.origin}/${d.name}`); linkEl.href = `/${d.name}`;
      handout.replaceChildren(el("b", "", `${what} @${d.name}`), pair(code, copy),
        el("small", "", "This password is shown only now and works for one login: they choose their own straight after."), linkEl);
      handout.hidden = false;
    };
    const post = async (path, method, data) => {
      const r = await api(path, method, data);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "That didn't work.");
      return d;
    };
    const draw = async () => {
      let d;
      try { d = await post("/api/users", "GET"); } catch (e) { note.textContent = e.message; return; }
      const mk = (label, cls, fn) => { const b = el("button", `btn ${cls}`, label); b.type = "button"; b.addEventListener("click", () => fn(b)); return b; };
      const rowFor = (name, sub, acts) => {
        const rowEl = el("div", "setup"), info = el("div", "setup-info"), box = el("div", "setup-acts"), open = el("a", "", `@${name}`);
        open.href = name === d.admin ? "/" : `/${name}`;
        const b = el("b"); b.append(open);
        info.append(b, el("span", "", sub)); box.append(...acts); rowEl.append(info, box);
        return rowEl;
      };
      allNames = [d.admin, ...d.users.map((u) => u.name)];
      const regenBtn = (name) => mk("Previews", "", async (b) => { b.disabled = true; await regen([name], b); b.disabled = false; });
      list.replaceChildren(rowFor(d.admin, "admin · you", [regenBtn(d.admin)]), ...d.users.map((u) => rowFor(u.name, u.pending ? "waiting for first login" : "active", [
        regenBtn(u.name),
        mk("Reset password", "", async () => {
          if (!confirm(`Give @${u.name} a new one-time password? Their current one stops working and they are logged out.`)) return;
          try { show(await post("/api/users/reset", "POST", { name: u.name }), "New password for"); note.textContent = ""; draw(); } catch (e) { note.textContent = e.message; }
        }),
        mk("✕", "icon", async () => {
          if (!confirm(`Delete @${u.name} and their whole page? This cannot be undone.`)) return;
          try { await post(`/api/users?name=${encodeURIComponent(u.name)}`, "DELETE"); handout.hidden = true; note.textContent = `Deleted @${u.name}.`; draw(); } catch (e) { note.textContent = e.message; }
        }),
      ])));
    };
    // Draws link-preview and list pictures for the given people, one at a time, from their saved pages.
    let allNames = [];
    const prevNote = el("small", "", "");
    const regen = async (names, btn) => {
      const failed = [];
      for (let i = 0; i < names.length; i++) {
        prevNote.className = ""; prevNote.textContent = `Drawing @${names[i]} (${i + 1} of ${names.length})…`;
        try { await renderPreviewsFor(names[i]); } catch (e) { failed.push(`@${names[i]}: ${e.message}`); }
      }
      prevNote.className = failed.length ? "bad" : "";
      prevNote.textContent = failed.length ? `Done, with problems — ${failed.join("; ")}` : `Done: ${names.length === 1 ? "pictures for @" + names[0] : names.length + " pages"} updated (${PREVIEW_KINDS.map((k) => k.label).join(", ")}).`;
      if (btn) btn.textContent = btn.dataset.label || btn.textContent;
    };
    // Discord bot: who may use /invite, and registering the slash commands with Discord
    const botBox = el("div", "sub");
    botBox.append(el("small", "", "loading…"));
    const drawBot = async () => {
      let d, mine = null;
      try { d = await post("/api/bot", "GET"); } catch (e) { botBox.replaceChildren(el("small", "bad", e.message)); return; }
      try { const r = await fetch("/api/discord"); if (r.ok) { const j = await r.json(); if (j.linked) mine = j.id; } } catch {}
      const msg = el("small", "", "");
      const status = (ok, text) => el("small", ok ? "good" : "bad", `${ok ? "✓" : "✗"} ${text}`);
      const url = el("code", "", d.interactionsUrl), copy = el("button", "btn", "Copy"); copy.type = "button";
      copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(d.interactionsUrl); copy.textContent = "Copied"; } catch { copy.textContent = "Select it"; } });
      const idIn = field("text", "Discord user ID", "off"); idIn.value = d.inviteUser; idIn.maxLength = 25;
      const save = el("button", "btn", "Save"); save.type = "button";
      const store = async () => {
        msg.className = ""; msg.textContent = "saving…";
        try { const r = await post("/api/bot", "PUT", { inviteUser: idIn.value }); msg.textContent = r.inviteUser ? "Saved. Only that Discord account can use /invite." : "Saved. Nobody can use /invite until an ID is set."; }
        catch (e) { msg.className = "bad"; msg.textContent = e.message; }
      };
      save.addEventListener("click", store);
      idIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); store(); } });
      const useMine = mine ? (() => { const b = el("button", "btn", "Use my linked Discord"); b.type = "button"; b.addEventListener("click", () => { idIn.value = mine; store(); }); return b; })() : null;
      const reg = el("button", "btn primary", "Register commands with Discord"); reg.type = "button";
      reg.addEventListener("click", async () => {
        reg.disabled = true; msg.className = ""; msg.textContent = "registering…";
        try { const r = await post("/api/bot/register", "POST"); msg.className = "good"; msg.textContent = `Registered ${r.registered} commands (${d.commands.map((c) => "/" + c).join(", ")}). They can take a minute to appear.`; }
        catch (e) { msg.className = "bad"; msg.textContent = e.message; }
        reg.disabled = false;
      });
      const install = el("a", "", "Add the bot to a server"); install.href = d.installUrl || "#"; install.target = "_blank"; install.rel = "noopener noreferrer";
      botBox.replaceChildren(
        el("p", "muted", "A bot that answers slash commands: /page, /users, /me, and /invite for one person only. It runs on this site, with no bot token and no extra server."),
        status(d.appReady, "Discord app connected (client ID and secret)"),
        status(d.publicKeySet, d.publicKeySet ? "Public key set" : "Public key missing: put the app's Public Key in wrangler.jsonc as DISCORD_PUBLIC_KEY and deploy"),
        group("Interactions endpoint URL (paste into the Discord app)", pair(url, copy)),
        group("Who can use /invite (a Discord user ID)", pair(idIn, save), useMine || el("small", "", "Discord → Settings → Advanced → Developer Mode, then right-click yourself → Copy User ID.")),
        reg, install, msg,
      );
    };
    drawBot();
    const regenAll = el("button", "btn", "Regenerate previews for everyone"); regenAll.type = "button";
    regenAll.addEventListener("click", async () => { regenAll.disabled = true; await regen(allNames.slice(), regenAll); regenAll.disabled = false; });
    const nameIn = field("text", "username", "off"); nameIn.maxLength = 20;
    const create = el("button", "btn primary", "Create user"); create.type = "button";
    const add = async () => {
      note.textContent = "creating…";
      try { show(await post("/api/users", "POST", { name: nameIn.value }), "Created"); nameIn.value = ""; note.textContent = ""; draw(); }
      catch (e) { note.textContent = e.message; }
    };
    create.addEventListener("click", add);
    nameIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    // invite links: one use each, the friend picks their own username and password
    const invNote = field("text", "who is it for? (optional)", "off"); invNote.maxLength = 60;
    const days = el("select", "sel"); days.setAttribute("aria-label", "Valid for");
    [[1, "valid 1 day"], [7, "valid 7 days"], [30, "valid 30 days"]].forEach(([v, l]) => { const o = el("option", "", l); o.value = v; days.append(o); });
    days.value = "7";
    const invMake = el("button", "btn primary", "Create invite link"); invMake.type = "button";
    const invOut = el("div", "handout"), invList = el("div", "setups"), invMsg = el("small", "", "");
    invOut.hidden = true;
    const linkOf = (t) => `${location.origin}/join/${t}`;
    const copyLink = async (t, btn) => { try { await navigator.clipboard.writeText(linkOf(t)); btn.textContent = "Copied"; setTimeout(() => (btn.textContent = "Copy link"), 1500); } catch { invMsg.textContent = "Select the link and copy it by hand."; } };
    const drawInvites = async () => {
      let d;
      try { d = await post("/api/invites", "GET"); } catch (e) { invMsg.textContent = e.message; return; }
      const mkb = (label, cls, fn) => { const b = el("button", `btn ${cls}`, label); b.type = "button"; b.addEventListener("click", () => fn(b)); return b; };
      const ago = (ms) => { const dd = Math.ceil(ms / 86400_000); return dd <= 1 ? "less than a day" : `${dd} days`; };
      invList.replaceChildren(...(d.invites.length ? d.invites : []).map((i) => {
        const rowEl = el("div", "setup"), info = el("div", "setup-info"), acts = el("div", "setup-acts");
        const live = !i.usedBy && i.exp > Date.now();
        info.append(el("b", "", i.note || "Invite link"), el("span", "", i.usedBy ? `used by @${i.usedBy}` : live ? `unused · expires in ${ago(i.exp - Date.now())}` : "expired"));
        if (live) acts.append(mkb("Copy link", "", (b) => copyLink(i.token, b)));
        acts.append(mkb("✕", "icon", async () => {
          if (live && !confirm("Cancel this invite? The link will stop working.")) return;
          try { await post(`/api/invites?token=${i.token}`, "DELETE"); drawInvites(); } catch (e) { invMsg.textContent = e.message; }
        }));
        rowEl.append(info, acts);
        return rowEl;
      }));
      if (!d.invites.length) invList.replaceChildren(el("p", "muted", "No invites yet."));
    };
    invMake.addEventListener("click", async () => {
      invMsg.textContent = "creating…";
      try {
        const d = await post("/api/invites", "POST", { note: invNote.value, days: Number(days.value) });
        const code = el("code", "", linkOf(d.token)), copy = el("button", "btn", "Copy link"); copy.type = "button";
        copy.addEventListener("click", () => copyLink(d.token, copy));
        invOut.replaceChildren(el("b", "", "Invite link ready"), code, copy,
          el("small", "", "Send it to one person. It works once: they choose their username and password, then a short guide sets up their page."));
        invOut.hidden = false; invNote.value = ""; invMsg.textContent = ""; drawInvites();
      } catch (e) { invMsg.textContent = e.message; }
    });
    const migBtn = el("button", "btn", "Copy old data into D1"), migNote = el("small", "", ""); migBtn.type = "button";
    migBtn.addEventListener("click", async () => {
      migNote.className = ""; migNote.textContent = "copying…"; migBtn.disabled = true;
      try {
        const r = await fetch("/api/migrate", { method: "POST" }), d = await r.json().catch(() => ({}));
        migNote.className = r.ok ? "good" : "bad";
        migNote.textContent = r.ok ? `Done: ${d.copied} items copied (${d.skipped} left where they are: uploads and expired items).` : d.error || "Could not copy.";
      } catch { migNote.className = "bad"; migNote.textContent = "Network error."; }
      finally { migBtn.disabled = false; }
    });
    const bkLite = el("a", "btn primary", "Download backup"), bkFull = el("a", "btn", "Download full backup (with uploads)");
    bkLite.href = "/api/backup"; bkFull.href = "/api/backup?uploads=1"; bkLite.setAttribute("download", ""); bkFull.setAttribute("download", "");
    const restoreUp = upload("Restore from a backup file", ".ndjson,.json,application/x-ndjson,application/json", async (f, note) => {
      if (!confirm(`Restore from “${f.name}”? Everything in it replaces what is here now. This can't be undone.`)) return;
      note.textContent = "restoring…"; note.className = "upload-note";
      try {
        const r = await fetch("/api/restore", { method: "POST", headers: { "content-type": "application/x-ndjson" }, body: f });
        const d = await r.json().catch(() => ({}));
        note.textContent = r.ok ? `Restored ${d.restored} items${d.skipped ? `, skipped ${d.skipped}` : ""}${d.bad ? `, ${d.bad} unreadable lines` : ""}. Reload the page to see them.` : (d.error || "Could not restore.") + (d.restored ? ` (${d.restored} items were restored first.)` : "");
      } catch { note.textContent = "Network error."; }
    });
    // status: which keys are set, what is stored where
    const statusBox = el("div", "status-box");
    const drawStatus = async () => {
      statusBox.replaceChildren(el("small", "", "loading…"));
      try {
        const r = await fetch("/api/status"), d = await r.json().catch(() => ({}));
        if (!r.ok) { statusBox.replaceChildren(el("small", "bad", d.error || "Could not load the status.")); return; }
        const rows = el("div", "kv-rows"), kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
        d.secrets.forEach((x) => { const row = el("div", `kv-row ${x.set ? "ok" : "no"}`); row.append(el("b", "", x.set ? "✓" : "✗"), el("span", "", x.name), el("small", "", x.set ? `on: ${x.for}` : `off: run  npx wrangler secret put ${x.needs.split(" and ")[0]}  to enable ${x.for}`)); rows.append(row); });
        const store = el("div", "kv-rows");
        const line = (a, b) => { const row = el("div", "kv-row"); row.append(el("b", "", ""), el("span", "", a), el("small", "", b)); store.append(row); };
        line("Accounts", `${d.users} (the admin and ${d.users - 1} more)`);
        if (d.db) {
          line("Database (D1)", `${d.db.rows.toLocaleString()} rows, about ${kb(d.db.bytes)} (the free limit is 5 GB)`);
          d.db.kinds.slice(0, 5).forEach((k) => line(`  ${k.kind}`, `${k.rows.toLocaleString()} rows, ${kb(k.bytes)}`));
          line("Old data copy", d.db.migrated ? "done: everything small lives in D1" : "NOT done yet: press “Copy old data into D1” under Backup and restore");
        } else line("Database (D1)", "not connected: everything is in KV");
        line("Uploads (KV)", `${d.uploads.tracks} songs, ${d.uploads.images} pictures, ${d.uploads.fonts} fonts`);
        const refresh = el("button", "btn", "Refresh"); refresh.type = "button"; refresh.addEventListener("click", drawStatus);
        statusBox.replaceChildren(group("Keys and secrets", rows), group("Storage", store), refresh);
      } catch { statusBox.replaceChildren(el("small", "bad", "Network error.")); }
    };
    drawStatus();
    pane.append(
      el("p", "muted", "Each user gets a page at /username and can edit only that page. You can edit all of them."),
      ...[section("Site status", statusBox), section("Invite a friend", el("p", "muted", "Make a link that lets one person create their own account."), pair(invNote, days), invMake, invMsg, invOut, invList),
      section("Create an account by hand", pair(nameIn, create), note, handout),
      section("Everyone", list),
      section("Discord bot", botBox),
      section("Users page", el("p", "muted", "The public list of everyone's pages is edited on the page itself: open it while logged in as admin and use the gear in the bottom-right corner (it appears when you move the mouse there)."),
        (() => { const a = el("a", "btn primary", "Open the users page ↗"); a.href = "/users"; return a; })()),
      section("Backup and restore", el("p", "muted", "A copy of everything the site stores: accounts (password hashes included), pages, setups, invites and settings. Keep the file private. The full backup also holds every uploaded song and picture, so it can be large."),
        pair(bkLite, bkFull), restoreUp.box,
        el("p", "muted", "Small data (accounts, pages, settings, history) now lives in the D1 database. After the first deploy with D1, copy the old data over once; it is safe to run again."), migBtn, migNote,
        el("small", "", "Restoring puts every page, account and setting in the file back, replacing what is there now; anything not in the file is left alone. Logins aren't backed up, so everyone stays logged in only if their session survives. A very large restore can take a little while.")),
      section("Previews", el("p", "muted", "The link-preview picture (Discord and others) and the list backgrounds on /users are drawn by each owner's browser when they save. Use these to draw them here from each saved page, for anyone whose are missing or out of date. Every kind of preview the site keeps is included, now and in future."), regenAll, prevNote),
      ].map((n, i) => foldFrom(n, i === 0)),
    );
    drawInvites();
    body.append(pane);
    panel.append(headRow, body);
    draw();
  }

  const TABS = [["profile", "Profile"], ["links", "Links"], ["style", "Style"], ["scene", "Scene"], ["music", "Music"], ["discord", "Connections"], ["library", "Library"], ["account", "Account"]];
  let discordNote = ""; // what happened when the visitor came back from Discord
  let activeTab = "profile";
  let setups = [], setupsLoaded = false; // fetched once per login
  let histPrev = null; // while an older version is being looked at: what to go back to
  // Small CSS sketches of each background, drawn in the current colours.
  const dark = "#050505";
  const SW = {
    veins: `repeating-linear-gradient(115deg,transparent 0 7px,var(--c1) 7px 8px),${dark}`,
    nebula: `radial-gradient(circle at 30% 40%,var(--c1),transparent 60%),radial-gradient(circle at 75% 60%,var(--c2),transparent 55%),#07070f`,
    smoke: `radial-gradient(ellipse at 40% 70%,#3a3a40,transparent 60%),radial-gradient(ellipse at 65% 35%,color-mix(in srgb,var(--c1) 50%,transparent),transparent 55%),${dark}`,
    magma: `linear-gradient(60deg,transparent 46%,var(--c2) 48% 52%,transparent 54%),linear-gradient(-50deg,transparent 46%,var(--c1) 48% 52%,transparent 54%),#120a08`,
    storm: `linear-gradient(100deg,transparent 47%,var(--c3) 49% 50%,transparent 52%),radial-gradient(ellipse at 50% 30%,color-mix(in srgb,var(--c1) 40%,transparent),transparent 70%),${dark}`,
    silk: `repeating-linear-gradient(170deg,${dark} 0 5px,var(--c1) 9px,var(--c3) 10px,${dark} 14px)`,
    ink: `radial-gradient(circle at 35% 55%,transparent 30%,var(--c1) 34%,transparent 40%),radial-gradient(circle at 70% 40%,transparent 18%,var(--c2) 22%,transparent 28%),${dark}`,
    web: `linear-gradient(35deg,transparent 48%,var(--c1) 49% 51%,transparent 52%),linear-gradient(-55deg,transparent 48%,var(--c1) 49% 51%,transparent 52%),radial-gradient(circle,var(--c3) 0 2px,transparent 3px),${dark}`,
    caustics: `radial-gradient(circle at 30% 30%,transparent 30%,var(--c1) 34%,transparent 38%),radial-gradient(circle at 70% 60%,transparent 34%,var(--c1) 38%,transparent 42%),color-mix(in srgb,var(--c1) 12%,${dark})`,
    galaxy: `radial-gradient(circle,var(--c3) 0 6%,var(--c1) 18%,transparent 62%),#05050c`,
    rain: `repeating-linear-gradient(105deg,transparent 0 6px,var(--c1) 6px 7px),linear-gradient(${dark},color-mix(in srgb,var(--c1) 16%,${dark}))`,
    clouds: `radial-gradient(ellipse at 30% 62%,var(--c3) 0 6%,transparent 32%),radial-gradient(ellipse at 70% 45%,color-mix(in srgb,var(--c2) 60%,transparent),transparent 45%),linear-gradient(180deg,${dark},color-mix(in srgb,var(--c1) 30%,${dark}))`,
    eclipse: `radial-gradient(circle,#000 0 26%,var(--c3) 29%,var(--c1) 36%,transparent 68%),${dark}`,
    void: `radial-gradient(circle,color-mix(in srgb,var(--c1) 35%,transparent),transparent 70%),${dark}`,
  };

  // The picture URL box and the upload button, used in settings and in the welcome guide.
  function avatarControls() {
    const avatarUrl = text(() => (String(P.avatar).startsWith("data:") ? "" : P.avatar), (v) => (P.avatar = v), "image or GIF link, or upload below");
    const pic = upload("Upload picture", "image/*", async (f, note) => {
      try {
        if (f.type === "image/gif") {
          // Redrawing a GIF would freeze it on its first frame, so the file itself is stored.
          if (f.size > 6 * 1024 * 1024) { note.textContent = "GIFs can be up to 6 MB."; return; }
          note.textContent = "uploading…";
          const r = await fetch("/api/image", { method: "PUT", headers: { "content-type": "image/gif" }, body: f });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
          P.avatar = d.src; avatarUrl.value = "";
          note.textContent = `${f.name} (animated)`;
          changed();
          return;
        }
        // shrink to a 256px square so it fits comfortably in saved settings
        const bmp = await createImageBitmap(f);
        const c = document.createElement("canvas"); c.width = c.height = 256;
        const side = Math.min(bmp.width, bmp.height);
        c.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
        P.avatar = c.toDataURL("image/webp", 0.85);
        avatarUrl.value = "";
        note.textContent = f.name;
        changed();
      } catch { note.textContent = "Could not read that image."; }
    });
    return { avatarUrl, pic };
  }

  function buildSettings() {
    news.folds = {}; news.tabs = {}; foldReady = false;
    panel.replaceChildren();
    const headRow = el("div", "panel-head");
    const close = el("button", "btn icon", "✕"); close.type = "button";
    close.setAttribute("aria-label", "Close settings");
    close.addEventListener("click", () => (panel.hidden = true));
    headRow.append(el("h2", "", "Settings"), close);

    // profile
    const { avatarUrl, pic } = avatarControls();
    const linkedD = discordFull && discordFull.linked ? discordFull : null;
    const nameSynced = !!(linkedD && P.sync && P.sync.username && linkedD.name), picSynced = !!(linkedD && P.sync && P.sync.pfp && linkedD.avatar);
    const nameIn = text(() => P.displayName, (v) => (P.displayName = v));
    nameIn.disabled = nameSynced;
    const profileRows = [
      row("Name", nameIn, nameSynced ? "Using your Discord username. Switch that off in the Connections tab to type your own." : `Shown big on the card. Your username @${pageName} and UID${pageUid ? ` ${pageUid}` : ""} are fixed.`),
      row("Tagline", text(() => P.tagline, (v) => (P.tagline = v), "shown after your @handle")),
      row("Location", text(() => P.location, (v) => (P.location = v))),
      picSynced ? group("Picture", el("p", "muted", "Using your Discord picture. Switch that off in the Connections tab to use your own.")) : group("Picture", avatarUrl, pic),
      row("Bio lines", area(() => (P.bio || []).join("\n"), (v) => (P.bio = lines(v)), "one line per row, typed out in turn")),
    ];

    // what is shown
    const cardNames = [["uid", "UID tag"], ["views", "View count"], ["clock", "Location + clock"], ["avatar", "Picture"], ["handle", "@handle line"],
      ["bio", "Bio"], ["presence", "Discord status and activity"], ["socials", "Social icons"], ["links", "Link buttons"], ["embeds", "Embedded players"],
      ["player", "Music player"], ["lyrics", "Lyrics"]];
    const grid = el("div", "toggles");
    cardNames.forEach(([k, label]) => grid.append(toggle(label, () => P.show[k], (v) => (P.show[k] = v))));
    const profile = [
      fold("Identity", true, ...profileRows),
      fold("What's shown", false, el("p", "muted", "Switch off anything you don't want on the page."), grid),
    ];

    // theme
    const same = (c) => c.every((x, i) => x.toLowerCase() === accent[i].toLowerCase());
    const pickerEls = [];
    const presets = tiles(
      Object.entries(THEMES).map(([name, c]) => [name, name, `linear-gradient(90deg, ${c[0]} 0 45%, ${c[1]} 45% 85%, ${c[2]} 85%)`]),
      () => (Object.entries(THEMES).find(([, c]) => same(c)) || [])[0],
      (name) => { P.accent = THEMES[name].slice(); pickerEls.forEach((p, i) => (p.value = P.accent[i])); },
      (b, v) => tagItem(b, "style.colours", `theme:${v}`),
    );
    const fromPic = el("button", "btn", "Make colours from my picture"), fromPicNote = el("small", "", "");
    fromPic.type = "button";
    fromPic.addEventListener("click", async () => {
      fromPicNote.className = ""; fromPicNote.textContent = "looking…"; fromPic.disabled = true;
      try {
        const img = await loadImage(P.avatar);
        if (!img) { fromPicNote.className = "bad"; fromPicNote.textContent = P.avatar ? "That picture couldn't be read (some sites block it). Upload it instead." : "Add a picture first (Profile tab)."; return; }
        let pal = null;
        try { pal = paletteFrom(img); } catch { fromPicNote.className = "bad"; fromPicNote.textContent = "That picture is from a site that doesn't allow reading it. Upload it instead."; return; }
        if (!pal) { fromPicNote.className = "bad"; fromPicNote.textContent = "That picture has no colour to pick from (it's black, white or grey)."; return; }
        P.accent = pal; pickerEls.forEach((p, i) => (p.value = pal[i])); changed(); presets.mark();
        fromPicNote.className = "good"; fromPicNote.textContent = "Done. Press Save to keep it, or save it as a colourway below.";
      } finally { fromPic.disabled = false; }
    });
    const pickers = el("div", "pickers");
    ["Main", "Secondary", "Highlight"].forEach((label, i) => {
      const c = el("input"); c.type = "color"; c.value = accent[i];
      c.addEventListener("input", () => { P.accent = accent.slice(); P.accent[i] = c.value; changed(); presets.mark(); });
      const l = el("label", "pick"); l.append(c, el("span", "", label));
      pickers.append(l);
      pickerEls.push(c);
    });
    const sty = () => (P.style = P.style || clone(DEFAULTS.style));
    const opt = pickTiles;
    // saved colourways: your own colour sets, kept with the page
    const ways = el("div", "tiles ways"), wayName = el("input"), waySave = el("button", "btn primary", "Save these colours"), wayNote = el("small", "", "");
    wayName.type = "text"; wayName.placeholder = "name, e.g. midnight pink"; wayName.maxLength = 24; waySave.type = "button";
    const hexOk = (v) => /^#[0-9a-f]{6}$/i.test(v);
    const drawWays = () => {
      const list = (Array.isArray(P.colorways) ? P.colorways : []).filter((w) => w && Array.isArray(w.c) && w.c.length === 3 && w.c.every(hexOk));
      ways.replaceChildren(...list.map((w) => {
        const cell = el("div", "way"), b = el("button", "tile"), del = el("button", "way-x", "✕");
        b.type = "button"; del.type = "button"; del.title = `Delete ${w.name}`; del.setAttribute("aria-label", `Delete ${w.name}`);
        const sw = el("i"); sw.style.background = `linear-gradient(90deg, ${w.c[0]} 0 45%, ${w.c[1]} 45% 85%, ${w.c[2]} 85%)`;
        b.append(sw, el("span", "", w.name)); b.setAttribute("aria-pressed", String(same(w.c)));
        b.addEventListener("click", () => { P.accent = w.c.slice(); pickerEls.forEach((p, i) => (p.value = P.accent[i])); changed(); drawWays(); presets.mark(); });
        del.addEventListener("click", () => { P.colorways = list.filter((x) => x !== w); changed(); drawWays(); });
        cell.append(b, del); return cell;
      }));
      ways.hidden = !list.length;
    };
    waySave.addEventListener("click", () => {
      const name = wayName.value.trim().replace(/\s+/g, " ");
      if (!name) { wayNote.textContent = "Give it a name first."; return; }
      const list = (Array.isArray(P.colorways) ? P.colorways : []).filter((w) => w && typeof w.name === "string");
      const at = list.findIndex((w) => w.name.toLowerCase() === name.toLowerCase());
      if (at < 0 && list.length >= 24) { wayNote.textContent = "That's the limit: delete one first."; return; }
      const entry = { name, c: accent.slice() };
      if (at >= 0) list[at] = entry; else list.push(entry);
      P.colorways = list; wayName.value = ""; wayNote.textContent = `Saved “${name}”. Press Save to keep it.`; changed(); drawWays();
    });
    wayName.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); waySave.click(); } });
    drawWays();
    const glitch = el("input"); glitch.type = "color"; glitch.value = /^#[0-9a-f]{6}$/i.test(sty().glitch) ? sty().glitch : DEFAULTS.style.glitch;
    glitch.addEventListener("input", () => { sty().glitch = glitch.value; changed(); });
    const glitchPick = el("label", "pick"); glitchPick.append(glitch, el("span", "", "Glitch colour"));
    const glitchRow = el("div", "pickers"); glitchRow.append(glitchPick);
    const actColor = el("input"); actColor.type = "color"; actColor.value = /^#[0-9a-f]{6}$/i.test(sty().actColor) ? sty().actColor : accent[0];
    actColor.addEventListener("input", () => { sty().actColor = actColor.value; changed(); });
    const actPick = el("label", "pick"); actPick.append(actColor, el("span", "", "Panel colour"));
    const actReset = el("button", "btn", "Use the card's colour"); actReset.type = "button";
    actReset.addEventListener("click", () => { delete sty().actColor; actColor.value = accent[0]; changed(); });
    const actRow = el("div", "pickers"); actRow.append(actPick, actReset);
    const actPreview = el("button", "btn", "▶ Show an example"); actPreview.type = "button"; actPreview.addEventListener("click", previewActivity);
    const replay = el("button", "btn", "▶ Play it again"); replay.type = "button"; replay.addEventListener("click", replayEnter);
    const playIntro = el("button", "btn", "▶ Play it"); playIntro.type = "button"; playIntro.addEventListener("click", previewIntro);
    const two = (...kids) => { const g = el("div", "toggles"); g.append(...kids); return g; };
    const makeSearch = (placeholder, none) => {
      const input = el("input"), nothing = el("p", "muted", none), bar = el("div", "style-search");
      input.type = "search"; input.placeholder = placeholder; input.setAttribute("aria-label", placeholder); input.autocomplete = "off";
      nothing.hidden = true; bar.append(input);
      return { input, nothing, bar };
    };
    const styleS = makeSearch("Search the look: font, neon, card, colours…", "Nothing in Style matches that.");
    const sceneS = makeSearch("Search the scene: cursor, snow, intro, particles…", "Nothing in Scene matches that.");
    const styleTab = [
      styleS.bar, styleS.nothing,
      fold("Colours", true, presets, group("Your own colours", pickers), group("From your picture", fromPic, fromPicNote, el("small", "", "Picks a main colour, a second and a highlight from the colours in your profile picture.")),
        tagFeat(group("Your colourways", ways, pair(wayName, waySave), wayNote, el("small", "", "Saves the three colours above under a name, so you can come back to them. They are kept with this page.")), "style.colours", "feat:colourways")),
      fold("Corners", false, el("p", "muted", "How round things are, whatever style you pick. 0 is sharp."), (() => {
        const box = el("div", "sliders");
        [["rCard", "Card", 0, 48, 1, "px"], ["rBtn", "Buttons and boxes", 0, 32, 1, "px"], ["rAv", "Picture", 0, 50, 1, "%"]]
          .forEach(([k, label, min, max, step, unit]) => box.append(slider(label, () => radius(sty()[k], DEFAULTS.style[k], max), (v) => (sty()[k] = v), min, max, step, unit)));
        return box;
      })()),
      fold("Card", false, group("Card style", opt("card")),
        group("Moving border", opt("border"), el("small", "", "Shows on Glass, Solid and Soft cards.")),
        two(toggle("Corner brackets", () => sty().corners !== false, (v) => (sty().corners = v)), toggle("3D tilt", () => P.fx.tilt, (v) => (P.fx.tilt = v))),
        group("Tilt and glow", slider("Tilt strength", () => amount("amt", "tilt", 2), (v) => ((P.amt = P.amt || {}).tilt = v), 0, 2, 0.05), slider("Card glow", () => amount("amt", "glow", 2.5), (v) => ((P.amt = P.amt || {}).glow = v), 0, 2.5, 0.05)),
        group("Reacts to the beat", opt("react"), slider("Strength", () => amount("amt", "react", 3), (v) => ((P.amt = P.amt || {}).react = v), 0, 2.5, 0.05),
          el("small", "", "Follows the music when it plays through the page (the built-in tracks and your uploads). SoundCloud can't be listened to, so it doesn't drive this."))),
      fold("Picture", false, group("Shape", opt("avatar")), group("Ring around it", opt("ring"))),
      fold("Name", false, group("Effect", opt("name")), group("Motion", opt("nameFx"), el("small", "", "Not everyone likes the glitch: Still turns off the glitch, the beat split and the entrance scramble.")), group("Second colour of the glitch", glitchRow, el("small", "", "The colour that splits off the name on the beat and when you hover it.")), group("Font", fontTiles("nameFont", NAME_FONTS), tagFeat(group("Your own font", customFontRow("nameFont")), "style.name", "feat:customfont"))),
      fold("Text font", false, el("p", "muted", "Used for everything except your name."), fontTiles("bodyFont", BODY_FONTS), tagFeat(group("Your own font", customFontRow("bodyFont")), "style.text", "feat:customfont")),
      fold("Text effects", false, el("p", "muted", "How your tagline and bio move. The name's motion is under Name."),
        group("Tagline", opt("taglineFx")), group("Bio", opt("bioFx"))),
      fold("Buttons", false, group("Link buttons", opt("links")), group("Social icons", opt("socials"))),
      fold("Discord activity", false, el("p", "muted", "The panel beside your card that shows what you're playing or listening to. It has its own look, separate from the card."),
        group("Style", opt("act")),
        group("Corners", slider("Roundness", () => radius(sty().rAct, radius(sty().rBtn, DEFAULTS.style.rBtn, 32), 32), (v) => (sty().rAct = v), 0, 32, 1, "px")),
        toggle("Accent stripe on the left", () => sty().actStripe !== false, (v) => (sty().actStripe = v)),
        group("Accent colour", actRow), actPreview,
        el("small", "", "Only appears while you're doing something on Discord (see the Connections tab). The example is made up and lasts a few seconds.")),
    ];
    const sceneFolds = [
      fold("Cursor", false, group("Cursor style", opt("cursor")),
        two(toggle("Sparkle trail behind the cursor", () => P.fx.trail !== false, (v) => (P.fx.trail = v)),
          toggle("Sparks when you click", () => P.fx.click !== false, (v) => (P.fx.click = v))),
        el("small", "", "Hidden removes the cursor entirely, which pairs well with the trail."),
        tagFeat(group("Your own cursor picture", customCursorRow()), "style.cursor", "feat:customcursor")),
      fold("Intro", false,
        toggle("“Click to enter” screen", () => P.show.enter !== false, (v) => (P.show.enter = v)),
        el("small", "", "Off drops the button: the intro (if you pick one) plays and your page appears by itself. Music then starts on the visitor's first click, since browsers block sound until they act."),
        group("What plays first", opt("intro", previewIntro)), playIntro,
        el("small", "", "Uses your name and accent colour. Choose None to skip it. Visitors who prefer reduced motion skip it.")),
      fold("Entrance", false, group("How the card appears after the click", opt("enter", replayEnter)), replay),
    ];
    // Typing narrows the tab to the sections and options that mention it, opening them. Clearing puts everything back.
    const wireSearch = (S, styleTab) => {
    const styleSearch = S.input, styleNone = S.nothing;
    const TILE = ".ptile, .ftile, .tile, .way";
    const runStyleSearch = () => {
      const q = styleSearch.value.trim().toLowerCase();
      let any = false;
      styleTab.filter((f) => f.classList && f.classList.contains("fold")).forEach((f) => {
        const parts = [...f.querySelectorAll(":scope > .fold-body > *")];
        if (!q) {
          f.hidden = false; parts.forEach((p) => { p.hidden = false; p.querySelectorAll(TILE).forEach((t) => (t.hidden = false)); });
          if (f.dataset.was !== undefined) { f.open = f.dataset.was === "1"; delete f.dataset.was; }
          return;
        }
        const titleHit = f.querySelector("summary").textContent.toLowerCase().includes(q);
        let hit = titleHit;
        parts.forEach((p) => {
          const tiles = [...p.querySelectorAll(TILE)];
          const hasQ = (n) => n.textContent.toLowerCase().includes(q);
          let show = titleHit || hasQ(p);
          if (show && tiles.length && !titleHit) { // the match may be one tile's name rather than the group's label
            const bare = p.cloneNode(true); bare.querySelectorAll(TILE).forEach((t) => t.remove());
            const labelHit = hasQ(bare);
            tiles.forEach((t) => (t.hidden = !(labelHit || hasQ(t))));
            show = labelHit || tiles.some(hasQ);
          } else tiles.forEach((t) => (t.hidden = false));
          p.hidden = !show; if (show) hit = true;
        });
        f.hidden = !hit;
        if (hit) { if (f.dataset.was === undefined) f.dataset.was = f.open ? "1" : "0"; f.open = true; any = true; }
      });
      styleNone.hidden = !q || any;
    };
    styleSearch.addEventListener("input", () => { if (styleSearch.value.trim()) styleSearching = true; else setTimeout(() => (styleSearching = false), 150); runStyleSearch(); });
    };
    wireSearch(styleS, styleTab);

    // background
    const fxGrid = el("div", "toggles");
    [["scan", "Scanlines"], ["grain", "Film grain"], ["embers", "Floating particles"]]
      .forEach(([k, label]) => fxGrid.append(toggle(label, () => P.fx[k], (v) => (P.fx[k] = v))));
    const sliders = (key, defs) => {
      const box = el("div", "sliders");
      defs.forEach(([k, label, min, max, step, unit]) =>
        box.append(slider(label, () => P[key][k], (v) => (P[key][k] = v), min, max, step, unit)));
      return box;
    };
    const own = () => ((P.bgs = P.bgs || {})[P.background] = P.bgs[P.background] || {});
    const one = (label, get, set, min, max, step, unit) => slider(label, get, set, min, max, step, unit);
    // The sliders change with the background: its own options first, then the shared ones.
    const tuneBox = el("div", "sub");
    const drawTune = () => {
      const sc = SCENES[P.background] || SCENES.veins;
      const mine = el("div", "sliders"), shared = el("div", "sliders");
      (sc.opts || []).forEach(([k, label, min, max], i) => mine.append(one(label, () => sv(i), (v) => (own()[k] = v), min, max)));
      [["speed", "Speed", 0, 3], ["bright", "Brightness", 0.2, 2], ["zoom", "Zoom", 0.4, 2.5], ["react", "Beat reaction", 0, 3],
        ["mouse", "Mouse pull", 0, 3], ["vignette", "Edge darkening", 0, 1.5], ["blur", "Blur", 0, 20, 1, "px"]]
        .forEach(([k, label, min, max, step, unit]) => shared.append(one(label, () => tv(k, 40), (v) => (own()[k] = v), min, max, step, unit)));
      const resetBg = el("button", "btn", `Reset ${sc.label.replace(/ \(.*/, "")}`); resetBg.type = "button";
      resetBg.addEventListener("click", () => { delete P.bgs[P.background]; drawTune(); changed(); });
      tuneBox.replaceChildren(section(`${sc.label.replace(/ \(.*/, "")} settings`, mine), section("Motion and light", shared, resetBg));
    };
    drawTune();

    // picture behind the effect
    const im = () => (P.bgImage = P.bgImage || clone(DEFAULTS.bgImage));
    const imgUrl = text(() => (String(im().src).startsWith("/api/") ? "" : im().src), (v) => { im().src = v.trim(); if (im().src) im().on = true; }, "https://… or upload below");
    const imgUp = upload("Upload image", "image/*", async (f, note) => {
      note.textContent = "uploading…";
      try {
        // Shrink to at most 2560px wide so it loads fast for visitors.
        const bmp = await createImageBitmap(f);
        const k = Math.min(1, 2560 / bmp.width);
        const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
        const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.86));
        const r = await fetch("/api/image", { method: "PUT", headers: { "content-type": "image/jpeg" }, body: blob });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
        im().src = d.src; im().on = true; imgUrl.value = "";
        note.textContent = `Uploaded ${f.name}. Press Save to make it live.`;
        buildSettings(); changed();
      } catch { note.textContent = "Could not read that image."; }
    });
    const imgSec = section("Picture behind the effect",
      el("p", "muted", "Dark parts of the background turn see-through, so the effect glows on top of your picture."),
      toggle("Show a picture behind", () => im().on, (v) => (im().on = v)),
      group("Picture", imgUrl, imgUp),
      sliders("bgImage", [["dim", "Picture brightness", 0, 1.2], ["blur", "Picture blur", 0, 20, 1, "px"], ["cover", "Effect strength", 0.3, 6]]),
    );

    const sceneTiles = tiles(Object.entries(SCENES).map(([k, sc]) => [k, sc.label, SW[k]]), () => P.background, (v) => { P.background = v; drawTune(); }, (b, v) => tagItem(b, "bg", `bg:${v}`));
    sceneTiles.classList.add("big");
    // Swap each sketch for a real render, one per frame so the panel never stutters.
    Object.keys(SCENES).forEach((k, i) => setTimeout(() => {
      const url = bg.thumb(k), cell = sceneTiles.children[i];
      if (url && cell && cell.isConnected) cell.firstChild.style.background = `center / cover url("${url}")`;
    }, 60 + i * 45));
    const resetAmt = el("button", "btn", "Reset overlays"); resetAmt.type = "button";
    resetAmt.addEventListener("click", () => { P.amt = clone(DEFAULTS.amt); buildSettings(); changed(); });
    const overlaysSec = section("Overlays and weather", fxGrid, group("Particle style", opt("particles")),
      tagFeat(group("Seasonal weather", opt("season"), el("small", "", "Snow in winter, blossom in spring, fireflies in summer, falling leaves in autumn. Off turns it off.")), "bg", "feat:season"),
      sliders("amt", [["scan", "Scanline strength", 0, 3], ["grain", "Grain strength", 0, 3], ["embers", "Particle amount", 0, 3], ["season", "Seasonal amount", 0, 3]]), resetAmt);
    const background = [
      sceneS.bar, sceneS.nothing,
      fold("Background", true, sceneTiles, tuneBox),
      foldFrom(imgSec),
      foldFrom(overlaysSec),
      ...sceneFolds,
    ];
    wireSearch(sceneS, background);

    // music
    const custom = el("div", "sub");
    const titleIn = text(() => P.music.title, (v) => (P.music.title = v));
    const song = upload("Upload song", "audio/*", async (f, note) => {
      if (f.size > 20 * 1024 * 1024) { note.textContent = "Too large — the limit is 20 MB."; return; }
      note.textContent = `uploading ${f.name}…`;
      try {
        const r = await fetch("/api/track", {
          method: "PUT",
          headers: { "content-type": f.type || "audio/mpeg" },
          body: f,
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
        P.music.src = d.src;
        await normalise(await f.arrayBuffer());
        // "Artist - Song [Official Audio].mp3" → title "Song", artist "Artist"
        const bits = f.name.replace(/\.[^.]+$/, "").replace(/[\[(][^\])]*(official|audio|video|lyric)[^\])]*[\])]/gi, "").replace(/_/g, " ").split(/\s+[-–—]\s+/).map((b) => b.trim()).filter(Boolean);
        P.music.title = bits.length > 1 ? bits[1] : bits[0] || f.name;
        if (bits.length > 1) P.music.artist = artistIn.value = bits[0];
        titleIn.value = P.music.title;
        note.textContent = `Uploaded ${f.name}. Press Save to make it live.`;
        changed();
      } catch { note.textContent = "Network error during upload."; }
    });
    song.note.textContent = P.music.src ? "A song is uploaded. Upload another to replace it." : "No song uploaded yet (max 20 MB).";
    const artistIn = text(() => P.music.artist, (v) => (P.music.artist = v));
    const loudNote = el("small", "", "");
    const trim = el("div");
    const drawTrim = () => trim.replaceChildren(sliders("music", [["gainDb", "Volume trim", -24, 12, 0.1, " dB"]]));
    const describe = () => (loudNote.textContent = P.music.track === "soundcloud"
      ? (P.music.lufs == null
        ? "Not measured yet. Measure it below (your browser will ask to share this tab's sound for a moment), or set the level by ear. SoundCloud can only be turned down."
        : `Measured about ${(+P.music.lufs).toFixed(1)} LUFS, playing at ${(+P.music.lufs + Math.min(0, trimDb())).toFixed(1)} LUFS.`)
      : P.music.lufs == null ? "Not measured yet."
      : `Measured ${(+P.music.lufs).toFixed(1)} LUFS, playing at ${(+P.music.lufs + trimDb()).toFixed(1)} LUFS.`);
    // Measures the song and sets the trim so it plays at the target loudness.
    async function normalise(bytes) {
      loudNote.textContent = "measuring loudness…";
      try {
        const m = await measureLoudness(bytes);
        P.music.lufs = Math.round(m.lufs * 10) / 10;
        P.music.gainDb = gainFor(m);
        drawTrim(); changed(); describe();
        if (P.music.lufs + P.music.gainDb < TARGET_LUFS - 0.2) loudNote.textContent += " Held below −14 so the peaks don't clip.";
      } catch { loudNote.textContent = "Could not measure that file. Set the level by hand."; }
    }
    const norm = el("button", "btn", "Normalise to −14 LUFS"); norm.type = "button";
    norm.addEventListener("click", async () => {
      if (!P.music.src) { loudNote.textContent = "Upload a song first."; return; }
      try { await normalise(await (await fetch(P.music.src)).arrayBuffer()); }
      catch { loudNote.textContent = "Could not load the uploaded song."; }
    });
    drawTrim();
    trim.addEventListener("input", describe);
    // SoundCloud: measure it by listening to this tab for a while, then turn it down to −14 LUFS if it is louder
    const measureSC = el("button", "btn", "Measure SoundCloud loudness"); measureSC.type = "button";
    const SC_WINDOW = 45; // seconds listened to, from a fifth of the way into the song when its length is known
    measureSC.addEventListener("click", async () => {
      const st = sc;
      if (!st || !st.w) { loudNote.textContent = "Load a SoundCloud track first: paste a link above and wait for it to say Loaded."; return; }
      measureSC.disabled = true; loudNote.classList.remove("bad");
      loudNote.textContent = "Your browser will ask to share this tab: choose “This tab” and tick “Share tab audio”. The sound is only measured here; nothing is recorded or uploaded.";
      try {
        const m = await captureTabLoudness({
          seconds: SC_WINDOW,
          begin: async () => { st.w.setVolume(100); st.w.seekTo((st.dur > 120 ? st.dur * 0.2 : 0) * 1000); st.w.play(); },
          tick: (n) => (loudNote.textContent = `Measuring… ${n} of ${SC_WINDOW} seconds. Leave the song playing.`),
        });
        const need = TARGET_LUFS - m.lufs;
        P.music.lufs = Math.round(m.lufs * 10) / 10;
        P.music.gainDb = Math.round(Math.min(0, need) * 10) / 10; // SoundCloud's volume can only go down
        drawTrim(); changed(); describe();
        if (need > 0.2) loudNote.textContent += " That is quieter than −14 and SoundCloud can't be turned up, so it plays at full volume.";
      } catch (e) {
        loudNote.classList.add("bad");
        loudNote.textContent = e.message === "unsupported" ? "This browser can't share tab audio. Use Chrome or Edge on a computer, or set the level by ear."
          : e.message === "declined" ? "Sharing was cancelled, so nothing was measured."
          : e.message === "noaudio" ? "No sound was shared. Try again, choose “This tab” and tick “Share tab audio”."
          : e.message === "silent" ? "Nothing was heard. Check that the song was playing and “Share tab audio” was ticked, then try again."
          : "Could not measure it. Try again.";
      } finally { measureSC.disabled = false; applyGain(); }
    });
    const loudSec = section("Loudness", loudNote, trim, norm, measureSC);
    custom.append(group("Your song", song));

    // soundcloud link
    loadSC().catch(() => {}); // fetch SoundCloud's player script now, so picking a track doesn't wait for it
    const scNote = el("small", "", "Paste the full link to a public SoundCloud track. The whole song plays.");
    const scIn = text(() => P.music.soundcloud, (v) => {
      if (v.trim() !== P.music.soundcloud) { P.music.lufs = null; P.music.gainDb = 0; drawTrim(); describe(); } // a new song needs measuring again
      P.music.soundcloud = v.trim();
      scNote.textContent = !v.trim() ? "" : scUrl(v) ? "loading track…" : "That doesn't look like a SoundCloud track link.";
    }, "https://soundcloud.com/artist/track");
    scStatus = (msg, problem) => { if (scIn.isConnected) { scNote.textContent = msg; scNote.classList.toggle("bad", !!problem); } };
    scInfo = (snd) => {
      if (!scIn.isConnected) return;
      scNote.classList.remove("bad");
      P.music.title = titleIn.value = snd.title || ""; P.music.artist = artistIn.value = (snd.user && snd.user.username) || "";
      scNote.textContent = `Loaded ${P.music.title}${P.music.artist ? ` — ${P.music.artist}` : ""}.`;
      changed();
    };
    const scRow = el("div", "sub");
    const scPick = (t) => { scIn.value = t.url; scIn.dispatchEvent(new Event("input", { bubbles: true })); };
    const scLink = row("SoundCloud track link", scIn);
    scLink.append(scNote);
    scRow.append(scLink, tagFeat(group("Search SoundCloud", scSearchBox(() => P.music.title, scPick)), "music", "feat:scsearch"));
    if (sc && sc.error) scStatus(sc.error, true);

    // lyrics
    const lyNote = el("small", "", "Find online looks for word-by-word timing first. Timed lines look like [00:12.50] words; plain lines are spread evenly. Bracketed ad-libs like (yeah) are hidden.");
    const lyArea = area(() => P.music.lyrics, (v) => (P.music.lyrics = v), "[00:12.50] first line\n[00:16.10] second line", 7);
    const setLyrics = (v, msg) => { P.music.lyrics = lyArea.value = v; lyNote.textContent = msg; changed(); };
    const find = el("button", "btn", "Find online"); find.type = "button";
    find.addEventListener("click", async () => {
      const title = (P.music.title || "").trim();
      if (!title) { lyNote.textContent = "Fill in the song title first."; return; }
      lyNote.textContent = "searching…";
      const dur = (songTime() || {}).d || 0;
      // The worker tries several services and returns the best it finds: word-timed, line-timed, then plain.
      try {
        const r = await api(`/api/lyrics?${new URLSearchParams({ title, artist: P.music.artist || "", duration: dur ? dur.toFixed(1) : "" })}`, "GET");
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { lyNote.textContent = d.error || "Nothing found. Paste the lyrics and use Tap to sync."; return; }
        const what = { word: "Word-by-word", line: "Line-timed", plain: "Untimed" }[d.kind] || "Lyrics";
        setLyrics(d.lyrics, `${what} lyrics found for ${d.title} — ${d.artist} (from ${d.source}).`
          + (d.kind !== "word" && (d.trace || []).length ? ` Word timing unavailable — ${d.trace.filter((t) => !/: ok$/.test(t)).slice(0, 3).join("; ")}.` : "")
          + (d.kind === "plain" ? " Use Tap to sync to time them." : ""));
      } catch { lyNote.textContent = "Could not reach the lyrics service."; }
    });
    const lrc = upload("Upload .lrc", ".lrc,.txt,text/plain", async (f, note) => {
      if (f.size > 200_000) { note.textContent = "That file is too large to be lyrics."; return; }
      note.textContent = "";
      setLyrics(await f.text(), `Loaded ${f.name}.`);
    });
    // Tap to sync: play the song from the start and press once as each line begins.
    const tap = el("button", "btn", "Tap to sync"); tap.type = "button";
    let tapping = null;
    const stamp = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(2).padStart(5, "0")}`;
    tap.addEventListener("click", () => {
      if (!tapping) {
        const todo = parseLyrics(P.music.lyrics).lines.map((l) => l.text).filter(Boolean);
        if (!todo.length) { lyNote.textContent = "Paste the lyrics first, one line per row."; return; }
        if (!songTime()) { lyNote.textContent = "Enter the page and pick your upload or a SoundCloud link first."; return; }
        tapping = { todo, done: [] };
        restartSong();
        tap.textContent = "Tap: line 1"; tap.classList.add("primary");
        lyNote.textContent = `Song restarted. Tap when this line starts: “${todo[0]}”`;
        return;
      }
      const { todo, done } = tapping;
      done.push(`[${stamp(Math.max(0, songTime().t))}] ${todo[done.length]}`);
      if (done.length < todo.length) {
        tap.textContent = `Tap: line ${done.length + 1}/${todo.length}`;
        lyNote.textContent = `Next: “${todo[done.length]}”`;
        return;
      }
      tapping = null; tap.textContent = "Tap to sync"; tap.classList.remove("primary");
      setLyrics(done.join("\n"), "Synced. Press Save to make it live.");
    });
    const lyTools = el("div", "upload"); lyTools.append(find, lrc.box, tap);
    const lyricsSec = section("Lyrics",
      pair(row("Title", titleIn), row("Artist", artistIn)),
      row("Lyrics", lyArea), lyNote, lyTools,
      sliders("music", [["lyricOffset", "Timing nudge", -5, 5, 0.1, "s"]]),
      toggle("Show lyrics beside the card", () => P.show.lyrics, (v) => (P.show.lyrics = v)),
    );
    const showCustom = () => {
      custom.hidden = P.music.track !== "custom";
      scRow.hidden = P.music.track !== "soundcloud";
      lyricsSec.hidden = loudSec.hidden = custom.hidden && scRow.hidden;
      norm.hidden = P.music.track === "soundcloud"; measureSC.hidden = P.music.track !== "soundcloud";
      describe();
      norm.hidden = custom.hidden;
      describe();
    };
    const music = [
      fold("Track", true, choices([...Object.entries(TRACKS).map(([k, t]) => [k, t.title]), ["custom", "Your upload"], ["soundcloud", "SoundCloud link"], ["off", "No music"]],
        () => P.music.track, (v) => { P.music.track = v; showCustom(); }), custom, scRow),
      foldFrom(loudSec), foldFrom(lyricsSec),
    ];
    showCustom();

    // suggestions from the linked Discord account: each one adds or removes a link button
    const suggest = el("div", "sub");
    if (linkedD && (linkedD.connections || []).length) {
      const box = el("div", "toggles single");
      linkedD.connections.forEach((c) => {
        box.append(toggle(`${c.title}${c.subtitle ? ` · ${c.subtitle}` : ""}`, () => (P.links || []).some((l) => l.from === c.key), (v) => {
          P.links = (P.links || []).filter((l) => l.from !== c.key);
          if (v) P.links.push({ title: c.title, subtitle: c.subtitle, url: c.url, icon: c.icon, from: c.key });
          setTimeout(buildSettings, 0); // the link list below picks up the change
        }));
      });
      suggest.append(tagFeat(section("From your Discord", el("p", "muted", "Your public Discord connections. Switch one on to add it as a link button, off to remove it. You can still edit or reorder them below."), box), "links", "feat:suggested"));
    } else {
      suggest.append(tagFeat(section("From your Discord", el("p", "muted", linkedD ? "Discord shows no public connections to suggest. Make some public in Discord → Settings → Connections, then press Refresh in the Connections tab." : "Link your Discord in the Connections tab to get your connections suggested here.")), "links", "feat:suggested"));
    }
    // links
    const linkRaw = [
      suggest,
      section("Link buttons", el("p", "muted", "The big buttons on your card. Paste a link and its icon is picked for you; click the icon to change it."), listEditor("links", "link", "Add link button")),
      section("Social icons", el("p", "muted", "The small row of icons under your bio."), listEditor("socials", "social", "Add social icon")),
      tagFeat(section("Embedded players", el("p", "muted", `Show a video, playlist or song right on your card (up to 3). Paste a ${EMBED_HELP}.`), embedsEditor()), "links", "feat:embeds"),
    ];
    const linkSec = [linkRaw[1], linkRaw[2], linkRaw[3], suggest.firstElementChild].map((n, i) => foldFrom(n, i === 0));

    // discord: link an account and choose what to copy from it
    const D = discordFull;
    const dMsg = el("small", "", discordNote ? ({ ok: "Linked. Choose what to use below.", cancelled: "Linking was cancelled.", expired: "That link attempt expired. Try again.", "wrong-account": "You were logged in as someone else. Try again.", failed: "Discord refused or something went wrong. Try again." }[discordNote] || discordNote) : "");
    if (discordNote === "ok") dMsg.className = "good";
    discordNote = "";
    const syncBox = () => P.sync || (P.sync = { pfp: false, username: false, presence: false, decoration: false });
    const syncToggle = (label, key, hint, disabled) => {
      const t = toggle(label, () => !!syncBox()[key], (v) => { syncBox()[key] = v; setTimeout(buildSettings, 0); });
      if (disabled) t.querySelector("input").disabled = true;
      const w = el("div", "sync-row"); w.append(t, el("small", "", hint));
      return w;
    };
    // Steam: show what you're playing, taken from your public Steam profile
    const stm = () => (P.steam = P.steam && typeof P.steam === "object" ? P.steam : { id: "", name: "", on: false });
    const steamNote = el("small", "", stm().id ? `Using ${stm().name || "Steam ID " + stm().id}.` : "");
    const steamIn = el("input"); steamIn.type = "text"; steamIn.placeholder = "steamcommunity.com/id/you, your custom name, or the 17-digit ID"; steamIn.spellcheck = false;
    steamIn.value = stm().id ? stm().name || stm().id : "";
    const steamFind = el("button", "btn", "Find my profile"); steamFind.type = "button";
    const steamFindIt = async () => {
      const q = steamIn.value.trim();
      if (!q) { steamNote.className = "bad"; steamNote.textContent = "Paste your Steam profile link or name first."; return; }
      steamNote.className = ""; steamNote.textContent = "looking…"; steamFind.disabled = true;
      try {
        const r = await fetch(`/api/steam/resolve?q=${encodeURIComponent(q)}`), d = await r.json().catch(() => ({}));
        if (d.configured === false) { steamNote.className = "bad"; steamNote.textContent = "Steam isn't switched on for this site yet: the admin needs to add a Steam API key (see the README)."; return; }
        if (!r.ok || d.error) { steamNote.className = "bad"; steamNote.textContent = d.error || "Could not find that profile."; return; }
        stm().id = d.id; stm().name = d.name; steamIn.value = d.name || d.id;
        steamNote.className = d.isPublic ? "good" : "bad";
        steamNote.textContent = d.isPublic ? `Found ${d.name}.` : `Found ${d.name}, but the profile is private. In Steam: Profile → Edit Profile → Privacy Settings → set Game details to Public.`;
        changed();
      } catch { steamNote.className = "bad"; steamNote.textContent = "Network error."; }
      finally { steamFind.disabled = false; }
    };
    steamFind.addEventListener("click", steamFindIt);
    steamIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); steamFindIt(); } });
    const steamSec = tagFeat(section("Steam", el("p", "muted", "Show the game you are playing on Steam in the activity panel beside your card, only while you are in a game. This needs your Steam game details to be public."),
      pair(steamIn, steamFind), steamNote,
      toggle("Show what I'm playing on Steam", () => stm().on, (v) => (stm().on = v))), "discord", "feat:steam");
    // Twitch: shows "live now" when your channel is streaming
    const twt = () => (P.twitch = P.twitch && typeof P.twitch === "object" ? P.twitch : { login: "", name: "", on: false });
    const twNote = el("small", "", twt().login ? `Using ${twt().name || twt().login}.` : "");
    const twIn = el("input"); twIn.type = "text"; twIn.placeholder = "twitch.tv/you or your channel name"; twIn.spellcheck = false; twIn.value = twt().login ? twt().name || twt().login : "";
    const twFind = el("button", "btn", "Find my channel"); twFind.type = "button";
    const twFindIt = async () => {
      const q = twIn.value.trim();
      if (!q) { twNote.className = "bad"; twNote.textContent = "Paste your Twitch channel link or name first."; return; }
      twNote.className = ""; twNote.textContent = "looking…"; twFind.disabled = true;
      try {
        const r = await fetch(`/api/twitch/resolve?q=${encodeURIComponent(q)}`), d = await r.json().catch(() => ({}));
        if (d.configured === false) { twNote.className = "bad"; twNote.textContent = "Twitch isn't switched on for this site yet: the admin needs to add a Twitch app (see the README)."; return; }
        if (!r.ok || d.error) { twNote.className = "bad"; twNote.textContent = d.error || "Could not find that channel."; return; }
        twt().login = d.login; twt().name = d.name; twIn.value = d.name; twNote.className = "good"; twNote.textContent = `Found ${d.name}.`; changed();
      } catch { twNote.className = "bad"; twNote.textContent = "Network error."; }
      finally { twFind.disabled = false; }
    };
    twFind.addEventListener("click", twFindIt);
    twIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); twFindIt(); } });
    const twitchSec = tagFeat(section("Twitch", el("p", "muted", "When your channel is live, a red “live now” card appears in the activity panel beside your card, with the stream's title, game and viewer count."),
      pair(twIn, twFind), twNote, toggle("Show when I'm live on Twitch", () => twt().on, (v) => (twt().on = v))), "discord", "feat:twitch");
    // Last.fm: shows the song you are scrobbling right now
    const lft = () => (P.lastfm = P.lastfm && typeof P.lastfm === "object" ? P.lastfm : { user: "", on: false });
    const lfNote = el("small", "", lft().user ? `Using ${lft().user}.` : "");
    const lfIn = el("input"); lfIn.type = "text"; lfIn.placeholder = "last.fm/user/you or your username"; lfIn.spellcheck = false; lfIn.value = lft().user || "";
    const lfFind = el("button", "btn", "Find my profile"); lfFind.type = "button";
    const lfFindIt = async () => {
      const q = lfIn.value.trim();
      if (!q) { lfNote.className = "bad"; lfNote.textContent = "Paste your Last.fm profile link or username first."; return; }
      lfNote.className = ""; lfNote.textContent = "looking…"; lfFind.disabled = true;
      try {
        const r = await fetch(`/api/lastfm/resolve?q=${encodeURIComponent(q)}`), d = await r.json().catch(() => ({}));
        if (d.configured === false) { lfNote.className = "bad"; lfNote.textContent = "Last.fm isn't switched on for this site yet: the admin needs to add a Last.fm API key (see the README)."; return; }
        if (!r.ok || d.error) { lfNote.className = "bad"; lfNote.textContent = d.error || "Could not find that user."; return; }
        lft().user = d.user; lfIn.value = d.user; lfNote.className = "good"; lfNote.textContent = `Found ${d.user}. In Last.fm, Settings → Privacy, keep "Hide recent listening information" off.`; changed();
      } catch { lfNote.className = "bad"; lfNote.textContent = "Network error."; }
      finally { lfFind.disabled = false; }
    };
    lfFind.addEventListener("click", lfFindIt);
    lfIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lfFindIt(); } });
    const lastfmSec = tagFeat(section("Last.fm", el("p", "muted", "Show the song you are listening to right now, from your Last.fm scrobbles, in the activity panel beside your card. Works with any player that scrobbles to Last.fm."),
      pair(lfIn, lfFind), lfNote, toggle("Show what I'm listening to on Last.fm", () => lft().on, (v) => (lft().on = v))), "discord", "feat:lastfm");
    const discordTab = [];
    if (D === null) {
      discordTab.push(el("p", "muted", "Loading…"));
      loadDiscord().then(() => { if (!panel.hidden && activeTab === "discord") buildSettings(); });
    } else if (!D.configured) {
      discordTab.push(el("p", "muted", "Discord login isn't set up on this site yet. The site's admin needs to add a Discord application (see the README: Discord), then this tab will let you link your account."));
    } else if (!D.linked) {
      const go = el("a", "btn primary", "Link my Discord"); go.href = "/api/discord/start";
      discordTab.push(
        section("Link your Discord", el("p", "muted", "Logging in with Discord proves the account is yours, then you can choose to copy your picture, your username and your live status onto this page. Nothing is copied unless you switch it on."),
          D.canLink ? go : el("p", "muted", `Only @${pageName} can link their own Discord.`), dMsg),
        section("Or enter an ID by hand", el("p", "muted", "Shows live status for any Discord ID, but it isn't checked, so it only makes sense for your own."),
          row("Discord ID", text(() => P.discordId, (v) => { P.discordId = v.trim(); loadPresence(); }, "e.g. 123456789012345678"), "Live status needs your account in discord.gg/lanyard")),
      );
    } else {
      const av = el("span", "dpic"); av.style.backgroundImage = `url("${D.avatar}")`;
      const card = el("div", "dcard"), who = el("div", "dwho");
      who.append(el("b", "", D.name || D.username), el("span", "", `@${D.username} · ${D.id}`));
      card.append(av, who);
      const unlink = el("button", "btn", "Unlink"); unlink.type = "button";
      const refresh = el("button", "btn", "Refresh from Discord"); refresh.type = "button";
      refresh.addEventListener("click", async () => {
        refresh.disabled = true; dMsg.textContent = "refreshing…";
        const r = await api(`/api/discord/refresh${Q}`, "POST");
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.error) { dMsg.textContent = j.error ? `Discord said: ${j.error}` : "Could not refresh."; refresh.disabled = false; return; }
        await loadDiscord(); buildSettings();
      });
      unlink.addEventListener("click", async () => {
        if (!confirm("Unlink Discord? The copied picture, name and status go back to your own, and the suggested links stop.")) return;
        const r = await api(`/api/discord/unlink${Q}`, "POST");
        if (r.ok) { P.sync = { pfp: false, username: false, presence: false, decoration: false }; await loadDiscord(); changed(); buildSettings(); }
        else dMsg.textContent = (await r.json().catch(() => ({}))).error || "Could not unlink.";
      });
      const acts = pair(refresh, unlink);
      discordTab.push(
        section("Linked account", card, D.error ? el("small", "bad", `Last refresh failed: ${D.error}`) : el("small", "", D.refreshedAt ? `Updated ${new Date(D.refreshedAt).toLocaleString()}` : ""), acts, dMsg),
        section("What to use from Discord", el("p", "muted", "Each one is separate and off until you switch it on. Switching one off puts your own back."),
          syncToggle("Use my Discord profile picture", "pfp", "Follows your Discord picture, GIFs included, and updates when you change it (within about an hour)."),
          syncToggle("Use my Discord username as my name", "username", "Your Discord display name replaces the name on your card."),
          syncToggle("Use my Discord avatar decoration", "decoration", D.decoration ? "The animated frame around your Discord picture, drawn around yours here." : "You don't have an avatar decoration on Discord, so there is nothing to copy.", !D.decoration),
          syncToggle("Show my live Discord status", "presence", "Your online status dot and, in a panel beside your card, what you're playing or listening to. This needs you to be in discord.gg/lanyard, which is what supplies it."),
        ),
        el("p", "muted", "Only your public Discord profile is read (name, picture and connections you've made public). Tokens stay on the server."),
      );
    }

    // setups: named snapshots of the whole page, kept privately on the worker
    const setupList = el("div", "setups"), setupNote = el("small", "", "loading…");
    const snapshot = () => ownP();
    const putSetups = async (msg) => {
      try {
        const r = await api(`/api/setups${Q}`, "PUT", setups);
        setupNote.textContent = r.ok ? msg : (await r.json().catch(() => ({}))).error || "Could not save setups.";
      } catch { setupNote.textContent = "Network error."; }
      drawSetups();
    };
    const drawSetups = () => {
      setupList.replaceChildren(...setups.map((su, i) => {
        const rowEl = el("div", "setup"), info = el("div", "setup-info"), acts = el("div", "setup-acts");
        const d = su.data || {}, sw = el("i");
        const cols = Array.isArray(d.accent) ? d.accent : accent;
        sw.style.background = `linear-gradient(135deg, ${cols[0]}, ${cols[1]})`;
        info.append(el("b", "", su.name), el("span", "", `${(SCENES[d.background] || SCENES.veins).label} · @${d.username || ""}`));
        const mk = (label, cls, fn) => { const b = el("button", `btn ${cls}`, label); b.type = "button"; b.addEventListener("click", fn); return b; };
        acts.append(
          mk("Load", "primary", () => loadSetupDialog(su, (n) => { if (statusEl) { statusEl.textContent = `loaded ${n} from “${su.name}” · Save to publish`; statusEl.className = "status-line warn"; } })),
          mk("Update", "", () => { su.data = snapshot(); putSetups(`Updated “${su.name}” with the current page.`); }),
          mk("✕", "icon", () => { if (confirm(`Delete the setup “${su.name}”?`)) { setups.splice(i, 1); putSetups("Deleted."); } }),
        );
        rowEl.append(sw, info, acts);
        return rowEl;
      }));
      if (!setups.length) setupList.append(el("p", "muted", "No setups yet."));
    };
    const setupName = el("input"); setupName.type = "text"; setupName.placeholder = "name, e.g. night mode"; setupName.maxLength = 40;
    const addSetup = el("button", "btn primary", "Save current as setup"); addSetup.type = "button";
    addSetup.addEventListener("click", () => {
      const name = setupName.value.trim();
      if (!name) { setupNote.textContent = "Give the setup a name first."; return; }
      const at = setups.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
      if (at >= 0) setups[at].data = snapshot(); else setups.push({ name, data: snapshot() });
      setupName.value = "";
      putSetups(`Saved “${name}”.`);
    });
    if (setupsLoaded) { setupNote.textContent = ""; drawSetups(); }
    else api(`/api/setups${Q}`, "GET").then((r) => r.json()).then((d) => {
      setups = Array.isArray(d.setups) ? d.setups : []; setupsLoaded = true; setupNote.textContent = ""; drawSetups();
    }).catch(() => (setupNote.textContent = "Could not load setups."));
    const looksList = el("div", "setups");
    LOOKS.forEach(([name, blurb, data]) => {
      const rowEl = el("div", "setup"), info = el("div", "setup-info"), acts = el("div", "setup-acts"), sw = el("i");
      sw.style.background = `linear-gradient(135deg, ${data.accent[0]}, ${data.accent[1]})`;
      info.append(el("b", "", name), el("span", "", blurb));
      const b = el("button", "btn primary", "Load"); b.type = "button";
      b.addEventListener("click", () => loadSetupDialog({ name, data }, (n) => { if (statusEl) { statusEl.textContent = `loaded ${n} from “${name}” · Save to publish`; statusEl.className = "status-line warn"; } }));
      acts.append(b); rowEl.append(sw, info, acts); looksList.append(rowEl);
    });
    const shareNote = el("small", "", ""), shareIn = el("textarea"), shareGo = el("button", "btn", "Import…"), shareOut = el("button", "btn primary", "Export my look…");
    shareIn.rows = 2; shareIn.placeholder = "paste a shared code or link"; shareIn.className = "share-in"; shareIn.setAttribute("aria-label", "Shared look code or link");
    shareGo.type = "button"; shareOut.type = "button";
    shareOut.addEventListener("click", exportLookDialog);
    shareGo.addEventListener("click", () => {
      if (!shareIn.value.trim()) { shareNote.className = "bad"; shareNote.textContent = "Paste a code or link first."; return; }
      importLook(shareIn.value, (n, err) => { shareNote.className = err ? "bad" : ""; shareNote.textContent = err || `Loaded ${n}. Press Save to make it live.`; if (!err) shareIn.value = ""; });
    });
    const setupTab = [
      el("p", "muted", "A setup remembers everything on the page: picture, name, links, colours, background and its sliders, song and lyrics. When you load one you choose which parts to take. Then press Save to put it live."),
      section("Save a setup", pair(setupName, addSetup), setupNote),
      section("Saved setups", setupList),
      tagFeat(section("Share a look", el("p", "muted", "Turn your colours, background, card style and effects into a short code or link to send to a friend, or load one they sent you."),
        shareOut, shareIn, shareGo, shareNote), "setups", "feat:share"),
      tagFeat(section("Starter looks", el("p", "muted", "Ready-made styles to start from. Pick which parts to take, then tweak and save as your own setup."), looksList), "setups", "feat:looks"),
    ];

    // account
    const outBtn = el("button", "btn", "Log out"); outBtn.type = "button"; outBtn.addEventListener("click", logout);
    const pwBtn = el("button", "btn", "Change password"); pwBtn.type = "button"; pwBtn.addEventListener("click", () => buildNewPassword(false));
    const pageLink = el("a", "", `${location.origin}/${pageName === OWNER ? "" : pageName}`); pageLink.href = pageName === OWNER ? "/" : `/${pageName}`;
    const account = [
      section("Account", el("p", "muted", `@${me.user}${me.admin ? " · admin" : ""}${me.user === pageName ? "" : ` · editing @${pageName}'s page`}`),
        me.admin ? el("p", "muted", "Your password is the ADMIN_PASSWORD secret on the worker. New users are made from the admin button above the gear.") : pwBtn, outBtn),
      tagFeat(section("Install as an app", el("p", "muted", "Open this page in its own window, with its own icon, like an app on your computer or phone."), (() => {
        const box = el("div"), btn = el("button", "btn primary", "Install"), note = el("small", "", ""); btn.type = "button";
        const draw = () => {
          btn.hidden = !installOffer || isInstalled();
          note.textContent = isInstalled() ? "Already installed: you're using the app now."
            : installOffer ? "Adds this page to your apps."
            : "Your browser hasn't offered it yet. In Chrome or Edge, look for the install icon at the right end of the address bar (or the menu → Install). In Safari: Share → Add to Dock / Add to Home Screen.";
        };
        btn.addEventListener("click", async () => {
          if (!installOffer) return;
          installOffer.prompt();
          try { await installOffer.userChoice; } catch {}
          installOffer = null; draw();
        });
        document.addEventListener("installoffer", draw, { once: false });
        draw(); box.append(btn, note); return box;
      })()), "account", "feat:install"),
      tagFeat(section("Settings look", el("p", "muted", "How this settings panel looks on your device. It doesn't change your page."), (() => {
        const box = el("div", "tiles");
        [["auto", "Match my device", "linear-gradient(90deg, #0b0b0e 50%, #f4f4f7 50%)"], ["dark", "Dark", "#0b0b0e"], ["light", "Light", "#f4f4f7"]].forEach(([v, label, sw]) => {
          const b = el("button", "tile"), i = el("i"); b.type = "button"; i.style.background = sw; b.append(i, el("span", "", label));
          b.setAttribute("aria-pressed", String(uiMode() === v));
          b.addEventListener("click", () => { try { localStorage.setItem(UI_KEY, v); } catch {} applyUi(); [...box.children].forEach((x) => x.setAttribute("aria-pressed", String(x === b))); });
          box.append(b);
        });
        return box;
      })()), "account", "feat:uimode"),
      section("Your page link", pageLink),
      section("Setup guide", el("p", "muted", "A short walk through name, picture, look and links."), (() => { const b = el("button", "btn", "Run the setup guide"); b.type = "button"; b.addEventListener("click", runWelcome); return b; })()),
    ];

    const accountFolds = foldAll(account);
    discordTab.push(twitchSec, steamSec, lastfmSec);
    const connections = foldAll(discordTab);
    // history: every save of this page, so any moment can be looked at or brought back
    const histList = el("div", "hist"), histNote = el("small", "", "");
    const histBanner = el("div", "hist-banner");
    const stampOf = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const agoOf = (iso) => {
      const m = (Date.now() - new Date(iso).getTime()) / 60000;
      if (m < 1) return "just now"; if (m < 60) return `${Math.round(m)} min ago`;
      const h = m / 60; if (h < 48) return `${Math.round(h)} h ago`; return `${Math.round(h / 24)} days ago`;
    };
    const histUrl = (path, extra = "") => `${path}${Q}${extra ? (Q ? "&" : "?") + extra : ""}`;
    async function snapshotOf(id) {
      const r = await api(histUrl("/api/history/get", `id=${encodeURIComponent(id)}`), "GET");
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.config) throw new Error(d.error || "Could not load that version.");
      return d.config;
    }
    const drawBanner = () => {
      histBanner.hidden = !histPrev;
      if (!histPrev) return;
      const back = el("button", "btn", "Back to what I had"), keep = el("button", "btn primary", "Keep this version");
      back.type = "button"; keep.type = "button";
      back.addEventListener("click", () => { P = fromSaved(histPrev.own); const was = histPrev.dirty; histPrev = null; buildSettings(); applyAll(); dirty = was; });
      keep.addEventListener("click", () => { const s = document.querySelector("#panel .panel-foot .btn.primary"); if (s) s.click(); });
      histBanner.replaceChildren(el("p", "", `Previewing the version from ${histPrev.label}. Nothing is saved yet: Keep this version saves it, or go back.`), pair(keep, back));
    };
    async function histLoad() {
      histNote.className = ""; histNote.textContent = "loading…";
      try {
        const r = await api(histUrl("/api/history"), "GET"), d = await r.json().catch(() => ({}));
        if (!r.ok) { histNote.className = "bad"; histNote.textContent = d.error || "Could not load the history."; return; }
        const list = Array.isArray(d.history) ? d.history : [];
        histNote.textContent = list.length ? "" : "No saves yet. Each time you press Save, it shows up here.";
        histList.replaceChildren(...list.map((e, i) => {
          const row = el("div", "hist-row"), head = el("div", "hist-head"), chips = el("div", "hist-chips"), acts = el("div", "hist-acts");
          const by = e.by && e.by !== pageName ? ` · by @${e.by}` : "";
          head.append(el("b", "", stampOf(e.t)), el("span", "", `${agoOf(e.t)}${by}${i === 0 ? " · current" : ""}`));
          (e.what || []).forEach((w) => chips.append(el("em", "hist-chip", w)));
          const prev = el("button", "btn", "Preview"), rev = el("button", "btn primary", "Revert");
          prev.type = "button"; rev.type = "button";
          if (i === 0) { prev.disabled = rev.disabled = true; }
          prev.addEventListener("click", async () => {
            try { const cfg = await snapshotOf(e.id); if (!histPrev) histPrev = { own: ownP(), dirty }; histPrev.label = stampOf(e.t); P = fromSaved(cfg); buildSettings(); changed(); }
            catch (err) { histNote.className = "bad"; histNote.textContent = err.message; }
          });
          rev.addEventListener("click", async () => {
            if (!confirm(`Bring back the version from ${stampOf(e.t)}? What you have now stays in the history, so you can undo this.`)) return;
            try {
              const cfg = await snapshotOf(e.id), r2 = await api(`/api/config${Q}`, "PUT", cfg);
              if (!r2.ok) throw new Error(((await r2.json().catch(() => ({}))).error) || "Could not save it.");
              histPrev = null; P = fromSaved(cfg); dirty = false; buildSettings(); applyAll(); savePreview();
            } catch (err) { histNote.className = "bad"; histNote.textContent = err.message; }
          });
          acts.append(prev, rev); row.append(head, chips, acts);
          return row;
        }));
      } catch { histNote.className = "bad"; histNote.textContent = "Network error."; }
    }
    drawBanner();
    const library = [
      setupTab[0], histBanner,
      ...foldAll(setupTab.slice(1)),
      foldFrom(tagFeat(section("History", el("p", "muted", "Every time you press Save, a copy of the page is kept here (the last 40). Preview shows one in the editor without saving it. Revert puts it live straight away, and your current page stays in the list, so you can always undo."), histList, histNote), "history", "feat:history")),
    ];
    const content = { profile, links: linkSec, style: styleTab, scene: background, music, discord: connections, library, account: accountFolds };
    if (!content[activeTab]) activeTab = "profile";
    const tabBar = el("div", "tabs"); tabBar.setAttribute("role", "tablist");
    const body = el("div", "panel-body");
    const panes = {};
    const show = (id) => {
      activeTab = id;
      // visiting a tab counts as seeing what is new in it; on Style, the folds that are already open
      newsSections.filter((sec) => newsTab(sec) === id).forEach((sec) => { const f = news.folds[sec]; if (!f || f.open) markSeen(sec); });
      if (id === "library") histLoad();
      [...tabBar.children].forEach((t) => t.setAttribute("aria-selected", String(t.dataset.id === id)));
      Object.entries(panes).forEach(([k, p]) => (p.hidden = k !== id));
      body.scrollTop = 0;
      const on = [...tabBar.children].find((t) => t.dataset.id === id);
      if (on) tabBar.scrollTo({ left: on.offsetLeft - (tabBar.clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
    };
    // The tab row scrolls sideways: mouse wheel, dragging, or touch. Faded edges show there is more.
    const edges = () => {
      tabBar.classList.toggle("more-l", tabBar.scrollLeft > 4);
      tabBar.classList.toggle("more-r", tabBar.scrollLeft + tabBar.clientWidth < tabBar.scrollWidth - 4);
    };
    tabBar.addEventListener("scroll", edges, { passive: true });
    tabBar.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { tabBar.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    let dragX = null, dragged = false;
    tabBar.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") { dragX = e.clientX; dragged = false; } });
    addEventListener("pointermove", (e) => { if (dragX === null) return; if (Math.abs(e.clientX - dragX) > 4) dragged = true; if (dragged) { tabBar.scrollLeft -= e.clientX - dragX; dragX = e.clientX; } });
    addEventListener("pointerup", () => { dragX = null; setTimeout(() => (dragged = false), 0); });
    tabBar.addEventListener("click", (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
    setTimeout(edges, 0);
    TABS.forEach(([id, label]) => {
      const t = el("button", "tab", label); t.type = "button"; t.dataset.id = id; t.setAttribute("role", "tab");
      news.tabs[id] = t; t.append(el("i", "tab-dot"));
      t.addEventListener("click", () => show(id));
      tabBar.append(t);
      const pane = el("div", "pane"); pane.setAttribute("role", "tabpanel");
      pane.append(...content[id]);
      panes[id] = pane;
      body.append(pane);
    });
    show(activeTab);
    // search across every tab: matches section titles and anything written inside them (option names, hints); a result opens that section
    const gIn = el("input"), gRes = el("div", "panel-body gresults");
    gIn.type = "search"; gIn.placeholder = "Search all settings…"; gIn.setAttribute("aria-label", "Search all settings"); gIn.autocomplete = "off"; gIn.className = "gsearch-in"; gRes.hidden = true; headRow.insertBefore(gIn, headRow.lastChild); // between the title and the close button
    const textOf = (n) => { const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), parts = []; while (w.nextNode()) parts.push(w.currentNode.nodeValue); return parts.join(" "); }; // words from neighbouring tiles stay apart
    gIn.addEventListener("input", () => {
      const q = gIn.value.trim().toLowerCase();
      gRes.hidden = !q; body.hidden = !!q;
      gRes.replaceChildren();
      if (!q) return;
      const hits = [];
      TABS.forEach(([id, label]) => panes[id].querySelectorAll(":scope > details.fold").forEach((f) => {
        const title = f.querySelector("summary").textContent.replace(/\s*(NEW|!)\s*/g, " ").trim(), all = textOf(f), at = all.toLowerCase().indexOf(q), inTitle = title.toLowerCase().includes(q);
        if (inTitle || at >= 0) hits.push({ id, label, f, title, inTitle, snippet: at >= 0 && !inTitle ? "…" + all.slice(Math.max(0, at - 22), at + 56).replace(/\s+/g, " ").trim() + "…" : "" });
      }));
      hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle));
      if (!hits.length) { gRes.append(el("p", "muted", "Nothing in the settings matches that.")); return; }
      hits.slice(0, 30).forEach((h) => {
        const b = el("button", "gres"); b.type = "button";
        b.append(el("b", "", h.title), el("small", "", h.label), ...(h.snippet ? [el("span", "", h.snippet)] : []));
        b.addEventListener("click", () => { gIn.value = ""; gRes.hidden = true; body.hidden = false; gRes.replaceChildren(); show(h.id); h.f.open = true; });
        gRes.append(b);
      });
    });
    gIn.addEventListener("keydown", (e) => { if (e.key === "Escape" && gIn.value) { e.stopPropagation(); gIn.value = ""; gIn.dispatchEvent(new Event("input")); } });
    // a strip under the tabs while there is anything marked new
    const bar = el("div", "news-bar"), clear = el("button", "btn", "Clear all new");
    clear.type = "button";
    clear.addEventListener("click", () => { clearAllNew(); buildSettings(); });
    bar.append(el("b", "news-sq", "!"), el("span", "", "Yellow marks show what's new since you last looked."), clear);
    news.bar = bar; refreshMarks();
    setTimeout(() => (foldReady = true), 120);

    // footer
    const foot = el("div", "panel-foot");
    const save = el("button", "btn primary", "Save"); save.type = "button";
    const reset = el("button", "btn", "Reset"); reset.type = "button";
    reset.title = "Back to a blank starting page (still needs Save)";
    statusEl = el("p", "status-line", dirty ? "unsaved changes" : "changes preview live · Save to publish");
    if (dirty) statusEl.classList.add("warn");
    save.addEventListener("click", async () => {
      statusEl.textContent = "saving…"; statusEl.className = "status-line";
      try {
        const r = await api(`/api/config${Q}`, "PUT", ownP());
        if (r.ok) { dirty = false; histPrev = null; statusEl.textContent = "saved — live for everyone"; statusEl.className = "status-line good"; savePreview(); return; }
        statusEl.textContent = (await r.json().catch(() => ({}))).error || "Save failed.";
        if (r.status === 401) { me = { user: null }; drawMe(); }
      } catch { statusEl.textContent = "Network error."; }
      statusEl.className = "status-line bad";
    });
    reset.addEventListener("click", () => { P = clone(BASE); buildSettings(); changed(); });
    foot.append(save, reset, statusEl);

    panel.append(headRow, tabBar, bar, body, gRes, foot);
  }

  const dock = $("dock");
  $("gear").addEventListener("click", () => { if (!panel.hidden) { panel.hidden = true; return; } openPanel(); });
  // A reminder next to the gear while the panel is closed and there are changes that aren't saved.
  const unsavedTag = $("unsaved");
  unsavedTag.addEventListener("click", () => $("gear").click());
  setInterval(() => { unsavedTag.hidden = !(dirty && panel.hidden); }, 250);
  $("admin").addEventListener("click", () => { if (me.admin) buildAdmin(); });
  // The gear stays out of sight until the pointer is within 200px of it.
  addEventListener("pointermove", (e) => {
    const b = dock.getBoundingClientRect();
    dock.classList.toggle("near", Math.hypot(e.clientX - (b.left + b.width / 2), e.clientY - (b.bottom - 19)) < 200);
  });
  document.addEventListener("pointerleave", () => dock.classList.remove("near"));
  addEventListener("keydown", (e) => { if (e.key === "Escape") panel.hidden = true; });
  addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
})();
