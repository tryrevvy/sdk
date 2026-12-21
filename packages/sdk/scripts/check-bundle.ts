import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The published package runs with viem alone: the bundles import nothing else, the manifest declares no runtime
 * dependency, and viem is a peer. Run after `build`.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};
const problems: string[] = [];
if (manifest.dependencies && Object.keys(manifest.dependencies).length > 0) {
  problems.push(`package.json lists runtime dependencies: ${Object.keys(manifest.dependencies).join(', ')}`);
}
const peers = Object.keys(manifest.peerDependencies ?? {});
if (peers.length !== 1 || peers[0] !== 'viem')
  problems.push(`peer dependencies must be viem only, got ${peers.join(', ')}`);

const allowed = (spec: string) => spec === 'viem' || spec.startsWith('viem/');
const SPECIFIERS = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  /^\s*import\s*["']([^"']+)["']/gm,
];
for (const file of ['dist/index.js', 'dist/index.cjs', 'dist/index.d.ts', 'dist/index.d.cts']) {
  const source = readFileSync(`${root}${file}`, 'utf8');
  const specs = new Set<string>();
  for (const re of SPECIFIERS) for (const m of source.matchAll(re)) specs.add(m[1] as string);
  const outside = [...specs].filter((s) => !allowed(s));
  if (outside.length > 0) problems.push(`${file} imports ${outside.join(', ')}`);
}
if (problems.length > 0) {
  process.stderr.write(`${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write('bundle imports viem only; no runtime dependencies\n');
