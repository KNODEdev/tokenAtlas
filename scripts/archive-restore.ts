import { parseArgs } from "node:util";
import { requireArchiveRoot } from "../src/config/paths";
import { resolveDbPath } from "../src/db";
import { archiveCopyRoots } from "../src/sync/mirror";
import { listArchivedConversations, restoreConversation, type RestoreFilter } from "../src/sync/archive-restore";
import { nameCodexThreads } from "../src/sync/codex-thread-names";

const USAGE = `Usage: bun run archive:restore [list | apply] [filters]
  list    show archived conversations that Codex or Claude no longer has on this computer (default)
  apply   put the listed conversations back; existing files are never replaced
Conversations of another computer sharing the archive are restored on that computer.
Filters:
  --id ID             conversation id or its beginning (repeatable)
  --project TEXT      part of the project folder
  --from, --to DAY    first and last day the conversation started (YYYY-MM-DD)
  --vendor NAME       codex or claude
  --subagents         include Codex subagent threads
  --all               let apply run without another filter`;

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  id: { type: "string", multiple: true }, project: { type: "string" }, from: { type: "string" }, to: { type: "string" },
  vendor: { type: "string" }, subagents: { type: "boolean" }, all: { type: "boolean" }, help: { type: "boolean" },
} });
const [action = "list", ...extra] = positionals;
const day = (value: string | undefined) => value === undefined || /^\d{4}-\d{2}-\d{2}$/.test(value);
if (values.help) { console.log(USAGE); process.exit(0); }
if (!["list", "apply"].includes(action) || extra.length || !day(values.from) || !day(values.to)
  || values.vendor !== undefined && !["codex", "claude"].includes(values.vendor) || values.id?.some(id => id.length < 4)) {
  console.error(USAGE); process.exit(1);
}
if (action === "apply" && !values.all && !values.id && !values.project && !values.from && !values.to) {
  console.error("apply needs a filter, or --all to restore every listed conversation.\n\n" + USAGE); process.exit(1);
}

const options = { archiveRoot: requireArchiveRoot(), databasePath: resolveDbPath(), roots: archiveCopyRoots() };
const filter: RestoreFilter = { vendor: values.vendor as RestoreFilter["vendor"], ids: values.id, project: values.project,
  from: values.from, to: values.to, subagents: values.subagents };
const { conversations, present, subagents } = await listArchivedConversations(options, filter);
const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const describe = (item: typeof conversations[number]) =>
  [item.startedOn ?? "unknown   ", item.vendor.padEnd(6), item.id, megabytes(item.storedBytes).padStart(9), item.project, item.name ?? ""].join("  ").trimEnd();

if (action === "list") {
  for (const item of conversations) console.log(describe(item));
  console.log(`\n${conversations.length} only in the archive (${megabytes(conversations.reduce((sum, item) => sum + item.storedBytes, 0))} packed), ${
    present} matching still on this computer${subagents ? `, ${subagents} Codex subagent threads not shown (--subagents)` : ""}.`);
} else {
  const names = new Map<string, Map<string, string>>();
  let restored = 0, kept = 0, files = 0, bytes = 0;
  for (const item of conversations) {
    try {
      const result = restoreConversation(item, options);
      files += result.files; bytes += result.bytes;
      for (const other of result.divergent) console.warn(`NOTE      another archived copy of ${item.id} differs and stays in the archive: ${other}`);
      if (!result.restored) { kept++; console.log(`kept      ${describe(item)}  (it exists again)`); continue; }
      restored++;
      if (item.name) names.set(item.home, (names.get(item.home) ?? new Map()).set(item.id, item.name));
      console.log(`restored  ${describe(item)}`);
    } catch (error) {
      process.exitCode = 2;
      console.error(`FAILED    ${describe(item)}\n          ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const [home, threads] of names) {
    const unnamed = await nameCodexThreads(home, threads);
    if (unnamed.length) console.warn(`${unnamed.length} of ${threads.size} thread names could not be set in ${home}; the threads themselves are restored.`);
  }
  console.log(`\n${restored} of ${conversations.length} conversations restored (${files} files, ${megabytes(bytes)})${kept ? `, ${kept} already there` : ""}.`);
}
