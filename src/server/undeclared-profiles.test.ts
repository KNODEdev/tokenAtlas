import { describe, expect, it } from "bun:test";
import { undeclaredProfiles } from "./undeclared-profiles";

describe("undeclaredProfiles", () => {
  const sources = [
    { vendor: "codex", machine: "MAIN", home: "${ARCHIVE}/codex/MAIN-a", source_home: "C:\\Users\\a\\.codex" },
    { vendor: "claude", machine: "MAIN", home: "${ARCHIVE}/claude/MAIN-a", source_home: "C:\\Users\\a\\.codex-b" },
  ];

  it("keeps only profiles of the vendor that no source declares on that machine", () => {
    expect(undeclaredProfiles("codex", sources, [
      { machine: "main", home: "c:\\users\\a\\.codex\\" },
      { machine: "MAIN", home: "C:\\Users\\a\\.codex-b" },
      { machine: "LAPTOP", home: "C:\\Users\\a\\.codex" },
      { machine: "MAIN", home: "C:\\Users\\a\\.codex-b" },
    ])).toEqual([
      { machine: "MAIN", home: "C:\\Users\\a\\.codex-b" },
      { machine: "LAPTOP", home: "C:\\Users\\a\\.codex" },
    ]);
  });
});
