import { readFile } from 'node:fs/promises';
import type { McpServer } from '@modelcontextprotocol/server';
import { type Account, createPublicClient, createWalletClient, type Hex, http, type Transport } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import { type Env, readConfig, type SignerConfig } from './config.js';
import { decryptKeystore, KeystoreError } from './keystore.js';
import { createRevvyMcp, type SignerSetup } from './server.js';
import { RESET_DAILY_CAP_VAR, SpendLedger } from './spend-ledger.js';

export interface RuntimeDeps {
  /** where startup warnings go: stderr (stdout is the protocol channel) */
  stderr: (line: string) => void;
  homedir: string;
  version: string;
  /** the fetch the SDK calls the API with; the global one by default */
  fetch?: typeof fetch;
  /** the transport the signer sends through; `http(REVVY_RPC_URL)` by default */
  transport?: Transport;
}

export type Runtime =
  | { ok: true; createServer: () => McpServer; mode: 'unsigned' | 'signer'; signer: Account | null }
  | { ok: false; error: string };

async function signerKey(source: SignerConfig): Promise<Hex> {
  if (source.source.kind === 'raw') return source.source.key;
  let json: string;
  try {
    json = await readFile(source.source.path, 'utf8');
  } catch {
    throw new KeystoreError(`The keystore file ${source.source.path} cannot be read.`);
  }
  return decryptKeystore(json, source.source.passphrase);
}

/**
 * Builds the server from the environment: the API key, an optional local signer with its caps and spend record, and
 * the warnings printed once at startup. A signer that cannot be opened (a wrong passphrase, a damaged keystore) leaves
 * the server unsigned and says why, without the passphrase or any key.
 */
export async function createRuntime(env: Env, deps: RuntimeDeps): Promise<Runtime> {
  const read = readConfig(env, deps.homedir);
  if (!read.ok) return read;
  const { config } = read;
  for (const warning of read.warnings) deps.stderr(warning);

  const secrets: string[] = [];
  if (config.rpcUrl) secrets.push(config.rpcUrl);
  let signerOff = config.signerOff;
  let signer: SignerSetup | null = null;
  if (config.signer) {
    const source = config.signer.source;
    secrets.push(source.kind === 'raw' ? source.key : source.passphrase);
    try {
      const key = await signerKey(config.signer);
      secrets.push(key);
      const account = privateKeyToAccount(key);
      signer = {
        wallet: createWalletClient({
          account,
          chain: base,
          transport: deps.transport ?? http(config.rpcUrl),
        }),
        caps: config.signer.caps,
        ledger: new SpendLedger(config.signer.statePath, { markerPath: config.signer.markerPath }),
      };
    } catch (e) {
      signerOff =
        e instanceof KeystoreError
          ? e.message
          : 'the signer key could not be loaded (it is not a valid private key).';
    }
  }
  if (signer && config.signer) {
    // a spend record that is gone after the signer spent, or that cannot be read, never restarts the daily cap on its own
    const status = await signer.ledger.status();
    if (status === 'missing' || status === 'damaged') {
      const what = status === 'missing' ? 'is missing although this signer has spent' : 'cannot be read';
      const reset = config.signer.resetDailyCap
        ? await signer.ledger.reset().then(
            () => true,
            () => false,
          )
        : false;
      if (reset) {
        deps.stderr(
          `Revvy MCP: ${RESET_DAILY_CAP_VAR}=1: the signer spend record ${signer.ledger.path} ${what}, so a new one was started and the daily cap counts from zero. Remove ${RESET_DAILY_CAP_VAR} from the config now.`,
        );
      } else {
        signer = null;
        signerOff = config.signer.resetDailyCap
          ? `the signer spend record ${config.signer.statePath} ${what}, and a new one could not be written there.`
          : `the signer spend record ${config.signer.statePath} ${what}, so the daily cap cannot be counted. If you removed or replaced it on purpose, start the server once with ${RESET_DAILY_CAP_VAR}=1.`;
      }
    }
  }
  if (signerOff) deps.stderr(`Revvy MCP: the local signer is off: ${signerOff} Tools run unsigned.`);

  let mcp: ReturnType<typeof createRevvyMcp>;
  try {
    mcp = createRevvyMcp({
      revvy: {
        apiKey: config.apiKey,
        ...(config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        // a dev buy on a pair other than ETH is checked on chain (venue registry, simulation) through the same RPC
        publicClient: createPublicClient({ chain: base, transport: deps.transport ?? http(config.rpcUrl) }),
      },
      version: deps.version,
      signer,
      signerOff,
      secrets,
    });
  } catch (e) {
    // a malformed key or URL; the SDK's message never carries the key
    return { ok: false, error: `Revvy MCP: ${e instanceof Error ? e.message : 'cannot start'}` };
  }
  return {
    ok: true,
    createServer: mcp.createServer,
    mode: signer ? 'signer' : 'unsigned',
    signer: signer?.wallet.account ?? null,
  };
}
