import { launchStatusResponseSchema } from '@revvy/shared';
import { createWalletClient, custom, type Hex, keccak256, parseTransaction } from 'viem';
import { base, mainnet } from 'viem/chains';
import { describe, expect, it, vi } from 'vitest';
import { REVVY_BUILDER_CODE, readAttributionCodes } from '../src/check.js';
import { Revvy } from '../src/client.js';
import { RevvyError } from '../src/errors.js';
import {
  API_KEY,
  baseInput,
  CREATOR,
  CREATOR_ACCOUNT,
  HASH,
  IMAGE_URL,
  launchResponse,
  PROJECT_CODE,
  TOKEN,
  TX_HASH,
} from './fixtures.js';
import { mockApi } from './mock-api.js';

type Rpc = { method: string; params?: unknown };
type RpcHandler = (req: Rpc) => unknown;

const live = launchStatusResponseSchema.parse({
  id: 'lch_test_1',
  status: 'live',
  steps: [{ step: 'launched', token: TOKEN, txHash: TX_HASH, at: '2026-12-20T00:00:00.000Z' }],
  error: null,
});
const cancelled = { status: 'failed', error: { code: 'CANCELLED', message: 'cancelled' } };

/** The API side of a whole launch: prepare, report, status (live), cancel. */
function api() {
  const input = baseInput();
  const m = mockApi({
    'POST /launches': { status: 201, body: launchResponse(input) },
    'POST /launches/lch_test_1/submitted': { status: 202, body: { status: 'confirming' } },
    'GET /launches/lch_test_1': { body: live },
    'POST /launches/lch_test_1/cancel': { body: cancelled },
  });
  return { ...m, input, revvy: new Revvy({ apiKey: API_KEY, fetch: m.fetch }) };
}

/** A node answering what viem asks while it fills and sends a plain transaction. */
function chainNode(extra: Record<string, RpcHandler> = {}) {
  const calls: Rpc[] = [];
  const request = async (req: Rpc) => {
    calls.push(req);
    const handler = extra[req.method];
    if (handler) return handler(req);
    switch (req.method) {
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
      default:
        throw Object.assign(new Error(`method ${req.method} not supported`), { code: -32601 });
    }
  };
  return { calls, request };
}

describe('attribution paths', () => {
  it('sends through sendCalls with the suffix as a capability when the wallet reports it, and reports the tx hash', async () => {
    const node = chainNode({
      wallet_getCapabilities: () => ({ '0x2105': { dataSuffix: { supported: true } } }),
      wallet_sendCalls: () => ({ id: '0xbundle01' }),
      wallet_getCallsStatus: () => ({
        version: '2.0.0',
        id: '0xbundle01',
        chainId: '0x2105',
        status: 200,
        atomic: true,
        receipts: [
          {
            logs: [],
            status: '0x1',
            blockHash: HASH('b'),
            blockNumber: '0x1',
            gasUsed: '0x5208',
            transactionHash: TX_HASH,
          },
        ],
      }),
    });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const { revvy, seen } = api();
    const { sent, result, prepared } = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL });

    expect(sent).toEqual({ id: 'lch_test_1', hash: TX_HASH, via: 'sendCalls' });
    const sendCalls = node.calls.find((c) => c.method === 'wallet_sendCalls');
    if (!sendCalls) throw new Error('the wallet was not asked for wallet_sendCalls');
    const [batch] = sendCalls.params as [
      { calls: { to: string; data: Hex; value: Hex }[]; capabilities: unknown; from: string },
    ];
    expect(batch.calls).toHaveLength(1);
    // the wallet appends the suffix itself: the call carries the bare launch data
    expect(batch.calls[0]?.data).toBe(prepared.tx.data);
    expect(batch.capabilities).toEqual({ dataSuffix: { value: prepared.tx.dataSuffix, optional: true } });
    expect(node.calls.some((c) => c.method === 'eth_sendTransaction')).toBe(false);
    // the hash from the bundle's receipt is reported, never the bundle id
    expect(seen.find((r) => r.url.pathname.endsWith('/submitted'))?.body).toEqual({ txHash: TX_HASH });
    expect(result).toMatchObject({ status: 'live' });
  });

  it('sends one plain transaction whose data ends with the suffix when there is no capability (local account)', async () => {
    let raw: Hex | undefined;
    const node = chainNode({
      eth_sendRawTransaction: (req) => {
        raw = (req.params as [Hex])[0];
        return keccak256(raw);
      },
    });
    const wallet = createWalletClient({ account: CREATOR_ACCOUNT, chain: base, transport: custom(node) });
    const { revvy, seen } = api();
    const { sent, prepared } = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL });

    expect(raw).toBeDefined();
    const tx = parseTransaction(raw as Hex);
    expect(tx.data).toBe(prepared.tx.dataWithSuffix);
    expect(tx.data?.endsWith(prepared.tx.dataSuffix.slice(2))).toBe(true);
    expect(readAttributionCodes(tx.data as Hex)).toEqual([REVVY_BUILDER_CODE, PROJECT_CODE]);
    expect(tx.to?.toLowerCase()).toBe(prepared.tx.to.toLowerCase());
    expect(tx.value).toBe(BigInt(prepared.tx.value));
    expect(tx.chainId).toBe(8453);
    // a local account has no capabilities to ask for
    expect(node.calls.some((c) => c.method === 'wallet_getCapabilities')).toBe(false);
    expect(sent).toEqual({ id: 'lch_test_1', hash: keccak256(raw as Hex), via: 'transaction' });
    expect(seen.find((r) => r.url.pathname.endsWith('/submitted'))?.body).toEqual({ txHash: sent.hash });
  });

  it('appends the suffix once even when the wallet client has its own client-level suffix', async () => {
    let raw: Hex | undefined;
    const node = chainNode({
      eth_sendRawTransaction: (req) => {
        raw = (req.params as [Hex])[0];
        return keccak256(raw);
      },
    });
    const wallet = createWalletClient({
      account: CREATOR_ACCOUNT,
      chain: base,
      transport: custom(node),
      dataSuffix: '0xdeadbeef',
    });
    const { revvy } = api();
    const { prepared } = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL });
    expect(parseTransaction(raw as Hex).data).toBe(prepared.tx.dataWithSuffix);
  });

  it('sends data with suffix through eth_sendTransaction for a connected wallet without the capability', async () => {
    const node = chainNode({
      wallet_getCapabilities: () => ({ '0x2105': { atomic: { status: 'unsupported' } } }),
      eth_sendTransaction: () => TX_HASH,
    });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const { revvy } = api();
    const { sent, prepared } = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL });
    const sendTx = node.calls.find((c) => c.method === 'eth_sendTransaction');
    if (!sendTx) throw new Error('the wallet was not asked for eth_sendTransaction');
    const [tx] = sendTx.params as [{ data: Hex; from: string }];
    expect(tx.data).toBe(prepared.tx.dataWithSuffix);
    expect(tx.from.toLowerCase()).toBe(CREATOR.toLowerCase());
    expect(sent.via).toBe('transaction');
  });

  it('treats a wallet that cannot answer wallet_getCapabilities as having no capability', async () => {
    const node = chainNode({ eth_sendTransaction: () => TX_HASH });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const { revvy } = api();
    const { sent } = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL });
    expect(sent.via).toBe('transaction');
  });
});

describe('sending', () => {
  it('cancels the launch when the wallet refuses to sign', async () => {
    const node = chainNode({
      eth_sendTransaction: () => {
        throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
      },
    });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const { revvy, calls } = api();
    const err = await revvy.launch(baseInput(), wallet, { imageUrl: IMAGE_URL }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'TX_REJECTED' });
    expect(calls('POST /launches/lch_test_1/cancel')).toBe(1);
    expect(calls('POST /launches/lch_test_1/submitted')).toBe(0);
  });

  it('keeps following a launch the wallet failed to send, so it is not prepared twice', async () => {
    const node = chainNode({
      eth_sendTransaction: () => {
        throw Object.assign(new Error('relay timed out'), { code: -32000 });
      },
    });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const input = baseInput();
    const m = mockApi({
      'POST /launches': { status: 201, body: launchResponse(input) },
      'GET /launches/lch_test_1': { body: { ...live, status: 'pending_tx', steps: [] } },
    });
    const revvy = new Revvy({ apiKey: API_KEY, fetch: m.fetch });
    const err = await revvy.launch(input, wallet, { imageUrl: IMAGE_URL }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'SEND_FAILED', details: { launchId: 'lch_test_1' } });
    expect(m.calls('POST /launches/lch_test_1/cancel')).toBe(0);
    await expect(revvy.prepare(input, { imageUrl: IMAGE_URL })).rejects.toMatchObject({
      code: 'LAUNCH_IN_PROGRESS',
    });
    expect(m.calls('POST /launches')).toBe(1);
  });

  it('says so when the bundle gives no hash in time, and keeps the launch', async () => {
    const node = chainNode({
      wallet_getCapabilities: () => ({ '0x2105': { dataSuffix: { supported: true } } }),
      wallet_sendCalls: () => ({ id: '0xbundle02' }),
      wallet_getCallsStatus: () => ({
        version: '2.0.0',
        id: '0xbundle02',
        chainId: '0x2105',
        status: 100,
        atomic: true,
      }),
    });
    const wallet = createWalletClient({
      account: CREATOR,
      chain: base,
      transport: custom(node),
      pollingInterval: 5,
    });
    const { revvy } = api();
    const prepared = await revvy.prepare(baseInput(), { imageUrl: IMAGE_URL });
    const err = await revvy.send(prepared, wallet, { callsTimeoutMs: 50 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RevvyError);
    expect(err).toMatchObject({
      code: 'SEND_PENDING',
      details: { launchId: 'lch_test_1', callsId: '0xbundle02' },
    });
  });

  it('refuses a wallet on another chain before asking it anything', async () => {
    const request = vi.fn(async () => null);
    const wallet = createWalletClient({ account: CREATOR, chain: mainnet, transport: custom({ request }) });
    const { revvy } = api();
    const prepared = await revvy.prepare(baseInput(), { imageUrl: IMAGE_URL });
    await expect(revvy.send(prepared, wallet)).rejects.toMatchObject({ code: 'WRONG_NETWORK' });
    expect(request).not.toHaveBeenCalled();
  });

  it('needs a wallet client with an account', async () => {
    const wallet = createWalletClient({ chain: base, transport: custom({ request: async () => null }) });
    const { revvy } = api();
    const prepared = await revvy.prepare(baseInput(), { imageUrl: IMAGE_URL });
    await expect(revvy.send(prepared, wallet)).rejects.toMatchObject({ code: 'WALLET_UNSUPPORTED' });
  });

  it('waits even when the hash report fails, and says why', async () => {
    const node = chainNode({ eth_sendTransaction: () => TX_HASH });
    const wallet = createWalletClient({ account: CREATOR, chain: base, transport: custom(node) });
    const input = baseInput();
    const m = mockApi({
      'POST /launches': { status: 201, body: launchResponse(input) },
      'POST /launches/lch_test_1/submitted': {
        status: 422,
        body: { error: { code: 'CREATOR_MISMATCH', message: 'Sent by another wallet.', requestId: 'r' } },
      },
      'GET /launches/lch_test_1': { body: live },
    });
    const revvy = new Revvy({ apiKey: API_KEY, fetch: m.fetch });
    const out = await revvy.launch(input, wallet, { imageUrl: IMAGE_URL });
    expect(out.reportError?.code).toBe('CREATOR_MISMATCH');
    expect(out.result).toMatchObject({ status: 'live' });
  });
});
