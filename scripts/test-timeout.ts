import { setDefaultTimeout } from "bun:test";

// Bun's 5 s default measures disk load once files run in parallel. `--parallel` loads this for every
// file; a single-process run keeps it for the first file only, so `bun run test` also passes `--timeout`.
// Separate from test-environment.ts, which scripts outside the test runner import too.
setDefaultTimeout(30_000);
