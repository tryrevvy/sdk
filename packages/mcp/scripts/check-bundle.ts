import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateApiKey } from '@revvy/shared';

/**
 * The published package is one file that runs with Node alone: the manifest declares no dependency of any kind, `dist`
 * holds only the bin, which starts with a shebang and imports nothing but Node's built-in modules, and that file, copied
 * where no node_modules can be found, answers an MCP handshake on stdout with protocol messages only. Run after `build`.
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>;
const problems: string[] = [];

for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies']) {
  const deps = manifest[field] as Record<string, string> | undefined;
  if (deps && Object.keys(deps).length > 0)
    problems.push(`package.json ${field}: ${Object.keys(deps).join(', ')}`);
}
const bin = manifest.bin as Record<string, string> | undefined;
if (!bin || Object.keys(bin).length !== 1 || bin['revvy-mcp'] !== 'dist/index.js') {
  problems.push('package.json bin must be { "revvy-mcp": "dist/index.js" }');
}

const files = readdirSync(join(root, 'dist'));
if (files.length !== 1 || files[0] !== 'index.js')
  problems.push(`dist must hold index.js only, found ${files.join(', ')}`);
const source = readFileSync(join(root, 'dist/index.js'), 'utf8');
if (!source.startsWith('#!/usr/bin/env node\n'))
  problems.push('dist/index.js must start with the node shebang');

const builtins = new Set(builtinModules);
const isBuiltin = (spec: string) => spec.startsWith('node:') || builtins.has(spec.split('/')[0] as string);
// module loads as esbuild writes them: top-level import statements, and dynamic import or require calls that are not
// inside a string (bundled code generators such as ajv keep `require("…")` text for code they never run here)
const SPECIFIERS = [
  /^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"'\s]+)["']/gm,
  /^\s*import\s*["']([^"'\s]+)["']/gm,
  /(?<![\w$.'"`])import\s*\(\s*["']([^"'\s]+)["']\s*\)/g,
  /(?<![\w$.'"`])require\s*\(\s*["']([^"'\s]+)["']\s*\)/g,
];
const specs = new Set<string>();
for (const re of SPECIFIERS) for (const m of source.matchAll(re)) specs.add(m[1] as string);
const outside = [...specs].filter((s) => !isBuiltin(s));
if (outside.length > 0) problems.push(`dist/index.js imports ${outside.join(', ')}`);

/** Runs the bin alone in an empty folder, sends initialize and tools/list, and returns its stdout lines. */
async function handshake(): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'revvy-mcp-bundle-'));
  try {
    copyFileSync(join(root, 'dist/index.js'), join(dir, 'index.mjs'));
    const child = spawn(process.execPath, [join(dir, 'index.mjs')], {
      cwd: dir,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: dir,
        REVVY_API_KEY: generateApiKey(new Uint8Array(32).fill(9)),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    const send = (msg: unknown) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'bundle-check', version: '0' },
      },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const until = Date.now() + 15_000;
    while (!out.includes('"id":2') && Date.now() < until && child.exitCode === null) {
      await new Promise((r) => setTimeout(r, 50));
    }
    child.stdin.end();
    child.kill('SIGTERM');
    return out.split('\n').filter((l) => l.trim() !== '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const lines = await handshake();
const messages: { id?: number; result?: { tools?: { name: string }[] } }[] = [];
for (const line of lines) {
  try {
    messages.push(JSON.parse(line) as (typeof messages)[number]);
  } catch {
    problems.push(`stdout carried a line that is not a protocol message: ${line.slice(0, 80)}`);
  }
}
const tools =
  messages
    .find((m) => m.id === 2)
    ?.result?.tools?.map((t) => t.name)
    .sort() ?? [];
const expected = [
  'cancel_launch',
  'launch_status',
  'list_pairs',
  'list_programs',
  'prepare_launch',
  'report_launch_tx',
  'token_info',
  'upload_image',
];
if (tools.join(',') !== expected.join(',')) problems.push(`tools/list answered [${tools.join(', ')}]`);

if (problems.length > 0) {
  process.stderr.write(`${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(
  'one self-contained bin, no dependencies; it answers the MCP handshake with protocol messages only\n',
);
