import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, type McpServer } from '@modelcontextprotocol/server';
import { launchStatusResponseSchema } from '@revvy/shared';
import type { LaunchInput } from '@tryrevvy/sdk';
import { createWalletClient, custom, type Hex, keccak256, parseEther } from 'viem';
import { base } from 'viem/chains';
import { afterEach } from 'vitest';
import {
  API_KEY,
  CREATOR_ACCOUNT,
  HASH,
  IMAGE_ID,
  IMAGE_URL,
  launchResponse,
  TOKEN,
  TX_HASH,
} from '../../sdk/test/fixtures.js';
import { mockApi, type Reply, type Seen } from '../../sdk/test/mock-api.js';
import type { SpendCaps } from '../src/config.js';
import { createRevvyMcp, type SignerSetup } from '../src/server.js';
import { SpendLedger } from '../src/spend-ledger.js';

export {
  API_KEY,
  CREATOR,
  CREATOR_ACCOUNT,
  IMAGE_ID,
  IMAGE_URL,
  launchResponse,
  OTHER_ACCOUNT,
  TOKEN,
  TX_HASH,
} from '../../sdk/test/fixtures.js';
export { apiError, mockApi } from '../../sdk/test/mock-api.js';

/** The made-up signer key of the fixtures' creator wallet (fixed bytes, holds nothing anywhere). */
export const SIGNER_KEY: Hex = `0x${'11'.repeat(32)}`;

export const CAPS: SpendCaps = {
  maxSpendWei: parseEther('0.01'),
  maxDevBuyWei: parseEther('0.005'),
  maxSpendPerDayWei: parseEther('0.02'),
};

export const liveStatus = launchStatusResponseSchema.parse({
  id: 'lch_test_1',
  status: 'live',
  steps: [{ step: 'launched', token: TOKEN, txHash: TX_HASH, at: '2026-12-20T00:00:00.000Z' }],
  error: null,
});

export const cancelled = { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } };

type Route = ((req: Seen, n: number) => Reply | Promise<Reply>) | Reply | Reply[];

/** The API side of a launch: prepare echoes the body as an honest API would, then report, status and cancel. */
export function launchApi(extra: Record<string, Route> = {}) {
  return mockApi({
    'POST /launches': (req) => ({ status: 201, body: launchResponse(req.body as LaunchInput) }),
    'POST /launches/lch_test_1/submitted': { status: 202, body: { status: 'confirming' } },
    'GET /launches/lch_test_1': { body: liveStatus },
    'POST /launches/lch_test_1/cancel': { body: cancelled },
    'POST /uploads/token-image': {
      status: 201,
      body: { imageId: IMAGE_ID, url: IMAGE_URL, sha256: 'a'.repeat(64) },
    },
    ...extra,
  });
}

/** A Base node answering what viem asks while it fills and sends a plain transaction; records every raw transaction. */
export function chainNode() {
  const raw: Hex[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    switch (method) {
      case 'eth_chainId':
        return '0x2105';
      case 'eth_getTransactionCount':
        return '0x0';
      case 'eth_estimateGas':
        return '0x186a0';
      case 'eth_maxPriorityFeePerGas':
        return '0x1';
      case 'eth_gasPrice':
        return '0x2';
      case 'eth_getBlockByNumber':
        return { number: '0x1', hash: HASH('b'), baseFeePerGas: '0x1', timestamp: '0x1', transactions: [] };
      case 'eth_sendRawTransaction': {
        const tx = (params as [Hex])[0];
        raw.push(tx);
        return keccak256(tx);
      }
      default:
        throw Object.assign(new Error(`method ${method} not supported`), { code: -32601 });
    }
  };
  return { raw, transport: custom({ request }) };
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A fresh folder for a spend record, removed after the test. */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'revvy-mcp-'));
  dirs.push(dir);
  return dir;
}

/** The local signer on the fixtures' creator wallet, sending to `chainNode`, with a spend record in a temp folder. */
export function testSigner(options: { caps?: SpendCaps; statePath?: string; now?: () => number } = {}) {
  const node = chainNode();
  const statePath = options.statePath ?? join(tempDir(), 'state.json');
  const ledger = new SpendLedger(statePath, options.now ? { now: options.now } : {});
  const signer: SignerSetup = {
    wallet: createWalletClient({ account: CREATOR_ACCOUNT, chain: base, transport: node.transport }),
    caps: options.caps ?? CAPS,
    ledger,
  };
  return { signer, node, ledger, statePath };
}

/** An MCP client connected in process to `server`. */
export async function connect(server: McpServer): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'revvy-mcp-test', version: '0.0.0' });
  await client.connect(clientTransport);
  return client;
}

/** The server with a mocked API (and the signer, when given), and a connected client. */
export async function setup(options: { api?: ReturnType<typeof mockApi>; signer?: SignerSetup } = {}) {
  const api = options.api ?? launchApi();
  const mcp = createRevvyMcp({
    revvy: { apiKey: API_KEY, fetch: api.fetch },
    version: '0.0.0-test',
    signer: options.signer ?? null,
    secrets: options.signer ? [SIGNER_KEY] : [],
  });
  const client = await connect(mcp.createServer());
  return { api, client };
}

export interface CallResult {
  text: string;
  data: Record<string, unknown>;
  isError: boolean;
}

/** Calls a tool and returns its text, structured content and error flag. */
export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallResult> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content?: { type: string; text?: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  return {
    text: (result.content ?? []).map((c) => c.text ?? '').join('\n'),
    data: result.structuredContent ?? {},
    isError: result.isError === true,
  };
}

/** `prepare_launch` arguments for the fixtures' launch: Dev Test A, ETH pair, 0.001 ETH dev buy. */
export const prepareArgs = (over: Record<string, unknown> = {}) => ({
  token: { name: 'Dev Test A', symbol: 'DTA', imageId: IMAGE_ID, description: 'A test token.' },
  clankerV5: { quote: 'ETH', devBuyEth: '0.001' },
  imageUrl: IMAGE_URL,
  ...over,
});

/** The error code of a failed call. */
export const errorCode = (r: CallResult) => (r.data.error as { code?: string } | undefined)?.code;
