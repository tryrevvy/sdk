/**
 * Every mention of the package inside a fenced code block of `markdown` that is not pinned to exactly `version`
 * (`@tryrevvy/mcp@x.y.z`). An unpinned `npx` line runs whatever is published next, on every start of the host.
 */
export function unpinnedSnippets(markdown: string, version: string): string[] {
  const expected = `@tryrevvy/mcp@${version}`;
  const found: string[] = [];
  for (const block of markdown.matchAll(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^\1\s*$/gm)) {
    for (const m of (block[2] ?? '').matchAll(/@tryrevvy\/mcp(@[^\s"'`\\)]*)?/g)) {
      if (m[0] !== expected) found.push(m[0]);
    }
  }
  return found;
}
