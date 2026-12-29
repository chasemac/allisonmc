import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import { clearServiceCache } from "../lib/runtime.js";
import { publicRelativePath } from "../lib/static-public.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Serves the repository files the same way the asset binding serves dist/.
const ASSETS = {
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    const relative = publicRelativePath(pathname);
    if (!relative) return new Response("missing", { status: 404 });
    try {
      return new Response(await readFile(path.join(root, relative)), { status: 200 });
    } catch {
      return new Response("missing", { status: 404 });
    }
  },
};

const unconfigured = { ASSETS };
const memory = {
  ASSETS,
  DATA_STORE: "memory",
  MEDIA_STORE: "memory",
  CODE_PEPPER: "worker-test-pepper-not-for-production-000",
};

function get(pathname, init = {}) {
  return new Request("https://allisonmc.com" + pathname, init);
}

test("public pages, rewrites, and the 404 page keep their status and cache headers", async () => {
  for (const p of ["/", "/work.html", "/about.html", "/inquire.html", "/musings", "/musings.html"]) {
    const res = await worker.fetch(get(p), unconfigured);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get("cache-control"), "public, max-age=0, must-revalidate", p);
    assert.equal(res.headers.get("x-frame-options"), "DENY", p);
  }
  const view = await worker.fetch(get("/view"), unconfigured);
  assert.equal(view.status, 200);
  assert.equal(view.headers.get("x-robots-tag"), "noindex");
  const missing = await worker.fetch(get("/does-not-exist"), unconfigured);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Not found/);
  const image = await worker.fetch(get("/assets/img/kitchen-k01-1024.jpg"), unconfigured);
  assert.equal(image.headers.get("cache-control"), "public, max-age=2592000");
});

test("redirects match the Vercel rules and www goes to the root host", async () => {
  for (const [p, to] of [["/stories", "/"], ["/view/", "/view"], ["/about.html/", "/about.html"], ["//about.html", "/about.html"], ["/api/", "/api"]]) {
    const res = await worker.fetch(get(p), unconfigured);
    assert.equal(res.status, 308, p);
    assert.equal(res.headers.get("location"), to, p);
  }
  const www = await worker.fetch(new Request("https://www.allisonmc.com/about.html?a=1"), unconfigured);
  assert.equal(www.status, 308);
  assert.equal(www.headers.get("location"), "https://allisonmc.com/about.html?a=1");
});

test("server files and private storage paths are not served as static files", async () => {
  for (const p of ["/lib/router.js", "/worker/index.js", "/wrangler.jsonc", "/package.json", "/.env", "/db/schema.sql", "/projects/_access/private-canary", "/fixtures/demo/project.json"]) {
    const res = await worker.fetch(get(p), unconfigured);
    assert.equal(res.status, 404, p);
  }
});

test("without stores the private API fails closed and is never cached publicly", async () => {
  clearServiceCache();
  for (const p of ["/api/session", "/api/projects/abc/presentation", "/api/projects/abc/media/xyz", "/api/projects/abc/attachments/xyz"]) {
    const res = await worker.fetch(get(p), unconfigured);
    assert.equal(res.status, 503, p);
    assert.equal(res.headers.get("cache-control"), "private, no-store", p);
    assert.equal(res.headers.get("x-robots-tag"), "noindex", p);
  }
  const wrong = await worker.fetch(get("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "definitely-not-a-real-code" }) }), unconfigured);
  assert.equal(wrong.status, 503);
  assert.equal(wrong.headers.get("set-cookie"), null);
});

test("with stores a wrong code is refused, and private responses stay private and uncached", async () => {
  clearServiceCache();
  const wrong = await worker.fetch(get("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "definitely-not-a-real-code" }) }), memory);
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get("set-cookie"), null);
  assert.equal(wrong.headers.get("cache-control"), "private, no-store");
  const session = await worker.fetch(get("/api/session"), memory);
  assert.deepEqual(await session.json(), { authenticated: false });
  for (const p of ["/api/projects/abc/presentation", "/api/projects/abc/media/xyz", "/api/projects/abc/widgets/xyz/open"]) {
    const res = await worker.fetch(get(p), memory);
    assert.equal(res.status, 401, p);
    assert.equal(res.headers.get("cache-control"), "private, no-store", p);
  }
  const forged = await worker.fetch(get("/api/projects/abc/media/xyz", { headers: { cookie: "amc_session=" + "A".repeat(43) } }), memory);
  assert.equal(forged.status, 401);
  clearServiceCache();
});

test("a visitor cannot pick the rate-limit address with forwarding headers", async () => {
  clearServiceCache();
  const limited = { ...memory, RATE_LIMIT_MAX: "2" };
  const attempt = (headers) =>
    worker.fetch(get("/api/access", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ code: "definitely-not-a-real-code" }) }), limited);
  assert.equal((await attempt({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.1" })).status, 401);
  assert.equal((await attempt({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.2", "x-vercel-forwarded-for": "203.0.113.3" })).status, 401);
  assert.equal((await attempt({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.4", "x-vercel-forwarded-for": "203.0.113.5" })).status, 429);
  // A different real client still gets its own bucket.
  assert.equal((await attempt({ "cf-connecting-ip": "198.51.100.8" })).status, 401);
  clearServiceCache();
});

test("the workers.dev test address is noindex", async () => {
  const res = await worker.fetch(new Request("https://allisonmc.example.workers.dev/"), unconfigured);
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  const api = await worker.fetch(new Request("https://allisonmc.example.workers.dev/api/session"), unconfigured);
  assert.equal(api.headers.get("x-robots-tag"), "noindex");
});

test("an oversized code submission is refused with 413 and sets no cookie", async () => {
  clearServiceCache();
  const big = JSON.stringify({ code: "a".repeat(5000) });
  const res = await worker.fetch(get("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: big }), memory);
  assert.equal(res.status, 413);
  assert.equal(res.headers.get("set-cookie"), null);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  clearServiceCache();
});
