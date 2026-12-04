// Local stand-in for Supabase's API gateway. PostgREST serves at the root,
// while supabase-js always calls `<url>/rest/v1/...`. This tiny proxy strips
// that prefix so local dev uses the exact supabase-js + PostgREST + RLS path
// as production. Not needed on Supabase, which already hosts the prefix.
//
//   postgrest (port 54321)  <-  this proxy (54322)  <-  Next.js server
//
// Run: node scripts/local-proxy.mjs

import http from "node:http";

const PORT = Number(process.env.PROXY_PORT ?? 54322);
const UPSTREAM_HOST = process.env.POSTGREST_HOST ?? "127.0.0.1";
const UPSTREAM_PORT = Number(process.env.POSTGREST_PORT ?? 54321);
const PREFIX = "/rest/v1";

const server = http.createServer((req, res) => {
  let path = req.url ?? "/";
  if (path === PREFIX) path = "/";
  else if (path.startsWith(`${PREFIX}/`) || path.startsWith(`${PREFIX}?`)) {
    path = path.slice(PREFIX.length) || "/";
  }

  const upstream = http.request(
    {
      host: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      method: req.method,
      path,
      headers: { ...req.headers, host: `${UPSTREAM_HOST}:${UPSTREAM_PORT}` },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );

  upstream.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json" });
    }
    res.end(JSON.stringify({ message: `upstream error: ${err.message}` }));
  });

  req.pipe(upstream);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(
    `local supabase REST proxy: http://127.0.0.1:${PORT}${PREFIX} -> http://${UPSTREAM_HOST}:${UPSTREAM_PORT}`,
  );
});
