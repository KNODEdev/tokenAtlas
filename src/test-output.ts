/**
 * The SQLite wrapper reports any transaction held for a second or longer. On a loaded machine that
 * is timing, not a fault; every other line a child process writes to stderr still fails its test.
 */
const TRANSACTION_ADVISORY = /^\[tokenAtlas sqlite\] (?:read|write) transaction held \d+\.\d s on (?:main|worker \d+)(?: \([^\r\n]*\))?: at .+$/;

/** What a child process wrote to stderr, without the long-transaction advisories. */
export async function childErrors(stderr: ReadableStream<Uint8Array>): Promise<string> {
  const text = await new Response(stderr).text();
  return text.split(/(?<=\n)/).filter(line => !TRANSACTION_ADVISORY.test(line.trimEnd())).join("");
}
