import { type Address, type Hex, isAddressEqual, zeroAddress } from 'viem';
import { USDC_BASE, WETH_BASE } from '../constants/chain.js';
import {
  encodeV5Route,
  V5_MAX_ROUTE_BYTES,
  V5_MAX_ROUTE_HOPS,
  type V5SwapDesc,
  v4HookDesc,
} from './v5-route.js';
import { type RouteHop, venueModule } from './venues/index.js';

export * from './v5-route.js';

/** An Aerodrome Slipstream (CL) pool used as one swap hop. `tokenIn`/`tokenOut` give the direction of this hop. */
export interface AeroClLeg {
  tokenIn: Address;
  tokenOut: Address;
  pool: Address;
  tickSpacing: number;
}

/** A hop of a route: the Aerodrome CL shape the registry stores, or any venue's hop. */
export type RouteLeg = AeroClLeg | RouteHop;

const isHop = (leg: RouteLeg): leg is RouteHop => 'venue' in leg;

/** The venue-neutral form of a leg; an Aerodrome CL leg has no factory of its own, which encoding does not need. */
export const asHop = (leg: RouteLeg): RouteHop =>
  isHop(leg)
    ? leg
    : {
        venue: 'aero-cl',
        factory: (leg as { factory?: Address }).factory ?? zeroAddress,
        pool: leg.pool,
        tokenIn: leg.tokenIn,
        tokenOut: leg.tokenOut,
        param: leg.tickSpacing,
      };

/**
 * Clanker fills an Aerodrome CL hop with the pool address and its tick spacing and leaves `fee`, `hooks` and
 * `hookData` empty: the adapter reads the swap fee from the pool's factory (checked against `getPool` and a 5% cap).
 * Read from the NVDAc launch-and-buy transaction in `nvdac-launch-buy.fixture.json`.
 */
export function aeroClDesc(leg: AeroClLeg): V5SwapDesc {
  return venueModule('aero-cl').encodeHop(asHop(leg));
}

/** One external hop in the adapter's format, by the venue that owns its pool. */
export function hopDesc(leg: RouteLeg): V5SwapDesc {
  const hop = asHop(leg);
  return venueModule(hop.venue).encodeHop(hop);
}

const same = (a: Address, b: Address) => isAddressEqual(a, b);

/**
 * Checks a chain of hops: it starts at `from`, ends at `to`, each hop starts where the last one ended, no asset
 * repeats (the adapter rejects duplicates), any asset between the ends is USDC (the only intermediate Revvy routes through)
 * and each hop's pool parameter is valid for its venue.
 */
export function assertHopChain(legs: readonly RouteLeg[], from: Address, to: Address): void {
  const [first] = legs;
  const last = legs[legs.length - 1];
  if (!first || !last) throw new Error('route has no hops');
  if (!same(first.tokenIn, from)) throw new Error('route does not start at the expected asset');
  if (!same(last.tokenOut, to)) throw new Error('route does not end at the expected asset');
  const seen = new Set<string>([first.tokenIn.toLowerCase()]);
  legs.forEach((leg, i) => {
    if (i > 0 && !same(legs[i - 1]?.tokenOut as Address, leg.tokenIn))
      throw new Error('route hops do not connect');
    if (seen.has(leg.tokenOut.toLowerCase())) throw new Error('route repeats an asset');
    seen.add(leg.tokenOut.toLowerCase());
    if (i < legs.length - 1 && !same(leg.tokenOut, USDC_BASE)) {
      throw new Error('route may only pass through USDC');
    }
    const hop = asHop(leg);
    venueModule(hop.venue).assertParam(hop.param);
  });
}

/**
 * Dev-buy route in the launch-buy adapter's format, funded in ETH: external hops WETH -> [USDC ->] quote, then
 * the v4 hop quote -> token through the v5 hook. An ETH quote has no external hops: one v4 hop from native ETH.
 * `fundingToken` is always native ETH (a first hop beyond one must start at WETH, which the adapter wraps itself).
 */
export function buildDevBuyRoute(p: {
  quote: Address;
  /** external hops, WETH -> quote; empty for ETH */
  legs: readonly RouteLeg[];
  token: Address;
  /** the factory tick spacing of the launch */
  tickSpacing: number;
  hook: Address;
}): { fundingToken: Address; routeData: Hex } {
  const native = same(p.quote, zeroAddress);
  if (native && p.legs.length > 0) throw new Error('an ETH quote has no external hops');
  if (!native) assertHopChain(p.legs, WETH_BASE, p.quote);
  const descs = [
    ...p.legs.map(hopDesc),
    v4HookDesc({ quoteIn: p.quote, token: p.token, tickSpacing: p.tickSpacing, hook: p.hook }),
  ];
  if (descs.length > V5_MAX_ROUTE_HOPS) throw new Error('route has too many hops');
  const routeData = encodeV5Route(descs);
  if ((routeData.length - 2) / 2 > V5_MAX_ROUTE_BYTES) throw new Error('route data too large');
  return { fundingToken: zeroAddress, routeData };
}

/**
 * Mind swap route (quote -> WETH): one or two pools, any intermediate asset USDC only. USDC is a single pool;
 * ETH needs no swap. Returns the pools in swap order, which is the order the vault is given.
 */
export function assertMindRoute(quote: Address, pools: readonly RouteLeg[]): void {
  if (same(quote, zeroAddress)) {
    if (pools.length > 0) throw new Error('an ETH quote needs no swap');
    return;
  }
  if (pools.length < 1 || pools.length > 2) throw new Error('a Mind route has one or two pools');
  assertHopChain(pools, quote, WETH_BASE);
  if (same(quote, USDC_BASE) && pools.length !== 1) throw new Error('USDC swaps in one pool');
}

/** The Mind route is the dev-buy route walked backwards. */
export function reverseLegs(legs: readonly AeroClLeg[]): AeroClLeg[];
export function reverseLegs(legs: readonly RouteHop[]): RouteHop[];
export function reverseLegs(legs: readonly RouteLeg[]): RouteLeg[] {
  return [...legs].reverse().map((l) => {
    if (isHop(l)) return { ...l, tokenIn: l.tokenOut, tokenOut: l.tokenIn };
    return { tokenIn: l.tokenOut, tokenOut: l.tokenIn, pool: l.pool, tickSpacing: l.tickSpacing };
  });
}
