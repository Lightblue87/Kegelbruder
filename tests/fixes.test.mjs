// Regressionstests für die Fehlerbehebungen der zweiten Runde (Fehlerliste in CLAUDE.md §8).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

let env;
before(async () => (env = await setup()));
after(async () => env?.close());

/** Wartet, bis die entprellte Speicherung (80 ms) in IndexedDB sicher durch ist. */
const warteAufSpeichern = (page) => page.waitForTimeout(400);

test("Neue Gäste werden bei „Zurück“ und beim Abbruch wieder entfernt", async () => {
  const { page, errors, context } = await env.open();
  const r = await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const { DB } = await import("./js/db.js");
    let vm = createVm();
    vm.spielerHinzufügen("Anna", "Stamm", 0);
    const out = {};

    vm.starteNeuesSpiel();
    vm.gastFuerSessionAnlegen("Gustav");
    vm.berechneStartgebuehren({ Anna: true, Gustav: true }, { Gustav: 5 });
    vm.rollbackStartgebuehren(); // „Zurück“ in der Sortierung
    out.nachZurueck = Object.keys(DB.ladeMitglieder()).sort();

    vm.starteNeuesSpiel();
    vm.gastFuerSessionAnlegen("Gustav");
    vm.berechneStartgebuehren({ Anna: true, Gustav: true }, {});
    vm.spielStarten(["Anna", "Gustav"], []);
    vm = createVm(); // Reload mitten im Spiel
    vm.spielAbbrechen();
    out.nachAbbruch = Object.keys(DB.ladeMitglieder()).sort();

    // Nach einer echten Abrechnung bleibt der Gast erhalten
    vm.starteNeuesSpiel();
    vm.gastFuerSessionAnlegen("Gustav");
    vm.berechneStartgebuehren({ Anna: true, Gustav: true }, {});
    vm.spielStarten(["Anna", "Gustav"], []);
    vm.updatePunkte("Anna", 0, 9);
    vm.updatePunkte("Gustav", 0, 5);
    vm.abrechnungSpeichern(vm.berechneBillingRows());
    out.nachAbrechnung = Object.keys(DB.ladeMitglieder()).sort();
    return out;
  });
  assert.deepEqual(r, { nachZurueck: ["Anna"], nachAbbruch: ["Anna"], nachAbrechnung: ["Anna", "Gustav"] });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Abrechnung zeigt die Spende so an, wie sie gebucht wird", async () => {
  const { page, errors, context } = await env.open();
  const r = await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    vm.spielerHinzufügen("Anna", "Stamm", 10); // 10 € Altschulden
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true }, {}); // +5 Startgeld → 15 offen
    vm.spielStarten(["Anna"], []);
    vm.updatePunkte("Anna", 0, 9);
    vm.updatePumpen("Anna", 2); // 2 × 0,50 = 1 € Strafe
    const [row] = vm.berechneBillingRows();
    return { zuZahlen: row.zuZahlen, offeneSchuld: row.offeneSchuld };
  });
  assert.deepEqual(r, { zuZahlen: 1, offeneSchuld: 15 });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Vollnamen: Datenbank gewinnt, alter localStorage-Wert wird einmalig übernommen", async () => {
  const context = await env.newContext();
  let { page, errors } = await env.openIn(context);
  await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    vm.spielerHinzufügen("Anna", "Stamm", 0, "Anna Alt");
    vm.spielerHinzufügen("Bert", "Stamm", 0, "");
    const { DB } = await import("./js/db.js");
    // Synchronisierter Stand: Annas Vollname wurde woanders geändert
    const m = DB.ladeMitglieder();
    m.Anna.vollname = "Anna Neu";
    DB.speichereMitglieder(m);
    // Altlast aus früheren Versionen: veraltete Kopie in localStorage
    localStorage.setItem("kegelbruder_vollnamen", JSON.stringify({ Anna: "Anna Alt", Bert: "Bert Berger" }));
  });
  await warteAufSpeichern(page);
  await page.close();
  ({ page, errors } = await env.openIn(context));
  const r = await page.evaluate(async () => {
    const { DB } = await import("./js/db.js");
    const m = DB.ladeMitglieder();
    return { anna: m.Anna.vollname, bert: m.Bert.vollname, altKey: localStorage.getItem("kegelbruder_vollnamen") };
  });
  assert.deepEqual(r, { anna: "Anna Neu", bert: "Bert Berger", altKey: null });
  assert.deepEqual(errors, []);
  await context.close();
});

test("Zurücksetzen legt das Standard-Regelbuch wieder an", async () => {
  const { page, errors, context } = await env.open();
  const anzahl = await page.evaluate(async () => {
    const { DB } = await import("./js/db.js");
    DB.resetAll();
    return DB.ladeRegeln().length;
  });
  assert.ok(anzahl > 0, `Regeln nach Reset: ${anzahl}`);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Beschädigte Datenbank: Startbildschirm bietet Sichern und Verwerfen", async () => {
  const context = await env.newContext();
  let { page } = await env.openIn(context);
  await warteAufSpeichern(page);
  // Gerät war schon synchronisiert: Revision muss beim Verwerfen vergessen werden
  await page.evaluate(() =>
    localStorage.setItem("kegelbruder_pwa_sync_settings", JSON.stringify({ lastRevision: "rev-1" }))
  );
  // Gespeicherten Blob durch Müll ersetzen
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("kegelbrueder-sqlite");
        req.onsuccess = () => {
          const tx = req.result.transaction("files", "readwrite");
          tx.objectStore("files").put(new TextEncoder().encode("kaputt ".repeat(500)), "kegelbruder.db");
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
      })
  );
  await page.close();
  ({ page } = await env.openIn(context, null, "[data-start-act='verwerfen']"));
  assert.ok(await page.isVisible("[data-start-act='sichern']"));
  assert.match(await page.textContent("body"), /beschädigt/);

  await page.click("[data-start-act='verwerfen']");
  const confirm = page.locator("#alert-host button.destructive");
  assert.equal(await confirm.isDisabled(), true);
  await page.fill(".alert-confirm-input", "LÖSCHEN");
  await Promise.all([page.waitForEvent("load"), confirm.click()]);
  await page.waitForSelector("[data-route='settings']", { timeout: 15000 });
  const sync = await page.evaluate(() => JSON.parse(localStorage.getItem("kegelbruder_pwa_sync_settings") || "{}"));
  assert.equal(sync.lastRevision, null);
  await context.close();
});

test("Import, Zurücksetzen und Remote laden sind während eines Spiels gesperrt", async () => {
  const context = await env.newContext();
  let { page } = await env.openIn(context);
  await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    vm.spielerHinzufügen("Anna", "Stamm", 0);
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true }, {});
    vm.spielStarten(["Anna"], []);
  });
  await warteAufSpeichern(page);
  await page.close();
  let errors;
  ({ page, errors } = await env.openIn(context));
  await page.evaluate(() => document.querySelector("[data-route='settings']").click());
  assert.equal(await page.isDisabled("[data-act='import']"), true, "Import");
  assert.equal(await page.isDisabled("[data-act='reset']"), true, "Zurücksetzen");
  assert.equal(await page.isDisabled("[data-sync-act='download']"), true, "Remote laden");
  assert.equal(await page.isDisabled("[data-act='export']"), false, "Export bleibt möglich");
  assert.deepEqual(errors, []);
  await context.close();
});

test("Theme-Auswahl zeigt die gewählte Option als aktiv", async () => {
  const { page, errors, context } = await env.open();
  await page.evaluate(() => document.querySelector("[data-route='settings']").click());
  await page.click("[data-seg='theme'] button[data-val='dark']");
  assert.equal(await page.getAttribute("[data-seg='theme'] button[data-val='dark']", "class"), "active");
  assert.equal(await page.getAttribute("[data-seg='theme'] button[data-val='system']", "class"), "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("@Erwähnung im Archiv: Umlaute und Auswahl per Enter", async () => {
  const context = await env.newContext();
  let { page } = await env.openIn(context);
  await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    vm.spielerHinzufügen("Jürgen", "Stamm", 0);
    vm.spielerHinzufügen("Anna", "Stamm", 0);
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Jürgen: true, Anna: true }, {});
    vm.spielStarten(["Jürgen", "Anna"], []);
    vm.updatePunkte("Jürgen", 0, 9);
    vm.updatePunkte("Anna", 0, 5);
    vm.abrechnungSpeichern(vm.berechneBillingRows());
  });
  await warteAufSpeichern(page);
  await page.close();
  let errors;
  ({ page, errors } = await env.openIn(context));
  await page.evaluate(() => document.querySelector("[data-route='archive']").click());
  const entry = page.locator("[data-entry]").first();
  if (await entry.count()) await entry.click();
  const ta = page.locator("textarea[data-spielid]");
  await ta.click();
  await ta.pressSequentially("Super @Jü");
  await page.locator("#mention-dropdown .mention-item").first().waitFor();
  await ta.press("Enter");
  assert.equal(await ta.inputValue(), "Super @Jürgen ");
  assert.deepEqual(errors, []);
  await context.close();
});
