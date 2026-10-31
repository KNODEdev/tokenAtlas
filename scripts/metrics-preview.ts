import fs from "node:fs";
import path from "node:path";
import { startOnboardingComparison } from "./onboarding-preview";
import { startMetricsStaticPreview } from "./lib/metrics-preview-static";

const repo = path.resolve(import.meta.dir, "..");
const root = path.join(repo, "TMP", "metrics-comparison");

export async function startMetricsPreview(options: {
  appCandidate: string; appMain: string; siteSource: string; siteBaseline: string;
}) {
  const app = await startOnboardingComparison({ candidate: options.appCandidate, main: options.appMain, ready: true, metrics: true });
  const sites: ReturnType<typeof startMetricsStaticPreview>[] = [];
  try {
    if (!app.metricPackage) throw new Error("Synthetic report package missing");
    const siteOutput = path.join(app.runtime, "website-candidate");
    const build = Bun.spawnSync([process.execPath, "--no-env-file", "run", "scripts/dev/build-metrics.ts",
      "--input", app.metricPackage, "--outdir", siteOutput, "--synthetic"], {
      cwd: options.siteSource, stdout: "pipe", stderr: "pipe",
    });
    fs.writeFileSync(path.join(app.runtime, "website-build.log"), Buffer.concat([build.stdout, build.stderr]));
    if (build.exitCode !== 0) throw new Error(`Website comparison build failed: ${build.stderr.toString().slice(-1500)}`);
    sites.push(startMetricsStaticPreview(siteOutput, "candidate"));
    sites.push(startMetricsStaticPreview(options.siteBaseline, "baseline"));
    const manifest = {
      synthetic: true, app: { candidate: app.candidate, main: app.main, mainCommit: "d3e8a3b" },
      site: { candidate: sites[0]!.url, main: sites[1]!.url, baselineBranch: "master", baselineCommit: "4609695" },
      counts: app.counts, metricPackage: app.metricPackage, runtime: app.runtime,
      scope: "One synthetic prepared dataset; metric reports exported unchanged from the application to the website. Existing website examples remain the prior public snapshots.",
      externalProviders: false, publication: false,
    };
    const manifestFile = path.join(app.runtime, "metrics-manifest.json");
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    return { ...manifest, manifestFile, async close() {
      await Promise.all(sites.map(site => site.close()));
      await app.close();
    } };
  } catch (error) {
    await Promise.all(sites.map(site => site.close()));
    await app.close();
    throw error;
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const arg = (name: string, fallback: string) => {
    const index = args.indexOf(name);
    if (index < 0) return fallback;
    if (!args[index + 1] || args[index + 1]!.startsWith("--")) throw new Error(`${name} needs a path`);
    return path.resolve(args[index + 1]!);
  };
  const comparison = await startMetricsPreview({
    appCandidate: arg("--app-candidate", path.join(root, "candidate-app")),
    appMain: arg("--app-main", path.join(repo, "TMP/onboarding-comparison/main-public")),
    siteSource: arg("--site-source", path.resolve(repo, "../tokenAtlas-landing")),
    siteBaseline: arg("--site-main", path.join(root, "landing-main-source/landing")),
  });
  console.log(JSON.stringify(comparison, null, 2));
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void comparison.close().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", text => { if (String(text).trim().toLowerCase() === "q") stop(); });
  console.log("Type q + Enter to stop all four comparison servers and dispose only the synthetic session.");
}
