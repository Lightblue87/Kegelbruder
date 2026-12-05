// Gemeinsame Hilfen: statischer Server für docs/ und ein frischer Browser-Kontext
// (eigener localStorage/IndexedDB) pro Test.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "docs");
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
};

export function startServer() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split("?")[0]);
    if (p === "/") p = "/index.html";
    const file = path.join(DOCS, p);
    if (!file.startsWith(DOCS)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

export async function setup() {
  const server = await startServer();
  const browser = await chromium.launch();
  const url = `http://127.0.0.1:${server.address().port}/`;
  return {
    url,
    /** Opens the app in a fresh context; `init` runs before any page script. */
    async open(init, viewport = { width: 1200, height: 900 }) {
      const context = await browser.newContext({ viewport, serviceWorkers: "block" });
      return this.openIn(context, init);
    },
    /** Neuer, leerer Kontext (eigener Speicher) – für Tests mit mehreren Seitenaufrufen. */
    newContext(viewport = { width: 1200, height: 900 }) {
      return browser.newContext({ viewport, serviceWorkers: "block" });
    },
    async openIn(context, init, waitSelector = "[data-route='settings']") {
      // serviceWorkers: block → Tests sehen immer den aktuellen Code, nie einen Cache.
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      if (init) await page.addInitScript(init);
      await page.goto(url);
      await page.waitForSelector(waitSelector, { timeout: 15000 });
      return { page, errors, context };
    },
    async close() {
      await browser.close();
      await new Promise((r) => server.close(r));
    },
  };
}
