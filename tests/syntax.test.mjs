// Jede JS-Datei der PWA und des Sync-Workers muss syntaktisch gültig sein.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "vendor" ? [] : jsFiles(p);
    return e.name.endsWith(".js") ? [p] : [];
  });
}

const files = [...jsFiles(path.join(ROOT, "docs")), path.join(ROOT, "sync-worker", "worker.js")];

for (const file of files) {
  test(`Syntax: ${path.relative(ROOT, file)}`, () => {
    assert.doesNotThrow(() => execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }));
  });
}

test("Service Worker precacht nur existierende Dateien", () => {
  const sw = fs.readFileSync(path.join(ROOT, "docs", "sw.js"), "utf8");
  const list = sw.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(list, "PRECACHE_URLS nicht gefunden");
  const urls = [...list[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  for (const u of urls) {
    const rel = u === "./" ? "index.html" : u.replace(/^\.\//, "");
    assert.ok(fs.existsSync(path.join(ROOT, "docs", rel)), `fehlt: ${u}`);
  }
});
