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
    accent: ["#ff1a3c", "#ff6a00", "#ffffff"], background: "veins",
    fx: { scan: true, grain: true, embers: true, tilt: true },
    tune: { speed: 1, bright: 1, zoom: 1, react: 1, mouse: 1, vignette: 0.7, blur: 0 },
    amt: { scan: 1, grain: 1, embers: 1, tilt: 1, glow: 1 },
    show: { uid: true, clock: true, avatar: true, handle: true, bio: true, badges: true, socials: true, links: true, player: true, views: true, presence: true, boot: true, lyrics: true },
    badges: [], socials: [], links: [], discordId: "",
    music: { track: "phonk", title: "", artist: "", src: "", spotify: "", lyrics: "", lyricOffset: 0 },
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
  const BASE = merge(DEFAULTS, window.PROFILE);
  let P = clone(BASE);
  let accent = P.accent;
  let level = 0; // smoothed bass hit level 0..1, shared by shader + CSS
  let viewCount = null;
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
  const safeUrl = (u) => {
    try { const x = new URL(u, location.href); return /^https?:$/.test(x.protocol) ? x.href : "#"; } catch { return "#"; }
  };
  const icon = (name) => {
    if (!name) return el("span", "fallback-ico", "↗");
    const img = new Image();
    img.alt = ""; img.loading = "lazy";
    img.src = `https://cdn.simpleicons.org/${encodeURIComponent(name)}/ffffff`;
    img.onerror = () => img.replaceWith(el("span", "fallback-ico", name.slice(0, 2)));
    return img;
  };

  // ── render: rebuilds everything that comes from the config ─
  const nameEl = $("name");
  let display = "", titleStr = "", bioKey = null, typeGen = 0, fmt;
  const setName = (s) => { nameEl.textContent = s; nameEl.dataset.text = s; };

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
    else { av.classList.add("gen"); av.textContent = display[0].toUpperCase(); }

    const handle = [P.username && `@${P.username}`, P.tagline].filter(Boolean).join("  //  ");
    $("handle").textContent = handle;
    $("handle").hidden = !sh.handle || !handle;

    const badges = $("badges");
    badges.replaceChildren();
    badges.hidden = !sh.badges;
    (P.badges || []).forEach((b) => {
      const li = el("li", "", b.icon);
      li.dataset.tip = b.label || "";
      li.setAttribute("aria-label", b.label || "");
      badges.append(li);
    });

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

    const lines = (P.bio || []).filter(Boolean);
    $("bio").hidden = !sh.bio || lines.length === 0;
    if (bioKey !== lines.join("\n")) { bioKey = lines.join("\n"); startTyping(lines); }

    $("player").hidden = !sh.player;
    $("player").classList.toggle("sp", P.music.track === "spotify");
    renderLyrics();
    const m = P.music, t = TRACKS[m.track];
    $("track-title").textContent = t ? t.title : m.track === "off" ? "no music" : m.title || "custom track";
    $("track-artist").textContent = t ? t.artist : m.track === "off" ? "" : m.artist || "";
    $("enter-text").textContent = P.enterText || "click to enter";
    if (!sh.presence) { $("presence").hidden = true; $("status").hidden = true; }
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
      if (dir > 0 && ci >= line.length) { dir = -1; wait = 2200; }
      else if (dir < 0 && ci <= 0) { dir = 1; li = (li + 1) % lines.length; wait = 300; }
      setTimeout(step, wait);
    };
    step();
  }

  // ── name scramble + tab title ─────────────────────────────
  const GLYPHS = "#$%&@!?/\\<>[]{}=+*^";
  let scrambling = false;
  function scramble() {
    if (reduced || scrambling) return;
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
      const seen = sessionStorage.getItem("seen");
      const r = await fetch("/api/views", { method: seen ? "GET" : "POST" });
      const { views } = await r.json();
      if (typeof views !== "number") return;
      sessionStorage.setItem("seen", "1");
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
  async function loadPresence() {
    if (!P.discordId || !P.show.presence) { $("presence").hidden = true; $("status").hidden = true; return; }
    try {
      const r = await fetch(`https://api.lanyard.rest/v1/users/${encodeURIComponent(P.discordId)}`);
      const { data } = await r.json();
      if (!data) return;
      const st = $("status");
      st.hidden = false;
      st.className = `status ${data.discord_status}`;
      const act = data.listening_to_spotify
        ? { title: data.spotify.song, sub: `by ${data.spotify.artist}`, img: data.spotify.album_art_url }
        : (data.activities || []).filter((a) => a.type !== 4).map((a) => ({
            title: a.name,
            sub: a.details || a.state || "",
            img: a.assets?.large_image && a.application_id && !a.assets.large_image.includes(":")
              ? `https://cdn.discordapp.com/app-assets/${a.application_id}/${a.assets.large_image}.png` : "",
          }))[0];
      $("presence").hidden = !act;
      if (act) {
        $("presence-title").textContent = act.title;
        $("presence-sub").textContent = act.sub;
        $("presence-img").hidden = !act.img;
        if (act.img) $("presence-img").src = act.img;
      }
    } catch {}
  }
  setInterval(loadPresence, 30000);

  // ── WebGL backgrounds ─────────────────────────────────────
  const mouse = { x: 0.5, y: 0.5, sx: 0.5, sy: 0.5 };
  const SCENES = {
    veins: { label: "Veins", src: `vec3 scene(vec2 uv){
vec2 p=uv*1.7+(m-.5)*.4;float tt=t*.07;
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
vec2 w=vec2(fbm(p+3.*q+vec2(1.7,9.2)+tt*1.3),fbm(p+3.*q+vec2(8.3,2.8)-tt));
float f=fbm(p+3.5*w);
vec3 col=vec3(.006)+c1*smoothstep(.4,1.05,f)*.28+vec3(.05)*smoothstep(.3,.9,length(w))*.6;
float v=1.-abs(2.*fbm(p*1.25+2.6*w+vec2(0.,tt*2.))-1.);
col+=mix(c1,c2,pow(v,30.))*pow(v,14.)*(.55+2.2*a)+c3*pow(v,60.)*(.25+1.4*a);
return col+c1*a*.1;}` },
    nebula: { label: "Nebula", src: `vec3 scene(vec2 uv){
vec2 p=uv*1.5+(m-.5)*.35;float tt=t*.05;
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
vec2 w=vec2(fbm(p+3.*q+vec2(1.7,9.2)+tt*1.4),fbm(p+3.*q+vec2(8.3,2.8)-tt*1.1));
float f=fbm(p+3.5*w);
vec3 col=vec3(.012,.012,.03);
col=mix(col,c1,smoothstep(.25,.95,f)*.7);
col=mix(col,c2,smoothstep(.45,1.1,length(w))*.45);
col=mix(col,c3,smoothstep(.3,.8,q.x*f*1.8)*.18);
col*=.35+.5*f+.7*a;
float s=hash(floor(gl_FragCoord.xy/2.));
return col+step(.9982,s)*(.45+.55*sin(t*1.7+s*90.))*.7;}` },
    warp: { label: "Warp speed", src: `vec3 scene(vec2 uv){
vec3 col=vec3(0.);vec2 u=uv-(m-.5)*.25;
float ang=atan(u.y,u.x),rad=length(u);
for(int i=0;i<3;i++){float fi=float(i);
float n=90.+fi*40.;float id=floor(ang/6.2832*n);
float h=hash(vec2(id,fi*7.3));
float sp=.25+h*.9;float z=fract(h*13.+t*sp*(.5+a*.8));
float head=z*z*1.3;float len=.02+z*.22;
float d=rad-head;
float streak=smoothstep(-len,0.,d)*smoothstep(.012,0.,d);
float thin=smoothstep(.5,.1,abs(fract(ang/6.2832*n)-.5));
col+=mix(c1,c3,h*h)*streak*thin*z*step(.45,h)*1.6;}
return col+c1*(.05+.25*a)*exp(-rad*rad*14.);}` },
    grid: { label: "Synth grid", src: `vec3 scene(vec2 uv){
vec3 col=vec3(0.);float hz=-.04+(m.y-.5)*.06;
if(uv.y<hz){float d=1./(hz-uv.y);
vec2 g=vec2(uv.x*d+(m.x-.5)*2.,d+t*1.6);
vec2 f=abs(fract(g*.5)-.5);
float w=.012*d+.012;
float line=1.-smoothstep(0.,w,min(f.x,f.y));
col+=c1*line*smoothstep(26.,1.5,d)*(.8+1.8*a);
col+=c1*.22*exp(-(hz-uv.y)*9.);}
else{vec2 s=uv-vec2(0.,hz+.3);float rr=length(s);
float bands=step(0.,sin(s.y*70.-t*1.5)+s.y*9.+.9);
col+=mix(c1,c2,clamp(s.y*2.2+.5,0.,1.))*smoothstep(.262,.255,rr)*bands*(.85+.5*a);
col+=c1*.3*exp(-rr*4.5)+c1*.25*exp(-(uv.y-hz)*14.);
float st=hash(floor(gl_FragCoord.xy/2.));
col+=step(.998,st)*(.4+.6*sin(t*2.+st*80.))*.8*smoothstep(.27,.4,rr);}
return col;}` },
    rain: { label: "Digital rain", src: `vec3 scene(vec2 uv){
vec2 p=uv+vec2(r.x/r.y,1.)*.5;float cols=46.;
float cx=floor(p.x*cols);float h=hash(vec2(cx,3.));
float sp=.18+h*.55;
float ph=fract(p.y*.75+t*sp*(1.+a*.5)+h*17.);
float rows=cols*.62;vec2 cell=vec2(cx,floor(p.y*rows));
float fl=floor(t*(2.+6.*hash(cell)));
vec2 f=fract(vec2(p.x*cols,p.y*rows));
float glyph=step(.42,hash(cell*1.7+floor(f*vec2(4.,5.))*3.1+fl))*step(.12,f.x)*step(f.x,.88)*step(.1,f.y);
float trail=pow(1.-ph,5.);
vec3 col=c1*trail*glyph*(.75+a)+c3*smoothstep(.05,0.,ph)*glyph;
return col*step(.25,hash(vec2(cx,9.)))+c1*.03;}` },
    aurora: { label: "Aurora", src: `vec3 scene(vec2 uv){
vec3 col=vec3(.006,.006,.012);
for(int i=0;i<6;i++){float fi=float(i);
float y=uv.y+.16*sin(uv.x*(1.4+fi*.35)+t*(.25+fi*.06)+fi*1.9)+.12*fbm(vec2(uv.x*1.6+fi*3.,t*.12+fi))-.2+fi*.07+(m.y-.5)*.1;
float glow=(.004+.012*a)/(abs(y)+.006);
float curtain=smoothstep(.45,0.,y)*step(0.,y)*.18*(.6+.4*sin(uv.x*40.+fi*5.+t));
col+=mix(c1,c2,fi/5.)*(glow+curtain);}
float st=hash(floor(gl_FragCoord.xy/2.));
return col+step(.9985,st)*(.35+.45*sin(t*1.5+st*70.))*smoothstep(-.1,.3,uv.y);}` },
    liquid: { label: "Liquid", src: `vec3 scene(vec2 uv){
vec2 p=uv*3.+(m-.5);float tt=t*.4;
for(int i=1;i<5;i++){float fi=float(i);
p.x+=.6/fi*sin(fi*p.y+tt+.3*fi)+.5;
p.y+=.6/fi*cos(fi*p.x+tt*1.1+.7*fi)-.3;}
float k=.5+.5*sin(p.x+p.y);
vec3 col=mix(c1,c2,k)*(.1+.5*pow(k,3.))*(.6+a);
return col+c3*pow(abs(sin((p.x-p.y)*1.5)),40.)*.22*(.4+a);}` },
    tunnel: { label: "Tunnel", src: `vec3 scene(vec2 uv){
vec2 u=uv-(m-.5)*.3;float rad=length(u)+1e-4,ang=atan(u.y,u.x);
float z=.35/rad+t*(.6+a*.5);
vec2 f=abs(fract(vec2(ang/6.2832*12.,z*2.))-.5);
float line=1.-smoothstep(0.,.05,min(f.x,f.y));
float fade=smoothstep(.02,.55,rad);
vec3 col=c1*line*fade*(.5+1.5*a);
col+=c2*pow(.5+.5*sin(z*2.-t*3.),20.)*fade*.35;
col+=mix(c1,c2,.5)*.05*fade;
return col+c3*exp(-rad*rad*90.)*(.25+.6*a);}` },
    stars: { label: "Starfield", src: `vec3 scene(vec2 uv){
vec3 col=vec3(.004,.004,.012)+c1*.06*fbm(uv*2.+t*.02)+c2*.04*fbm(uv*1.3-t*.015+7.);
for(int i=0;i<4;i++){float fi=float(i);float sc=7.+fi*8.;
vec2 p=uv*sc+vec2(t*(.12+fi*.07),fi*11.)+(m-.5)*(1.+fi);
vec2 id=floor(p),f=fract(p)-.5;
float h=hash(id+fi*17.);
vec2 o=vec2(hash(id+3.1),hash(id+7.7))-.5;
float d=length(f-o*.6);
float tw=.55+.45*sin(t*(1.+h*3.)+h*50.);
col+=mix(c3,mix(c1,c2,h),.45)*step(.55,h)*tw*(.0025+.004*a)/(d*d+.0025)*smoothstep(.45,.15,d)*(.9-fi*.15);}
return col;}` },
    hive: { label: "Hive", src: `vec4 hx(vec2 p){vec2 s=vec2(1.,1.732);
vec2 g1=mod(p,s)-s*.5,g2=mod(p-s*.5,s)-s*.5;
vec2 g=dot(g1,g1)<dot(g2,g2)?g1:g2;return vec4(g,p-g);}
vec3 scene(vec2 uv){
vec2 p=uv*7.+(m-.5);vec4 h=hx(p);vec2 g=abs(h.xy);
float d=max(dot(g,vec2(.5,.866)),g.x);
vec2 cid=floor(vec2(h.z*2.,h.w/.866)+.5);
float id=hash(cid);
float pulse=pow(.5+.5*sin(t*(.6+id*1.5)+id*40.+length(h.zw)*.7-t),6.);
float edge=smoothstep(.43,.5,d);
vec3 col=c1*edge*(.14+.6*a)+mix(c1,c2,id)*pulse*smoothstep(.47,.1,d)*(.2+.5*a);
return col+c3*edge*pulse*.25+vec3(.004);}` },
    waves: { label: "Waves", src: `vec3 scene(vec2 uv){
vec3 col=vec3(.004);
for(int i=0;i<14;i++){float fi=float(i);
float y0=-.5+fi*.077+(m.y-.5)*.02*fi;
float amp=.03+.06*noise(vec2(fi*1.7,t*.2))+.05*a;
float y=y0+amp*sin(uv.x*(3.+fi*.4)+t*(.5+fi*.05)+fi+(m.x-.5)*2.)*(.4+noise(vec2(uv.x*2.+fi*3.,t*.15)));
float d=abs(uv.y-y);
col+=mix(c1,c2,fi/13.)*(.0016+.002*a)/(d+.002)*.6;
col+=mix(c1,c2,fi/13.)*.012*smoothstep(.08,0.,uv.y-y)*step(y,uv.y);}
return col;}` },
    inferno: { label: "Inferno", src: `vec3 scene(vec2 uv){
vec2 p=vec2(uv.x*2.2+(m.x-.5)*.3,uv.y*1.6-t*.7);
float n=fbm(p+fbm(p*1.7+t*.2));
float h=uv.y+.5;
float f=smoothstep(0.,1.,n*1.5-h*(1.25-.5*a));
vec3 col=c1*f*1.1+c2*pow(f,2.5)*1.2+c3*pow(f,6.)*.8;
float sp=hash(floor(vec2(uv.x*60.,(uv.y-t*.35)*60.)));
col+=c2*step(.996,sp)*smoothstep(.6,-.2,uv.y)*.9;
return col*.8+vec3(.004);}` },
    blobs: { label: "Lava lamp", src: `vec3 scene(vec2 uv){
float f=0.;
for(int i=0;i<7;i++){float fi=float(i);
vec2 c=vec2(sin(t*(.2+fi*.05)+fi*2.4)*.75,cos(t*(.17+fi*.04)+fi*1.3)*.42)+(m-.5)*.15;
float rr=.09+.03*sin(fi*3.)+.03*a;
f+=rr*rr/dot(uv-c,uv-c);}
f=min(f,3.);
float e=smoothstep(.9,1.1,f);
vec3 col=mix(c1,c2,clamp(uv.y+.5,0.,1.))*e*.45;
col+=c3*smoothstep(.12,0.,abs(f-1.))*.45*(.5+a);
return col+c1*.05*f+vec3(.004);}` },
    void: { label: "Void (off)", src: `vec3 scene(vec2 uv){
float d=length(uv-(m-.5)*vec2(r.x/r.y,1.));
return vec3(.004)+c1*(.05+.12*a)*exp(-d*d*5.)+c2*.03*fbm(uv*2.+t*.05);}` },
  };
  const bg = (() => {
    const cv = $("bg");
    const gl = cv.getContext("webgl", { antialias: false, powerPreference: "high-performance" });
    if (!gl) { cv.style.background = "#050505"; return { set() {}, colors() {} }; }
    const head = `precision highp float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform float a;uniform vec3 c1,c2,c3;uniform float zm,br,vg;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,s=.5;for(int i=0;i<5;i++){v+=s*noise(p);p=p*2.02+vec2(1.7,9.2);s*=.5;}return v;}
`;
    const tail = `
void main(){vec2 uv=(gl_FragCoord.xy-.5*r)/r.y;vec3 col=max(scene(uv/zm),0.)*br;
col=col*1.15/(1.+.25*col);col*=max(0.,1.-vg*dot(uv,uv));
col+=(hash(gl_FragCoord.xy+fract(t))-.5)/255.;gl_FragColor=vec4(col,1.);}`; // soft highlights + dither against banding
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const vsh = sh(gl.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}");
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const cache = {};
    let cur = null, curName = "";
    const rgb = (h) => { const n = parseInt(String(h).replace("#", ""), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
    const scale = 0.7; // below native res keeps phones cool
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
    function set(name) {
      if (!SCENES[name]) name = "veins";
      if (name === curName) return;
      if (!cache[name]) {
        const pr = gl.createProgram();
        gl.attachShader(pr, vsh);
        gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, head + SCENES[name].src + tail));
        gl.bindAttribLocation(pr, 0, "p");
        gl.linkProgram(pr);
        if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { console.warn(name, gl.getProgramInfoLog(pr)); return; }
        const u = {};
        ["r", "t", "m", "a", "c1", "c2", "c3", "zm", "br", "vg"].forEach((n) => (u[n] = gl.getUniformLocation(pr, n)));
        cache[name] = { pr, u };
      }
      cur = cache[name]; curName = name;
      gl.useProgram(cur.pr);
      sync();
      if (reduced) frame(performance.now());
    }
    let clock = 0, last = 0;
    function frame(now) {
      // Our own clock, so the speed slider slows or stops time without a jump.
      clock += Math.min(100, now - last) / 1000 * amount("tune", "speed");
      last = now;
      if (cur) {
        const pull = amount("tune", "mouse");
        mouse.sx += (mouse.x - mouse.sx) * 0.05;
        mouse.sy += (mouse.y - mouse.sy) * 0.05;
        gl.uniform1f(cur.u.t, clock);
        gl.uniform2f(cur.u.m, 0.5 + (mouse.sx - 0.5) * pull, 0.5 + (0.5 - mouse.sy) * pull);
        gl.uniform1f(cur.u.a, level * amount("tune", "react"));
        gl.uniform1f(cur.u.zm, Math.max(0.2, amount("tune", "zoom")));
        gl.uniform1f(cur.u.br, amount("tune", "bright"));
        gl.uniform1f(cur.u.vg, amount("tune", "vignette"));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (!reduced) requestAnimationFrame(frame);
    }
    addEventListener("resize", resize);
    resize();
    if (!reduced) requestAnimationFrame(frame);
    return { set, colors: sync };
  })();

  // ── tilt + glare + sparks + embers ────────────────────────
  const tilt = $("tilt"), panel = $("panel");
  const fx = $("fx"), fxc = fx.getContext("2d");
  const parts = [];
  const fxResize = () => { fx.width = innerWidth; fx.height = innerHeight; };
  addEventListener("resize", fxResize); fxResize();
  const flat = () => { root.style.setProperty("--rx", "0deg"); root.style.setProperty("--ry", "0deg"); };

  addEventListener("pointermove", (e) => {
    mouse.x = e.clientX / innerWidth; mouse.y = e.clientY / innerHeight;
    if (reduced || !finePointer) return;
    const b = tilt.getBoundingClientRect();
    if (P.fx.tilt) {
      const dx = (e.clientX - (b.left + b.width / 2)) / innerWidth;
      const dy = (e.clientY - (b.top + b.height / 2)) / innerHeight;
      const k = amount("amt", "tilt");
      root.style.setProperty("--ry", `${dx * 20 * k}deg`);
      root.style.setProperty("--rx", `${-dy * 18 * k}deg`);
    }
    root.style.setProperty("--mx", `${((e.clientX - b.left) / b.width) * 100}%`);
    root.style.setProperty("--my", `${((e.clientY - b.top) / b.height) * 100}%`);
    if (parts.length < 220 && !panel.contains(e.target)) burst(e.clientX, e.clientY, 1, 0.8);
  });
  addEventListener("pointerdown", (e) => { if (!reduced && !panel.contains(e.target)) burst(e.clientX, e.clientY, 26, 6); });
  document.addEventListener("pointerleave", flat);

  function burst(x, y, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = Math.random() * speed;
      parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.3, g: 0.06, drag: 0.96, life: 1, decay: 0.025,
        c: accent[(Math.random() * 2) | 0], s: 1 + Math.random() * 2 });
    }
  }
  (function drawFx() {
    fxc.clearRect(0, 0, fx.width, fx.height);
    // embers drift up from the bottom, thicker on the beat
    const emb = amount("amt", "embers");
    const want = (0.18 + level * 0.6) * emb;
    for (let n = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0); n > 0 && !reduced && P.fx.embers && parts.length < 220 * Math.max(1, emb); n--) {
      parts.push({ x: Math.random() * fx.width, y: fx.height + 6, vx: (Math.random() - 0.5) * 0.6, vy: -(0.6 + Math.random() * 1.8),
        g: 0, drag: 1, life: 1, decay: 0.003 + Math.random() * 0.004, c: accent[(Math.random() * 2) | 0], s: 0.8 + Math.random() * 1.6, ember: true });
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const s = parts[i];
      if (s.ember) s.vx += (Math.random() - 0.5) * 0.08;
      s.x += s.vx; s.y += s.vy; s.vy += s.g; s.vx *= s.drag; s.life -= s.decay;
      if (s.life <= 0 || (s.ember && !P.fx.embers)) { parts.splice(i, 1); continue; }
      fxc.globalAlpha = Math.min(1, s.life * 1.5);
      fxc.fillStyle = s.c;
      fxc.shadowColor = s.c; fxc.shadowBlur = 10;
      fxc.beginPath(); fxc.arc(s.x, s.y, s.s * (s.ember ? 1 : s.life), 0, 6.283); fxc.fill();
    }
    requestAnimationFrame(drawFx);
  })();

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
  let sp = null; // state of the Spotify embed, when that is the track
  const vol = $("vol");
  const spotifyId = (s) => (/(?:track[/:])([A-Za-z0-9]{22})/.exec(s || "") || /^([A-Za-z0-9]{22})$/.exec((s || "").trim()) || [])[1] || "";
  const wantKey = () => `${P.music.track}|${P.music.src || ""}|${P.music.track === "spotify" ? spotifyId(P.music.spotify) : ""}`;
  let spotifyApi; // loads Spotify's embed controller once, on first use
  const loadSpotifyApi = () => spotifyApi || (spotifyApi = new Promise((resolve) => {
    window.onSpotifyIframeApiReady = resolve;
    const s = document.createElement("script");
    s.src = "https://open.spotify.com/embed/iframe-api/v1"; s.async = true;
    document.head.append(s);
  }));
  // Where the current song is, in seconds, for the lyrics. Null when the track has no timeline.
  function songTime() {
    if (P.music.track === "custom" && media) return { t: media.currentTime, d: media.duration || 0 };
    if (sp && sp.at) return { t: sp.pos + (sp.paused ? 0 : (performance.now() - sp.at) / 1000), d: sp.dur };
    return null;
  }
  function restartSong() {
    if (sp && sp.ctrl) { sp.want = true; sp.started = true; sp.ctrl.playFromStart(); }
    else if (media) { media.currentTime = 0; setPlaying(true); }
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
    master.connect(analyser); analyser.connect(ctx.destination);
  }
  function loadTrack() {
    if (stopTrack) stopTrack();
    stopTrack = null; media = null;
    trackKey = wantKey();
    const m = P.music;
    if (m.track === "off") return;
    const out = ctx.createGain();
    out.connect(master);
    if (m.track === "spotify") {
      const id = spotifyId(m.spotify), host = $("sp-embed");
      if (!id) return;
      const s = sp = { pos: 0, dur: 0, at: 0, paused: true, ctrl: null, want: playing, started: false, dead: false };
      const slot = el("div");
      host.replaceChildren(slot); host.hidden = false;
      loadSpotifyApi().then((api) => {
        if (s.dead) return;
        api.createController(slot, { uri: `spotify:track:${id}`, width: "100%", height: 80 }, (c) => {
          if (s.dead) { c.destroy(); return; }
          s.ctrl = c;
          c.addListener("playback_update", (e) => {
            const d = e.data || {};
            s.pos = (d.position || 0) / 1000; s.dur = (d.duration || 0) / 1000; s.paused = !!d.isPaused; s.at = performance.now();
            if (sp === s) { playing = !s.paused; document.body.classList.toggle("playing", playing); }
          });
          if (s.want) { s.started = true; c.play(); }
        });
      });
      stopTrack = () => {
        s.dead = true;
        if (s.ctrl) s.ctrl.destroy();
        if (sp === s) sp = null;
        host.hidden = true; host.replaceChildren(); out.disconnect();
      };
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
    initAudio();
    if (trackKey !== wantKey()) loadTrack();
    if (P.music.track === "off") on = false;
    playing = on;
    document.body.classList.toggle("playing", on);
    try {
      if (sp) {
        // Spotify plays inside its own frame; our audio graph stays idle.
        sp.want = on;
        if (sp.ctrl) { if (!on) sp.ctrl.pause(); else if (sp.started) sp.ctrl.resume(); else { sp.started = true; sp.ctrl.play(); } }
        await ctx.suspend();
      } else if (on) { await ctx.resume(); if (media) await media.play(); }
      else { if (media) media.pause(); await ctx.suspend(); }
    } catch (e) {
      playing = false; document.body.classList.remove("playing");
      console.warn("audio failed", e);
    }
  }
  // Called after settings change: swap tracks without interrupting playback state.
  function syncMusic() { if (ctx && trackKey !== wantKey()) setPlaying(playing); }
  $("play").addEventListener("click", () => setPlaying(!playing));
  vol.addEventListener("input", () => { if (master) master.gain.setTargetAtTime(+vol.value, ctx.currentTime, 0.03); });

  // ── lyrics: timed lines that scroll beside the card ───────
  const lyBox = $("lyrics"), lyTrack = $("ly-track");
  let ly = { lines: [], synced: false }, lyKey = null, lyIdx = -2, lyEls = [];
  // Accepts LRC ("[01:23.45] line") or plain text. Plain lines get spread evenly over the song.
  function parseLyrics(text) {
    const timed = [], plain = [];
    String(text || "").split("\n").forEach((raw) => {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      const body = raw.replace(/\[[^\]]*\]/g, "").trim();
      if (stamps.length) stamps.forEach((m) => timed.push({ t: +m[1] * 60 + parseFloat(m[2].replace(":", ".")), text: body }));
      else if (body) plain.push({ t: 0, text: body });
    });
    return timed.length ? { lines: timed.sort((a, b) => a.t - b.t), synced: true } : { lines: plain, synced: false };
  }
  function renderLyrics() {
    const on = P.show.lyrics && (P.music.track === "custom" || P.music.track === "spotify");
    const key = on ? P.music.lyrics || "" : "";
    if (key !== lyKey) {
      lyKey = key; ly = parseLyrics(key);
      lyEls = ly.lines.map((l) => el("p", "", l.text || "· · ·"));
      lyTrack.replaceChildren(...lyEls);
    }
    lyBox.hidden = !lyEls.length;
    lyIdx = -2;
  }
  addEventListener("resize", () => (lyIdx = -2));
  (function lyLoop() {
    requestAnimationFrame(lyLoop);
    if (!lyEls.length) return;
    const s = songTime(), n = ly.lines.length;
    let idx = -1, p = 0;
    if (s) {
      const t = s.t + (Number(P.music.lyricOffset) || 0);
      const at = (i) => (ly.synced ? ly.lines[i].t : s.d ? (i / n) * s.d : Infinity);
      for (let i = 0; i < n && at(i) <= t; i++) idx = i;
      if (idx >= 0) { const a = at(idx), b = idx + 1 < n ? at(idx + 1) : a + 4; p = Math.min(1, (t - a) / Math.max(0.2, Math.min(b - a, 8))); }
    }
    if (idx !== lyIdx) {
      lyIdx = idx;
      const c = Math.max(0, idx);
      lyEls.forEach((e, i) => {
        const d = Math.abs(i - c);
        e.classList.toggle("on", i === idx);
        e.style.opacity = i === idx ? 1 : Math.max(0, 0.55 - d * 0.12);
        e.style.filter = i === idx ? "" : `blur(${Math.min(3, d * 0.7)}px)`;
      });
      lyTrack.style.transform = `translateY(${-(lyEls[c].offsetTop + lyEls[c].offsetHeight / 2)}px)`;
    }
    if (idx >= 0) lyEls[idx].style.setProperty("--p", p.toFixed(3));
  })();

  // ── visualiser + beat-reactive CSS ────────────────────────
  const viz = $("viz"), vc = viz.getContext("2d");
  let grad, bassAvg = 0, lastViz = 0;
  (function drawViz(now) {
    const W = viz.width, H = viz.height, N = 16, bw = W / N;
    const live = analyser && playing;
    vc.clearRect(0, 0, W, H);
    vc.fillStyle = grad || "#fff";
    if (live) analyser.getByteFrequencyData(freq);
    for (let i = 0; i < N; i++) {
      const bin = Math.floor(Math.pow(i / N, 1.7) * 110);
      const v = live ? freq[bin] / 255 : 0.06 + 0.05 * Math.sin(now / 500 + i * 0.6);
      const h = Math.max(2, v * H);
      vc.fillRect(i * bw + 1.5, H - h, bw - 3, h);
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
  };
  function applyTheme() {
    const ok = (c, d) => (/^#[0-9a-f]{6}$/i.test(c) ? c : d);
    accent = [0, 1, 2].map((i) => ok((P.accent || [])[i], DEFAULTS.accent[i]));
    accent.forEach((c, i) => root.style.setProperty(`--c${i + 1}`, c));
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'><g stroke='${accent[0]}' stroke-width='2'><path d='M12 1v7M12 16v7M1 12h7M16 12h7'/></g><circle cx='12' cy='12' r='1.5' fill='#fff'/></svg>`;
    root.style.setProperty("--cursor", `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`);
    grad = vc.createLinearGradient(0, viz.height, 0, 0);
    grad.addColorStop(0, accent[0]); grad.addColorStop(1, accent[2]);
    bg.colors();
  }
  function applyAll() {
    applyTheme();
    bg.set(P.background);
    document.body.classList.toggle("no-scan", !P.fx.scan);
    document.body.classList.toggle("no-grain", !P.fx.grain);
    if (!P.fx.tilt) flat();
    root.style.setProperty("--scan", amount("amt", "scan"));
    root.style.setProperty("--grain", amount("amt", "grain"));
    root.style.setProperty("--glow", amount("amt", "glow"));
    const blur = amount("tune", "blur", 40);
    $("bg").style.filter = blur ? `blur(${blur}px)` : "";
    render();
    syncMusic();
  }
  applyAll();

  // ── load saved settings, then run the splash ──────────────
  const remote = fetch("/api/config").then((r) => r.json()).then((d) => {
    if (d && d.config) { P = merge(BASE, d.config); applyAll(); }
  }).catch(() => {});

  (async () => {
    await Promise.race([remote, sleep(1500)]);
    loadPresence();
    const boot = $("boot");
    if (!reduced && P.show.boot) {
      for (const line of P.boot || []) {
        const row = el("div", "", `> ${line}`);
        boot.append(row);
        for (let i = 0; i < 3; i++) { await sleep(110); row.textContent += "."; }
        row.append(" ", el("b", "", "OK"));
        await sleep(90);
      }
    } else boot.hidden = true;
    $("enter").classList.add("ready");
  })();

  $("enter").addEventListener("click", (e) => {
    document.body.classList.add("entered");
    if (!reduced) burst(e.clientX || innerWidth / 2, e.clientY || innerHeight / 2, 80, 9);
    scramble();
    setPlaying(true);
  }, { once: true });

  // ── settings panel ────────────────────────────────────────
  let password = null, dirty = false, statusEl;
  const api = (path, method, body) => fetch(path, {
    method,
    headers: { authorization: `Bearer ${password}`, "content-type": "application/json" },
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
  const tiles = (opts, get, set) => {
    const box = el("div", "tiles");
    box.mark = () => { const v = get(); [...box.children].forEach((c, i) => c.setAttribute("aria-pressed", String(opts[i][0] === v))); };
    opts.forEach(([value, label, sw]) => {
      const b = el("button", "tile");
      b.type = "button";
      const prev = el("i"); if (sw) prev.style.background = sw;
      b.append(prev, el("span", "", label));
      b.addEventListener("click", () => { set(value); changed(); box.mark(); });
      box.append(b);
    });
    box.mark();
    return box;
  };
  const section = (title, ...kids) => {
    const s = el("section", "sec");
    s.append(el("h3", "", title), ...kids);
    return s;
  };
  const lines = (s) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const cols = (s) => s.split("|").map((x) => x.trim());

  function buildLogin() {
    panel.replaceChildren();
    const form = el("form", "login");
    const input = el("input");
    input.type = "password"; input.placeholder = "password"; input.autocomplete = "current-password";
    input.setAttribute("aria-label", "Settings password");
    const go = el("button", "btn primary", "Unlock"); go.type = "submit";
    const msg = el("p", "status-line");
    const close = el("button", "btn", "Close"); close.type = "button";
    close.addEventListener("click", () => (panel.hidden = true));
    const lock = el("div", "lock", "🔒"); lock.setAttribute("aria-hidden", "true");
    form.append(lock, el("h2", "", "Settings"), el("p", "muted", "Enter the password to edit this page."), input, pair(go, close), msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.textContent = "checking…"; msg.className = "status-line";
      password = input.value;
      try {
        const r = await api("/api/login", "POST");
        if (r.ok) { buildSettings(); return; }
        msg.textContent = (await r.json().catch(() => ({}))).error || "Could not log in.";
      } catch { msg.textContent = "Network error."; }
      msg.className = "status-line bad";
      password = null;
    });
    panel.append(form);
    input.focus();
  }

  const TABS = [["profile", "Profile"], ["cards", "Cards"], ["theme", "Theme"], ["bg", "Background"], ["music", "Music"], ["links", "Links"]];
  let activeTab = "profile";
  // Small CSS sketches of each background, drawn in the current colours.
  const dark = "#050505";
  const SW = {
    veins: `repeating-linear-gradient(115deg,transparent 0 7px,var(--c1) 7px 8px),${dark}`,
    nebula: `radial-gradient(circle at 30% 40%,var(--c1),transparent 60%),radial-gradient(circle at 75% 60%,var(--c2),transparent 55%),#07070f`,
    warp: `repeating-conic-gradient(from 0deg at 50% 50%,var(--c1) 0 2deg,transparent 2deg 14deg),${dark}`,
    grid: `repeating-linear-gradient(90deg,var(--c1) 0 1px,transparent 1px 9px),repeating-linear-gradient(0deg,var(--c1) 0 1px,transparent 1px 6px),${dark}`,
    rain: `linear-gradient(${dark},transparent),repeating-linear-gradient(90deg,transparent 0 5px,var(--c1) 5px 6px),${dark}`,
    aurora: `linear-gradient(180deg,transparent 20%,var(--c1) 45%,var(--c2) 60%,transparent 85%),${dark}`,
    liquid: `linear-gradient(120deg,var(--c1),var(--c2),var(--c1))`,
    tunnel: `repeating-radial-gradient(circle,transparent 0 5px,var(--c1) 5px 6px),${dark}`,
    stars: `radial-gradient(circle at 20% 30%,var(--c3) 0 1px,transparent 1.5px),radial-gradient(circle at 70% 60%,var(--c1) 0 1px,transparent 1.5px),radial-gradient(circle at 45% 80%,var(--c3) 0 1px,transparent 1.5px),radial-gradient(circle at 85% 20%,var(--c2) 0 1px,transparent 1.5px),#05050c`,
    hive: `repeating-linear-gradient(60deg,transparent 0 6px,var(--c1) 6px 7px),repeating-linear-gradient(-60deg,transparent 0 6px,var(--c1) 6px 7px),${dark}`,
    waves: `repeating-linear-gradient(0deg,transparent 0 4px,var(--c1) 4px 5px),${dark}`,
    inferno: `linear-gradient(0deg,var(--c3),var(--c2) 25%,var(--c1) 55%,${dark} 90%)`,
    blobs: `radial-gradient(circle at 30% 50%,var(--c1) 0 22%,transparent 24%),radial-gradient(circle at 68% 45%,var(--c2) 0 16%,transparent 18%),${dark}`,
    void: `radial-gradient(circle,color-mix(in srgb,var(--c1) 35%,transparent),transparent 70%),${dark}`,
  };

  function buildSettings() {
    panel.replaceChildren();
    const headRow = el("div", "panel-head");
    const close = el("button", "btn icon", "✕"); close.type = "button";
    close.setAttribute("aria-label", "Close settings");
    close.addEventListener("click", () => (panel.hidden = true));
    headRow.append(el("h2", "", "Settings"), close);

    // profile
    const avatarUrl = text(() => (String(P.avatar).startsWith("data:") ? "" : P.avatar), (v) => (P.avatar = v), "image URL, or upload below");
    const pic = upload("Upload picture", "image/*", async (f, note) => {
      try {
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
    const profile = [
      pair(row("Name", text(() => P.displayName, (v) => (P.displayName = v))),
        row("Username", text(() => P.username, (v) => (P.username = v.replace(/^@/, ""))))),
      row("Tagline", text(() => P.tagline, (v) => (P.tagline = v), "shown after your @handle")),
      pair(row("UID tag", text(() => P.uid, (v) => (P.uid = v))),
        row("Location", text(() => P.location, (v) => (P.location = v)))),
      group("Picture", avatarUrl, pic),
      row("Bio lines", area(() => (P.bio || []).join("\n"), (v) => (P.bio = lines(v)), "one line per row, typed out in turn")),
      row("Discord ID", text(() => P.discordId, (v) => { P.discordId = v.trim(); loadPresence(); }, "for live presence"), "Needs your account in discord.gg/lanyard"),
    ];

    // cards
    const cardNames = [["uid", "UID tag"], ["views", "View count"], ["clock", "Location + clock"], ["avatar", "Picture"], ["handle", "@handle line"],
      ["bio", "Bio"], ["badges", "Badges"], ["presence", "Discord presence"], ["socials", "Social icons"], ["links", "Link buttons"],
      ["player", "Music player"], ["lyrics", "Lyrics"], ["boot", "Terminal intro"]];
    const grid = el("div", "toggles");
    cardNames.forEach(([k, label]) => grid.append(toggle(label, () => P.show[k], (v) => (P.show[k] = v))));
    const cards = [el("p", "muted", "Switch off anything you don't want on the page."), grid];

    // theme
    const same = (c) => c.every((x, i) => x.toLowerCase() === accent[i].toLowerCase());
    const pickerEls = [];
    const presets = tiles(
      Object.entries(THEMES).map(([name, c]) => [name, name, `linear-gradient(90deg, ${c[0]} 0 45%, ${c[1]} 45% 85%, ${c[2]} 85%)`]),
      () => (Object.entries(THEMES).find(([, c]) => same(c)) || [])[0],
      (name) => { P.accent = THEMES[name].slice(); pickerEls.forEach((p, i) => (p.value = P.accent[i])); },
    );
    const pickers = el("div", "pickers");
    ["Main", "Secondary", "Highlight"].forEach((label, i) => {
      const c = el("input"); c.type = "color"; c.value = accent[i];
      c.addEventListener("input", () => { P.accent = accent.slice(); P.accent[i] = c.value; changed(); presets.mark(); });
      const l = el("label", "pick"); l.append(c, el("span", "", label));
      pickers.append(l);
      pickerEls.push(c);
    });
    const theme = [section("Presets", presets), section("Custom colours", pickers)];

    // background
    const fxGrid = el("div", "toggles");
    [["scan", "Scanlines"], ["grain", "Film grain"], ["embers", "Floating embers"], ["tilt", "3D card tilt"]]
      .forEach(([k, label]) => fxGrid.append(toggle(label, () => P.fx[k], (v) => (P.fx[k] = v))));
    const sliders = (key, defs) => {
      const box = el("div", "sliders");
      defs.forEach(([k, label, min, max, step, unit]) =>
        box.append(slider(label, () => P[key][k], (v) => (P[key][k] = v), min, max, step, unit)));
      return box;
    };
    const resetTune = el("button", "btn", "Reset sliders"); resetTune.type = "button";
    resetTune.addEventListener("click", () => { P.tune = clone(DEFAULTS.tune); P.amt = clone(DEFAULTS.amt); buildSettings(); changed(); });
    const background = [
      section("Effect", tiles(Object.entries(SCENES).map(([k, s]) => [k, s.label, SW[k]]), () => P.background, (v) => (P.background = v))),
      section("Tuning", sliders("tune", [["speed", "Speed", 0, 3], ["bright", "Brightness", 0.2, 2], ["zoom", "Zoom", 0.4, 2.5],
        ["react", "Beat reaction", 0, 3], ["mouse", "Mouse pull", 0, 3], ["vignette", "Edge darkening", 0, 1.5], ["blur", "Blur", 0, 20, 1, "px"]])),
      section("Overlays", fxGrid, sliders("amt", [["scan", "Scanline strength", 0, 3], ["grain", "Grain strength", 0, 3],
        ["embers", "Ember amount", 0, 3], ["tilt", "Tilt strength", 0, 2], ["glow", "Card glow", 0, 2.5]]), resetTune),
    ];

    // music
    const custom = el("div", "sub");
    const titleIn = text(() => P.music.title, (v) => (P.music.title = v));
    const song = upload("Upload song", "audio/*", async (f, note) => {
      if (f.size > 20 * 1024 * 1024) { note.textContent = "Too large — the limit is 20 MB."; return; }
      note.textContent = `uploading ${f.name}…`;
      try {
        const r = await fetch("/api/track", {
          method: "PUT",
          headers: { authorization: `Bearer ${password}`, "content-type": f.type || "audio/mpeg" },
          body: f,
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { note.textContent = d.error || "Upload failed."; return; }
        P.music.src = d.src;
        P.music.title = f.name.replace(/\.[^.]+$/, "");
        titleIn.value = P.music.title;
        note.textContent = `Uploaded ${f.name}. Press Save to make it live.`;
        changed();
      } catch { note.textContent = "Network error during upload."; }
    });
    song.note.textContent = P.music.src ? "A song is uploaded. Upload another to replace it." : "No song uploaded yet (max 20 MB).";
    const artistIn = text(() => P.music.artist, (v) => (P.music.artist = v));
    custom.append(group("Your song", song));

    // spotify link
    const spNote = el("small", "", "Paste a track link. Visitors not logged in to Spotify hear a 30-second preview.");
    let lastId = spotifyId(P.music.spotify);
    const spIn = text(() => P.music.spotify, (v) => {
      P.music.spotify = v.trim();
      const id = spotifyId(v);
      if (!id) { spNote.textContent = v.trim() ? "That doesn't look like a Spotify track link." : ""; lastId = ""; return; }
      if (id === lastId) return;
      lastId = id;
      spNote.textContent = "looking up track…";
      fetch(`/api/spotify?id=${id}`).then((r) => r.json()).then((d) => {
        if (id !== lastId) return;
        if (d.error) { spNote.textContent = d.error; return; }
        P.music.title = titleIn.value = d.title; P.music.artist = artistIn.value = d.artist;
        spNote.textContent = `Found ${d.title}${d.artist ? ` — ${d.artist}` : ""}.`;
        changed();
      }).catch(() => (spNote.textContent = "Could not reach Spotify."));
    }, "https://open.spotify.com/track/…");
    const spotify = row("Spotify track link", spIn);
    spotify.append(spNote);

    // lyrics
    const lyNote = el("small", "", "Timed lines look like [00:12.50] words. Plain lines are spread evenly over the song.");
    const lyArea = area(() => P.music.lyrics, (v) => (P.music.lyrics = v), "[00:12.50] first line\n[00:16.10] second line", 7);
    const setLyrics = (v, msg) => { P.music.lyrics = lyArea.value = v; lyNote.textContent = msg; changed(); };
    const find = el("button", "btn", "Find online"); find.type = "button";
    find.addEventListener("click", async () => {
      const title = (P.music.title || "").trim();
      if (!title) { lyNote.textContent = "Fill in the song title first."; return; }
      lyNote.textContent = "searching…";
      try {
        const q = new URLSearchParams({ track_name: title });
        if (P.music.artist) q.set("artist_name", P.music.artist.split(",")[0].trim());
        const list = await (await fetch(`https://lrclib.net/api/search?${q}`)).json();
        const dur = (songTime() || {}).d || 0;
        const near = (x) => (dur ? Math.abs((x.duration || 0) - dur) : 0);
        const timed = (Array.isArray(list) ? list : []).filter((x) => x.syncedLyrics).sort((a, b) => near(a) - near(b))[0];
        const any = timed || (Array.isArray(list) ? list : []).find((x) => x.plainLyrics);
        if (!any) { lyNote.textContent = "Nothing found. Paste the lyrics and use Tap to sync."; return; }
        setLyrics(timed ? timed.syncedLyrics : any.plainLyrics,
          `${timed ? "Timed" : "Untimed"} lyrics found for ${any.trackName} — ${any.artistName}.`);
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
        if (!songTime()) { lyNote.textContent = "Enter the page and pick your upload or a Spotify link first."; return; }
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
      spotify.hidden = P.music.track !== "spotify";
      lyricsSec.hidden = custom.hidden && spotify.hidden;
    };
    const music = [
      section("Track", choices([...Object.entries(TRACKS).map(([k, t]) => [k, t.title]), ["custom", "Your upload"], ["spotify", "Spotify link"], ["off", "No music"]],
        () => P.music.track, (v) => { P.music.track = v; showCustom(); })),
      custom, spotify, lyricsSec,
    ];
    showCustom();

    // links
    const linkSec = [
      row("Link buttons", area(() => (P.links || []).map((l) => [l.title, l.subtitle, l.url, l.icon].join(" | ")).join("\n"),
        (v) => (P.links = lines(v).map(cols).map(([title, subtitle, url, ic]) => ({ title, subtitle, url, icon: ic }))),
        "Title | subtitle | https://… | icon", 4), "One per row. Icon names from simpleicons.org, e.g. youtube, discord, twitch."),
      row("Social icons", area(() => (P.socials || []).map((s) => [s.icon, s.url].join(" | ")).join("\n"),
        (v) => (P.socials = lines(v).map(cols).map(([ic, url]) => ({ icon: ic, label: ic, url }))),
        "icon | https://…", 4)),
      row("Badges", area(() => (P.badges || []).map((b) => [b.icon, b.label].join(" | ")).join("\n"),
        (v) => (P.badges = lines(v).map(cols).map(([ic, label]) => ({ icon: ic, label }))),
        "♛ | label", 2)),
    ];

    // tabs
    const content = { profile, cards, theme, bg: background, music, links: linkSec };
    const tabBar = el("div", "tabs"); tabBar.setAttribute("role", "tablist");
    const body = el("div", "panel-body");
    const panes = {};
    const show = (id) => {
      activeTab = id;
      [...tabBar.children].forEach((t) => t.setAttribute("aria-selected", String(t.dataset.id === id)));
      Object.entries(panes).forEach(([k, p]) => (p.hidden = k !== id));
      body.scrollTop = 0;
    };
    TABS.forEach(([id, label]) => {
      const t = el("button", "tab", label); t.type = "button"; t.dataset.id = id; t.setAttribute("role", "tab");
      t.addEventListener("click", () => show(id));
      tabBar.append(t);
      const pane = el("div", "pane"); pane.setAttribute("role", "tabpanel");
      pane.append(...content[id]);
      panes[id] = pane;
      body.append(pane);
    });
    show(activeTab);

    // footer
    const foot = el("div", "panel-foot");
    const save = el("button", "btn primary", "Save"); save.type = "button";
    const reset = el("button", "btn", "Reset"); reset.type = "button";
    reset.title = "Back to the values in config.js (still needs Save)";
    statusEl = el("p", "status-line", dirty ? "unsaved changes" : "");
    if (dirty) statusEl.classList.add("warn");
    save.addEventListener("click", async () => {
      statusEl.textContent = "saving…"; statusEl.className = "status-line";
      try {
        const r = await api("/api/config", "PUT", P);
        if (r.ok) { dirty = false; statusEl.textContent = "saved — live for everyone"; statusEl.className = "status-line good"; return; }
        statusEl.textContent = (await r.json().catch(() => ({}))).error || "Save failed.";
        if (r.status === 401) password = null;
      } catch { statusEl.textContent = "Network error."; }
      statusEl.className = "status-line bad";
    });
    reset.addEventListener("click", () => { P = clone(BASE); buildSettings(); changed(); });
    foot.append(save, reset, statusEl);

    panel.append(headRow, tabBar, body, foot);
  }

  $("gear").addEventListener("click", () => {
    if (!panel.hidden) { panel.hidden = true; return; }
    panel.hidden = false;
    if (password) buildSettings(); else buildLogin();
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape") panel.hidden = true; });
  addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
})();
