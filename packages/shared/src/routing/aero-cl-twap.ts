/**
 * Time-weighted prices from an Aerodrome Slipstream (CL) pool's own observation ring. The pool stores the running sum
 * of ticks, so the mean tick of a window is the difference of two cumulative readings over the window length.
 */

/** The two reads a TWAP needs; Slipstream pools share the Uniswap v3 oracle interface. */
export const aeroClPoolOracleAbi = [
  {
    type: 'function',
    name: 'observe',
    stateMutability: 'view',
    inputs: [{ name: 'secondsAgos', type: 'uint32[]' }],
    outputs: [
      { name: 'tickCumulatives', type: 'int56[]' },
      { name: 'secondsPerLiquidityCumulativeX128s', type: 'uint160[]' },
    ],
  },
  {
    type: 'function',
    name: 'slot0',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'sqrtPriceX96', type: 'uint160' },
      { name: 'tick', type: 'int24' },
      { name: 'observationIndex', type: 'uint16' },
      { name: 'observationCardinality', type: 'uint16' },
      { name: 'observationCardinalityNext', type: 'uint16' },
      { name: 'unlocked', type: 'bool' },
    ],
  },
] as const;

export const MIN_TICK = -887_272;
export const MAX_TICK = 887_272;

/** Mean tick over `windowSeconds`, rounded toward negative infinity like the pool library does. */
export function meanTick(cumulativeThen: bigint, cumulativeNow: bigint, windowSeconds: number): number {
  if (windowSeconds <= 0) throw new RangeError('TWAP window must be positive');
  const w = BigInt(windowSeconds);
  const delta = cumulativeNow - cumulativeThen;
  let tick = delta / w;
  if (delta < 0n && delta % w !== 0n) tick -= 1n;
  const t = Number(tick);
  if (t < MIN_TICK || t > MAX_TICK) throw new RangeError(`tick ${t} out of range`);
  return t;
}

const Q192 = 2n ** 192n;
// 1.0001 as a Q192 fixed-point ratio (10001 / 10000)
const TICK_BASE_Q192 = (10_001n * Q192) / 10_000n;

/** token1 raw units per token0 raw unit at `tick` (1.0001^tick), as Q192 fixed point. */
export function ratioQ192AtTick(tick: number): bigint {
  if (!Number.isInteger(tick) || tick < MIN_TICK || tick > MAX_TICK)
    throw new RangeError('tick out of range');
  let n = Math.abs(tick);
  let base = TICK_BASE_Q192;
  let acc = Q192;
  while (n > 0) {
    if (n & 1) acc = (acc * base) >> 192n;
    base = (base * base) >> 192n;
    n = Math.floor(n / 2);
  }
  return tick < 0 ? (Q192 * Q192) / acc : acc;
}

/**
 * Whole `quote` units priced in whole `other` units, 18-decimal fixed point, at `tick`. The pool orders its tokens by
 * address; `quoteIsToken0` says which side the quote asset is.
 */
export function quotePriceAtTick(args: {
  tick: number;
  quoteIsToken0: boolean;
  quoteDecimals: number;
  otherDecimals: number;
}): bigint {
  const ratio = ratioQ192AtTick(args.tick); // token1 raw per token0 raw
  const e = 18 + args.quoteDecimals - args.otherDecimals;
  if (args.quoteIsToken0)
    return e >= 0 ? (ratio * 10n ** BigInt(e)) / Q192 : ratio / (Q192 * 10n ** BigInt(-e));
  // quote is token1: other raw per quote raw is the inverse ratio
  return e >= 0 ? (Q192 * 10n ** BigInt(e)) / ratio : Q192 / (ratio * 10n ** BigInt(-e));
}
