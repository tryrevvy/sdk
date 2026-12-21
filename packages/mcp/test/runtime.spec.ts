import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from '@modelcontextprotocol/client';
import type { LaunchInput } from '@tryrevvy/sdk';
import { describe, expect, it } from 'vitest';
import { USDC, usdcResponse } from '../../sdk/test/chain-fake.js';
import { RAW_KEY_WARNING } from '../src/config.js';
import { createRuntime } from '../src/runtime.js';
import { SpendLedger } from '../src/spend-ledger.js';
import {
  API_KEY,
  apiError,
  type CallResult,
  CREATOR,
  call,
  chainNode,
  connect,
  launchApi,
  launchResponse,
  prepareArgs,
  SIGNER_KEY,
  TX_HASH,
  tempDir,
} from './helpers.js';

const KEYSTORE = fileURLToPath(new URL('./fixtures/signer.keystore.json', import.meta.url));
const PASSPHRASE = 'correct horse battery staple';
const RPC_URL = 'https://base.rpc.example.test/v2/provider-secret-0123456789';

const CAPS_ENV = {
  REVVY_MAX_SPEND_ETH: '0.01',
  REVVY_MAX_DEV_BUY_ETH: '0.005',
  REVVY_MAX_SPEND_ETH_PER_DAY: '0.02',
};

/** A runtime from `env`, with the mocked API and chain; every stderr line is kept. */
async function start(env: Record<string, string>, api = launchApi()) {
  const stderr: string[] = [];
  const node = chainNode();
  // the fixture keystore is used through a copy: a signer that spends writes its marker next to the keystore
  const vars: Record<string, string> = Object.assign(
    { REVVY_API_KEY: API_KEY, REVVY_STATE_FILE: join(tempDir(), 'state.json') },
    env,
  );
  if (vars.REVVY_SIGNER_KEYSTORE === KEYSTORE) {
    vars.REVVY_SIGNER_KEYSTORE = join(tempDir(), 'signer.keystore.json');
    copyFileSync(KEYSTORE, vars.REVVY_SIGNER_KEYSTORE);
  }
  const runtime = await createRuntime(vars, {
    stderr: (line) => stderr.push(line),
    homedir: tempDir(),
    version: '0.0.0-test',
    fetch: api.fetch,
    transport: node.transport,
  });
  if (!runtime.ok) throw new Error(runtime.error);
  const client = await connect(runtime.createServer());
  return { runtime, client, stderr, api, node };
}

const toolNames = async (client: Client) => (await client.listTools()).tools.map((t) => t.name).sort();

describe('the runtime', () => {
  it('runs unsigned without signer settings', async () => {
    const { runtime, client, stderr } = await start({});
    expect(runtime.mode).toBe('unsigned');
    expect(await toolNames(client)).not.toContain('send_launch');
    expect(stderr).toEqual([]);
  });

  it('refuses to start without an API key or with a malformed one, never showing it', async () => {
    const deps = { stderr: () => undefined, homedir: tempDir(), version: '0' };
    expect(await createRuntime({}, deps)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/REVVY_API_KEY/),
    });
    const bad = await createRuntime({ REVVY_API_KEY: 'rvy_live_notakey' }, deps);
    expect(bad).toMatchObject({ ok: false });
    expect(JSON.stringify(bad)).not.toContain('notakey');
  });

  it('opens the keystore signer with its caps and offers send_launch', async () => {
    const { runtime, client, stderr } = await start({
      REVVY_SIGNER_KEYSTORE: KEYSTORE,
      REVVY_SIGNER_PASSPHRASE: PASSPHRASE,
      ...CAPS_ENV,
    });
    expect(runtime.mode).toBe('signer');
    expect(runtime.signer?.address).toBe(CREATOR);
    expect(await toolNames(client)).toContain('send_launch');
    expect(stderr).toEqual([]);
  });

  it('leaves the signer tools out when a cap is missing, and says so', async () => {
    for (const missing of Object.keys(CAPS_ENV)) {
      const env: Record<string, string> = {
        REVVY_SIGNER_KEYSTORE: KEYSTORE,
        REVVY_SIGNER_PASSPHRASE: PASSPHRASE,
        ...CAPS_ENV,
      };
      delete env[missing];
      const { runtime, client, stderr } = await start(env);
      expect(runtime.mode).toBe('unsigned');
      expect(await toolNames(client)).not.toContain('send_launch');
      expect(stderr.join('\n')).toContain(missing);
      expect(client.getInstructions()).toContain(`The local signer is off: signer mode needs`);
    }
  });

  it('starts with the signer off when its spend record disappeared after it spent, and says how to reset', async () => {
    // a copy of the fixture keystore: the signer marks the keystore's folder once it spends
    const keystore = join(tempDir(), 'signer.keystore.json');
    copyFileSync(KEYSTORE, keystore);
    const statePath = join(tempDir(), 'state.json');
    const signerEnv = {
      REVVY_SIGNER_KEYSTORE: keystore,
      REVVY_SIGNER_PASSPHRASE: PASSPHRASE,
      REVVY_STATE_FILE: statePath,
      REVVY_MAX_SPEND_ETH: CAPS_ENV.REVVY_MAX_SPEND_ETH,
      REVVY_MAX_DEV_BUY_ETH: CAPS_ENV.REVVY_MAX_DEV_BUY_ETH,
      REVVY_MAX_SPEND_ETH_PER_DAY: CAPS_ENV.REVVY_MAX_SPEND_ETH_PER_DAY,
    };
    await new SpendLedger(statePath, { markerPath: `${keystore}.revvy-used` }).reserve('lch_a', 1n, 10n);
    expect(existsSync(`${keystore}.revvy-used`)).toBe(true);
    rmSync(statePath);

    const off = await start(signerEnv);
    expect(off.runtime.mode).toBe('unsigned');
    expect(await toolNames(off.client)).not.toContain('send_launch');
    expect(off.stderr.join('\n')).toMatch(/REVVY_SIGNER_RESET_DAILY_CAP=1/);
    expect(off.client.getInstructions()).toContain('The local signer is off');

    // the human resets it on purpose: the signer starts with a new record, and stderr says the cap counts from zero
    const reset = await start(Object.assign({}, signerEnv, { REVVY_SIGNER_RESET_DAILY_CAP: '1' }));
    expect(reset.runtime.mode).toBe('signer');
    expect(reset.stderr.join('\n')).toMatch(/counts from zero/);
    expect(JSON.parse(readFileSync(statePath, 'utf8'))).toEqual({ version: 1, spends: [] });
  });

  it('leaves the signer off on a wrong passphrase without printing it', async () => {
    const { runtime, stderr } = await start({
      REVVY_SIGNER_KEYSTORE: KEYSTORE,
      REVVY_SIGNER_PASSPHRASE: 'not the passphrase',
      ...CAPS_ENV,
    });
    expect(runtime.mode).toBe('unsigned');
    expect(stderr.join('\n')).toMatch(/passphrase is wrong/);
    expect(stderr.join('\n')).not.toContain('not the passphrase');
  });

  it('warns once on stderr for a raw signer key, never printing the key', async () => {
    const { runtime, client, stderr } = await start({ REVVY_SIGNER_KEY: SIGNER_KEY, ...CAPS_ENV });
    expect(runtime.mode).toBe('signer');
    // more servers and tool calls on the same runtime do not warn again
    await connect(runtime.createServer());
    await call(client, 'prepare_launch', prepareArgs());
    await call(client, 'send_launch', {
      id: 'lch_test_1',
      confirm: true,
      name: 'Dev Test A',
      symbol: 'DTA',
      devBuyEth: '0.001',
    });
    expect(stderr).toEqual([RAW_KEY_WARNING]);
    expect(stderr.join('\n')).not.toMatch(new RegExp(SIGNER_KEY.slice(2), 'i'));
  });
});

describe('a dev buy on a pair other than ETH', () => {
  it('is checked on chain through the RPC, and refused and cancelled when the route cannot be verified there', async () => {
    const api = launchApi({
      'POST /launches': (req) => ({
        status: 201,
        body: launchResponse(req.body as LaunchInput, usdcResponse()),
      }),
    });
    // the test node answers the chain id but no contract reads: nothing about the route can be verified
    const { client } = await start({}, api);
    const r = await call(
      client,
      'prepare_launch',
      prepareArgs({ creator: CREATOR, clankerV5: { quote: USDC, devBuyEth: '0.001' } }),
    );
    expect((r.data.error as { code?: string }).code).toBe('PREPARED_TX_MISMATCH');
    const mismatches = (r.data.error as { details?: { mismatches?: { reason: string }[] } }).details
      ?.mismatches;
    expect(mismatches?.map((m) => m.reason)).toEqual(['dev-buy-route']);
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(1);
  });
});

describe('secrets in tool answers', () => {
  const runs: { label: string; env: Record<string, string>; secrets: string[] }[] = [
    {
      label: 'keystore signer',
      env: {
        REVVY_SIGNER_KEYSTORE: KEYSTORE,
        REVVY_SIGNER_PASSPHRASE: PASSPHRASE,
        REVVY_RPC_URL: RPC_URL,
        ...CAPS_ENV,
      },
      secrets: [API_KEY, SIGNER_KEY, PASSPHRASE, RPC_URL],
    },
    {
      label: 'raw signer key',
      env: { REVVY_SIGNER_KEY: SIGNER_KEY, REVVY_RPC_URL: RPC_URL, ...CAPS_ENV },
      secrets: [API_KEY, SIGNER_KEY, RPC_URL],
    },
  ];

  it.each(runs)('never puts a secret in any result or error ($label)', async ({ env, secrets }) => {
    // an API that echoes the key it was sent, and every other secret, in its errors
    const echo = launchApi({
      'GET /quotes/clanker-v5': (req) => ({
        status: 400,
        body: apiError('VALIDATION_FAILED', `bad request with ${req.headers.authorization}`, {
          echo: req.headers.authorization,
        }),
      }),
      'GET /launchpads': {
        status: 403,
        body: apiError('FORBIDDEN', `upstream failed: ${secrets.join(' / ')}`),
      },
    });
    const { client } = await start(env, echo);
    const confirm = { id: 'lch_test_1', confirm: true, symbol: 'DTA', devBuyEth: '0.001' };
    const results: CallResult[] = [
      await call(client, 'list_pairs'),
      await call(client, 'list_programs'),
      await call(client, 'prepare_launch', prepareArgs()),
      await call(client, 'send_launch', { ...confirm, name: 'X' }),
      await call(client, 'send_launch', { ...confirm, name: 'Dev Test A' }),
      await call(client, 'launch_status', { id: 'lch_test_1' }),
      await call(client, 'report_launch_tx', { id: 'lch_test_1', txHash: TX_HASH }),
      // secrets the agent itself passes in come back redacted too
      await call(client, 'token_info', { address: SIGNER_KEY }),
      await call(client, 'upload_image', { path: KEYSTORE }),
      await call(client, 'cancel_launch', { id: SIGNER_KEY }),
    ];
    expect(results.filter((r) => r.isError)).toHaveLength(6);
    const all = JSON.stringify(results);
    expect(all).not.toMatch(/rvy_live_[0-9A-Za-z]{8,}/);
    for (const secret of secrets) {
      expect(all.toLowerCase()).not.toContain(secret.replace(/^0x/, '').toLowerCase());
    }
    expect(all).not.toContain('provider-secret-0123456789');
  });
});
