import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { versionReferences } from "../scripts/asset-version.mjs";

test("a nested 404 resolves its navigation, CSS and responsive images from the site root", () => {
  const source = readFileSync("404.html", "utf8");
  const assets = new Map([...source.matchAll(/assets\/[\w./-]+/g)].map(([name]) => [name, "aabbccdd00"]));
  const html = versionReferences(source, assets);
  assert.doesNotMatch(html, /<base\b/i);
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /href="#content"/);
  assert.match(html, /id="content"/);
  assert.match(html, /href="\/index\.html">Return home</);
  assert.match(html, /href="\/css\/site\.css"/);

  for (const missing of ["https://example.test/work/old", "https://example.test/work/old/"]) {
    for (const [, list] of html.matchAll(/\b(?:href|src|srcset|imagesrcset)="([^"]+)"/g)) {
      for (const candidate of list.split(",")) {
        const ref = candidate.trim().split(/\s+/)[0];
        if (ref.startsWith("https:") || ref === "#content") continue;
        const actual = new URL(ref, missing);
        assert.equal(actual.href, new URL(ref, "https://example.test/").href, ref);
        if (actual.pathname.startsWith("/assets/")) assert.equal(actual.search, "?v=aabbccdd00", ref);
      }
    }
  }
});
