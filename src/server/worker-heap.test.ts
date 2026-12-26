import { expect, test } from "bun:test";
import { heapCollector, WORKER_HEAP_BYTES } from "./worker-heap";

const MB = 1024 * 1024;

test("a worker's heap is collected after a large answer, not after ordinary ones", () => {
  let used = 40 * MB, collections = 0;
  const collect = heapCollector({ used: () => used, collect: () => { collections++; used = 45 * MB; } });
  expect(collect()).toBe(false);
  used = WORKER_HEAP_BYTES - 1;
  expect(collect()).toBe(false);
  used = 460 * MB;
  expect(collect()).toBe(true);
  expect(collect()).toBe(false);
  used = 300 * MB;
  expect(collect()).toBe(true);
  expect(collections).toBe(2);
});

test("rows a worker keeps on purpose are collected again only once the heap doubles", () => {
  let used = 200 * MB, collections = 0;
  const collect = heapCollector({ used: () => used, collect: () => { collections++; used = 190 * MB; } });
  expect(collect()).toBe(true);
  for (let answer = 0; answer < 20; answer++) { used = 250 * MB; expect(collect()).toBe(false); }
  used = 380 * MB;
  expect(collect()).toBe(true);
  expect(collections).toBe(2);
});

test("rows released later lower the limit again", () => {
  let used = 900 * MB, after = 400 * MB;
  const collect = heapCollector({ used: () => used, collect: () => { used = after; } });
  expect(collect()).toBe(true);
  used = 500 * MB;
  expect(collect()).toBe(false);
  used = 60 * MB;
  expect(collect()).toBe(false);
  used = 500 * MB; after = 60 * MB;
  expect(collect()).toBe(true);
});

test("the real heap gives back a finished report", async () => {
  // In a worker of its own: the other tests' heap neither hides the garbage nor is collected with it.
  const script = `import { heapCollector, WORKER_HEAP_BYTES } from ${JSON.stringify(new URL("./worker-heap.ts", import.meta.url).href)};
    const used = () => process.memoryUsage().heapUsed, collect = heapCollector();
    const early = collect();
    (() => { const rows = Array.from({ length: 2_000_000 }, (_, id) => ({ id, name: "row " + id })); Bun.gc(true); globalThis.before = used(); return rows.length; })();
    postMessage({ early, before: globalThis.before, limit: WORKER_HEAP_BYTES, collected: collect(), after: used() });`;
  const source = URL.createObjectURL(new Blob([script], { type: "application/typescript" })), worker = new Worker(source);
  try {
    const seen = await new Promise<{ early: boolean; before: number; limit: number; collected: boolean; after: number }>((resolve, reject) => {
      worker.onmessage = event => resolve(event.data); worker.onerror = event => reject(new Error(event.message));
    });
    expect(seen.before).toBeGreaterThan(seen.limit);
    expect({ early: seen.early, collected: seen.collected }).toEqual({ early: false, collected: true });
    expect(seen.after).toBeLessThan(seen.before / 4);
  } finally { worker.terminate(); URL.revokeObjectURL(source); }
}, 20_000);
