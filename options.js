
const $ = id => document.getElementById(id);
let pinId = null, clientId = null, pollTimer = null;

async function refresh() {
  const s = await browser.storage.local.get({ server: "", token: "" });
  $("server").value = s.server;
  $("loggedIn").style.display = s.token ? "block" : "none";
  $("loginBtn").style.display = s.token ? "none" : "inline-block";
}

$("saveServer").onclick = async () => {
  const server = $("server").value.trim().replace(/\/+$/, "");
  await browser.storage.local.set({ server });
  $("status").textContent = "Gespeichert."; $("status").className = "ok";
};

$("loginBtn").onclick = async () => {
  $("loginStatus").textContent = "Starte Anmeldung…"; $("loginStatus").className = "info";
  const r = await browser.runtime.sendMessage({ type: "pin-start" });
  if (!r.ok) { $("loginStatus").textContent = "✗ " + r.error; $("loginStatus").className = "err"; return; }
  pinId = r.id;
  clientId = r.clientId;
  $("pinCode").textContent = r.code;
  $("pinArea").style.display = "block";
  window.open(r.authUrl, "_blank");
  $("loginStatus").textContent = "";
  // Auto-Poll alle 3s
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 3000);
};

$("pollBtn").onclick = poll;
async function poll() {
  if (!pinId) return;
  const r = await browser.runtime.sendMessage({ type: "pin-poll", pinId, clientId });
  if (r.ok && r.token) {
    clearInterval(pollTimer);
    $("pinArea").style.display = "none";
    if (r.verifyError) {
      $("loginStatus").textContent = "✓ Angemeldet, aber Server-Verbindung fehlt: " + r.verifyError + "\n(Tipp: Adresse in Schritt 1 prüfen.)";
      $("loginStatus").className = "err";
    } else {
      $("loginStatus").textContent = `✓ Angemeldet! ${r.sections} Bibliothek(en) gefunden.`;
      $("loginStatus").className = "ok";
    }
    refresh();
  }
}

$("autoBtn").onclick = async () => {
  $("loginStatus").textContent = "Suche app.plex.tv-Session…"; $("loginStatus").className = "info";
  const r = await browser.runtime.sendMessage({ type: "auto-token" });
  if (r.ok) {
    clearInterval(pollTimer); $("pinArea").style.display = "none";
    $("loginStatus").textContent = "✓ Token aus app.plex.tv übernommen."; $("loginStatus").className = "ok";
    refresh();
  } else {
    $("loginStatus").textContent = "Kein app.plex.tv-Tab mit Login gefunden. Bitte oben den Code auf plex.tv/link eingeben.";
    $("loginStatus").className = "err";
  }
};

$("saveToken").onclick = async () => {
  await browser.storage.local.set({ token: $("token").value.trim() });
  $("loginStatus").textContent = "Token gespeichert."; $("loginStatus").className = "ok";
  refresh();
};

refresh();
