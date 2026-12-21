import type { Address, Hex } from 'viem';

/** Mirrors Solidity `enum LineKind` (split lines of the creator allocation) - order is part of the ABI. */
export const LineKind = { MIND: 0, TREASURY: 1, CREATOR: 2 } as const;
export type LineKind = (typeof LineKind)[keyof typeof LineKind];

/** API line kinds, indexed by the Solidity enum value (1:1). */
export const API_LINE_KINDS = ['mind', 'treasury', 'creator'] as const;
export type ApiLineKind = (typeof API_LINE_KINDS)[number];

export function lineKindToApi(kind: LineKind): ApiLineKind {
  const k = API_LINE_KINDS[kind];
  if (!k) throw new Error(`unknown LineKind ${kind}`);
  return k;
}

export function lineKindFromApi(kind: ApiLineKind): LineKind {
  const i = API_LINE_KINDS.indexOf(kind);
  if (i < 0) throw new Error(`unknown line kind ${kind}`);
  return i as LineKind;
}

/** Mirrors Solidity `enum FallbackKind`: where the MIND share goes when it is not sent to the compute treasury. */
export const FallbackKind = { BURN: 0, HOLDERS: 1, CREATOR: 2 } as const;
export type FallbackKind = (typeof FallbackKind)[keyof typeof FallbackKind];

export const API_FALLBACK_KINDS = ['burn', 'holders', 'creator'] as const;
export type ApiFallbackKind = (typeof API_FALLBACK_KINDS)[number];

export function fallbackKindToApi(kind: FallbackKind): ApiFallbackKind {
  const k = API_FALLBACK_KINDS[kind];
  if (!k) throw new Error(`unknown FallbackKind ${kind}`);
  return k;
}

export function fallbackKindFromApi(kind: ApiFallbackKind): FallbackKind {
  const i = API_FALLBACK_KINDS.indexOf(kind);
  if (i < 0) throw new Error(`unknown fallback kind ${kind}`);
  return i as FallbackKind;
}

/** Mirrors Solidity `enum Route`: what happened to the fallback part of a MIND share in one run. */
export const Route = { NONE: 0, BURN: 1, HOLDERS: 2, CREATOR: 3, DEFERRED: 4 } as const;
export type Route = (typeof Route)[keyof typeof Route];

/** Solidity `struct Config` (bps of the creator allocation; any may be 0, sum 10,000). */
export interface Config {
  mindBps: number;
  treasuryBps: number;
  creatorBps: number;
  fallbackKind: FallbackKind;
  /** Where the TREASURY line is paid; the zero address when `treasuryBps` is 0. */
  treasuryTo: Address;
  paramsHash: Hex;
}
