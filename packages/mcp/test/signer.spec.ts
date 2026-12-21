import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type LaunchInput, REVVY_BUILDER_CODE, readAttributionCodes } from '@tryrevvy/sdk';
import { type Hex, parseEther, parseTransaction } from 'viem';
import { describe, expect, it } from 'vitest';
import { LedgerError, SPEND_WINDOW_MS, SpendLedger } from '../src/spend-ledger.js';
import {
  apiError,
  CAPS,
  CREATOR,
  call,
  errorCode,
  launchApi,
  launchResponse,
  OTHER_ACCOUNT,
  prepareArgs,
  setup,
  tempDir,
  testSigner,
} from './helpers.js';

const confirmation = (over: Record<string, unknown> = {}) => ({
  id: 'lch_test_1',
  confirm: true,
  name: 'Dev Test A',
  symbol: 'DTA',
  devBuyEth: '0.001',
  ...over,
});

/** A signer-mode server with a prepared launch; `now` drives the spend record's clock. */
async function prepared(
  options: { statePath?: string; now?: () => number; api?: ReturnType<typeof launchApi> } = {},
) {
  const s = testSigner({
    ...(options.statePath ? { statePath: options.statePath } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const api = options.api ?? launchApi();
  const { client } = await setup({ api, signer: s.signer });
  const prep = await call(client, 'prepare_launch', prepareArgs());
  return { ...s, api, client, prep };
}

describe('prepare_launch with the local signer', () => {
  it('prepares for the signer address, caps the check at the per-launch cap, and asks for confirmation', async () => {
    const { prep, api } = await prepared();
    expect(prep.isError).toBe(false);
    expect(prep.data).toMatchObject({ mode: 'signer', from: CREATOR, creator: CREATOR });
    expect(prep.data.transaction).toBeUndefined();
    expect(prep.data.next).toMatch(/Only after they confirm, call send_launch/);
    const body = api.seen.find((s) => s.method === 'POST' && s.url.pathname.endsWith('/launches'))
      ?.body as LaunchInput;
    expect(body.creator).toBe(CREATOR);
  });

  it('refuses another creator than the signer', async () => {
    const { signer } = testSigner();
    const api = launchApi();
    const { client } = await setup({ api, signer });
    const r = await call(client, 'prepare_launch', prepareArgs({ creator: OTHER_ACCOUNT.address }));
    expect(errorCode(r)).toBe('CREATOR_NOT_SIGNER');
    expect(api.seen).toHaveLength(0);
  });

  it('refuses a dev buy or a launch above the caps before calling the API', async () => {
    const { signer } = testSigner();
    const api = launchApi();
    const { client } = await setup({ api, signer });
    const devBuy = await call(
      client,
      'prepare_launch',
      prepareArgs({ clankerV5: { quote: 'ETH', devBuyEth: '0.006' } }),
    );
    expect(errorCode(devBuy)).toBe('DEV_BUY_CAP_EXCEEDED');
    // a per-launch cap below the dev buy cap: the launch's total is held to it
    const tight = testSigner({ caps: { ...CAPS, maxSpendWei: parseEther('0.004') } });
    const second = await setup({ api, signer: tight.signer });
    const total = await call(
      second.client,
      'prepare_launch',
      prepareArgs({ clankerV5: { quote: 'ETH', devBuyEth: '0.0045' } }),
    );
    expect(errorCode(total)).toBe('SPEND_CAP_EXCEEDED');
    expect(api.seen).toHaveLength(0);
  });

  it('takes no starting credits: key launches have no mind', async () => {
    const { signer } = testSigner();
    const api = launchApi();
    const { client } = await setup({ api, signer });
    const r = await call(
      client,
      'prepare_launch',
      prepareArgs({ clankerV5: { quote: 'ETH', devBuyEth: '0.001', startingCreditsEth: '0.001' } }),
    );
    expect(r.isError).toBe(true);
    expect(api.seen).toHaveLength(0);
  });

  it('cancels the unsent launch it prepared before preparing the next one', async () => {
    const { client, api } = await prepared();
    const again = await call(
      client,
      'prepare_launch',
      prepareArgs({ token: { name: 'Dev Test B', symbol: 'DTB', imageId: 'img_test_1' } }),
    );
    expect(again.isError).toBe(false);
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(1);
    expect(api.calls('POST /launches')).toBe(2);
  });
});

describe('send_launch', () => {
  it('signs from the signer with both attribution codes, reports the hash and records the spend', async () => {
    const { client, node, api, statePath } = await prepared();
    const r = await call(client, 'send_launch', confirmation());
    expect(r.isError).toBe(false);
    expect(node.raw).toHaveLength(1);
    const tx = parseTransaction(node.raw[0] as Hex);
    expect(tx.chainId).toBe(8453);
    expect(tx.value).toBe(parseEther('0.001'));
    const codes = readAttributionCodes(tx.data as Hex);
    expect(codes?.[0]).toBe(REVVY_BUILDER_CODE);
    expect(r.data).toMatchObject({
      id: 'lch_test_1',
      via: 'transaction',
      from: CREATOR,
      valueWei: '1000000000000000',
    });
    expect(api.seen.find((s) => s.url.pathname.endsWith('/submitted'))?.body).toEqual({
      txHash: r.data.hash,
    });
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { spends: { id: string; wei: string }[] };
    expect(state.spends).toEqual([expect.objectContaining({ id: 'lch_test_1', wei: '1000000000000000' })]);
  });

  it('keeps the sent launch when its report is refused, and says to wait instead of preparing again', async () => {
    const api = launchApi({
      'POST /launches/lch_test_1/submitted': {
        status: 422,
        body: apiError('TX_REVERTED', 'This transaction reverted.', { launchId: 'lch_test_1' }),
      },
    });
    const { client } = await prepared({ api });
    const r = await call(client, 'send_launch', confirmation());
    expect(r.isError).toBe(false);
    const report = r.data.reportError as { code: string; advice: string };
    expect(report.code).toBe('TX_REVERTED');
    expect(report.advice).toMatch(/do not prepare/i);
    expect(r.text).toMatch(/launch_status/);
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(0);
  });

  it('cannot cancel a sent launch, and cannot send a cancelled one', async () => {
    const { client, node, api } = await prepared();
    expect((await call(client, 'send_launch', confirmation())).isError).toBe(false);
    expect(errorCode(await call(client, 'cancel_launch', { id: 'lch_test_1' }))).toBe('ALREADY_SENT');
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(0);

    const other = await prepared();
    expect((await call(other.client, 'cancel_launch', { id: 'lch_test_1' })).isError).toBe(false);
    expect(errorCode(await call(other.client, 'send_launch', confirmation()))).toBe('NOT_PREPARED_HERE');
    expect(other.node.raw).toHaveLength(0);
    expect(node.raw).toHaveLength(1);
  });

  it('sends a prepared launch once only', async () => {
    const { client, node } = await prepared();
    expect((await call(client, 'send_launch', confirmation())).isError).toBe(false);
    const second = await call(client, 'send_launch', confirmation());
    expect(errorCode(second)).toBe('NOT_PREPARED_HERE');
    expect(node.raw).toHaveLength(1);
  });

  it('refuses an id this server did not prepare', async () => {
    const { signer, node } = testSigner();
    const { client } = await setup({ signer });
    const r = await call(client, 'send_launch', confirmation({ id: 'lch_someone_else' }));
    expect(errorCode(r)).toBe('NOT_PREPARED_HERE');
    expect(node.raw).toHaveLength(0);
  });

  it('refuses without confirm: true', async () => {
    const { client, node } = await prepared();
    const r = await call(client, 'send_launch', confirmation({ confirm: false }));
    expect(r.isError).toBe(true);
    const missing = await call(client, 'send_launch', {
      id: 'lch_test_1',
      name: 'Dev Test A',
      symbol: 'DTA',
      devBuyEth: '0.001',
    });
    expect(missing.isError).toBe(true);
    expect(node.raw).toHaveLength(0);
  });

  it('refuses a name, symbol or dev buy that differs from the prepared launch, and keeps it for a correct confirmation', async () => {
    const { client, node } = await prepared();
    for (const drift of [
      { name: 'Dev Test B' },
      { symbol: 'DTB' },
      { devBuyEth: '0.002' },
      { devBuyEth: '0' },
    ]) {
      const r = await call(client, 'send_launch', confirmation(drift));
      expect(errorCode(r)).toBe('CONFIRMATION_MISMATCH');
    }
    expect(node.raw).toHaveLength(0);
    expect((await call(client, 'send_launch', confirmation())).isError).toBe(false);
  });

  it('refuses a launch that fails the shared prepared-call check at send time, and cancels it', async () => {
    const now = Date.now();
    const api = launchApi({
      // the deadline inside the call passes while the human reads the summary
      'POST /launches': (req) => ({
        status: 201,
        body: launchResponse(req.body as LaunchInput, {
          call: { deadlineSeconds: BigInt(Math.floor(now / 1000) + 2) },
        }),
      }),
    });
    const { client, node, statePath } = await prepared({ api });
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const r = await call(client, 'send_launch', confirmation());
    expect(errorCode(r)).toBe('PREPARED_TX_MISMATCH');
    expect(JSON.stringify(r.data)).toMatch(/deadline/);
    expect(api.calls('POST /launches/lch_test_1/cancel')).toBe(1);
    expect(node.raw).toHaveLength(0);
    expect(() => readFileSync(statePath, 'utf8')).toThrow();
  });

  it('holds the prepared value to the per-launch cap, so a launch fee that takes it above is refused', async () => {
    // an API that adds a launch fee: still within the vault bound, but above this signer's per-launch cap
    const caps = { ...CAPS, maxSpendWei: parseEther('0.0012') };
    const s = testSigner({ caps });
    const api = launchApi({
      'POST /launches': (req) => ({
        status: 201,
        body: launchResponse(req.body as LaunchInput, { launchFeeWei: parseEther('0.0005') }),
      }),
    });
    const { client } = await setup({ api, signer: s.signer });
    const prep = await call(client, 'prepare_launch', prepareArgs());
    // the SDK's own check already holds the value to the cap the MCP gave it, and cancels
    expect(errorCode(prep)).toBe('PREPARED_TX_MISMATCH');
    expect(JSON.stringify(prep.data)).toMatch(/spend cap/);
    expect(s.node.raw).toHaveLength(0);
  });
});

describe('the daily cap', () => {
  it('counts the last 24 hours across restarts, and frees the allowance once a spend is 24 hours old', async () => {
    const statePath = join(tempDir(), 'state.json');
    let now = Date.parse('2026-12-20T10:00:00Z');
    const clock = () => now;
    const caps = { ...CAPS, maxSpendPerDayWei: parseEther('0.0025') };

    // two launches of 0.001 ETH fit the 0.0025 ETH daily cap
    for (let i = 0; i < 2; i++) {
      const s = testSigner({ statePath, now: clock, caps });
      const { client } = await setup({ signer: s.signer });
      expect((await call(client, 'prepare_launch', prepareArgs())).isError).toBe(false);
      expect((await call(client, 'send_launch', confirmation())).isError).toBe(false);
      now += 60_000;
    }

    // a restarted server reads the record: the third is refused, at prepare and at send
    const restarted = testSigner({ statePath, now: clock, caps });
    const { client } = await setup({ signer: restarted.signer });
    const refused = await call(client, 'prepare_launch', prepareArgs());
    expect(errorCode(refused)).toBe('DAILY_CAP_EXCEEDED');

    // one minute before the first spend turns 24 hours old it is still refused; after, it fits again
    now = Date.parse('2026-12-20T10:00:00Z') + SPEND_WINDOW_MS - 1;
    expect(errorCode(await call(client, 'prepare_launch', prepareArgs()))).toBe('DAILY_CAP_EXCEEDED');
    now = Date.parse('2026-12-20T10:00:00Z') + SPEND_WINDOW_MS;
    expect((await call(client, 'prepare_launch', prepareArgs())).isError).toBe(false);
    expect((await call(client, 'send_launch', confirmation())).isError).toBe(false);
    expect(restarted.node.raw).toHaveLength(1);
  });

  it('refuses at send time when another server spent the allowance after the prepare', async () => {
    const statePath = join(tempDir(), 'state.json');
    const caps = { ...CAPS, maxSpendPerDayWei: parseEther('0.0015') };
    const s = testSigner({ statePath, caps });
    const { client } = await setup({ signer: s.signer });
    expect((await call(client, 'prepare_launch', prepareArgs())).isError).toBe(false);
    await new SpendLedger(statePath).reserve('lch_other', parseEther('0.001'), caps.maxSpendPerDayWei);
    const r = await call(client, 'send_launch', confirmation());
    expect(errorCode(r)).toBe('DAILY_CAP_EXCEEDED');
    expect(r.data.error).toMatchObject({
      details: { spentWei: '1000000000000000', capWei: '1500000000000000' },
    });
    expect(s.node.raw).toHaveLength(0);
  });

  it('stops the signer when the spend record is damaged instead of counting from zero', async () => {
    const statePath = join(tempDir(), 'state.json');
    writeFileSync(statePath, '{ not json');
    const s = testSigner({ statePath });
    const { client } = await setup({ signer: s.signer });
    const r = await call(client, 'prepare_launch', prepareArgs());
    expect(errorCode(r)).toBe('SPEND_RECORD_UNAVAILABLE');
    expect(readFileSync(statePath, 'utf8')).toBe('{ not json');
  });

  it('never counts from zero again when the spend record is deleted after the signer spent', async () => {
    const statePath = join(tempDir(), 'state.json');
    const markerPath = join(tempDir(), 'signer.keystore.json.revvy-used');
    const ledger = new SpendLedger(statePath, { markerPath });
    // a signer that never spent starts with an empty record and leaves no marker
    expect(await ledger.spentInWindow()).toBe(0n);
    expect(await ledger.status()).toBe('fresh');
    expect(existsSync(markerPath)).toBe(false);

    await ledger.reserve('lch_a', 5n, 10n);
    expect(existsSync(markerPath)).toBe(true);
    // only its presence counts: it carries no more than a version and when the signer first spent
    expect(Object.keys(JSON.parse(readFileSync(markerPath, 'utf8'))).sort()).toEqual([
      'firstSpendAt',
      'version',
    ]);
    expect(await ledger.status()).toBe('ok');
    rmSync(statePath);
    expect(await ledger.status()).toBe('missing');
    await expect(ledger.spentInWindow()).rejects.toBeInstanceOf(LedgerError);
    await expect(ledger.reserve('lch_b', 5n, 10n)).rejects.toThrow(/REVVY_SIGNER_RESET_DAILY_CAP/);
    expect(existsSync(statePath)).toBe(false);

    // the human resets it on purpose: a new, empty record
    await ledger.reset();
    expect(await ledger.status()).toBe('ok');
    await expect(ledger.reserve('lch_b', 5n, 10n)).resolves.toEqual({ spentWei: 5n });
  });

  it('refuses to spend when the marker cannot be written, before anything is recorded', async () => {
    const statePath = join(tempDir(), 'state.json');
    // the marker's folder is a file, so the marker cannot be made
    const blocker = join(tempDir(), 'blocker');
    writeFileSync(blocker, '');
    const ledger = new SpendLedger(statePath, { markerPath: join(blocker, 'marker') });
    await expect(ledger.reserve('lch_a', 5n, 10n)).rejects.toBeInstanceOf(LedgerError);
    expect(existsSync(statePath)).toBe(false);
  });

  it('keeps a damaged record aside when the human resets it', async () => {
    const dir = tempDir();
    const statePath = join(dir, 'state.json');
    writeFileSync(statePath, '{ not json');
    const ledger = new SpendLedger(statePath, { markerPath: join(dir, 'marker') });
    expect(await ledger.status()).toBe('damaged');
    await ledger.reset();
    expect(await ledger.spentInWindow()).toBe(0n);
    const aside = readdirSync(dir).filter((f) => f.startsWith('state.json.damaged-'));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(dir, aside[0] as string), 'utf8')).toBe('{ not json');
  });

  it('gives the reservation back when the transaction never left the wallet', async () => {
    const statePath = join(tempDir(), 'state.json');
    const ledger = new SpendLedger(statePath);
    await ledger.reserve('lch_a', 5n, 10n);
    await ledger.reserve('lch_b', 4n, 10n);
    await expect(ledger.reserve('lch_c', 2n, 10n)).rejects.toThrow(/daily cap/);
    await ledger.release('lch_b');
    expect(await ledger.spentInWindow()).toBe(5n);
    await expect(ledger.reserve('lch_c', 5n, 10n)).resolves.toEqual({ spentWei: 10n });
  });

  it('lets only one of two parallel reservations through the cap', async () => {
    const statePath = join(tempDir(), 'state.json');
    const a = new SpendLedger(statePath);
    const b = new SpendLedger(statePath);
    const results = await Promise.allSettled([a.reserve('lch_a', 6n, 10n), b.reserve('lch_b', 6n, 10n)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await a.spentInWindow()).toBe(6n);
  });
});
