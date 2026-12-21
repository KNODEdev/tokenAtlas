/** Archive folders use MACHINE[-profile]. A longer known machine name wins over its prefix. */
export function sourceMachine(name: string, machines: readonly string[]): string | null {
  const folder = name.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase() ?? "";
  let found: string | null = null;
  for (const machine of machines) {
    const key = machine.toLowerCase();
    if ((folder === key || folder.startsWith(key + "-")) && (found === null || machine.length > found.length)) found = machine;
  }
  return found;
}
