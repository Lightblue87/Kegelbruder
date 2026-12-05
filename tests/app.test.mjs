// Browser-Regressionstests der PWA (Chromium über Playwright).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

let env;
before(async () => (env = await setup()));
after(async () => env?.close());

test("App startet ohne JavaScript-Fehler", async () => {
  const { page, errors, context } = await env.open();
  assert.ok(await page.locator("[data-route='settings']").count());
  assert.deepEqual(errors, []);
  await context.close();
});

test("Spielsitzung überlebt Reload: keine Doppelbelastung", async () => {
  const { page, errors, context } = await env.open();
  const r = await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const { DB } = await import("./js/db.js");
    const schulden = () => {
      const m = DB.ladeMitglieder();
      return { Anna: m.Anna.offene_zahlung, Bert: m.Bert.offene_zahlung, Carl: m.Carl.offene_zahlung };
    };
    const out = {};
    let vm = createVm();
    for (const n of ["Anna", "Bert", "Carl"]) vm.spielerHinzufügen(n, "Stamm", 0);
    const kasse0 = vm.kasse.Kassenstand;

    // A: Anwesenheit (Anna zahlt 5 bar) + Start → Reload → Spielausfall
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true, Bert: true, Carl: false }, { Anna: 5 });
    vm.spielStarten(["Anna", "Bert"], []);
    vm = createVm(); // Reload
    out.nachReload = { running: vm.gameRunning, runde: vm.runde, tx: vm.sessionTx.length };
    vm.spielausfallAbschließen("startgebuehrUndStrafe", false);
    out.spielausfall = { ...schulden(), kasseDiff: vm.kasse.Kassenstand - kasse0 };

    // B: Anwesenheit → Reload vor Spielstart → Neues Spiel nimmt Belastung zurück
    vm = createVm();
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true, Bert: true, Carl: true }, {});
    vm = createVm();
    vm.starteNeuesSpiel();
    out.abgebrocheneAnwesenheit = schulden();

    // C: Start, Punkte, Reload → Abbrechen setzt vollständig zurück
    vm.berechneStartgebuehren({ Anna: true, Bert: true, Carl: true }, {});
    vm.spielStarten(["Anna", "Bert", "Carl"], []);
    vm.updatePunkte("Anna", 0, 9);
    vm = createVm();
    vm.spielAbbrechen();
    out.abbruch = { ...schulden(), running: createVm().gameRunning };
    return out;
  });
  assert.deepEqual(r.nachReload, { running: true, runde: 1, tx: 1 });
  assert.deepEqual(r.spielausfall, { Anna: 5, Bert: 5, Carl: 7.5, kasseDiff: 0 });
  assert.deepEqual(r.abgebrocheneAnwesenheit, { Anna: 5, Bert: 5, Carl: 7.5 });
  assert.deepEqual(r.abbruch, { Anna: 5, Bert: 5, Carl: 7.5, running: false });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Zurücknehmen erhält spätere Zahlungen aus der Kasse", async () => {
  const { page, errors, context } = await env.open();
  const r = await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const { DB } = await import("./js/db.js");
    const out = {};
    let vm = createVm();
    vm.spielerHinzufügen("Anna", "Stamm", 20);
    vm.spielerHinzufügen("Bert", "Stamm", 0);
    const kasse0 = vm.kasse.Kassenstand;

    // Anwesenheit (20 → 25), Reload, Zahlung 10 € in der Kasse (25 → 15), neues Spiel
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true, Bert: true }, {});
    vm = createVm();
    vm.einzahlen(10, "Zahlung von Anna", "Anna");
    vm = createVm();
    vm.starteNeuesSpiel();
    out.nachRuecknahme = DB.ladeMitglieder().Anna.offene_zahlung;
    out.kasseDiff = vm.kasse.Kassenstand - kasse0;

    // Dasselbe mitten im Spiel: Abbrechen erhält die Kassenzahlung ebenfalls
    vm.berechneStartgebuehren({ Anna: true, Bert: true }, {});
    vm.spielStarten(["Anna", "Bert"], []);
    vm = createVm();
    vm.einzahlen(3, "Zahlung von Anna", "Anna");
    vm = createVm();
    vm.spielAbbrechen();
    out.nachAbbruch = DB.ladeMitglieder().Anna.offene_zahlung;
    return out;
  });
  assert.deepEqual(r, { nachRuecknahme: 10, kasseDiff: 10, nachAbbruch: 7 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Sync: Revision erst nach erfolgreichem Import, Reset vergisst sie", async () => {
  const { page, errors, context } = await env.open();
  const r = await page.evaluate(async () => {
    const { SyncClient } = await import("./js/sync.js");
    const { DB } = await import("./js/db.js");
    SyncClient.saveSettings({ endpoint: "https://sync.test", syncKey: "x", lastRevision: "rev-alt" });
    window.fetch = async () =>
      new Response(JSON.stringify({ revision: "rev-neu", dbBase64: btoa("keine sqlite-datei") }), { status: 200 });
    const out = {};
    const { bytes, remote } = await SyncClient.download();
    try {
      await DB.importDb(bytes);
      SyncClient.markDownloaded(remote.revision);
    } catch {
      out.importFehlgeschlagen = true;
    }
    out.nachFehlschlag = SyncClient.getSettings().lastRevision;
    SyncClient.forgetRevision();
    out.nachReset = SyncClient.getSettings().lastRevision;
    return out;
  });
  assert.deepEqual(r, { importFehlgeschlagen: true, nachFehlschlag: "rev-alt", nachReset: null });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Datei-Import vergisst die Sync-Revision", async () => {
  const { page, errors, context } = await env.open(() => {
    localStorage.setItem("kegelbruder_pwa_sync_settings", JSON.stringify({ lastRevision: "rev-alt" }));
  });
  const bytes = await page.evaluate(async () => Array.from((await import("./js/db.js")).DB.exportDb()));
  await page.evaluate(() => document.querySelector("[data-route='settings']").click());
  await page.setInputFiles("#import-file", { name: "k.db", mimeType: "application/x-sqlite3", buffer: Buffer.from(bytes) });
  await page.getByText("Import erfolgreich").waitFor();
  const rev = await page.evaluate(() => JSON.parse(localStorage.getItem("kegelbruder_pwa_sync_settings")).lastRevision);
  assert.equal(rev, null);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Server überschreiben nur nach Eintippen von ÜBERSCHREIBEN", async () => {
  const { page, errors, context } = await env.open(() => {
    localStorage.setItem(
      "kegelbruder_pwa_sync_settings",
      JSON.stringify({ endpoint: "https://sync.test", syncKey: "k", clubId: "kegelbrueder", lastRevision: null })
    );
    const remote = { revision: "rev-A", deviceName: "iPad", updatedAt: "2026-12-01T19:30:00Z" };
    window.__puts = [];
    const realFetch = window.fetch;
    window.fetch = async (url, opt = {}) => {
      if (!String(url).startsWith("https://sync.test")) return realFetch(url, opt);
      if ((opt.method || "GET") === "PUT") {
        const body = JSON.parse(opt.body);
        window.__puts.push(body.baseRevision);
        if (body.baseRevision !== remote.revision)
          return new Response(JSON.stringify({ message: "Remote-Stand ist neuer.", ...remote }), { status: 409 });
        remote.revision = "rev-B";
        return new Response(JSON.stringify({ revision: "rev-B" }), { status: 200 });
      }
      return new Response(JSON.stringify(remote), { status: 200 });
    };
  });
  await page.evaluate(() => document.querySelector("[data-route='settings']").click());
  await page.click("[data-sync-act='upload']");
  await page.locator("[data-sync-act='force-upload']").waitFor();

  await page.click("[data-sync-act='force-upload']");
  const confirm = page.locator("#alert-host button.destructive");
  assert.equal(await confirm.isDisabled(), true, "leer");
  await page.fill(".alert-confirm-input", "überschreiben");
  assert.equal(await confirm.isDisabled(), true, "kleingeschrieben");
  await page.fill(".alert-confirm-input", "ÜBERSCHREIBEN");
  assert.equal(await confirm.isDisabled(), false, "richtig");

  await page.click("#alert-host button.cancel");
  assert.equal(await page.isVisible("[data-sync-act='force-upload']"), true, "Meldung bleibt nach Abbrechen");
  assert.deepEqual(await page.evaluate(() => window.__puts), [null], "Abbrechen lädt nichts hoch");

  await page.click("[data-sync-act='force-upload']");
  await page.fill(".alert-confirm-input", "ÜBERSCHREIBEN");
  await confirm.click();
  await page.getByText("Server überschrieben").waitFor();
  assert.deepEqual(await page.evaluate(() => window.__puts), [null, "rev-A"]);
  const rev = await page.evaluate(() => JSON.parse(localStorage.getItem("kegelbruder_pwa_sync_settings")).lastRevision);
  assert.equal(rev, "rev-B");
  assert.deepEqual(errors, []);
  await context.close();
});
