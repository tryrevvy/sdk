import {
  type Address,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  type Hex,
  zeroAddress,
} from 'viem';

/**
 * `swapType` values of Clanker's launch-buy adapter (`V5SwapDesc`). Pancake v3 pools use the Uniswap v3 type (the adapter
 * rejects its own Pancake type 3 as an unsupported route) and so does the Aerodrome pool-fee factory's pool, which is
 * encoded like every other Aerodrome pool.
 */
export const V5_SWAP_TYPE = { uniswapV3: 1, uniswapV4: 2, aerodromeCl: 4 } as const;

/** The adapter walks at most four hops (`MAX_HOPS`) and the factory takes at most 4,096 bytes of route data. */
export const V5_MAX_ROUTE_HOPS = 4;
export const V5_MAX_ROUTE_BYTES = 4_096;

/** One hop of the launch-buy adapter route, field for field as the adapter decodes it. */
export interface V5SwapDesc {
  swapType: number;
  tokenIn: Address;
  tokenOut: Address;
  poolAddress: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
  hookData: Hex;
}

const V5_SWAP_DESC_ARRAY = [
  {
    type: 'tuple[]',
    components: [
      { name: 'swapType', type: 'uint8' },
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'poolAddress', type: 'address' },
      { name: 'fee', type: 'uint24' },
      { name: 'tickSpacing', type: 'int24' },
      { name: 'hooks', type: 'address' },
      { name: 'hookData', type: 'bytes' },
    ],
  },
] as const;

/** An external pool hop: the adapter reads nothing else from `hooks` and `hookData`, which stay empty. */
export function externalPoolDesc(p: {
  swapType: number;
  tokenIn: Address;
  tokenOut: Address;
  pool: Address;
  fee: number;
  tickSpacing: number;
}): V5SwapDesc {
  return {
    swapType: p.swapType,
    tokenIn: getAddress(p.tokenIn),
    tokenOut: getAddress(p.tokenOut),
    poolAddress: getAddress(p.pool),
    fee: p.fee,
    tickSpacing: p.tickSpacing,
    hooks: zeroAddress,
    hookData: '0x',
  };
}

/** The last hop: the quote into the new token through Clanker's v5 hook (`poolAddress` and `fee` stay zero). */
export function v4HookDesc(p: {
  quoteIn: Address;
  token: Address;
  tickSpacing: number;
  hook: Address;
}): V5SwapDesc {
  return {
    swapType: V5_SWAP_TYPE.uniswapV4,
    tokenIn: getAddress(p.quoteIn),
    tokenOut: getAddress(p.token),
    poolAddress: zeroAddress,
    fee: 0,
    tickSpacing: p.tickSpacing,
    hooks: getAddress(p.hook),
    hookData: '0x',
  };
}

export function encodeV5Route(descs: readonly V5SwapDesc[]): Hex {
  return encodeAbiParameters(V5_SWAP_DESC_ARRAY, [descs.map((d) => ({ ...d }))]);
}

export function decodeV5Route(data: Hex): V5SwapDesc[] {
  const [descs] = decodeAbiParameters(V5_SWAP_DESC_ARRAY, data);
  return descs.map((d) => ({ ...d }));
}
