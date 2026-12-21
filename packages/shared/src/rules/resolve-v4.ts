import { snowballCloneAddress } from '../clanker/snowball-address.js';
import {
  FACTORY_V5_ONLY_LAUNCHPADS,
  PROGRAM_V4_DEFAULT_CLAIM_DELAY,
} from '../constants/program-factories.js';
import type { LaunchpadId } from '../launchpads/registry.js';
import { splitProgramsLine } from './fee-split.js';
import {
  COMPOSABLE_LAUNCHPADS,
  isNftPresetId,
  isYapPresetId,
  type NftPresetMeta,
  PRESETS,
  type PresetId,
  SECURITY_CLAIM_DELAY_HOURLY_POOL_SECONDS,
  SECURITY_CLAIM_DELAY_SECONDS,
  SECURITY_PRESETS,
  SECURITY_SHARE_OF_VAULT_BPS,
  type TokenPresetMeta,
} from './presets.js';
import { buildRuleSet, buildYapRuleSet, needsRuleSetV4, type ProgramsConfig } from './resolve.js';
import {
  type AnyRuleSet,
  type Branch,
  type BranchV4,
  type FilterV4,
  MIN_HOLD_HOURS_FLOOR,
  type NftBranchV4,
  type PayeeBranchV4,
  poolCadenceHours,
  type RuleSetV4,
  ruleSetV4Schema,
  type TokenBranchV4,
  YAP_POOL_CADENCE_HOURS,
  type YapBranchV4,
} from './schema.js';
import { SNOWBALL_BRANCH_EVERY_HOURS, SNOWBALL_TIER_IDS } from './snowball.js';
import { YAP_LAUNCHPADS, YAP_RULE_SET } from './yap.js';

/** What a schema 4 rule set is built against; none of it comes from the creator. */
export interface RuleSetBuildContext {
  /** The Security branch's payee, from the environment's deployment record; `null` where the Security scan is not set up. Lowercase. */
  securitySafe: string | null;
  /**
   * The Snowball drop factory and the vault of this build attempt. The Snowball branch pays the clone of
   * `(vault, tier)`, which differs per vault, so the rule set is built again for every attempt. `tierId` must be the id of
   * the picked tier. `null` or left out where Snowball is not set up.
   */
  snowball?: { factory: string; vault: string; tierId: number } | null;
  /**
   * The Programs line (the vault's TREASURY line) in bps of the vault share: the Security branch's share of the pool depends
   * on it. Left out, it is only known for the Security scan alone, where it is exactly the Security share.
   */
  treasuryBps?: number;
  /**
   * The launch goes through the newest pool factory. It takes a claim delay at or above the pool cadence (the first flexible
   * factories need the delay below it, so the Security wait is cut there) and it is the only one that takes Clanker v4
   * vaults with Yap, the Security scan or a chosen period. Off until a launch can go through that factory.
   */
  longClaimDelays?: boolean;
}

/** Why a set of programs cannot be built; `code` is the API error code. */
export class ProgramMixError extends Error {
  constructor(
    readonly code:
      | 'MIX_NEEDS_FACTORY_V5'
      | 'PROGRAMS_PRESET_DISABLED'
      | 'PROGRAMS_YAP_LAUNCHPAD'
      | 'VALIDATION_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'ProgramMixError';
  }
}

/** Equal shares in bps; the remainder goes to the first branches, one bps each. */
function equalShares(n: number): number[] {
  const base = Math.floor(10_000 / n);
  const rest = 10_000 - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

const EPOCH_HOURS = { daily: 24, weekly: 168 } as const;

/**
 * A schema 1 filter in schema 4: the same rule, with epochs turned into the hours a preset's own cadence made them, so
 * "jailed for 3 cycles" on a daily preset is "jailed for 72 hours" whatever period the creator then picks.
 */
function toFilterV4(f: Branch['filters'][number], epochHours: number): FilterV4 {
  switch (f.kind) {
    case 'jail':
      return { kind: 'jail', hours: f.epochs * epochHours };
    case 'excludeSellersInEpoch':
      return { kind: 'excludeSellersInPeriod' };
    case 'firstSeenWithinEpochs':
      return { kind: 'firstSeenWithinHours', hours: f.epochs * epochHours };
    default:
      return f;
  }
}

function tokenBranch(meta: TokenPresetMeta, bps: number, everyHours: number): TokenBranchV4 {
  const b = structuredClone(meta.ruleSet.branches[0]) as Branch;
  const epochHours = EPOCH_HOURS[meta.ruleSet.cadence];
  return {
    bps,
    filters: b.filters.map((f) => toFilterV4(f, epochHours)),
    weight: b.weight,
    payout: b.payout,
    limits: b.limits,
    source: { kind: 'token' },
    claimDelay: b.payout.kind === 'draw' ? 0 : PROGRAM_V4_DEFAULT_CLAIM_DELAY,
    schedule: { everyHours },
  };
}

function nftBranch(
  meta: NftPresetMeta,
  pick: ProgramsConfig['presets'][number],
  bps: number,
  everyHours: number,
): NftBranchV4 {
  const nft = pick.params?.nft;
  if (!nft) throw new ProgramMixError('VALIDATION_FAILED', `${pick.id} needs the NFT collection.`);
  const t = structuredClone(meta.ruleSet.branches[0]);
  return {
    bps,
    filters: [
      { kind: 'minNftCount', count: nft.minNftCount ?? 1 },
      { kind: 'minHoldHours', hours: nft.minHoldHours ?? MIN_HOLD_HOURS_FLOOR },
    ],
    weight: t.weight,
    payout: t.payout,
    limits: t.limits,
    source: {
      kind: 'nftHolders',
      chain: nft.chain,
      collection: nft.collection,
      startAfterDays: nft.startAfterDays ?? 0,
    },
    claimDelay: t.payout.kind === 'draw' ? 0 : PROGRAM_V4_DEFAULT_CLAIM_DELAY,
    schedule: { everyHours },
  };
}

/**
 * The rule set of any `programs` block as schema 4: every program on its own schedule, Yap next to other programs, and the
 * Security scan as a payee branch. Pure and deterministic; the result is validated by the schema.
 *
 * The branches follow the picks in order, the Security branch last. Without a chosen period a program takes its preset's
 * default. The pool cadence is one hour with Yap in, else the greatest common divisor of the periods.
 *
 * `launchpad` decides where Yap and the Security scan may run. The Security branch's claim delay is the preset's, cut below
 * the cadence when the pool commits every hour. Throws `ProgramMixError` when the mix cannot exist on the factory the
 * context describes (`MIX_NEEDS_FACTORY_V5`) or a program is not available on the launchpad.
 */
export function buildRuleSetV4(
  input: ProgramsConfig,
  launchpad: LaunchpadId,
  ctx: RuleSetBuildContext,
): RuleSetV4 {
  if (input.cadence !== undefined) {
    throw new ProgramMixError('VALIDATION_FAILED', 'A cadence does not apply when programs have schedules.');
  }
  const yap = input.presets.some((p) => isYapPresetId(p.id));
  if (FACTORY_V5_ONLY_LAUNCHPADS.includes(launchpad) && !ctx.longClaimDelays) {
    // Clanker v4 programs of these kinds exist on the newest factory only
    throw yap
      ? new ProgramMixError('PROGRAMS_YAP_LAUNCHPAD', 'Yap runs on Clanker v5 launches only.')
      : new ProgramMixError(
          'PROGRAMS_PRESET_DISABLED',
          'These programs are not available on this launchpad yet.',
        );
  }
  if (yap && !YAP_LAUNCHPADS.includes(launchpad)) {
    throw new ProgramMixError('PROGRAMS_YAP_LAUNCHPAD', 'Yap runs on Clanker v5 launches only.');
  }
  const security = input.security !== undefined;
  const snowball = input.snowball;
  if (input.presets.length === 0 && !security && snowball === undefined) {
    throw new ProgramMixError('VALIDATION_FAILED', 'Pick at least one program.');
  }
  if (security && (!COMPOSABLE_LAUNCHPADS.includes(launchpad) || !ctx.securitySafe)) {
    throw new ProgramMixError('PROGRAMS_PRESET_DISABLED', 'The Security scan is not available.');
  }
  let clone: string | null = null;
  if (snowball !== undefined) {
    if (!COMPOSABLE_LAUNCHPADS.includes(launchpad) || !ctx.snowball) {
      throw new ProgramMixError('PROGRAMS_PRESET_DISABLED', 'Snowball is not available.');
    }
    if (ctx.snowball.tierId !== SNOWBALL_TIER_IDS[snowball.tier]) {
      throw new ProgramMixError('VALIDATION_FAILED', 'The Snowball tier does not match its drop clone.');
    }
    clone = snowballCloneAddress(
      ctx.snowball.factory as `0x${string}`,
      ctx.snowball.vault as `0x${string}`,
      ctx.snowball.tierId,
    ).toLowerCase();
    if (clone === (ctx.securitySafe ?? '').toLowerCase()) {
      throw new ProgramMixError(
        'VALIDATION_FAILED',
        'Snowball and the Security scan cannot pay the same address.',
      );
    }
  }

  const shares = input.presets.every((p) => p.params?.bps !== undefined)
    ? input.presets.map((p) => p.params?.bps ?? 0)
    : equalShares(input.presets.length);
  let branchBps = shares;
  let snowballBps = 0;
  if (security || snowball !== undefined) {
    const split = splitProgramsLine({
      treasuryBps:
        ctx.treasuryBps ?? (shares.length === 0 && !snowball ? SECURITY_SHARE_OF_VAULT_BPS : Number.NaN),
      security,
      rewardShares: shares,
      ...(snowball !== undefined ? { snowballShareBps: snowball.shareBps } : {}),
    });
    if (!split.ok) throw new ProgramMixError('VALIDATION_FAILED', split.message);
    branchBps = split.rewardBranchBps;
    snowballBps = split.snowballBpsOfPool ?? 0;
  }

  const branches: BranchV4[] = input.presets.map((pick, i): BranchV4 => {
    const bps = branchBps[i] ?? 0;
    if (isYapPresetId(pick.id)) {
      const y = structuredClone(YAP_RULE_SET.branches[0]) as Omit<YapBranchV4, 'schedule' | 'bps'>;
      return { ...y, bps, schedule: { everyHours: YAP_POOL_CADENCE_HOURS } };
    }
    const meta = PRESETS[pick.id as PresetId];
    const everyHours = pick.params?.everyHours ?? meta.everyHours.default;
    return isNftPresetId(pick.id)
      ? nftBranch(meta as NftPresetMeta, pick, bps, everyHours)
      : tokenBranch(meta as TokenPresetMeta, bps, everyHours);
  });

  // the payee branches pay on a daily schedule: they count in the cadence before they are built
  const cadenceHours = poolCadenceHours([
    ...branches,
    ...(security ? [{ source: { kind: 'payee' }, schedule: { everyHours: 24 } }] : []),
    ...(snowball !== undefined
      ? [{ source: { kind: 'payee' }, schedule: { everyHours: SNOWBALL_BRANCH_EVERY_HOURS } }]
      : []),
  ]);
  // the first flexible factories need the wait below the cadence; the newest one keeps it at the preset's one hour
  const payeeClaimDelay = (preset: { claimDelay: number }) =>
    cadenceHours === 1 && !ctx.longClaimDelays
      ? Math.min(preset.claimDelay, SECURITY_CLAIM_DELAY_HOURLY_POOL_SECONDS)
      : preset.claimDelay;
  const rewardsBps = branches.reduce((a, b) => a + b.bps, 0);
  if (security && input.security) {
    const preset = SECURITY_PRESETS['security-aeon'];
    const payee: PayeeBranchV4 = {
      bps: 10_000 - rewardsBps - snowballBps,
      source: { kind: 'payee', address: (ctx.securitySafe ?? '').toLowerCase() },
      payout: { kind: 'distribute' },
      limits: { maxPerWalletBps: 10_000 },
      claimDelay: payeeClaimDelay(preset),
      schedule: { everyHours: preset.everyHours.default },
    };
    branches.push(payee);
  }
  if (snowball !== undefined && clone) {
    branches.push({
      bps: snowballBps,
      source: { kind: 'payee', address: clone },
      payout: { kind: 'distribute' },
      limits: { maxPerWalletBps: 10_000 },
      claimDelay: payeeClaimDelay({ claimDelay: SECURITY_CLAIM_DELAY_SECONDS }),
      schedule: { everyHours: SNOWBALL_BRANCH_EVERY_HOURS },
    });
  }

  if (!ctx.longClaimDelays) {
    const late = branches.find((b) => b.payout.kind === 'distribute' && b.claimDelay >= cadenceHours * 3600);
    if (late) {
      throw new ProgramMixError(
        'MIX_NEEDS_FACTORY_V5',
        'These programs cannot share a pool yet: a payout wait is as long as the pool cadence.',
      );
    }
  }
  return ruleSetV4Schema.parse({ schema: 4, engine: 4, cadenceHours, branches });
}

/**
 * The rule set of a `programs` block, whichever schema it needs: schema 4 for a Security scan, a chosen schedule or Yap
 * next to other programs; otherwise exactly what `buildRuleSet` and `buildYapRuleSet` always built.
 */
export function buildProgramRuleSet(
  input: ProgramsConfig,
  launchpad: LaunchpadId,
  ctx: RuleSetBuildContext,
): AnyRuleSet {
  if (needsRuleSetV4(input)) return buildRuleSetV4(input, launchpad, ctx);
  return input.presets.some((p) => isYapPresetId(p.id)) ? buildYapRuleSet(input) : buildRuleSet(input);
}
