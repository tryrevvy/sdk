import { externalPoolDesc, V5_SWAP_TYPE } from '../v5-route.js';
import { getPoolAbi, readPools, readTwapTick } from './shared.js';
import type { VenueModule } from './types.js';

const factoryAbi = [
  ...getPoolAbi('int24'),
  {
    type: 'function',
    name: 'tickSpacings',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'int24[]' }],
  },
] as const;

/**
 * Aerodrome Slipstream. The fee is read by the adapter from the pool's factory, so the hop carries the pool address and
 * its tick spacing only: the older factories and the pool-fee factory encode alike.
 */
export const aeroClVenue: VenueModule = {
  kind: 'aero-cl',
  async candidateParams(reader, factory) {
    const spacings = await reader.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: 'tickSpacings',
    });
    return spacings.map(Number);
  },
  getPools: (reader, candidates) => readPools(reader, getPoolAbi('int24'), candidates),
  assertParam(param) {
    if (!Number.isInteger(param) || param <= 0) throw new Error('bad tick spacing');
  },
  encodeHop: (h) =>
    externalPoolDesc({
      swapType: V5_SWAP_TYPE.aerodromeCl,
      tokenIn: h.tokenIn,
      tokenOut: h.tokenOut,
      pool: h.pool,
      fee: 0,
      tickSpacing: h.param,
    }),
  twapTick: readTwapTick,
};
