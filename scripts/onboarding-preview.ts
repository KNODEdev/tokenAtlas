import fs from "node:fs";
import path from "node:path";
import { createOnboardingPreviewFixture } from "./lib/onboarding-preview-fixture";

const repo = path.resolve(import.meta.dir, "..");
export const COMPARISON_ROOT = path.join(repo, "TMP", "onboarding-comparison");
const jsonError = (status: number, error: string) => Response.json({ error, synthetic: true }, { status });
const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
};

/** The allowlist excludes GET endpoints that browse paths, launch sign-in or resolve arbitrary repositories. */
const READS = new Set([
  "/api/setup", "/api/sync", "/api/bootstrap", "/api/revisions", "/api/accounts", "/api/roster", "/api/health",
  "/api/summary", "/api/breakdown", "/api/compare", "/api/cache", "/api/gauge", "/api/leverage", "/api/windows",
  "/api/usage-series", "/api/global-usage", "/api/window-projects", "/api/project-cost", "/api/cycle-breakdown",
  "/api/subscription-accounting", "/api/codex-accounting", "/api/subscription-rate", "/api/project-plan",
  "/api/projects", "/api/projects/rows", "/api/projects/unassigned", "/api/activity", "/api/events",
  "/api/planhealth", "/api/plans", "/api/plans-catalog", "/api/plan-capacity", "/api/rate-cards", "/api/cycles",
  "/api/claude-limit", "/api/claude-limit-card", "/api/claude-account-splits", "/api/grok-anchor",
  "/api/account-history", "/api/era-timelines", "/api/account-periods", "/api/account-state", "/api/probe-notices",
  "/api/history-coverage", "/api/app-activity", "/api/credit-notices", "/api/missing-rates", "/api/model-speed",
  "/api/model-cache-history", "/api/codex-timeline-markers", "/api/subscription-timeline-markers",
  "/api/cycle-breakdowns", "/api/billing-cycles", "/api/plan-price-coverage", "/api/capacity-cycles",
  "/api/codex-capacity", "/api/codex-capacity-range", "/api/model-capacity", "/api/model-usage-share",
  "/api/manual-capacity", "/api/window-end-overrides", "/api/codex-pricing", "/api/codex-ledger-settings",
  "/api/source-health", "/api/conversation-course", "/api/analysis/rebuild", "/api/setup/cloud-sessions",
  "/api/metric-report", "/api/metric-reports", "/api/allowance-summary",
]);
const ONBOARDING = new Set(["/api/onboarding", "/api/onboarding/preferences", "/api/onboarding/background"]);
const STATIC_TYPES = new Set([".html", ".js", ".css", ".woff2", ".woff", ".ttf", ".svg", ".png", ".ico", ".webp", ".jpg"]);
const SHARED_FONTS = ["fonts.css", "ibm-plex-sans-latin.woff2", "ibm-plex-sans-latin-ext.woff2", "ibm-plex-mono-latin.woff2"] as const;
const FONT_PREFIX = "/__preview/fonts/";

export function safeStaticFile(root: string, pathname: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (/[\\\0:]/.test(decoded) || decoded.split("/").some(part => part === "." || part === ".." || part.startsWith("."))) return null;
  const file = path.resolve(root, `.${decoded === "/" ? "/index.html" : decoded}`);
  if (!inside(root, file) || !STATIC_TYPES.has(path.extname(file).toLowerCase())) return null;
  try { return fs.statSync(file).isFile() && inside(root, fs.realpathSync(file)) ? file : null; } catch { return null; }
}

function staticRoot(input: string): string {
  const root = fs.realpathSync(path.resolve(input));
  if (!safeStaticFile(root, "/index.html")) throw new Error(`Compiled index.html is missing: ${root}`);
  return root;
}

export async function startOnboardingComparison(options: { candidate: string; main: string; ready?: boolean; metrics?: boolean; mainLabel?: string }) {
  const candidate = staticRoot(options.candidate), main = staticRoot(options.main);
  const fontRoot = fs.realpathSync(path.join(repo, "src", "web", "fonts"));
  const sharedFonts = new Map(SHARED_FONTS.map(name => {
    const file = fs.realpathSync(path.join(fontRoot, name));
    if (!inside(fontRoot, file) || !fs.statSync(file).isFile()) throw new Error(`Invalid bundled comparison font: ${name}`);
    return [FONT_PREFIX + name, file];
  }));
  fs.mkdirSync(path.join(COMPARISON_ROOT, "runtime"), { recursive: true });
  const runtime = fs.mkdtempSync(path.join(COMPARISON_ROOT, "runtime", "session-"));
  let fixture: Awaited<ReturnType<typeof createOnboardingPreviewFixture>>;
  try { fixture = await createOnboardingPreviewFixture(runtime, { metrics: options.metrics }); }
  catch (error) { fs.rmSync(runtime, { recursive: true, force: true }); throw error; }
  const servers: ReturnType<typeof Bun.serve>[] = [];
  const manifestFile = path.join(runtime, "manifest.json");
  let closed = false;
  const requestHandler = (variant: "candidate" | "main", root: string) => async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    // Hostnames and origins are checked before serving any state, including preview controls.
    if (url.hostname !== "127.0.0.1" || req.headers.get("host") !== url.host) return jsonError(403, "Loopback host required");
    if (!["GET", "HEAD"].includes(req.method)) {
      if (req.headers.get("origin") !== url.origin || req.headers.get("content-type")?.split(";")[0] !== "application/json")
        return jsonError(403, "Same-origin JSON required");
    }
    if (url.pathname === "/__preview/info" && req.method === "GET") return Response.json({ variant, synthetic: true,
      fixtureTime: fixture.fixtureTime, counts: fixture.counts, backgroundWorkers: 0,
      sharedFonts: { stylesheet: FONT_PREFIX + "fonts.css", sameForBothSides: true, compiledAssetsUnchanged: true } });
    if (url.pathname === "/__preview/replay" && req.method === "POST" && variant === "candidate") {
      fixture.replay(); return Response.json({ ok: true, synthetic: true });
    }
    // StartupGate hands over only after the ordinary server returns this expected 404.
    if (url.pathname === "/api/startup" && req.method === "GET") return jsonError(404, "Preparation complete");
    if (url.pathname.startsWith("/api/")) {
      if (ONBOARDING.has(url.pathname)) {
        if (variant !== "candidate" || !["GET", "POST"].includes(req.method)) return jsonError(405, "Read-only baseline");
        return fixture.stateApi(req);
      }
      if (url.pathname === "/api/setup/confirm" && req.method === "POST" && variant === "candidate") return fixture.stateApi(req);
      if (url.pathname === "/api/setup" && req.method === "POST" && variant === "candidate") return fixture.confirmSetup(req);
      if (req.method !== "GET") return jsonError(405, "Only onboarding preferences, consent, pause and fixture confirmation may be changed");
      if (!READS.has(url.pathname) && !/^\/api\/subscriptions\/[a-z0-9_-]+\/current$/.test(url.pathname))
        return jsonError(403, "This operation is unavailable in the isolated comparison");
      if (url.pathname === "/api/setup") {
        if (url.searchParams.get("summary") === "1") return Response.json({ configured: true, locations_confirmed: true });
        return fixture.setup();
      }
      if (variant === "candidate" && fixture.onboarding().required) return jsonError(403, "Confirm access before viewing prepared test data");
      if (["/api/metric-report", "/api/metric-reports"].includes(url.pathname)) return fixture.stateApi(req);
      const response = await fixture.readApi(req);
      response.headers.set("X-TokenAtlas-Synthetic", "1");
      return response;
    }
    if (!["GET", "HEAD"].includes(req.method)) return jsonError(405, "Method not allowed");
    if (url.pathname.startsWith(FONT_PREFIX)) {
      const font = sharedFonts.get(url.pathname);
      if (!font) return jsonError(404, "Unknown bundled comparison font");
      return new Response(req.method === "HEAD" ? null : Bun.file(font), {
        headers: { "Cache-Control": "no-store", "X-TokenAtlas-Synthetic": "1" },
      });
    }
    const file = safeStaticFile(root, url.pathname);
    if (!file) return jsonError(404, "Asset not found");
    const headers = { "Cache-Control": "no-store", "X-TokenAtlas-Synthetic": "1",
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'" };
    if (file.endsWith(".html")) {
      const title = (variant === "main" ? options.mainLabel ?? "MAIN · dane testowe" : options.metrics ? "STATYSTYKI · dane testowe" : "ONBOARDING · dane testowe")
        .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const banner = `<aside style="position:fixed;bottom:0;left:50%;transform:translateX(-50%);z-index:2147483647;background:#332c20;color:#fff6df;padding:3px 10px;font:11px sans-serif;pointer-events:auto;border-radius:4px 4px 0 0" aria-label="Comparison test data">${title} · ${fixture.counts.accounts} konta / ${fixture.counts.events} zdarzeń · wspólne lokalne fonty · <a style="color:inherit" href="/__preview/info" target="_blank">fixture</a>${variant === "candidate" ? ' · <button style="font:inherit" onclick="fetch(\'/__preview/replay\',{method:\'POST\',headers:{\'Content-Type\':\'application/json\'},body:\'{}\'}).then(()=>location.reload())">Pierwszy start od nowa</button>' : ""}</aside>`;
      const html = fs.readFileSync(file, "utf8").replace("</body>", `${banner}</body>`)
        .replace("</head>", `<link rel="stylesheet" href="${FONT_PREFIX}fonts.css"></head>`)
        .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
      return new Response(req.method === "HEAD" ? null : html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
    }
    return new Response(req.method === "HEAD" ? null : Bun.file(file), { headers });
  };
  try {
    if (options.ready) await fixture.stateApi(new Request("http://127.0.0.1/api/onboarding", { method: "POST",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ access: { localHistory: false, accountLimits: false, cloudHistory: false, prices: false } }) }));
    for (const [variant, root] of [["candidate", candidate], ["main", main]] as const)
      servers.push(Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: requestHandler(variant, root) }));
    const manifest = { synthetic: true, candidate: `http://127.0.0.1:${servers[0]!.port}`, main: `http://127.0.0.1:${servers[1]!.port}`,
      fixtureTime: fixture.fixtureTime, counts: fixture.counts, database: fixture.database, runtime, metricPackage: fixture.metricPackage, static: { candidate, main },
      sharedFonts: { stylesheet: FONT_PREFIX + "fonts.css", source: fontRoot, assets: SHARED_FONTS,
        sameForBothSides: true, compiledAssetsUnchanged: true, reason: "Keep IBM Plex typography identical without external font requests" },
      externalProviders: false, backgroundWorkers: 0, writes: ["consent", "preferences", "pause", "fixture confirmation", "replay"],
      setup: "Only an unchanged predefined source declaration is acknowledged; folder/account edits are blocked" };
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    return { ...manifest, manifestFile, requestHandler,
      async close() {
        if (closed) return; closed = true;
        for (const server of servers) await server.stop(true);
        await fixture.close();
        if (!inside(path.join(COMPARISON_ROOT, "runtime"), runtime) || !path.basename(runtime).startsWith("session-"))
          throw new Error("Refusing cleanup outside the generated session");
        fs.rmSync(runtime, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      },
    };
  } catch (error) {
    for (const server of servers) await server.stop(true);
    await fixture.close();
    fs.rmSync(runtime, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    throw error;
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: string) => {
    const at = args.indexOf(name);
    if (at < 0) return fallback;
    if (!args[at + 1] || args[at + 1]!.startsWith("--")) throw new Error(`${name} needs a compiled static directory`);
    return args[at + 1]!;
  };
  const comparison = await startOnboardingComparison({ candidate: option("--candidate", path.join(COMPARISON_ROOT, "candidate-public")),
    main: option("--main", path.join(COMPARISON_ROOT, "main-public")), ready: args.includes("--ready") });
  console.log(`ONBOARDING_CANDIDATE_URL=${comparison.candidate}\nONBOARDING_MAIN_URL=${comparison.main}\nONBOARDING_COMPARISON_MANIFEST=${comparison.manifestFile}`);
  const shutdown = () => {
    void comparison.close().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
    shutdown();
  });
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", text => { if (String(text).trim().toLowerCase() === "q") shutdown(); });
  console.log("Type q + Enter, or press Ctrl+C, to stop and dispose the synthetic runtime.");
}
