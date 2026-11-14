// The admin's editor for the public /users page: a gear in the corner (only for the admin) opens a settings panel
// that works like the one on a person's own page, and the list changes live as settings are edited.
(async () => {
  const UP = window.UsersPage;
  if (!UP) return;
  let me;
  try { me = await (await fetch("/api/me")).json(); } catch { return; }
  if (!me || !me.admin) return; // everyone else never sees it

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const SAVED = (v) => JSON.parse(JSON.stringify(v));
  // light or dark, the same way the page editor decides
  const light = matchMedia("(prefers-color-scheme: light)");
  const applyUi = () => { let m = "auto"; try { m = localStorage.getItem("biolink.ui") || "auto"; } catch {} document.body.dataset.ui = m === "light" || (m === "auto" && light.matches) ? "light" : "dark"; };
  applyUi(); if (light.addEventListener) light.addEventListener("change", applyUi);

  // the gear, which stays out of sight until the pointer is near it
  const dock = el("div"); dock.id = "dock";
  const gear = el("button"); gear.id = "gear"; gear.type = "button"; gear.title = "Edit this page"; gear.setAttribute("aria-label", "Edit the users page");
  gear.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  dock.append(gear); document.body.append(dock);
  addEventListener("pointermove", (e) => { const b = dock.getBoundingClientRect(); dock.classList.toggle("near", Math.hypot(e.clientX - (b.left + b.width / 2), e.clientY - (b.bottom - 19)) < 200); });
  document.addEventListener("pointerleave", () => dock.classList.remove("near"));

  const panel = el("aside"); panel.id = "panel"; panel.hidden = true; panel.setAttribute("aria-label", "Users page settings");
  document.body.append(panel);

  let cur = null, saved = null, dirty = false;
  const refreshList = () => { UP.state.cfg = cur; UP.render(true); };
  const touch = () => { dirty = true; status.className = "status-line warn"; status.textContent = "unsaved changes"; refreshList(); };
  const status = el("p", "status-line", "");

  // little builders, in the same look as the page editor
  const label = (text, ...kids) => { const l = el("div", "f"); l.append(el("span", "", text), ...kids); return l; };
  const textIn = (key, ph, max) => { const i = el("input"); i.type = "text"; i.value = cur[key] || ""; i.placeholder = ph; i.maxLength = max; i.addEventListener("input", () => { cur[key] = i.value; touch(); }); return i; };
  const chips = (key, opts) => {
    const box = el("div", "chips");
    opts.forEach(([v, name]) => { const b = el("button", "chip", name); b.type = "button"; b.setAttribute("aria-pressed", String(cur[key] === v)); b.addEventListener("click", () => { cur[key] = v; [...box.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b))); touch(); }); box.append(b); });
    return box;
  };
  const toggle = (name, key, defaultOn = true) => { const l = el("label", "tg"), i = el("input"); i.type = "checkbox"; i.checked = cur[key] === undefined ? defaultOn : !!cur[key]; i.addEventListener("change", () => { cur[key] = i.checked; touch(); }); l.append(i, el("span", "", name)); return l; };
  const fold = (title, open, ...kids) => {
    const d = el("details", "fold"), box = el("div", "fold-body");
    d.open = open; box.append(...kids); d.append(el("summary", "", title), box);
    d.addEventListener("toggle", () => { // one open at a time, scrolled into the middle of the view
      if (!d.open) return;
      d.parentElement.querySelectorAll(":scope > details.fold").forEach((o) => { if (o !== d && o.open) o.open = false; });
      const pb = d.closest(".panel-body");
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const top = d.getBoundingClientRect().top - pb.getBoundingClientRect().top + pb.scrollTop, room = pb.clientHeight - d.offsetHeight;
        pb.scrollTo({ top: Math.max(0, room > 120 ? top - room / 2 : top - 16), behavior: "smooth" });
      }));
    });
    return d;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // who is on the page: pin them to the top, or hide them
  function peopleList() {
    const box = el("div", "setups");
    UP.state.people.slice().sort((a, b) => a.uid - b.uid).forEach((p) => {
      const row = el("div", "setup"), info = el("div", "setup-info"), acts = el("div", "setup-acts");
      info.append(el("b", "", p.name), el("span", "", `UID ${p.uid} · @${p.username}`));
      const pin = el("button", "btn", "Pin"), hide = el("button", "btn", "Hide"); pin.type = "button"; hide.type = "button";
      const mark = () => { pin.textContent = cur.pinned.includes(p.username) ? "Pinned" : "Pin"; pin.classList.toggle("primary", cur.pinned.includes(p.username)); hide.textContent = cur.hidden.includes(p.username) ? "Hidden" : "Hide"; hide.classList.toggle("primary", cur.hidden.includes(p.username)); };
      pin.addEventListener("click", () => { cur.pinned = cur.pinned.includes(p.username) ? cur.pinned.filter((x) => x !== p.username) : [...cur.pinned, p.username]; mark(); touch(); });
      hide.addEventListener("click", () => { cur.hidden = cur.hidden.includes(p.username) ? cur.hidden.filter((x) => x !== p.username) : [...cur.hidden, p.username]; mark(); touch(); });
      mark(); acts.append(pin, hide); row.append(info, acts); box.append(row);
    });
    return box;
  }

  // colours of the page itself
  function colours() {
    const wrap = el("div"), own = el("label", "tg"), ownBox = el("input"), pickers = el("div", "pickers"), els = [];
    ownBox.type = "checkbox"; ownBox.checked = !!cur.accent; own.append(ownBox, el("span", "", "Use my own colours for the page"));
    ["Main", "Secondary", "Highlight"].forEach((name, i) => {
      const c = el("input"); c.type = "color"; c.value = (cur.accent || UP.state.accent && [UP.state.accent[0], "#64748b", "#ffffff"] || ["#cbd5e1", "#64748b", "#ffffff"])[i];
      c.addEventListener("input", () => { cur.accent = els.map((p) => p.value); ownBox.checked = true; touch(); });
      const l = el("label", "pick"); l.append(c, el("span", "", name)); pickers.append(l); els.push(c);
    });
    ownBox.addEventListener("change", () => { cur.accent = ownBox.checked ? els.map((p) => p.value) : null; touch(); });
    wrap.append(own, pickers, el("small", "", "Off uses your own page's colours."));
    return wrap;
  }

  function build() {
    panel.replaceChildren();
    const head = el("div", "panel-head"), close = el("button", "btn icon", "✕");
    close.type = "button"; close.setAttribute("aria-label", "Close"); close.addEventListener("click", () => (panel.hidden = true));
    head.append(el("h2", "", "Users page"), close);
    const body = el("div", "panel-body"), pane = el("div", "pane");
    pane.append(
      el("p", "muted", "How the public list of everyone's pages looks. It changes here as you edit; Save makes it live (visitors can take up to 30 seconds to see it)."),
      fold("Header", true, label("Title", textIn("title", "Users", 40)), label("Line under the title", textIn("blurb", "optional", 140)), toggle("Show the page count", "showCount")),
      fold("Layout", false, label("Layout", chips("layout", [["list", "List"], ["grid", "Grid"]])), label("Card style", chips("cardStyle", [["glass", "Glass"], ["solid", "Solid"], ["outline", "Outline"], ["bare", "No card"]])),
        label("Order", chips("sort", [["uid", "By UID"], ["name", "By name"], ["newest", "Newest first"]]))),
      fold("People", false, el("p", "muted", "Pin people to the top (in the order you pin them) or hide them from the page. Hidden people still have their own page."), peopleList()),
      fold("Show", false, (() => { const g = el("div", "toggles"); g.append(toggle("UID", "showUid"), toggle("@username", "showHandle"), toggle("Pictures", "showPicture"), toggle("Backgrounds", "showBackground"), toggle("Their own colours", "ownColours")); return g; })()),
      fold("Colours", false, colours()),
    );
    body.append(pane);
    const foot = el("div", "panel-foot"), save = el("button", "btn primary", "Save"), reset = el("button", "btn", "Reset"), open = el("a", "btn", "Home");
    save.type = "button"; reset.type = "button"; open.href = "/";
    reset.title = "Back to what is saved";
    status.className = "status-line"; status.textContent = dirty ? "unsaved changes" : "changes preview live · Save to publish";
    save.addEventListener("click", async () => {
      status.className = "status-line"; status.textContent = "saving…";
      try {
        const r = await fetch("/api/userspage", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(cur) });
        const d = await r.json().catch(() => ({}));
        if (r.ok) { saved = SAVED(d.page); cur = SAVED(d.page); dirty = false; status.className = "status-line good"; status.textContent = "saved: live for everyone"; refreshList(); return; }
        status.className = "status-line bad"; status.textContent = d.error || "Could not save.";
      } catch { status.className = "status-line bad"; status.textContent = "Network error."; }
    });
    reset.addEventListener("click", () => { cur = SAVED(saved); dirty = false; refreshList(); build(); });
    foot.append(save, reset, open, status);
    panel.append(head, body, foot);
  }

  gear.addEventListener("click", async () => {
    if (!panel.hidden) { panel.hidden = true; return; }
    if (!cur) {
      try {
        const d = await UP.load(true); // everyone, hidden ones included, so they can be managed
        saved = SAVED(d.page); cur = SAVED(d.page);
        cur.pinned = cur.pinned || []; cur.hidden = cur.hidden || [];
      } catch { return; }
    }
    panel.hidden = false; build(); refreshList();
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape") panel.hidden = true; });
  addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
})();
