# Cloudflare hosting

`worker/index.js` serves this site on a Cloudflare Worker named `allisonmc`.
It keeps the routing, redirects, and headers from `vercel.json`, and sends
`/api/*` to the same server code as the Vercel function (`lib/router.js`).
The shared-code check for private client projects stays on the server.

## Build and deploy

```bash
npm ci
npm run build
npx wrangler deploy
```

The build writes `dist/`, which the Worker serves as static assets. Only files
that `lib/static-public.js` lists are served; source, config, and docs are not.

## Settings the Worker needs for private projects

Names only. Values are set as Worker secrets or plain vars in Cloudflare, never
in git.

| Name | Kind | Purpose |
| --- | --- | --- |
| `DATA_STORE` | plain | `postgres` |
| `MEDIA_STORE` | plain | `blob` |
| `DATABASE_URL` | secret | Neon Postgres connection |
| `CODE_PEPPER` | secret | HMAC pepper for share codes |
| `BLOB_READ_WRITE_TOKEN` | secret | Reads the private Vercel Blob store |
| `BLOB_STORE_ID` | plain | Private Blob store id |
| `BLOB_PRIVATE_CANARY_SHA256` | plain | Digest checked before a session is issued |

If any of these is missing, `/api/*` returns 503 and grants no session.

The `workers.dev` address always sends `X-Robots-Tag: noindex`.
