import { createVm } from "./state.js";
import { DB } from "./db.js";
import { renderSidebar, bindSidebar } from "./views/sidebar.js";
import { renderReadyScreen, bindReadyScreen, renderGameSession, bindGameSession, alleRundenGespielt } from "./views/gameSession.js";
import { mountCashManagement } from "./views/cashManagement.js";
import { mountPlayerManagement } from "./views/playerManagement.js";
import { mountArchive } from "./views/archive.js";
import { mountSettings } from "./views/settings.js";
import { mountRulebook } from "./views/rulebook.js";
import { mountAttendance } from "./views/attendance.js";
import { mountPlayerSort } from "./views/playerSort.js";
import { mountBilling } from "./views/billing.js";
import { mountTiebreak } from "./views/tiebreak.js";
import { mountPumpenTiebreak } from "./views/pumpenTiebreak.js";
import { alertHostRender } from "./components.js";
import { escapeHtml } from "./format.js";
import { SyncClient } from "./sync.js";

const sidebarEl = document.getElementById("sidebar");
const detailEl = document.getElementById("detail");
const sheetHost = document.getElementById("sheet-host");
const sidebarToggle = document.getElementById("sidebar-toggle");

let vm; // assigned once DB.init() resolves, see boot() at the bottom
let lastDetailKey = undefined;

function detailKey() {
  if (vm.route === "game" || (vm.route === null && vm.gameRunning)) return "game";
  if (vm.route === null) return "ready";
  return vm.route;
}

// ---------------------------------------------------------------- Sidebar

function renderSidebarOnly() {
  sidebarEl.innerHTML = renderSidebar(vm);
  bindSidebar(sidebarEl, vm, actions);
}

// ---------------------------------------------------------------- Detail (only remounts when the route actually changes)

function mountDetail() {
  const key = detailKey();
  if (key === lastDetailKey) return;
  lastDetailKey = key;

  if (key === "ready") {
    detailEl.innerHTML = renderReadyScreen();
    bindReadyScreen(detailEl, actions);
  } else if (key === "game") {
    renderGameDetail();
  } else if (key === "cash") {
    mountCashManagement(detailEl, vm, ctx);
  } else if (key === "players") {
    mountPlayerManagement(detailEl, vm, ctx);
  } else if (key === "archive") {
    mountArchive(detailEl, vm, ctx);
  } else if (key === "settings") {
    mountSettings(detailEl, vm, ctx);
  } else if (key === "rules") {
    mountRulebook(detailEl);
  }
}

function renderGameDetail() {
  // Scroll-Position der Tabelle (iPhone) über das Neuzeichnen retten,
  // sonst springt sie nach jeder Eingabe zurück an den Anfang.
  const alt = detailEl.querySelector(".game-table-scroll");
  const { scrollLeft = 0, scrollTop = 0 } = alt || {};
  detailEl.innerHTML = renderGameSession(vm);
  const scroller = detailEl.querySelector(".game-table-scroll");
  if (scroller) {
    scroller.scrollLeft = scrollLeft;
    scroller.scrollTop = scrollTop;
  }
  bindGameSession(detailEl, vm, {
    rerender: () => {
      renderGameDetail();
      renderSidebarOnly();
    },
    abrechnungStarten: actions.abrechnungStarten,
  });
}

// ---------------------------------------------------------------- Sheets

function openSheet(name) {
  sheetHost.classList.add("open");
  sheetHost.innerHTML = `<div class="sheet-backdrop"></div><div class="sheet-card"></div>`;
  const card = sheetHost.querySelector(".sheet-card");
  const sheetCtx = {
    close: () => closeSheet(),
    openSheet: (n) => openSheet(n),
    rerenderApp: () => fullRender(),
    zeigeArchivFehler: () => zeigeArchivFehler(),
  };
  if (name === "attendance") mountAttendance(card, vm, sheetCtx);
  else if (name === "playerSort") mountPlayerSort(card, vm, sheetCtx);
  else if (name === "billing") mountBilling(card, vm, sheetCtx);
  else if (name === "tiebreak") mountTiebreak(card, vm, sheetCtx);
  else if (name === "pumpenStechen") mountPumpenTiebreak(card, vm, sheetCtx);
}

/** Zeigt einen Archivierungsfehler an, statt ihn stillschweigend zu verschlucken. */
function zeigeArchivFehler() {
  if (!vm.archivFehler) return;
  const message = vm.archivFehler;
  vm.archivFehler = null;
  alertHostRender({
    title: "Archivierung fehlgeschlagen",
    message: message + " Kasse und Schulden wurden trotzdem gebucht.",
    buttons: [{ label: "OK", role: "cancel" }],
  });
}

function closeSheet() {
  sheetHost.classList.remove("open");
  sheetHost.innerHTML = "";
  renderSidebarOnly();
}

// ---------------------------------------------------------------- Actions (wired from sidebar / views)

const ctx = {
  refreshSidebar: () => renderSidebarOnly(),
  showAlert: (a) => alertHostRender(a),
  applyTheme: (theme) => applyTheme(theme),
};

const actions = {
  navigate(route) {
    vm.route = route;
    fullRender();
    closeMobileSidebar();
  },
  starteNeuesSpiel() {
    if (vm.starteNeuesSpiel()) openSheet("attendance");
    else alertHostRender(vm.alert);
    renderSidebarOnly();
  },
  abrechnungStarten() {
    if (!vm.hatRundenpunkte) {
      function zeigeModusDialog(mitBahngebuehr) {
        const bahnLabel = mitBahngebuehr ? ` (inkl. Bahngebühr ${vm.kasse.Bahngebuehr.toFixed(2).replace(".", ",")} €)` : " (ohne Bahngebühr)";
        vm.alert = {
          title: "Spielausfall – Regelung wählen",
          message: `Angewendet auf alle Stammmitglieder${bahnLabel}.`,
          buttons: [
            {
              label: "Nur Startgebühr",
              onClick: () => { vm.spielausfallAbschließen("nurStartgebuehr", mitBahngebuehr); fullRender(); zeigeArchivFehler(); },
            },
            {
              label: "Startgebühr + Strafe",
              onClick: () => { vm.spielausfallAbschließen("startgebuehrUndStrafe", mitBahngebuehr); fullRender(); zeigeArchivFehler(); },
            },
            {
              label: "Ohne Kosten archivieren",
              onClick: () => { vm.spielausfallAbschließen("ohneKosten", mitBahngebuehr); fullRender(); zeigeArchivFehler(); },
            },
            {
              label: "Spiel verwerfen",
              role: "destructive",
              onClick: () => { vm.spielAbbrechen(); fullRender(); },
            },
            { label: "Weiter spielen", role: "cancel" },
          ],
        };
        alertHostRender(vm.alert);
      }

      if (vm.kasse.Bahngebuehr > 0) {
        vm.alert = {
          title: "Fallen Bahngebühren an?",
          message: `Bahngebühr: ${vm.kasse.Bahngebuehr.toFixed(2).replace(".", ",")} €`,
          buttons: [
            { label: "Ja, Bahngebühr berechnen", onClick: () => zeigeModusDialog(true) },
            { label: "Nein, ohne Bahngebühr", onClick: () => zeigeModusDialog(false) },
            { label: "Weiter spielen", role: "cancel" },
          ],
        };
        alertHostRender(vm.alert);
      } else {
        zeigeModusDialog(false);
      }
      return;
    }
    const starten = () => {
      const sheet = vm.abrechnungStarten();
      if (sheet) openSheet(sheet);
      fullRender();
    };
    if (alleRundenGespielt(vm.players)) {
      starten();
      return;
    }
    // Frühzeitig abrechnen bleibt möglich, aber nicht aus Versehen.
    const leer = vm.players.reduce((n, p) => n + p.punkte.filter((v) => !(v > 0)).length, 0);
    vm.alert = {
      title: "Spiel vorzeitig abrechnen?",
      message: `Es ${leer === 1 ? "ist noch 1 Rundenfeld" : `sind noch ${leer} Rundenfelder`} leer.`,
      buttons: [
        { label: "Jetzt abrechnen", onClick: starten },
        { label: "Weiter spielen", role: "cancel" },
      ],
    };
    alertHostRender(vm.alert);
  },
  confirmAbbrechen() {
    vm.alert = {
      title: "Spiel wirklich abbrechen?",
      message: "Alle Punkte und Startgebühren dieses Spiels werden zurückgesetzt. Diese Aktion kann nicht rückgängig gemacht werden.",
      buttons: [
        { label: "Abbrechen", role: "cancel" },
        {
          label: "Ja, abbrechen",
          role: "destructive",
          onClick: () => {
            vm.spielAbbrechen();
            fullRender();
          },
        },
      ],
    };
    alertHostRender(vm.alert);
  },
};

// ---------------------------------------------------------------- Theme

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
}

// ---------------------------------------------------------------- Mobile sidebar drawer

const sidebarBackdrop = document.getElementById("sidebar-backdrop");
function setMobileSidebar(open) {
  sidebarEl.classList.toggle("open", open);
  sidebarBackdrop.classList.toggle("open", open);
}
function closeMobileSidebar() {
  setMobileSidebar(false);
}
sidebarToggle.addEventListener("click", () => setMobileSidebar(!sidebarEl.classList.contains("open")));
sidebarBackdrop.addEventListener("click", closeMobileSidebar);

// ---------------------------------------------------------------- Full render cycle

function fullRender() {
  renderSidebarOnly();
  mountDetail();
}

// ---------------------------------------------------------------- Boot

async function boot() {
  try {
    await DB.init(); // loads sql.js (WASM) + restores the SQLite blob from IndexedDB
    vm = createVm();
    vm.subscribe(fullRender);
    applyTheme(DB.getSettings().theme || "system");
    fullRender();
  } catch (e) {
    console.error("Start fehlgeschlagen:", e);
    renderStartFehler(e);
  }
}

function renderStartFehler(e) {
  const defekt = e?.code === "DB_DEFEKT";
  detailEl.innerHTML = `
    <div class="u-empty" style="height:100%">
      <div class="ico">⚠️</div>
      <div style="font-size:18px;font-weight:600">App konnte nicht gestartet werden</div>
      <div style="max-width:360px">${escapeHtml(e?.message || String(e))}</div>
      ${
        defekt
          ? `<div style="max-width:360px;font-size:13px">
               Sichere zuerst die beschädigte Datei. Danach kannst du die lokalen Daten verwerfen
               und einen Stand per Import oder „Remote laden“ wiederherstellen.
             </div>
             <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center">
               <button class="kb-btn" data-start-act="sichern">⬇ Beschädigte Datei sichern</button>
               <button class="kb-btn tint-danger" data-start-act="verwerfen">Lokale Daten verwerfen</button>
             </div>`
          : ""
      }
    </div>
  `;
  if (!defekt) return;

  detailEl.querySelector("[data-start-act='sichern']").addEventListener("click", async () => {
    const bytes = await DB.ladeRohdaten();
    if (!bytes) return;
    const blob = new Blob([bytes], { type: "application/x-sqlite3" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kegelbruder-beschaedigt-${new Date().toISOString().slice(0, 10)}.db`;
    a.click();
    URL.revokeObjectURL(url);
  });

  detailEl.querySelector("[data-start-act='verwerfen']").addEventListener("click", () => {
    alertHostRender({
      title: "Lokale Daten verwerfen?",
      message:
        "Die beschädigte Datenbank auf diesem Gerät wird gelöscht und die App startet leer. " +
        "Danach kannst du eine Sicherung importieren oder den Stand vom Server laden.",
      confirmText: "LÖSCHEN",
      buttons: [
        { label: "Abbrechen", role: "cancel" },
        {
          label: "Verwerfen und neu starten",
          role: "destructive",
          onClick: async () => {
            await DB.verwerfeLokaleDaten();
            // Die leere DB stammt von keiner Server-Revision ab: der nächste Upload
            // muss mit 409 enden, statt den Server-Stand still zu ersetzen.
            SyncClient.forgetRevision();
            location.reload();
          },
        },
      ],
    });
  });
}
boot();

// ---------------------------------------------------------------- Service worker / auto-update

function showUpdateBanner(onConfirm) {
  if (document.getElementById("update-banner")) return; // already showing
  const bar = document.createElement("div");
  bar.id = "update-banner";
  bar.innerHTML = `
    <span>🔄 Neue Version verfügbar</span>
    <button class="kb-btn prominent" id="update-banner-btn">Jetzt aktualisieren</button>
  `;
  document.body.appendChild(bar);
  document.getElementById("update-banner-btn").addEventListener("click", () => {
    bar.querySelector("span").textContent = "Aktualisiere …";
    document.getElementById("update-banner-btn").remove();
    onConfirm();
  });
}

if ("serviceWorker" in navigator) {
  let refreshing = false;
  // Once the new worker takes over, every client reloads exactly once.
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });

  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("./sw.js");

      const promptIfWaiting = () => {
        if (registration.waiting) {
          showUpdateBanner(() => registration.waiting.postMessage("SKIP_WAITING"));
        }
      };
      promptIfWaiting(); // covers the case where an update was already waiting from a previous visit

      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          // "installed" + an existing controller means this is an update,
          // not the very first install — that one shouldn't show a banner.
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            promptIfWaiting();
          }
        });
      });

      // The browser only re-checks sw.js for changes on navigation, and at
      // most every 24h on its own — actively re-check whenever the app is
      // brought back to the foreground, plus a periodic fallback while it
      // stays open (e.g. left running on a club tablet for hours).
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
      setInterval(() => registration.update().catch(() => {}), 30 * 60 * 1000);
    } catch (e) {
      console.warn("SW-Registrierung fehlgeschlagen:", e);
    }
  });
}
