
/* Plex Library Check - Overlay nur im Tab, aus dem gesucht wurde */
(function () {
  document.getElementById("plex-check-overlay")?.remove();
  let host = null;
  function close() {
    if (host) { host.remove(); host = null; }
  }
  function ensureHost() {
    if (host && host.isConnected) return host;
    host = document.createElement("div");
    host.id = "plex-check-overlay";
    host.style.position = "fixed";
    host.style.zIndex = "2147483647";
    host.style.top = "80px";
    host.style.right = "20px";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .ov { max-width: 420px; min-width: 280px;
              background: #1c1f26; color: #e8e8e8; border: 1px solid #3a3f4b; border-radius: 10px;
              box-shadow: 0 8px 30px rgba(0,0,0,.5); font: 13px/1.45 system-ui, sans-serif; overflow: hidden; }
        .hd { display:flex; align-items:center; gap:8px; padding:6px 8px 6px 12px; background:#2a2e37; cursor:move; }
        .hd b { font-size:13px; } .hd .sp { flex:1; }
        .hd button { background:#3a4150; border:none; color:#fff; font-size:18px; cursor:pointer;
                     width:32px; height:32px; border-radius:6px; line-height:1; }
        .hd button:hover { background:#c0392b; }
        .bd { padding:10px 12px; max-height:50vh; overflow:auto; }
        .err { color:#ff8a80; }
        .yes { color:#69f0ae; font-weight:600; }
        .no  { color:#ffab91; font-weight:600; }
        .item { border-top:1px solid #333845; padding:8px 0; }
        .item:first-child { border-top:none; }
        .t { font-weight:600; }
        .sub { color:#9aa3b2; }
        .f { margin:2px 0; padding-left:10px; border-left:2px solid #4a5160; }
        .season { margin:2px 0; }
        .q { color:#80d8ff; }
        .muted { color:#77808f; font-size:12px; }
      </style>
      <div class="ov" id="ov">
        <div class="hd"><b>Plex Library Check</b><span class="muted">1.1.8</span><span class="sp"></span><button id="x" title="Schließen" type="button">✕</button></div>
        <div class="bd" id="bd"></div>
      </div>`;
    const btn = shadow.getElementById("x");
    btn.addEventListener("mousedown", (e) => { e.stopPropagation(); });
    btn.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    const hd = shadow.querySelector(".hd");
    let dx = 0, dy = 0, drag = false;
    hd.addEventListener("mousedown", e => {
      if (e.target === btn) return;
      drag = true;
      const r = host.getBoundingClientRect();
      dx = e.clientX - r.left; dy = e.clientY - r.top;
      host.style.right = "auto";
      e.preventDefault();
    });
    window.addEventListener("mousemove", e => {
      if (!drag || !host) return;
      host.style.left = (e.clientX - dx) + "px";
      host.style.top = (e.clientY - dy) + "px";
    });
    window.addEventListener("mouseup", () => { drag = false; });
    document.documentElement.appendChild(host);
    return host;
  }

  function esc(s){ return String(s??"").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

  function render(res) {
    const h = ensureHost();
    const bd = h.shadowRoot.getElementById("bd");
    if (res.error) { bd.innerHTML = `<div class="err">${esc(res.error)}</div>`; return; }
    const rs = res.results || [];
    if (!rs.length) {
      bd.innerHTML = `<div class="no">Nichts gefunden für „${esc(res.query)}"</div>
        <div class="muted">Nur exakter Titel oder Originaltitel. Klick daneben oder Esc schließt.</div>`;
      return;
    }
    let html = `<div class="yes">✓ Vorhanden</div>`;
    for (const r of rs.slice(0, 6)) {
      html += `<div class="item"><div class="t">${esc(r.title)}${r.year?` <span class="sub">(${esc(r.year)})</span>`:""}</div>`;
      if (r.originalTitle && r.originalTitle !== r.title) html += `<div class="sub">Original: ${esc(r.originalTitle)}</div>`;
      if (r.library) html += `<div class="sub">Bibliothek: ${esc(r.library)}</div>`;
      if (r.seasons && r.seasons.length) {
        const total = r.episodeCount || r.seasons.reduce((n, s) => n + (s.epCount || 0), 0);
        html += `<div class="sub">${r.seasons.length} Staffeln · ${total} Folgen</div>`;
        for (const s of r.seasons)
          html += `<div class="season">Staffel ${esc(s.index)}: <b>${s.epCount ?? "?"}</b> Folgen</div>`;
      }
      for (const ed of (r.editions||[])) html += `<div class="sub">Edition: ${esc(ed)}</div>`;
      for (const f of (r.files||[])) {
        html += `<div class="f"><span class="q">${esc(f.info)}</span><div class="muted">${esc(f.file)}</div></div>`;
      }
      html += `</div>`;
    }
    html += `<div class="muted">Klick daneben, Esc oder ✕ schließt.</div>`;
    bd.innerHTML = html;
  }

  document.addEventListener("mousedown", (e) => {
    if (!host || !host.isConnected) return;
    if (e.composedPath().includes(host)) return;
    close();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "plex-close") { close(); return; }
    if (msg.type === "plex-result") { render(msg.res); return; }
    if (msg.type === "plex-get-token") {
      return Promise.resolve({ token: localStorage.getItem("myPlexAccessToken") || null });
    }
  });
})();
