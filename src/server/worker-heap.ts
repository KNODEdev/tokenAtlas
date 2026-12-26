/** Heap a worker may keep after an answer; ordinary answers leave 30-60 MB, the largest reports 260-460 MB. */
export const WORKER_HEAP_BYTES = 128 * 1024 * 1024;

interface WorkerHeap { used(): number; collect(): void }

/**
 * Returns the memory a large answer leaves behind. Every worker has a heap of its own, collected only while it
 * allocates: an idle reader held hundreds of megabytes of finished reports. Call it once the answer is posted and
 * nothing refers to it. A full collection takes up to 0.3 s after a report of seconds and holds only this worker;
 * it runs when the heap passed `WORKER_HEAP_BYTES` and doubled the least it held since the last one, so rows a worker
 * keeps on purpose are not collected in vain after every answer.
 */
export function heapCollector(heap: WorkerHeap = { used: () => process.memoryUsage().heapUsed, collect: () => Bun.gc(true) }) {
  let kept = 0;
  return (): boolean => {
    const used = heap.used();
    kept = Math.min(kept, used);
    if (used < Math.max(WORKER_HEAP_BYTES, 2 * kept)) return false;
    heap.collect();
    kept = heap.used();
    return true;
  };
}
