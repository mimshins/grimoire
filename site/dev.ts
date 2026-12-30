/**
 * `pnpm dev` — builds, serves `dist/`, and rebuilds on change with live reload.
 * A local preview only: no caching, no compression, not a production server.
 * It watches `content/` and `site/assets/`; restart it after editing `site/lib/`
 * (the engine is loaded once).
 */
import { watch } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import path from "node:path";

import { ASSETS_DIR, build, CONTENT_DIR, DIST_DIR } from "./lib/build.ts";

const PORT = Number(process.env.PORT ?? 4321);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
};

const clients = new Set<ServerResponse>();

async function rebuild() {
  try {
    const { pages, errors } = await build({ dev: true });
    for (const error of errors) console.error(`error  ${error}`);
    console.log(`built ${pages} page(s)${errors.length ? " with errors" : ""}`);
    for (const client of clients) client.write("data: reload\n\n");
  } catch (error) {
    console.error(error);
  }
}

let timer: NodeJS.Timeout;
for (const dir of [CONTENT_DIR, ASSETS_DIR]) {
  watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 120);
  });
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url!, "http://localhost");
  if (pathname === "/__reload") {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    clients.add(response);
    request.on("close", () => clients.delete(response));
    return;
  }
  let file = path.join(DIST_DIR, path.normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(DIST_DIR)) {
    response.writeHead(403).end();
    return;
  }
  try {
    if ((await stat(file)).isDirectory()) {
      if (!pathname.endsWith("/")) {
        response.writeHead(302, { location: `${pathname}/` }).end();
        return;
      }
      file = path.join(file, "index.html");
    }
    const body = await readFile(file);
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(body);
  } catch {
    const lost = await readFile(path.join(DIST_DIR, "404.html")).catch(
      () => "",
    );
    response.writeHead(404, { "content-type": TYPES[".html"] }).end(lost);
  }
}).listen(PORT, async () => {
  await rebuild();
  console.log(`Grimoire preview: http://localhost:${PORT}/`);
});
