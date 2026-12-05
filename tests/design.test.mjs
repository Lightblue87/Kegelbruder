// Design-Feinschliff: Seitenmenü-Hintergrund, Hover nur bei Maus, reduzierte Bewegung.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.mjs";

let env;
before(async () => (env = await setup()));
after(async () => env?.close());

test("Mobiles Seitenmenü: Hintergrund erscheint und schließt das Menü per Tipp", async () => {
  const { page, errors, context } = await env.open(null, { width: 390, height: 844 });
  const backdrop = page.locator("#sidebar-backdrop");
  assert.equal(await backdrop.evaluate((el) => getComputedStyle(el).pointerEvents), "none");

  await page.click("#sidebar-toggle");
  assert.ok(await page.locator("#sidebar.open").count());
  assert.ok(await page.locator("#sidebar-backdrop.open").count());

  // Tipp rechts neben das Menü (Menü ist 280px breit)
  await page.mouse.click(360, 600);
  assert.equal(await page.locator("#sidebar.open").count(), 0);
  assert.equal(await page.locator("#sidebar-backdrop.open").count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test("Auf dem Desktop ist der Seitenmenü-Hintergrund ausgeblendet", async () => {
  const { page, context } = await env.open();
  assert.equal(await page.locator("#sidebar-backdrop").evaluate((el) => getComputedStyle(el).display), "none");
  await context.close();
});

test("Dialog öffnet mit Übergang, Bewegung entfällt bei reduzierter Bewegung", async () => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const context = await env.newContext();
    const { page } = await env.openIn(context);
    await page.emulateMedia({ reducedMotion });
    await page.evaluate(async () => {
      const { alertHostRender } = await import("./js/components.js");
      alertHostRender({ title: "Test", buttons: [{ label: "OK", role: "cancel" }] });
    });
    const t = await page.locator(".alert-card").evaluate((el) => getComputedStyle(el).transitionProperty);
    if (reducedMotion === "reduce") assert.equal(t, "opacity");
    else assert.match(t, /transform/);
    await page.click(".alert-actions button");
    assert.equal(await page.locator(".alert-card").count(), 0);
    await context.close();
  }
});
