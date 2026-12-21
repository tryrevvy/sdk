import { readFileSync } from 'node:fs';
import { LAUNCH_CONFIRMATION_GRACE_SECONDS } from '@tryrevvy/sdk';
import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { unpinnedSnippets } from '../scripts/pinned-snippets.js';

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

describe('the README config snippets', () => {
  it('pin every snippet to the exact package version', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(unpinnedSnippets(README, pkg.version)).toEqual([]);
  });

  it('cover Claude Code, Claude Desktop and Cursor', () => {
    const pinned = `@tryrevvy/mcp@${pkg.version}`;
    expect(README).toContain(
      `claude mcp add --env REVVY_API_KEY=rvy_live_... --transport stdio revvy -- npx -y ${pinned}`,
    );
    expect(README).toMatch(/claude_desktop_config\.json/);
    expect(README).toMatch(/\.cursor\/mcp\.json/);
    expect(README.split(`"args": ["-y", "${pinned}"]`).length - 1).toBeGreaterThanOrEqual(3);
  });

  it('fail on an unpinned, ranged or stale snippet', () => {
    const doc = (line: string) => `Intro @tryrevvy/mcp in prose is fine.\n\n\`\`\`bash\n${line}\n\`\`\`\n`;
    expect(unpinnedSnippets(doc('npx -y @tryrevvy/mcp'), '1.2.3')).toEqual(['@tryrevvy/mcp']);
    expect(unpinnedSnippets(doc('npx -y @tryrevvy/mcp@latest'), '1.2.3')).toEqual(['@tryrevvy/mcp@latest']);
    expect(unpinnedSnippets(doc('npx -y @tryrevvy/mcp@^1.2.3'), '1.2.3')).toEqual(['@tryrevvy/mcp@^1.2.3']);
    expect(unpinnedSnippets(doc('npx -y @tryrevvy/mcp@1.2.2'), '1.2.3')).toEqual(['@tryrevvy/mcp@1.2.2']);
    expect(unpinnedSnippets(doc('"args": ["-y", "@tryrevvy/mcp"]'), '1.2.3')).toEqual(['@tryrevvy/mcp']);
    expect(unpinnedSnippets(doc('npx -y @tryrevvy/mcp@1.2.3'), '1.2.3')).toEqual([]);
  });
});

describe('the README', () => {
  it('states the confirmation grace the API applies', () => {
    const expiry = `${LAUNCH_CONFIRMATION_GRACE_SECONDS / 60} minutes after its deadline`;
    const stated = [...README.matchAll(/\d+\s+minutes\s+after\s+its\s+deadline/g)].map((m) =>
      m[0].replace(/\s+/g, ' '),
    );
    expect(stated.length).toBeGreaterThan(0);
    for (const s of stated) expect(s).toBe(expiry);
  });
});
