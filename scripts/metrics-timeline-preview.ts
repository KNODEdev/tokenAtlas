import fs from "node:fs";
import path from "node:path";
import { startOnboardingComparison } from "./onboarding-preview";
import { startMetricsStaticPreview } from "./lib/metrics-preview-static";

const repo = path.resolve(import.meta.dir, "..");
const root = path.join(repo, "TMP/metrics-comparison");

/** Compare the timeline with the prior verified metrics edition using one synthetic dataset. */
export async function startTimelinePreview() {
  const app = await startOnboardingComparison({
    candidate: path.join(root, "candidate-app"), main: path.join(root, "metrics-before-895c105-app"),
    ready: true, metrics: true, mainLabel: "PRZED ROZBUDOWĄ 895c105 · dane testowe",
  });
  const sites: ReturnType<typeof startMetricsStaticPreview>[] = [];
  try {
    if (!app.metricPackage) throw new Error("Synthetic metric package missing");
    const original = JSON.parse(fs.readFileSync(app.metricPackage, "utf8"));
    const { history: _history, ...legacy } = original;
    const oldPackage = path.join(app.runtime, "public-metrics-before.json");
    fs.writeFileSync(oldPackage, JSON.stringify(legacy) + "\n");
    const build = (source: string, input: string, name: string) => {
      const output = path.join(app.runtime, name);
      const result = Bun.spawnSync([process.execPath, "--no-env-file", "run", "scripts/dev/build-metrics.ts", "--input", input, "--outdir", output, "--synthetic"],
        { cwd: source, stdout: "pipe", stderr: "pipe" });
      fs.writeFileSync(path.join(app.runtime, name + ".log"), Buffer.concat([result.stdout, result.stderr]));
      if (result.exitCode !== 0) throw new Error(`Website build failed: ${name}: ${result.stderr.toString().slice(-1200)}`);
      return output;
    };
    const candidate = build(path.resolve(repo, "../tokenAtlas-landing"), app.metricPackage, "website-timeline");
    const baseline = build(path.join(root, "site-before-fae14b9-source"), oldPackage, "website-before");
    sites.push(startMetricsStaticPreview(candidate, "candidate", "HISTORIA I WYKRESY · dane testowe"));
    sites.push(startMetricsStaticPreview(baseline, "baseline", "PRZED ROZBUDOWĄ fae14b9 · dane testowe"));
    const manifest = { synthetic: true, app: { candidate: app.candidate, before: app.main, beforeCommit: "895c105" },
      site: { candidate: sites[0]!.url, before: sites[1]!.url, beforeCommit: "fae14b9" },
      metricPackage: app.metricPackage, runtime: app.runtime, counts: app.counts,
      scope: "Same immutable reports before and after timeline rendering. No provider access or publication." };
    fs.writeFileSync(path.join(app.runtime, "timeline-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    return { ...manifest, async close() { await Promise.all(sites.map(site => site.close())); await app.close(); } };
  } catch (error) {
    await Promise.all(sites.map(site => site.close())); await app.close(); throw error;
  }
}

if (import.meta.main) {
  const preview = await startTimelinePreview();
  console.log(JSON.stringify(preview, null, 2));
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void preview.close().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
  };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", text => { if (String(text).trim().toLowerCase() === "q") stop(); });
  console.log("Type q + Enter to stop the four timeline previews and dispose their synthetic session.");
}
