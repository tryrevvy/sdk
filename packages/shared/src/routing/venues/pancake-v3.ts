import { externalPoolDesc, V5_SWAP_TYPE } from '../v5-route.js';
import { assertFeeTier, getPoolAbi, readPools, readTwapTick } from './shared.js';
import type { VenueModule } from './types.js';

export const PANCAKE_V3_FEE_TIERS: readonly number[] = [100, 500, 2_500, 10_000];

/** Pancake v3 pools are Uniswap v3 forks: the adapter takes them under the Uniswap v3 swap type with the pool's fee. */
export const pancakeV3Venue: VenueModule = {
  kind: 'pancake-v3',
  candidateParams: async () => [...PANCAKE_V3_FEE_TIERS],
  getPools: (reader, candidates) => readPools(reader, getPoolAbi('uint24'), candidates),
  assertParam: assertFeeTier,
  encodeHop: (h) =>
    externalPoolDesc({
      swapType: V5_SWAP_TYPE.uniswapV3,
      tokenIn: h.tokenIn,
      tokenOut: h.tokenOut,
      pool: h.pool,
      fee: h.param,
      tickSpacing: 0,
    }),
  twapTick: readTwapTick,
};
