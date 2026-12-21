import { homedir } from 'node:os';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import pkg from '../package.json' with { type: 'json' };
import { createRuntime } from './runtime.js';

/**
 * `npx -y @tryrevvy/mcp@<version>`: the Revvy MCP over stdio. stdout carries the protocol only; every message for the
 * human goes to stderr.
 */
async function main(): Promise<void> {
  const stderr = (line: string) => {
    process.stderr.write(`${line}\n`);
  };
  const runtime = await createRuntime(process.env, { stderr, homedir: homedir(), version: pkg.version });
  if (!runtime.ok) {
    stderr(runtime.error);
    process.exit(1);
  }
  stderr(
    runtime.mode === 'signer'
      ? `Revvy MCP ${pkg.version} running with the local signer ${runtime.signer?.address}.`
      : `Revvy MCP ${pkg.version} running unsigned.`,
  );
  const handle = serveStdio(runtime.createServer);
  const stop = () => {
    void Promise.resolve(handle.close()).finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e: unknown) => {
  process.stderr.write(
    `Revvy MCP failed to start: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown error'}\n`,
  );
  process.exit(1);
});
