import type { Address, PublicClient } from 'viem';
import type { V5SwapDesc } from '../v5-route.js';

/**
 * Pool families a route hop can use. The order is the Solidity enum of the on-chain venue library (`NONE = 0` first):
 * a new kind is one module under `venues/` plus a library upgrade, never a change to the route code.
 */
export type VenueKind = 'aero-cl' | 'uni-v3' | 'pancake-v3';

/** One swap through one pool. `param` is the tick spacing (Aerodrome CL) or the fee in hundredths of a bip (Uniswap, Pancake). */
export interface RouteHop {
  venue: VenueKind;
  /** the factory that vouches for `pool` */
  factory: Address;
  pool: Address;
  tokenIn: Address;
  tokenOut: Address;
  param: number;
}

/** A factory of one venue kind. */
export interface VenueFactory {
  venue: VenueKind;
  factory: Address;
}

export type VenueReader = Pick<PublicClient, 'multicall' | 'readContract'>;

/** Everything route code needs to know about one venue kind. */
export interface VenueModule {
  kind: VenueKind;
  /** Pool parameters (tick spacings or fee tiers) to look up on `factory`. */
  candidateParams(reader: VenueReader, factory: Address): Promise<number[]>;
  /** One pool per candidate, `null` when the factory has none; throws when a read fails. */
  getPools(
    reader: VenueReader,
    candidates: readonly { factory: Address; tokenA: Address; tokenB: Address; param: number }[],
  ): Promise<(Address | null)[]>;
  /** Throws when `param` cannot be a pool parameter of this venue. */
  assertParam(param: number): void;
  /** The external hop of a dev-buy route, as the launch-buy adapter decodes it. */
  encodeHop(hop: RouteHop): V5SwapDesc;
  /** Mean tick of the pool over the last `windowSeconds`, from the pool's own observations. */
  twapTick(reader: VenueReader, pool: Address, windowSeconds: number): Promise<number>;
}
