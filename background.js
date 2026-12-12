
/* Plex Library Check - background (v1.1.0) */
const DEFAULTS = { server: "", token: "" };

async function getCfg() {
  const s = await browser.storage.local.get(DEFAULTS);
  return { server: (s.server || DEFAULTS.server).replace(/\/+$/, ""), token: s.token || "" };
}
async function setCfg(patch) { await browser.storage.local.set(patch); }

/* ---------- Plex.tv PIN-Login ---------- */
async function startPinLogin() {
  const clientId = "plex-library-check-" + crypto.randomUUID();
  const r = await fetch("https://plex.tv/api/v2/pins", {
    method: "POST",
    headers: {
      "Accept": "application/json",
      "X-Plex-Product": "Plex Library Check",
      "X-Plex-Client-Identifier": clientId
    }
  });
  if (!r.ok) throw new Error("plex.tv PIN-Anfrage fehlgeschlagen (HTTP " + r.status + ")");
  const txt = await r.text();
  let pin;
  try { pin = JSON.parse(txt); }
  catch (e) { throw new Error("plex.tv Antwort nicht lesbar: " + txt.slice(0, 120)); }
  return { id: pin.id, code: pin.code, authUrl: "https://plex.tv/link", clientId };
}

async function pollPin(pinId, clientId) {
  const r = await fetch("https://plex.tv/api/v2/pins/" + pinId, {
    headers: {
      "Accept": "application/json",
      "X-Plex-Product": "Plex Library Check",
      "X-Plex-Client-Identifier": clientId || ""
    }
  });
  if (!r.ok) throw new Error("PIN-Abfrage fehlgeschlagen (HTTP " + r.status + ")");
  const txt = await r.text();
  let pin;
  try { pin = JSON.parse(txt); }
  catch (e) { throw new Error("plex.tv Antwort nicht lesbar: " + txt.slice(0, 120)); }
  return pin.authToken || pin.auth_token || null; // null = noch nicht autorisiert
}

async function verifyToken(server, token) {
  const r = await fetch(server + "/library/sections?X-Plex-Token=" + encodeURIComponent(token), {
    headers: { Accept: "application/json" }
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const d = await r.json();
  const secs = d?.MediaContainer?.Directory?.length ?? 0;
  return secs;
}

/* ---------- Auto-Token aus app.plex.tv-Session ---------- */
async function tryAutoToken() {
  try {
    const tabs = await browser.tabs.query({ url: "https://app.plex.tv/*" });
    for (const t of tabs) {
      try {
        const res = await browser.tabs.sendMessage(t.id, { type: "plex-get-token" });
        if (res && res.token) return res.token;
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

/* ---------- Library-Abfrage ---------- */
function norm(s) {
  return (s || "").toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[^a-z0-9]+/g, " ").trim();
}
function titleKey(s) {
  return norm(s).replace(/ (19|20)\d{2}$/, "");
}
function titlesMatch(query, ...cands) {
  const q = titleKey(query);
  if (!q) return false;
  return cands.some(c => c && titleKey(c) === q);
}
function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

async function plexGet(path, cfg) {
  const url = cfg.server + path + (path.includes("?") ? "&" : "?") + "X-Plex-Token=" + encodeURIComponent(cfg.token);
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (r.status === 401) throw new Error("401 – Token abgelehnt. In den Einstellungen neu anmelden.");
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

function bitrateLabel(kbps) {
  const n = Number(kbps);
  if (!n || n < 1) return "";
  // Plex liefert Media.bitrate bereits in kbps. /1000 und dann "kbps" machte aus 2000 kbps ein "2 kbps".
  if (n >= 1000) {
    const mbps = n / 1000;
    const s = mbps >= 10 ? String(Math.round(mbps)) : mbps.toFixed(1).replace(".", ",");
    return s + " Mbps";
  }
  return Math.round(n) + " kbps";
}

function mediaInfo(m, part) {
  const map = { "4k": "4K", "1080": "1080p", "720": "720p", "576": "576p", "480": "480p", "sd": "SD" };
  const raw = String(m.videoResolution || "").toLowerCase();
  let label = map[raw] || raw;
  if (!label && m.width) {
    label = m.width >= 3800 ? "4K" : m.width >= 1900 ? "1080p" : m.width >= 1260 ? "720p" : m.width >= 840 ? "576p" : (m.width + "px");
  }
  const dim = (m.width && m.height) ? (m.width + "×" + m.height) : "";
  const parts = [];
  const res = [label, dim].filter(Boolean).join(" ");
  if (res) parts.push(res);
  if (m.videoCodec) parts.push(m.videoCodec);
  if (m.audioCodec) parts.push(m.audioCodec + (m.audioChannels ? " " + m.audioChannels + "ch" : ""));
  const rate = bitrateLabel(m.bitrate) || bitrateLabel(part && part.size && m.duration ? (part.size * 8 / m.duration) : 0);
  if (rate) parts.push(rate);
  if (m.container) parts.push(m.container.toUpperCase());
  return parts.join(" · ");
}

function isMovie(t) { return t === 1 || t === "movie"; }
function isShow(t) { return t === 2 || t === "show"; }
function isEpisode(t) { return t === 4 || t === "episode"; }

async function analyze(query, cfg) {
  const q = encodeURIComponent(query);
  let data;
  try { data = await plexGet(`/hubs/search?limit=40&includeGuids=1&query=${q}`, cfg); }
  catch (e) { return { error: "Server nicht erreichbar: " + (e.message || e), query }; }
  const mc = data?.MediaContainer || {};
  const metas = [];
  const seen = new Set();
  for (const hub of (mc.Hub || [])) for (const m of (hub.Metadata || [])) {
    const id = (m.type || "") + ":" + (m.ratingKey || "");
    if (seen.has(id)) continue;
    seen.add(id);
    metas.push(m);
  }

  const showKeys = new Set();
  let probed = 0;
  for (const m of metas) {
    if (!isShow(m.type) || !m.ratingKey) continue;
    if (titlesMatch(query, m.title, m.originalTitle)) { showKeys.add(String(m.ratingKey)); continue; }
    if (probed >= 8) continue;
    probed++;
    try {
      const det = await plexGet(`/library/metadata/${m.ratingKey}`, cfg);
      const mm = det?.MediaContainer?.Metadata?.[0];
      if (mm && titlesMatch(query, mm.title, mm.originalTitle)) showKeys.add(String(m.ratingKey));
    } catch (e) {}
  }
  for (const m of metas) {
    if (!isEpisode(m.type) || !m.grandparentRatingKey) continue;
    if (showKeys.has(String(m.grandparentRatingKey))) continue;
    if (titlesMatch(query, m.grandparentTitle)) showKeys.add(String(m.grandparentRatingKey));
  }

  const results = [];
  for (const key of showKeys) {
    try {
      const det = await plexGet(`/library/metadata/${key}`, cfg);
      const mm = det?.MediaContainer?.Metadata?.[0];
      if (!mm || !titlesMatch(query, mm.title, mm.originalTitle)) continue;
      const leaves = await plexGet(`/library/metadata/${key}/allLeaves`, cfg);
      const eps = leaves?.MediaContainer?.Metadata || [];
      const bySeason = {};
      for (const e of eps) {
        const idx = e.parentIndex ?? 0;
        bySeason[idx] = (bySeason[idx] || 0) + 1;
      }
      const seasons = Object.keys(bySeason).map(Number).sort((a, b) => a - b)
        .map(idx => ({ index: idx, epCount: bySeason[idx] }));
      results.push({
        title: mm.title,
        originalTitle: mm.originalTitle || "",
        year: mm.year || null,
        type: "show",
        library: mm.librarySectionTitle || "",
        seasons,
        episodeCount: eps.length,
        files: [],
        editions: [],
      });
    } catch (e) {}
  }

  for (const m of metas) {
    if (!isMovie(m.type) || !m.ratingKey) continue;
    try {
      const det = await plexGet(`/library/metadata/${m.ratingKey}`, cfg);
      const mm = det?.MediaContainer?.Metadata?.[0];
      if (!mm || !titlesMatch(query, mm.title, mm.originalTitle)) continue;
      const files = [];
      for (const media of (mm.Media || [])) for (const p of (media.Part || []))
        files.push({ file: p.file || "", info: mediaInfo(media, p) });
      results.push({
        title: mm.title,
        originalTitle: mm.originalTitle || "",
        year: mm.year || null,
        type: "movie",
        library: mm.librarySectionTitle || "",
        files,
        editions: mm.editionTitle ? [mm.editionTitle] : [],
        seasons: null,
      });
    } catch (e) {}
  }

  return { query, exact: results.length > 0, results };
}

async function runCheck(query) {
  const cfg = await getCfg();
  if (!cfg.token) return { error: "Nicht angemeldet. Add-on-Icon klicken -> 'Mit Plex anmelden'.", query };
  try { return await analyze(query, cfg); }
  catch (e) { return { error: String(e.message || e), query }; }
}

/* ---------- Kontextmenü ---------- */
browser.contextMenus.create({
  id: "plex-check", title: 'In Plex suchen: "%s"', contexts: ["selection", "link"]
});
browser.contextMenus.onClicked.addListener(async (info, tab) => {
  let q = info.selectionText || "";
  if (!q && info.linkUrl) { try { q = decodeURIComponent(new URL(info.linkUrl).pathname.split("/").filter(Boolean).pop() || "").replace(/[-_.+]+/g, " "); } catch (e) {} }
  q = (q || "").trim();
  if (!q) return;
  await setCfg({ lastQuery: q });
  browser.browserAction.setBadgeText({ text: "…" });
  const res = await runCheck(q);
  await setCfg({ lastResult: res, lastQuery: q });
  browser.browserAction.setBadgeText({ text: res.error ? "!" : (res.exact ? "✓" : "?") });
  browser.browserAction.setBadgeBackgroundColor({ color: res.error ? "#c0392b" : (res.exact ? "#27ae60" : "#e67e22") });
  const tabs = await browser.tabs.query({});
  for (const t of tabs) {
    try {
      if (tab && t.id === tab.id) await browser.tabs.sendMessage(t.id, { type: "plex-result", res });
      else await browser.tabs.sendMessage(t.id, { type: "plex-close" });
    } catch (e) {}
  }
});

/* ---------- Nachrichten von Optionsseite/Content-Script ---------- */
browser.runtime.onMessage.addListener(async (msg, sender) => {
  if (!msg) return;
  if (msg.type === "plex-get-token") {
    // Antwort ans Content-Script von app.plex.tv
    return { token: await tryAutoToken() };
  }
  if (msg.type === "pin-start") {
    try { return { ok: true, ...(await startPinLogin()) }; }
    catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  if (msg.type === "pin-poll") {
    try {
      const t = await pollPin(msg.pinId, msg.clientId);
      if (t) {
        await setCfg({ token: t });
        let secs = 0, err = null;
        try { secs = await verifyToken((await getCfg()).server, t); } catch (e) { err = String(e.message || e); }
        return { ok: true, token: t, sections: secs, verifyError: err };
      }
      return { ok: false, pending: true };
    } catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  if (msg.type === "verify") {
    try { return { ok: true, sections: await verifyToken(msg.server, msg.token) }; }
    catch (e) { return { ok: false, error: String(e.message || e) }; }
  }
  if (msg.type === "auto-token") {
    const t = await tryAutoToken();
    if (t) { await setCfg({ token: t }); return { ok: true, token: t }; }
    return { ok: false };
  }
});

browser.browserAction.onClicked.addListener(() => {
  browser.runtime.openOptionsPage().catch(() => {
    browser.tabs.create({ url: browser.runtime.getURL("options.html") });
  });
});
