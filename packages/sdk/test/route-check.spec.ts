import {
  CLANKER_V5,
  encodeV5Route,
  externalPoolDesc,
  LAUNCH_DEV_BUY_SLIPPAGE_BPS,
  V5_SWAP_TYPE,
  v4HookDesc,
} from '@revvy/shared';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  API_DEV_BUY_SLIPPAGE_BPS,
  assertPreparedLaunchOnChain,
  checkPreparedLaunchOnChain,
  DEFAULT_DEV_BUY_PRICE_MOVE_BPS,
  MIN_DEV_BUY_PRICE_MOVE_BPS,
} from '../src/route-check.js';
import {
  fakeClient,
  OUT,
  POOL,
  ROGUE_FACTORY,
  route,
  THIN_POOL,
  UNI_FACTORY,
  USDC,
  usdcLaunch,
} from './chain-fake.js';
import { CREATOR, preparedLaunch, TOKEN } from './fixtures.js';

const reasonsOf = (r: Awaited<ReturnType<typeof checkPreparedLaunchOnChain>>) =>
  r.ok ? [] : r.mismatches.map((m) => m.reason);
const messagesOf = (r: Awaited<ReturnType<typeof checkPreparedLaunchOnChain>>) =>
  r.ok ? '' : r.mismatches.map((m) => m.message).join(' ');

describe('the on-chain check of a dev buy on a non-ETH pair', () => {
  it('passes a route through a pool the venue registry trusts, with a minimum within 5% of the simulated buy', async () => {
    const { client } = fakeClient();
    await expect(
      checkPreparedLaunchOnChain(usdcLaunch(), { account: CREATOR, publicClient: client }),
    ).resolves.toEqual({ ok: true });
    await expect(
      checkPreparedLaunchOnChain(usdcLaunch({ shape: 'v2' }), { account: CREATOR, publicClient: client }),
    ).resolves.toEqual({ ok: true });
  });

  it('reads nothing for a launch without such a dev buy, and needs no client', async () => {
    const { client, reads } = fakeClient();
    await expect(checkPreparedLaunchOnChain(preparedLaunch(), { account: CREATOR })).resolves.toEqual({
      ok: true,
    });
    await expect(
      checkPreparedLaunchOnChain(preparedLaunch(), { account: CREATOR, publicClient: client }),
    ).resolves.toEqual({ ok: true });
    expect(reads).toEqual([]);
  });

  it('refuses without a public client, saying what to pass', async () => {
    const result = await checkPreparedLaunchOnChain(usdcLaunch(), { account: CREATOR });
    expect(reasonsOf(result)).toEqual(['dev-buy-route']);
    expect(messagesOf(result)).toMatch(/publicClient/);
  });

  const unverified: [string, () => ReturnType<typeof fakeClient>, ReturnType<typeof usdcLaunch>?][] = [
    [
      'a pool whose factory the registry does not trust',
      () => fakeClient({ factories: { [POOL]: ROGUE_FACTORY } }),
    ],
    ['a factory the registry blocked', () => fakeClient({ blocked: new Set([UNI_FACTORY]) })],
    ['a pool its factory does not list for the hop', () => fakeClient({ listed: THIN_POOL })],
    ['a pool its factory has none for', () => fakeClient({ listed: null })],
    ['a pool that cannot be read', () => fakeClient({ factories: {} })],
    ['a public client on another chain', () => fakeClient({ chainId: 1 })],
    ['a launch that fails when simulated', () => fakeClient({ simulation: 'reverts' })],
    ['a client that cannot simulate', () => fakeClient({ simulation: 'unsupported' })],
    [
      'a hop encoded with another fee than its pool',
      () => fakeClient(),
      usdcLaunch({ route: route(POOL, 3_000) }),
    ],
    [
      'a route that does not start at WETH',
      () => fakeClient(),
      usdcLaunch({
        route: encodeV5Route([
          externalPoolDesc({
            swapType: V5_SWAP_TYPE.uniswapV3,
            tokenIn: getAddress('0x000000000000000000000000000000000000dEaD'),
            tokenOut: USDC,
            pool: POOL,
            fee: 500,
            tickSpacing: 0,
          }),
          v4HookDesc({ quoteIn: USDC, token: TOKEN, tickSpacing: 200, hook: getAddress(CLANKER_V5.hook) }),
        ]),
      }),
    ],
    [
      'an original-factory call, whose price only the API quoted',
      () => fakeClient(),
      usdcLaunch({ shape: 'v1' }),
    ],
  ];

  it.each(unverified)('refuses %s', async (_name, make, prepared) => {
    const { client } = make();
    const result = await checkPreparedLaunchOnChain(prepared ?? usdcLaunch(), {
      account: CREATOR,
      publicClient: client,
    });
    expect(reasonsOf(result)).toEqual(['dev-buy-route']);
    // a provider's error text (its URL, its key) never reaches the message
    expect(messagesOf(result)).not.toContain('rpc.example');
  });

  it("holds the API's fixed minimum to the one the API itself sets", () => {
    expect(API_DEV_BUY_SLIPPAGE_BPS).toBe(LAUNCH_DEV_BUY_SLIPPAGE_BPS);
    expect(API_DEV_BUY_SLIPPAGE_BPS + DEFAULT_DEV_BUY_PRICE_MOVE_BPS).toBe(500);
  });

  it('refuses a minimum more than 5% below what the launch buys now, or below a stricter bound', async () => {
    const { client } = fakeClient();
    const low = usdcLaunch({ minOut: (OUT * 94n) / 100n });
    expect(
      reasonsOf(await checkPreparedLaunchOnChain(low, { account: CREATOR, publicClient: client })),
    ).toEqual(['dev-buy']);
    // the price moved 1.5% since the API's quote: its 3% minimum now sits about 4.5% below the simulated buy, inside
    // the default 2-point move and outside a 1-point one
    const moved = fakeClient({ out: (OUT * 10_000n) / 9_850n }).client;
    await expect(
      checkPreparedLaunchOnChain(usdcLaunch(), { account: CREATOR, publicClient: moved }),
    ).resolves.toEqual({ ok: true });
    const strict = { account: CREATOR, publicClient: moved, devBuyPriceMoveBps: MIN_DEV_BUY_PRICE_MOVE_BPS };
    expect(reasonsOf(await checkPreparedLaunchOnChain(usdcLaunch(), strict))).toEqual(['dev-buy']);
    // the API quoted a tiny output and a minimum to match: the chain says the buy is worth far more
    const tiny = usdcLaunch({ minOut: 1n });
    await expect(
      assertPreparedLaunchOnChain(tiny, { account: CREATOR, publicClient: client }),
    ).rejects.toMatchObject({
      code: 'PREPARED_TX_MISMATCH',
    });
  });

  it("allows the price move the caller asked for on top of the API's fixed 3% minimum", async () => {
    const { client } = fakeClient();
    const asked = (devBuyPriceMoveBps: number) => ({
      account: CREATOR,
      publicClient: client,
      devBuyPriceMoveBps,
    });
    const at = (bps: bigint) => usdcLaunch({ minOut: (OUT * (10_000n - bps)) / 10_000n });
    // a 1% move asked: up to 4% below passes, more is refused
    await expect(checkPreparedLaunchOnChain(at(400n), asked(100))).resolves.toEqual({ ok: true });
    expect(reasonsOf(await checkPreparedLaunchOnChain(at(410n), asked(100)))).toEqual(['dev-buy']);
    // a 3% move asked is not refused at 6% below, which the default 2% move would refuse
    await expect(checkPreparedLaunchOnChain(at(600n), asked(300))).resolves.toEqual({ ok: true });
    expect(
      reasonsOf(await checkPreparedLaunchOnChain(at(600n), { account: CREATOR, publicClient: client })),
    ).toEqual(['dev-buy']);
    const refused = messagesOf(await checkPreparedLaunchOnChain(at(800n), asked(300)));
    expect(refused).toContain('6%');
    expect(refused).toContain('`devBuyPriceMoveBps`');
    // the largest move leaves no bound at all
    await expect(checkPreparedLaunchOnChain(at(9_000n), asked(9_700))).resolves.toEqual({ ok: true });
  });

  it("holds the minimum to the caller's own floor", async () => {
    const { client } = fakeClient();
    const floor = String(OUT);
    const result = await checkPreparedLaunchOnChain(usdcLaunch({ floor }), {
      account: CREATOR,
      publicClient: client,
    });
    expect(reasonsOf(result)).toEqual(['dev-buy']);
  });

  it('refuses a price move under 1%, above what the API leaves, or not a whole number of bps', async () => {
    const { client } = fakeClient();
    for (const devBuyPriceMoveBps of [-1, 0, 50, 99, 150.5, 9_701, 10_000]) {
      const result = await checkPreparedLaunchOnChain(usdcLaunch(), {
        account: CREATOR,
        publicClient: client,
        devBuyPriceMoveBps,
      });
      expect(reasonsOf(result), String(devBuyPriceMoveBps)).toEqual(['dev-buy']);
      expect(messagesOf(result)).toContain(
        '`devBuyPriceMoveBps` must be a whole number of bps from 100 to 9700',
      );
    }
  });
});
