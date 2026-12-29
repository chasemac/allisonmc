// Cloudflare Worker entry for allisonmc.com.
//
// It reproduces the Vercel routing in vercel.json: the same redirects, rewrites,
// 404 page, and response headers. /api/* runs the same server code as the Vercel
// function (lib/router.js), so the shared-code check for private client projects
// stays on the server and fails closed the same way.
import { handle } from "../lib/router.js";
import { publicRelativePath } from "../lib/static-public.js";

const PAGE_CSP =
  "default-src 'self'; img-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; manifest-src 'none'; media-src 'none'; upgrade-insecure-requests";

const PAGE_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "strict-transport-security": "max-age=15552000",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "content-security-policy": PAGE_CSP,
};

const REVALIDATE = "public, max-age=0, must-revalidate";
const REDIRECTS = new Set(["/stories", "/stories/", "/stories.html"]);
const REWRITES = new Map([
  ["/musings", "/musings.html"],
  ["/view", "/view.html"],
]);
const NOINDEX_PAGES = new Set(["/view", "/view.html"]);

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/vnd.microsoft.icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

function extension(pathname) {
  const dot = pathname.lastIndexOf(".");
  return dot === -1 ? "" : pathname.slice(dot).toLowerCase();
}

function cacheControl(pathname) {
  return pathname.startsWith("/assets/") ? "public, max-age=2592000" : REVALIDATE;
}

function pageHeaders(pathname, contentType) {
  const headers = new Headers(PAGE_SECURITY_HEADERS);
  headers.set("content-type", contentType);
  headers.set("cache-control", cacheControl(pathname));
  if (NOINDEX_PAGES.has(pathname)) headers.set("x-robots-tag", "noindex");
  return headers;
}

function redirect(location) {
  return new Response("Redirecting...\n", {
    status: 308,
    headers: {
      location,
      refresh: "0;url=" + location,
      "content-type": "text/plain",
      "cache-control": REVALIDATE,
      "strict-transport-security": "max-age=63072000",
    },
  });
}

function plainNotFound() {
  return new Response("The page could not be found\n\nNOT_FOUND\n", {
    status: 404,
    headers: { ...PAGE_SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8", "cache-control": REVALIDATE },
  });
}

async function asset(env, request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
}

async function notFoundPage(env, request, pathname) {
  const file = await asset(env, request, "/404.html");
  const headers = pageHeaders(pathname, "text/html; charset=utf-8");
  return new Response(request.method === "HEAD" ? null : file.body, { status: 404, headers });
}

// Cloudflare sets cf-connecting-ip and a visitor cannot choose it. Hand it to the
// router as the platform address so the per-address code limit counts real clients.
async function apiRequest(request) {
  const headers = new Headers(request.headers);
  headers.delete("x-vercel-forwarded-for");
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("x-vercel-forwarded-for", ip);
  const init = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    // Pass the stream through so the router keeps its own size limit and stops early.
    init.body = request.body;
    init.duplex = "half";
  }
  return new Request(request.url, init);
}

async function serveStatic(env, request, url) {
  const pathname = url.pathname;

  if (pathname.includes("//")) {
    return redirect(pathname.replace(/\/{2,}/g, "/") + url.search);
  }
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return redirect(pathname.replace(/\/+$/, "") + url.search);
  }
  if (REDIRECTS.has(pathname)) return redirect("/" + url.search);

  if (pathname === "/api") return plainNotFound();

  const target = REWRITES.get(pathname) || pathname;
  const relative = publicRelativePath(target);
  if (!relative) return notFoundPage(env, request, pathname);

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: pageHeaders(pathname, "text/html; charset=utf-8") });
  }

  const file = await asset(env, request, "/" + relative);
  if (file.status !== 200) return notFoundPage(env, request, pathname);
  const type = CONTENT_TYPES[extension(relative)] || "application/octet-stream";
  const headers = pageHeaders(pathname, type);
  const etag = file.headers.get("etag");
  if (etag) headers.set("etag", etag);
  return new Response(request.method === "HEAD" ? null : file.body, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === "www.allisonmc.com") {
      return redirect("https://allisonmc.com" + url.pathname + url.search);
    }

    let response;
    if (url.pathname === "/api/") {
      response = redirect("/api" + url.search);
    } else if (url.pathname.startsWith("/api/")) {
      response = await handle(await apiRequest(request), { env });
      response = new Response(response.body, response);
      // vercel.json adds HSTS to every /api/* response.
      if (!response.headers.has("strict-transport-security")) {
        response.headers.set("strict-transport-security", "max-age=15552000");
      }
    } else {
      response = await serveStatic(env, request, url);
    }

    // The workers.dev test address must never be indexed.
    if (url.hostname.endsWith(".workers.dev")) {
      response = new Response(response.body, response);
      response.headers.set("x-robots-tag", "noindex");
    }
    return response;
  },
};
