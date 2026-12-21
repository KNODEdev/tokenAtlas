import type { Database } from "../../src/db/sqlite";

interface SqlRecorder { add(sql: string, ms: number, rows: number): void }

/** Attach once per connection. Cached statements use the recorder active at execution time. */
export function instrumentSql<T extends Database>(db: T, current: () => SqlRecorder | null): T {
  const patched = new WeakSet<object>();
  function patchStatement(statement: any, sql: string) {
    if (!statement || patched.has(statement)) return statement;
    patched.add(statement);
    for (const method of ["all", "get", "run", "values"] as const) {
      const original = statement[method];
      if (typeof original !== "function") continue;
      statement[method] = function (...args: unknown[]) {
        const recorder = current();
        if (!recorder) return original.apply(statement, args);
        const start = performance.now(), result = original.apply(statement, args);
        recorder.add(sql, performance.now() - start, Array.isArray(result) ? result.length : method === "get" && result != null ? 1 : 0);
        return result;
      };
    }
    const iterate = statement.iterate;
    if (typeof iterate === "function") statement.iterate = function (...args: unknown[]) {
      const recorder = current(), inner = iterate.apply(statement, args);
      if (!recorder) return inner;
      return (function* () {
        let ms = 0, rows = 0, done = false;
        try {
          while (true) {
            const start = performance.now(), step = inner.next();
            ms += performance.now() - start;
            if (step.done) { done = true; break; }
            rows++;
            yield step.value;
          }
        } finally {
          if (!done) inner.return?.();
          recorder.add(sql, ms, rows);
        }
      })();
    };
    return statement;
  }
  const { query, prepare } = db;
  db.prepare = ((sql: string, ...args: unknown[]) => patchStatement(Reflect.apply(prepare, db, [sql, ...args]), sql)) as T["prepare"];
  db.query = ((sql: string) => patchStatement(query.call(db, sql), sql)) as T["query"];
  return db;
}
