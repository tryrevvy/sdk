import { buildDevBuyRoute, CLANKER_V5, VENUE_ORDINAL, venueRegistryAddress, WETH_BASE } from '@revvy/shared';
import { type Address, getAddress, type Hex } from 'viem';
import type { DevBuyRouteClient } from '../src/route-check.js';
import { baseInput, preparedLaunch, type ResponseOverrides, TOKEN } from './fixtures.js';

/** A made-up Base state for the on-chain check of a dev buy on the USDC pair: one Uniswap v3 pool Revvy trusts. */
export const USDC = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
export const UNI_FACTORY = getAddress('0x33128a8fC17869897dcE68Ed026d694621f6FDfD');
export const POOL = getAddress('0xd0b53D9277642d899DF5C87A3966A349A798F224');
export const THIN_POOL = getAddress('0x00000000000000000000000000000000000071a1');
export const ROGUE_FACTORY = getAddress('0x000000000000000000000000000000000000bad1');
const REGISTRY = venueRegistryAddress(8453) as Address;
export const DEV_BUY = 10n ** 15n;
/** what the launch buys when simulated on chain */
export const OUT = 1_000_000n * 10n ** 18n;

export const route = (pool: Address = POOL, fee = 500): Hex =>
  buildDevBuyRoute({
    quote: USDC,
    legs: [{ venue: 'uni-v3', factory: UNI_FACTORY, pool, tokenIn: WETH_BASE, tokenOut: USDC, param: fee }],
    token: TOKEN,
    tickSpacing: 200,
    hook: getAddress(CLANKER_V5.hook),
  }).routeData;

interface UsdcLaunch {
  minOut?: bigint;
  route?: Hex;
  shape?: 'v1' | 'v2' | 'v3';
  /** the caller's own floor (`clankerV5.devBuyMinOut`) */
  floor?: string;
}

/** A launch on the USDC pair with a dev buy, as asked. */
export const usdcInput = (o: UsdcLaunch = {}) =>
  baseInput({
    clankerV5: {
      quote: USDC,
      devBuyWei: String(DEV_BUY),
      ...(o.floor !== undefined ? { devBuyMinOut: o.floor } : {}),
    },
  });

/** The API's answer for it: a route through POOL and a minimum 3% below the quote, unless told otherwise. */
export const usdcResponse = (o: UsdcLaunch = {}): ResponseOverrides => ({
  call: {
    shape: o.shape ?? 'v3',
    quote: USDC,
    devBuyQuotedOut: OUT,
    devBuyMinOut: o.minOut ?? (OUT * 97n) / 100n,
    ...(o.shape === 'v1' ? {} : { devBuyRoute: o.route ?? route() }),
  },
});

export const usdcLaunch = (o: UsdcLaunch = {}) => preparedLaunch(usdcInput(o), usdcResponse(o));

export interface Chain {
  chainId?: number;
  /** pool → its factory */
  factories?: Record<string, Address>;
  /** factory → registry venue ordinal */
  venues?: Record<string, number>;
  /** factories a PAUSER blocked */
  blocked?: Set<string>;
  /** what `getPool` answers */
  listed?: Address | null;
  simulation?: 'ok' | 'reverts' | 'unsupported';
  out?: bigint;
}

/** A public client answering the reads the check makes, from a made-up chain state. */
export function fakeClient(c: Chain = {}) {
  const reads: string[] = [];
  const client = {
    getChainId: async () => c.chainId ?? 8453,
    readContract: async ({
      address,
      functionName,
      args,
    }: {
      address: Address;
      functionName: string;
      args?: unknown[];
    }) => {
      reads.push(functionName);
      if (functionName === 'factory') {
        const f = (c.factories ?? { [POOL]: UNI_FACTORY })[address];
        if (!f) throw new Error('execution reverted at https://rpc.example/key-123');
        return f;
      }
      if (address !== REGISTRY) throw new Error('unexpected read');
      const factory = String(args?.[0]);
      // like the registry: a blocked factory has no venue
      if (functionName === 'venueOf' && !c.blocked?.has(factory))
        return (c.venues ?? { [UNI_FACTORY]: VENUE_ORDINAL['uni-v3'] })[factory] ?? 0;
      if (functionName === 'venueOf') return 0;
      throw new Error(`unexpected ${functionName}`);
    },
    // the factory lists POOL for WETH/USDC at the 0.05% fee only
    multicall: async ({ contracts }: { contracts: { args: unknown[] }[] }) =>
      contracts.map((call) => {
        const found = c.listed !== undefined ? c.listed : call.args[2] === 500 ? POOL : null;
        return { status: 'success', result: found ?? '0x0000000000000000000000000000000000000000' };
      }),
    simulateCalls: async () => {
      if (c.simulation === 'unsupported')
        throw new Error('method eth_simulateV1 not found at https://rpc.example/key-123');
      if (c.simulation === 'reverts') return { results: [{ status: 'failure' }, { status: 'failure' }] };
      return { results: [{ status: 'success' }, { status: 'success', result: c.out ?? OUT }] };
    },
  };
  return { client: client as unknown as DevBuyRouteClient, reads };
}
