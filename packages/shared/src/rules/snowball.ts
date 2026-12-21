import { z } from 'zod';
import { TOTAL_BPS } from '../constants/defaults.js';

/**
 * Snowball: a creator program that spends a share of the programs' part of the fees on buying the token through a
 * per-token drop clone and handing equal amounts to Base traders who do not hold it. Like Yap and the Security scan it
 * has its own list and switch, so it is in neither `PRESET_IDS` nor `ALL_PRESET_IDS`, and it is never picked in
 * `programs.presets`: a launch asks for it with `programs.snowball`.
 */
export const SNOWBALL_PRESET_IDS = ['snowball'] as const;
export type SnowballPresetId = (typeof SNOWBALL_PRESET_IDS)[number];

/** What one recipient is paid. The ids are what the factory takes (0 is invalid). */
export const SNOWBALL_TIERS = ['d005', 'd01', 'd05'] as const;
export type SnowballTier = (typeof SNOWBALL_TIERS)[number];
export const SNOWBALL_TIER_IDS: Readonly<Record<SnowballTier, 1 | 2 | 3>> = { d005: 1, d01: 2, d05: 3 };

export interface SnowballTierMeta {
  id: 1 | 2 | 3;
  /** What each recipient gets, in USD. */
  usd: number;
  /** Most of a round's budget the keeper may spend on gas, in bps. Enforced on chain by the factory. */
  refundCapBps: number;
  /** Fewest recipients a round may have. */
  minRecipients: number;
  /** The budget (refund included) a round waits for, in USD. */
  thresholdUsd: number;
}

export const SNOWBALL_TIER_META: Readonly<Record<SnowballTier, SnowballTierMeta>> = {
  d005: { id: 1, usd: 0.005, refundCapBps: 2000, minRecipients: 20, thresholdUsd: 0.1 },
  d01: { id: 2, usd: 0.01, refundCapBps: 1000, minRecipients: 20, thresholdUsd: 0.2 },
  d05: { id: 3, usd: 0.05, refundCapBps: 1000, minRecipients: 10, thresholdUsd: 0.5 },
};

/** Most recipients one transaction pays (measured on the worst token family). */
export const MAX_RECIPIENTS_PER_TX = 100;

/**
 * The pool hook families a clone can buy through: the Clanker v4 hook and the Clanker v5 hook (tax vaults included).
 * Any other family hides Snowball. Lowercase.
 */
export const SNOWBALL_SUPPORTED_HOOK_FAMILIES = [
  '0xb429d62f8f3bffb98cdb9569533ea23bf0ba28cc',
  '0x5e320ea6278107968c119942e57d876c5f922acc',
] as const;

/** Pair assets a clone can spend in v1: native ETH (and the WETH that a v4 key spells it with) and USDC. */
export const SNOWBALL_SUPPORTED_PAIR_ASSETS = ['eth', 'usdc'] as const;

/** Smallest and largest share of the programs' part a creator may give Snowball. */
export const SNOWBALL_MIN_SHARE_BPS = 100;
export const SNOWBALL_MAX_SHARE_BPS = TOTAL_BPS;

/** The Snowball pick of a launch: its share of the programs' part (after the fixed Security part) and what each recipient is paid. */
export const snowballPickSchema = z.strictObject({
  shareBps: z.number().int().min(SNOWBALL_MIN_SHARE_BPS).max(SNOWBALL_MAX_SHARE_BPS),
  tier: z.enum(SNOWBALL_TIERS),
});
export type SnowballPick = z.infer<typeof snowballPickSchema>;

/** Claim delay and period of the Snowball payee branch: the same as the Security branch, so both read like one kind of payee. */
export const SNOWBALL_BRANCH_EVERY_HOURS = 24;

export function isSnowballTier(v: string): v is SnowballTier {
  return (SNOWBALL_TIERS as readonly string[]).includes(v);
}
