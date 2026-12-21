import fs from "node:fs";
import path from "node:path";

const TYPES = new Set([".html", ".css", ".js", ".json", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".txt"]);
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
};

export function previewStaticFile(root: string, pathname: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (/[\\\0:]/.test(decoded) || decoded.split("/").some(part => part.startsWith("."))) return null;
  const requested = path.resolve(root, `.${decoded}`);
  if (!inside(root, requested)) return null;
  try {
    const candidate = fs.statSync(requested).isDirectory() ? path.join(requested, "index.html") : requested;
    if (!TYPES.has(path.extname(candidate).toLowerCase()) || !fs.statSync(candidate).isFile()) return null;
    return inside(root, fs.realpathSync(candidate)) ? candidate : null;
  } catch { return null; }
}

export function startMetricsStaticPreview(directory: string, variant: "candidate" | "baseline", comparisonLabel?: string) {
  const root = fs.realpathSync(directory);
  if (!previewStaticFile(root, "/")) throw new Error("Compiled website index.html is missing");
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    if (url.hostname !== "127.0.0.1" || request.headers.get("host") !== url.host) return new Response("Loopback host required", { status: 403 });
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Read-only comparison", { status: 405 });
    const file = previewStaticFile(root, url.pathname);
    if (!file) return new Response("Not found", { status: 404 });
    const headers = { "Cache-Control": "no-store", "X-TokenAtlas-Preview": variant,
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'" };
    if (file.endsWith(".html")) {
      const label = (comparisonLabel ?? (variant === "candidate" ? "STATYSTYKI · podgląd · nowe raporty: dane testowe" : "MASTER 4609695 · dotychczasowa strona"))
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const banner = `<aside aria-label="Website comparison" style="position:fixed;bottom:0;left:50%;transform:translateX(-50%);z-index:2147483647;background:#332c20;color:#fff6df;padding:3px 10px;font:11px sans-serif;border-radius:4px 4px 0 0">${label}</aside>`;
      const html = fs.readFileSync(file, "utf8").replace("</body>", `${banner}</body>`);
      return new Response(request.method === "HEAD" ? null : html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
    }
    return new Response(request.method === "HEAD" ? null : Bun.file(file), { headers });
  };
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  return { url: `http://127.0.0.1:${server.port}`, root, fetch, close: () => server.stop(true) };
}
