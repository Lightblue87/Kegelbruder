// Spieltabelle: Hinweise unter den Namen, vorzeitiges Abrechnen, iPhone-Ansicht.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

let env;
before(async () => (env = await setup()));
after(async () => env?.close());

const spieler = (name, punkte, pumpen = 0) => ({ name, typ: "Stamm", punkte, pumpen, neuner: 0, kranz: 0, offene_zahlung: 5 });

test("Hinweise: Führung, Abstand, Gleichstand und meiste Pumpen", async () => {
  const { page, context } = await env.open();
  const h = await page.evaluate(async (players) => {
    const { spielstandHinweise } = await import("./js/views/gameSession.js");
    return spielstandHinweise(players);
  }, [
    spieler("Anna", [7, 8, 6, 0], 2),
    spieler("Bernd", [9, 5, 7, 0]),
    spieler("Dieter", [8, 9, 9, 0], 1),
    spieler("Eva", [5, 7, 6, 0], 2),
  ]);
  assert.deepEqual(h.Dieter, { fuehrt: true, abstand: "+5 vorn", gleichstand: false, pumpen: "" });
  assert.deepEqual(h.Anna, { fuehrt: false, abstand: "−5 zur Spitze", gleichstand: true, pumpen: "gleich" });
  assert.equal(h.Bernd.gleichstand, true);
  assert.equal(h.Eva.pumpen, "gleich");
  assert.equal(h.Eva.gleichstand, false);

  const top = await page.evaluate(async (players) => {
    const { spielstandHinweise } = await import("./js/views/gameSession.js");
    return spielstandHinweise(players);
  }, [spieler("A", [9, 0, 0, 0], 1), spieler("B", [9, 0, 0, 0]), spieler("C", [0, 0, 0, 0])]);
  // Gleichstand an der Spitze: keine Krone, beide als Gleichstand markiert, A hat allein die meisten Pumpen
  assert.equal(top.A.fuehrt, false);
  assert.equal(top.A.gleichstand && top.B.gleichstand, true);
  assert.equal(top.A.pumpen, "meiste");
  assert.equal(top.C.abstand, "−9 zur Spitze");
  await context.close();
});

async function spielMitPunkten(page, voll) {
  await page.evaluate(async (voll) => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    for (const n of ["Anna", "Bernd"]) vm.spielerHinzufügen(n, "Stamm", 0);
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren({ Anna: true, Bernd: true }, {});
    vm.spielStarten(["Anna", "Bernd"], []);
    for (const n of ["Anna", "Bernd"]) for (let r = 0; r < (voll ? 4 : 2); r++) vm.updatePunkte(n, r, 5 + r);
  }, voll);
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector("[data-route='settings']");
  await page.evaluate(() => document.querySelector("[data-route='game']")?.click());
  await page.waitForSelector("#detail [data-act='abrechnung']");
}

test("Abrechnung: vor Spielende zurückhaltend mit Rückfrage, danach hervorgehoben", async () => {
  let { page, context } = await env.open();
  await spielMitPunkten(page, false);
  const btn = page.locator("#detail [data-act='abrechnung']");
  assert.equal(await btn.evaluate((b) => b.classList.contains("prominent")), false);
  assert.equal(await page.locator(".game-row .u-danger").count(), 0, "keine offene Schuld im Spiel");
  await btn.click();
  assert.match(await page.textContent("#alert-host"), /4 Rundenfelder/);
  await page.click("#alert-host button.cancel");
  assert.equal(await page.locator("#sheet-host.open").count(), 0);
  await btn.click();
  await page.click("#alert-host button:not(.cancel)");
  await page.waitForSelector("#sheet-host.open");
  await context.close();

  ({ page, context } = await env.open());
  await spielMitPunkten(page, true);
  assert.equal(await page.locator("#detail [data-act='abrechnung']").evaluate((b) => b.classList.contains("prominent")), true);
  await page.click("#detail [data-act='abrechnung']");
  await page.waitForSelector("#sheet-host.open");
  assert.equal(await page.locator("#alert-host.open").count(), 0);
  await context.close();
});

test("iPhone: Namen bleiben beim seitlichen Scrollen stehen, rechter Rand zeigt weitere Spalten", async () => {
  const { page, context } = await env.open(null, { width: 390, height: 844 });
  await spielMitPunkten(page, false);
  const vorher = await page.evaluate(() => ({
    seite: document.querySelector("#detail").scrollWidth <= document.querySelector("#detail").clientWidth,
    hinweis: document.querySelector(".game-table-wrap").classList.contains("more-right"),
    name: document.querySelector(".game-row:not(.header) .col-name").getBoundingClientRect().left,
  }));
  assert.equal(vorher.seite, true, "die Seite selbst scrollt nicht seitlich");
  assert.equal(vorher.hinweis, true);
  await page.evaluate(() => {
    const s = document.querySelector(".game-table-scroll");
    s.scrollLeft = s.scrollWidth;
    s.dispatchEvent(new Event("scroll"));
  });
  const nachher = await page.evaluate(() => ({
    hinweis: document.querySelector(".game-table-wrap").classList.contains("more-right"),
    name: document.querySelector(".game-row:not(.header) .col-name").getBoundingClientRect().left,
  }));
  assert.equal(nachher.hinweis, false);
  assert.equal(Math.round(nachher.name), Math.round(vorher.name));

  // Eine Eingabe zeichnet die Tabelle neu: die seitliche Position muss bleiben
  const pos = await page.evaluate(() => document.querySelector(".game-table-scroll").scrollLeft);
  assert.ok(pos > 0);
  await page.evaluate(() => document.querySelector("[data-counter='Anna'][data-field='kranz'][data-delta='1']").click());
  const danach = await page.evaluate(() => ({
    pos: document.querySelector(".game-table-scroll").scrollLeft,
    hinweis: document.querySelector(".game-table-wrap").classList.contains("more-right"),
  }));
  assert.equal(danach.pos, pos);
  assert.equal(danach.hinweis, false);
  await context.close();
});

test("iPhone: Kopfzeile bleibt bei langer Spielerliste sichtbar", async () => {
  const { page, context } = await env.open(null, { width: 390, height: 700 });
  await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    const names = Array.from({ length: 14 }, (_, i) => `Spieler${i + 1}`);
    for (const n of names) vm.spielerHinzufügen(n, "Stamm", 0);
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren(Object.fromEntries(names.map((n) => [n, true])), {});
    vm.spielStarten(names, []);
  });
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector("[data-route='settings']");
  await page.evaluate(() => document.querySelector("[data-route='game']")?.click());
  await page.waitForSelector(".game-table-scroll");
  const r = await page.evaluate(() => {
    const s = document.querySelector(".game-table-scroll");
    const kopf = () => document.querySelector(".game-row.header").getBoundingClientRect().top;
    const vorher = kopf();
    s.scrollTop = 300;
    return { scrollt: s.scrollTop > 0, vorher, nachher: kopf(), sichtbarUnten: s.getBoundingClientRect().bottom <= innerHeight };
  });
  assert.equal(r.scrollt, true, "die Tabelle scrollt selbst vertikal");
  assert.equal(Math.round(r.nachher), Math.round(r.vorher), "Kopfzeile bleibt stehen");
  assert.equal(r.sichtbarUnten, true);

  // Eingabe weiter unten: senkrechte Position bleibt erhalten
  const top = await page.evaluate(() => document.querySelector(".game-table-scroll").scrollTop);
  await page.evaluate(() => document.querySelector("[data-counter='Spieler12'][data-field='neuner'][data-delta='1']").click());
  assert.equal(await page.evaluate(() => document.querySelector(".game-table-scroll").scrollTop), top);
  await context.close();
});

test("Gleichstände als Markierung am Wert, Hinweise per Schalter ein- und ausblendbar", async () => {
  const context = await env.newContext();
  const { page } = await env.openIn(context);
  await page.evaluate(async () => {
    const { createVm } = await import("./js/state.js");
    const vm = createVm();
    const names = ["Anna", "Bernd", "Carla"];
    for (const n of names) vm.spielerHinzufügen(n, "Stamm", 0);
    vm.starteNeuesSpiel();
    vm.berechneStartgebuehren(Object.fromEntries(names.map((n) => [n, true])), {});
    vm.spielStarten(names, []);
    vm.updatePunkte("Anna", 0, 7);
    vm.updatePunkte("Bernd", 0, 7);
    vm.updatePunkte("Carla", 0, 5);
    vm.updatePumpen("Anna", 1);
    vm.updatePumpen("Bernd", 1);
  });
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector("[data-route='settings']");
  await page.evaluate(() => document.querySelector("[data-route='game']")?.click());
  await page.waitForSelector(".game-table");

  const zaehle = () =>
    page.evaluate(() => ({
      tie: document.querySelectorAll(".game-row .sum-val.tie").length,
      pumpe: document.querySelectorAll(".game-row .val.pumpe-gleich").length,
      abstand: document.querySelectorAll(".game-row .pabstand").length,
      legende: document.querySelectorAll(".game-legende").length,
      textPills: [...document.querySelectorAll(".game-row .kb-pill")].map((e) => e.textContent),
    }));
  let z = await zaehle();
  assert.deepEqual(z, { tie: 2, pumpe: 2, abstand: 1, legende: 1, textPills: [] });

  await page.click("[data-act='hinweise']");
  z = await zaehle();
  assert.deepEqual(z, { tie: 0, pumpe: 0, abstand: 0, legende: 0, textPills: [] });
  assert.equal(await page.getAttribute("[data-act='hinweise']", "aria-checked"), "false");

  // Einstellung überlebt einen Neustart
  await page.reload();
  await page.waitForSelector("[data-route='settings']");
  await page.evaluate(() => document.querySelector("[data-route='game']")?.click());
  await page.waitForSelector(".game-table");
  assert.equal((await zaehle()).tie, 0);
  await page.click("[data-act='hinweise']");
  assert.equal((await zaehle()).tie, 2);
  await context.close();
});
