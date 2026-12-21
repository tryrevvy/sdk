import { type Address, zeroAddress } from 'viem';
import { aeroClPoolOracleAbi, meanTick } from '../aero-cl-twap.js';
import type { VenueReader } from './types.js';

export const getPoolAbi = (paramType: 'int24' | 'uint24') =>
  [
    {
      type: 'function',
      name: 'getPool',
      stateMutability: 'view',
      inputs: [
        { name: 'tokenA', type: 'address' },
        { name: 'tokenB', type: 'address' },
        { name: 'param', type: paramType },
      ],
      outputs: [{ name: 'pool', type: 'address' }],
    },
  ] as const;

/** Batched `getPool` over one ABI; a failed read throws, a missing pool is `null`. */
export async function readPools(
  reader: VenueReader,
  abi: ReturnType<typeof getPoolAbi>,
  candidates: readonly { factory: Address; tokenA: Address; tokenB: Address; param: number }[],
): Promise<(Address | null)[]> {
  if (candidates.length === 0) return [];
  const res = await reader.multicall({
    allowFailure: true,
    contracts: candidates.map((c) => ({
      address: c.factory,
      abi,
      functionName: 'getPool',
      args: [c.tokenA, c.tokenB, c.param],
    })),
  });
  return res.map((r) => {
    if (r.status !== 'success') throw new Error('pool lookup failed');
    const pool = r.result as unknown as Address;
    return pool === zeroAddress ? null : pool;
  });
}

/** Uniswap v3, Pancake v3 and Slipstream pools share `observe`; the mean tick over the window comes from two readings. */
export async function readTwapTick(
  reader: VenueReader,
  pool: Address,
  windowSeconds: number,
): Promise<number> {
  const [cumulatives] = (await reader.readContract({
    address: pool,
    abi: aeroClPoolOracleAbi,
    functionName: 'observe',
    args: [[windowSeconds, 0]],
  })) as unknown as readonly [readonly bigint[], readonly bigint[]];
  const [then, now] = cumulatives;
  if (then === undefined || now === undefined) throw new Error('pool oracle returned no readings');
  return meanTick(then, now, windowSeconds);
}

/** Fee tiers are whole numbers in hundredths of a bip below 100%. */
export function assertFeeTier(param: number): void {
  if (!Number.isInteger(param) || param <= 0 || param >= 1_000_000) throw new Error('bad pool fee');
}
