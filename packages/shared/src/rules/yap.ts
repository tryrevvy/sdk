import { z } from 'zod';
import { FACTORY_V5_ONLY_LAUNCHPADS } from '../constants/program-factories.js';
import { LAUNCHPAD_REGISTRY, type LaunchpadId } from '../launchpads/registry.js';
import {
  MIN_CLAIM_DELAY_SECONDS,
  type RuleSetV3,
  YAP_MAX_PER_WALLET_BPS,
  YAP_POOL_CADENCE_HOURS,
  type YapScoring,
} from './schema.js';

/** Round lengths a creator can pick, in hours (UTC-aligned). */
export const YAP_ROUND_HOURS = [1, 2, 4, 6, 12, 24] as const;
export type YapRoundHours = (typeof YAP_ROUND_HOURS)[number];
export const DEFAULT_YAP_ROUND_HOURS: YapRoundHours = 2;

/** What a post must mention to count: the token's ticker, its contract address, or the token's X handle. */
export const YAP_MENTION_KINDS = ['ticker', 'contract', 'handle'] as const;
export type YapMentionKind = (typeof YAP_MENTION_KINDS)[number];

/** Pool cadence of a Yap pool in seconds: every UTC hour is a commit point. */
export const YAP_POOL_CADENCE_SECONDS = YAP_POOL_CADENCE_HOURS * 3600;
/** Claim delay of a Yap branch in seconds (the production floor). */
export const YAP_CLAIM_DELAY_SECONDS = MIN_CLAIM_DELAY_SECONDS;
export { YAP_MAX_PER_WALLET_BPS };
/** Most yappers that can join one token; keeps the X read cost of a token bounded. */
export const YAP_MAX_YAPPERS_PER_TOKEN = 2000;

/** Scoring constants, hashed into the rule set. */
export const YAP_SCORING: YapScoring = {
  basePoints: 5,
  weights: { likes: 1, reposts: 2, replies: 3, quotes: 5 },
  rankDecayPct: [100, 75, 50],
  trackPosts: 5,
  countPosts: 3,
  copyThresholdPct: 90,
};

/** The Yap rule set: one poster branch with the whole pool, hourly commits, 120 s claim delay. */
export const YAP_RULE_SET: RuleSetV3 = {
  schema: 3,
  engine: 3,
  cadenceHours: YAP_POOL_CADENCE_HOURS,
  branches: [
    {
      bps: 10_000,
      source: { kind: 'xPosters' },
      scoring: YAP_SCORING,
      payout: { kind: 'distribute' },
      limits: { maxPerWalletBps: YAP_MAX_PER_WALLET_BPS },
      claimDelay: YAP_CLAIM_DELAY_SECONDS,
    },
  ],
};

// ---- join gates ---------------------------------------------------------------------------------------------------

/** Hard minimums that hold on every launchpad: no gate can be zero. The hold minimum scales with the supply. */
export const YAP_MIN_ACCOUNT_AGE_DAYS = 7;
export const YAP_MIN_FOLLOWERS = 10;
const MAX_ACCOUNT_AGE_DAYS = 3650;
const MAX_FOLLOWERS = 1_000_000;
const DEFAULT_ACCOUNT_AGE_DAYS = 90;
const DEFAULT_FOLLOWERS = 50;
/** Hold gate as a share of the supply, in parts per million: default 50 (0.005%), floor 5, ceiling 10,000 (1%). */
const HOLD_DEFAULT_PPM = 50n;
const HOLD_MIN_PPM = 5n;
const HOLD_MAX_PPM = 10_000n;

export interface YapGates {
  /** Whole tokens a yapper must hold when joining and at the last 30-minute sample of a round. */
  holdTokens: number;
  accountAgeDays: number;
  followers: number;
}

const wholeTokens = (launchpad: LaunchpadId, ppm: bigint): number =>
  Math.max(1, Number((LAUNCHPAD_REGISTRY[launchpad].capabilities.supply * ppm) / 1_000_000n));

/** Defaults: hold = supply x 0.005% (50,000 on Clanker v5), X account 90 days old, 50 followers. */
export function yapGateDefaults(launchpad: LaunchpadId): YapGates {
  return {
    holdTokens: wholeTokens(launchpad, HOLD_DEFAULT_PPM),
    accountAgeDays: DEFAULT_ACCOUNT_AGE_DAYS,
    followers: DEFAULT_FOLLOWERS,
  };
}

/** Lowest and highest value of each gate on a launchpad. */
export function yapGateLimits(launchpad: LaunchpadId): { min: YapGates; max: YapGates } {
  return {
    min: {
      holdTokens: wholeTokens(launchpad, HOLD_MIN_PPM),
      accountAgeDays: YAP_MIN_ACCOUNT_AGE_DAYS,
      followers: YAP_MIN_FOLLOWERS,
    },
    max: {
      holdTokens: wholeTokens(launchpad, HOLD_MAX_PPM),
      accountAgeDays: MAX_ACCOUNT_AGE_DAYS,
      followers: MAX_FOLLOWERS,
    },
  };
}

// ---- what a creator sends -----------------------------------------------------------------------------------------

export const yapRoundHoursSchema = z.literal([...YAP_ROUND_HOURS], {
  message: `roundHours must be one of ${YAP_ROUND_HOURS.join(', ')}`,
});

/** Gates the creator sets; an omitted gate takes its default. The supply-based hold bounds are checked by `resolveYapSettings`. */
export const yapGatesInputSchema = z.strictObject({
  holdTokens: z.number().int().min(1).optional(),
  accountAgeDays: z.number().int().min(YAP_MIN_ACCOUNT_AGE_DAYS).max(MAX_ACCOUNT_AGE_DAYS).optional(),
  followers: z.number().int().min(YAP_MIN_FOLLOWERS).max(MAX_FOLLOWERS).optional(),
});

export const yapMentionsSchema = z
  .array(z.enum(YAP_MENTION_KINDS))
  .min(1)
  .max(YAP_MENTION_KINDS.length)
  .refine((m) => new Set(m).size === m.length, { message: 'mentions must not repeat' });

/** The Yap part of a preset pick (`params` in `programs.presets[]`). */
export const yapParamsSchema = z.strictObject({
  roundHours: yapRoundHoursSchema.optional(),
  gates: yapGatesInputSchema.optional(),
  mentions: yapMentionsSchema.optional(),
});
export type YapParamsInput = z.input<typeof yapParamsSchema>;

/** Everything a creator controls about a Yap token; none of it is in the rule set hash. */
export interface YapSettings {
  roundHours: YapRoundHours;
  gates: YapGates;
  mentions: YapMentionKind[];
}

export type YapSettingsResult =
  | { ok: true; settings: YapSettings }
  | { ok: false; field: 'gates' | 'mentions'; message: string };

/**
 * Fills defaults and checks the gates against the hard minimums of the launchpad. `hasXLink` says whether the token has
 * an X link: the `handle` mention needs it, and without a link the default mentions are the ticker and the contract.
 */
export function resolveYapSettings(
  params: YapParamsInput | undefined,
  launchpad: LaunchpadId,
  opts: { hasXLink: boolean },
): YapSettingsResult {
  const defaults = yapGateDefaults(launchpad);
  const { min, max } = yapGateLimits(launchpad);
  const gates: YapGates = { ...defaults, ...stripUndefined(params?.gates ?? {}) };
  if (gates.holdTokens < min.holdTokens || gates.holdTokens > max.holdTokens) {
    return {
      ok: false,
      field: 'gates',
      message: `The holding gate must be between ${min.holdTokens} and ${max.holdTokens} tokens.`,
    };
  }
  const mentions = params?.mentions ?? YAP_MENTION_KINDS.filter((k) => k !== 'handle' || opts.hasXLink);
  if (mentions.includes('handle') && !opts.hasXLink) {
    return { ok: false, field: 'mentions', message: 'Counting the @handle needs an X link on the token.' };
  }
  return {
    ok: true,
    settings: { roundHours: params?.roundHours ?? DEFAULT_YAP_ROUND_HOURS, gates, mentions: [...mentions] },
  };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// ---- which launches may carry it ----------------------------------------------------------------------------------

/**
 * Launchpads that can carry a Yap program. On Clanker v4 (whose hold gate default scales with its 100 B supply) it runs on
 * the newest pool factory only, the one that takes v4 vaults: `yapPickProblem` and the rule set builder refuse it elsewhere.
 */
export const YAP_LAUNCHPADS: readonly LaunchpadId[] = ['clanker', 'clanker-v5'];

export type YapPickProblem = {
  code: 'PROGRAMS_YAP_EXCLUSIVE' | 'PROGRAMS_YAP_LAUNCHPAD';
  message: string;
};

/**
 * Shape rules of a Yap pick that need the launchpad: it runs on `YAP_LAUNCHPADS` only, and it is the only program of its
 * launch unless `composable` says programs may share a pool (then each runs on its own schedule). `viaV5` says the launch
 * goes through the newest pool factory, which Clanker v4 needs. `null` when the picks are fine or carry no Yap. Call it
 * before anything is created for the launch.
 */
export function yapPickProblem(
  picks: readonly { id: string }[],
  launchpad: LaunchpadId,
  opts: { composable?: boolean; viaV5?: boolean } = {},
): YapPickProblem | null {
  if (!picks.some((p) => p.id === 'yap')) return null;
  if (
    !YAP_LAUNCHPADS.includes(launchpad) ||
    (FACTORY_V5_ONLY_LAUNCHPADS.includes(launchpad) && !opts.viaV5)
  ) {
    return { code: 'PROGRAMS_YAP_LAUNCHPAD', message: 'Yap runs on Clanker v5 launches only.' };
  }
  if (picks.length !== 1 && opts.composable !== true) {
    return { code: 'PROGRAMS_YAP_EXCLUSIVE', message: 'Yap cannot be combined with other programs.' };
  }
  return null;
}
