import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { COMPARISON_ROOT, safeStaticFile, startOnboardingComparison } from "./onboarding-preview";

let comparison: Awaited<ReturnType<typeof startOnboardingComparison>>;
let assets: string;
const access = { localHistory: true, accountLimits: false, cloudHistory: false, prices: false };
const jsonPost = (base: string, pathname: string, value: unknown, origin = base) => fetch(base + pathname, {
  method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(value),
});

beforeAll(async () => {
  fs.mkdirSync(COMPARISON_ROOT, { recursive: true });
  assets = fs.mkdtempSync(path.join(COMPARISON_ROOT, "test-assets-"));
  for (const variant of ["candidate", "main"]) {
    fs.mkdirSync(path.join(assets, variant));
    fs.writeFileSync(path.join(assets, variant, "index.html"), `<html><head><title>${variant}</title></head><body>${variant}</body></html>`);
    fs.writeFileSync(path.join(assets, variant, "bundle.js"), `window.variant=${JSON.stringify(variant)}`);
    fs.writeFileSync(path.join(assets, variant, "private.sqlite"), "must never be served");
    fs.writeFileSync(path.join(assets, variant, ".env"), "must never be served");
  }
  comparison = await startOnboardingComparison({ candidate: path.join(assets, "candidate"), main: path.join(assets, "main") });
}, 60_000);

afterAll(async () => {
  await comparison?.close();
  if (assets && path.dirname(assets) === COMPARISON_ROOT && path.basename(assets).startsWith("test-assets-"))
    fs.rmSync(assets, { recursive: true, force: true });
});

describe("isolated onboarding comparison", () => {
  test("separate loopback ports serve marked compiled assets and confined setup locations", async () => {
    expect(comparison.candidate).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(comparison.main).not.toBe(comparison.candidate);
    for (const [variant, base] of [["candidate", comparison.candidate], ["main", comparison.main]] as const) {
      const index = await fetch(base);
      expect(index.status).toBe(200);
      const html = await index.text();
      expect(html).toContain("dane testowe");
      expect(html).toContain('href="/__preview/fonts/fonts.css"');
      expect(index.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");
      expect(await (await fetch(base + "/bundle.js")).text()).toContain(variant);
      const info = await (await fetch(base + "/__preview/info")).json();
      expect(info).toMatchObject({ variant, synthetic: true, backgroundWorkers: 0, counts: { accounts: 2, events: 30, projects: 3 } });
    }
    const setup = await (await fetch(comparison.candidate + "/api/setup")).json();
    expect(setup.configured).toBe(true);
    for (const location of [setup.home, setup.archive.root, setup.config.root, setup.snapshot.database, setup.temporary.root])
      expect(location.startsWith(comparison.runtime + path.sep)).toBe(true);
    expect(setup.profiles).toEqual([]);
    expect(fs.existsSync(comparison.manifestFile)).toBe(true);
  });

  test("both built applications can leave the ordinary-server startup gate before consent", async () => {
    for (const base of [comparison.candidate, comparison.main])
      expect((await fetch(base + "/api/startup")).status).toBe(404);
    expect((await (await fetch(comparison.candidate + "/api/onboarding")).json()).required).toBe(true);
  });

  test("both sides serve exactly the same fixed bundled font allowlist", async () => {
    for (const name of ["fonts.css", "ibm-plex-sans-latin.woff2", "ibm-plex-sans-latin-ext.woff2", "ibm-plex-mono-latin.woff2"]) {
      const candidate = await fetch(comparison.candidate + "/__preview/fonts/" + name);
      const main = await fetch(comparison.main + "/__preview/fonts/" + name);
      expect(candidate.status).toBe(200);
      expect(main.status).toBe(200);
      expect(Buffer.from(await candidate.arrayBuffer())).toEqual(Buffer.from(await main.arrayBuffer()));
    }
    for (const name of ["unknown.woff2", "OFL-IBM-Plex-Sans.txt", "%2e%2e%5cfonts.css", "fonts.css/extra", "%2ffonts.css"])
      expect((await fetch(comparison.candidate + "/__preview/fonts/" + name)).status).toBe(404);
    const css = await (await fetch(comparison.main + "/__preview/fonts/fonts.css")).text();
    expect(css).not.toContain("https:");
    expect(comparison.sharedFonts).toMatchObject({ sameForBothSides: true, compiledAssetsUnchanged: true });
  });

  test("traversal, private files, foreign hosts, path browsing and sign-in are refused", async () => {
    const staticDirectory = path.join(assets, "candidate");
    for (const pathname of ["/../main/index.html", "/%2e%2e/main/index.html", "/..%5cmain/index.html", "/%00.js", "/.env", "/private.sqlite", "/C:/secret.js", "/%ZZ.js"])
      expect(safeStaticFile(staticDirectory, pathname)).toBeNull();
    const handler = comparison.requestHandler("candidate", staticDirectory);
    expect((await handler(new Request(comparison.candidate, { headers: { Host: "attacker.example" } }))).status).toBe(403);
    for (const pathname of ["/api/source-folders?path=C:/Users", "/api/claude-login", "/api/repo-history?path=C:/Users", "/api/source-profile?discover=codex"])
      expect((await fetch(comparison.candidate + pathname)).status).toBe(403);
  });

  test("first run gates reads; real durable consent unlocks the same prepared facts as main", async () => {
    expect((await (await fetch(comparison.candidate + "/api/onboarding")).json()).required).toBe(true);
    expect((await fetch(comparison.candidate + "/api/bootstrap")).status).toBe(403);
    expect((await fetch(comparison.main + "/api/bootstrap")).status).toBe(200);
    const consent = await jsonPost(comparison.candidate, "/api/onboarding", { access });
    expect(consent.status).toBe(200);
    expect(await consent.json()).toMatchObject({ required: false, legacy: false, access });
    for (const route of ["/api/accounts", "/api/projects", "/api/window-projects?account=codex1&from=2026-10-01T00%3A00%3A00.000Z&until=2026-11-01T00%3A00%3A00.000Z"]) {
      const candidate = await fetch(comparison.candidate + route), baseline = await fetch(comparison.main + route);
      expect(candidate.status).toBe(200);
      expect(baseline.status).toBe(200);
      expect(await candidate.json()).toEqual(await baseline.json());
    }
    const result = await (await fetch(comparison.candidate + "/api/window-projects?account=codex1&from=2026-10-01T00%3A00%3A00.000Z&until=2026-11-01T00%3A00%3A00.000Z")).json();
    expect(JSON.stringify(result)).toContain("Atlas demo");
    expect(JSON.parse(fs.readFileSync(path.join(comparison.runtime, "data", "local-state", "onboarding.json"), "utf8")).access).toEqual(access);
  }, 30_000);

  test("wizard can confirm only its unchanged synthetic source declarations", async () => {
    const setup = await (await fetch(comparison.candidate + "/api/setup")).json();
    const sources = setup.suggestion.map((row: Record<string, string>) => ({ vendor: row.vendor, machine: row.machine,
      login: row.login, home: row.home, ...(row.source_home ? { source_home: row.source_home } : {}) }));
    const body = { archive: null, config: null, snapshot: null, sources };
    const before = await (await fetch(comparison.main + "/api/accounts")).json();
    expect((await jsonPost(comparison.candidate, "/api/setup", body)).status).toBe(200);
    expect(await (await fetch(comparison.main + "/api/accounts")).json()).toEqual(before);
    expect((await jsonPost(comparison.candidate, "/api/setup", { ...body, archive: "C:/Users" })).status).toBe(405);
    expect((await jsonPost(comparison.candidate, "/api/setup", { ...body, sources: [] })).status).toBe(405);
    expect((await jsonPost(comparison.candidate, "/api/setup", { ...body, sources: [{ ...sources[0], source_home: "C:/Users" }] })).status).toBe(405);
    expect((await jsonPost(comparison.main, "/api/setup", body)).status).toBe(405);
  });

  test("write allowlist blocks sync, configuration, probes and main writes even after consent", async () => {
    for (const route of ["/api/sync", "/api/setup", "/api/setup/database", "/api/setup/temporary", "/api/setup/cloud-sessions", "/api/rate-cards", "/api/projects/remap", "/api/analysis/rebuild"])
      expect((await jsonPost(comparison.candidate, route, {})).status).toBe(405);
    expect((await jsonPost(comparison.main, "/api/onboarding", { access })).status).toBe(405);
    expect((await jsonPost(comparison.candidate, "/api/onboarding/background", { paused: true }, "https://attacker.example")).status).toBe(403);
    expect((await fetch(comparison.candidate + "/api/onboarding/background", { method: "POST", body: "paused=true" })).status).toBe(403);
    expect((await jsonPost(comparison.candidate, "/api/setup/confirm", {})).status).toBe(200);
  });

  test("full baseline reads canonical account roster, limit rails and prepared usage", async () => {
    for (const route of ["/api/roster?window=10080", "/api/windows?account=codex1", "/api/usage-series?account=codex1&window=10080&points=900",
      "/api/window-end-overrides?provider=codex&account=codex1&account=codex2", "/api/analysis/rebuild"]) {
      const response = await fetch(comparison.main + route);
      expect(response.status, route + ": " + await response.clone().text()).toBe(200);
      expect(response.headers.get("X-TokenAtlas-Synthetic")).toBe("1");
      expect(await response.json()).toBeTruthy();
    }
    const accounts = await (await fetch(comparison.main + "/api/roster?window=10080")).text();
    expect(accounts).toContain("alpha@example.test");
  }, 30_000);

  test("full Overview single, paired and historical batch reads return actual priced facts", async () => {
    const { buildModel } = await import("../src/web/lib/cycle");
    const { trafficRangeOf, observationOf } = await import("../src/web/lib/codex-window-stats");
    for (const account of ["codex1", "codex2"]) {
      const series = await (await fetch(comparison.main + `/api/usage-series?account=${account}&window=10080&points=900`)).json();
      const model = buildModel(series);
      expect(model.cycles.length).toBe(3);
      const paths: string[] = [];
      for (const cycle of model.cycles) {
        const traffic = trafficRangeOf(cycle), observation = observationOf(cycle);
        for (const range of [traffic, { from: observation.from, until: observation.until, inclusive: true }]) {
          if (!range.from || !range.until) throw new Error("The synthetic cycle must have an observed range");
          const query = new URLSearchParams({ account, since_ts: range.from, until_ts: range.until,
            anchor: String(cycle.raw.anchor), limit_id: cycle.raw.limit_id ?? "codex", valuation: "dated",
            ...("inclusive" in range ? { end_inclusive: "true" } : {}) });
          const pathname = "/api/cycle-breakdown?" + query;
          paths.push(pathname);
          const result = await fetch(comparison.main + pathname);
          expect(result.status, pathname + ": " + await result.clone().text()).toBe(200);
          const body = await result.json();
          expect(body.totals.calls).toBeGreaterThan(0);
          expect(body.totals.tokens).toBeGreaterThan(0);
          expect(body.totals.usd).toBeGreaterThan(0);
        }
      }
      const batch = await fetch(comparison.main + "/api/cycle-breakdowns?requests=" + encodeURIComponent(JSON.stringify(paths)));
      expect(batch.status).toBe(200);
      const envelopes = (await batch.json()).responses as Array<{ status: number; body: string }>;
      expect(envelopes.length).toBe(paths.length);
      for (const envelope of envelopes) {
        expect(envelope.status, envelope.body).toBe(200);
        expect(JSON.parse(envelope.body).totals.tokens).toBeGreaterThan(0);
      }
      const history = await fetch(comparison.main + `/api/codex-accounting?account=${account}&since=2026-10-01&until=2026-10-31`);
      expect(history.status, await history.clone().text()).toBe(200);
      expect((await history.json()).windows.length).toBeGreaterThan(0);
    }
  }, 30_000);

  test("cloud status reads the isolated setting and truthfully reports no running service", async () => {
    for (const base of [comparison.main, comparison.candidate]) {
      const response = await fetch(base + "/api/setup/cloud-sessions");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ setting: { minutes: 30, source: "default" }, status: null });
      expect((await jsonPost(base, "/api/setup/cloud-sessions", { minutes: 1 })).status).toBe(405);
    }
  });

  test("preferences, pause and replay use isolated real state without changing stored facts", async () => {
    expect((await jsonPost(comparison.candidate, "/api/onboarding/preferences", { experience: "full", subscriptionPanel: "hidden" })).status).toBe(200);
    const paused = await (await jsonPost(comparison.candidate, "/api/onboarding/background", { paused: true })).json();
    expect(paused.background).toEqual({ paused: true, pausing: false });
    expect((await fetch(comparison.candidate + "/api/accounts")).status).toBe(200);
    expect((await (await fetch(comparison.candidate + "/api/onboarding")).json()).preferences.subscriptionPanel).toBe("hidden");
    const before = await (await fetch(comparison.main + "/api/projects")).json();
    expect((await jsonPost(comparison.candidate, "/__preview/replay", {})).status).toBe(200);
    expect((await (await fetch(comparison.candidate + "/api/onboarding")).json())).toMatchObject({ required: true, preferences: { experience: "basic" }, background: { paused: false } });
    expect(await (await fetch(comparison.main + "/api/projects")).json()).toEqual(before);
  });

  test("explicit shutdown disposes only the generated runtime and releases both listeners", async () => {
    const runtime = comparison.runtime;
    await comparison.close();
    expect(fs.existsSync(runtime)).toBe(false);
    expect(fs.existsSync(path.join(assets, "main", "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(assets, "candidate", "index.html"))).toBe(true);
    await expect(fetch(comparison.candidate)).rejects.toThrow();
    await expect(fetch(comparison.main)).rejects.toThrow();
  });
});
