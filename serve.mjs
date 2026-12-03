import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { handle } from "./server/api.mjs";

const port = Number(process.argv[2] ?? 8790);
const host = "127.0.0.1";
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".csv": "text/csv" };
const appRoutes = /^\/($|zh(\/|$)|en(\/|$))/;

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${host}`);
    if (await handle(req, res, url)) return;
    let file = url.pathname === "/" ? "/index.html" : url.pathname;
    if (appRoutes.test(url.pathname)) file = "/index.html";
    if (file.includes("..")) { res.writeHead(400).end("bad path"); return; }
    const content = await readFile(new URL("./public" + file, import.meta.url));
    res.writeHead(200, { "Content-Type": (types[extname(file)] ?? "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store" });
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
});

server.listen(port, host, () => console.log(`Campaign Desk replica → http://${host}:${server.address().port}/zh/workbench`));