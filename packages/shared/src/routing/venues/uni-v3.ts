import { externalPoolDesc, V5_SWAP_TYPE } from '../v5-route.js';
import { assertFeeTier, getPoolAbi, readPools, readTwapTick } from './shared.js';
import type { VenueModule } from './types.js';

export const UNI_V3_FEE_TIERS: readonly number[] = [100, 500, 3_000, 10_000];

export const uniV3Venue: VenueModule = {
  kind: 'uni-v3',
  candidateParams: async () => [...UNI_V3_FEE_TIERS],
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
