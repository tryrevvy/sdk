import type { LaunchpadId } from '../launchpads/registry.js';
import type { Branch, Filter, NftBranchV2, RuleSetV1, RuleSetV3 } from './schema.js';
import { SNOWBALL_BRANCH_EVERY_HOURS, SNOWBALL_PRESET_IDS, type SnowballPresetId } from './snowball.js';
import { DEFAULT_YAP_ROUND_HOURS, YAP_LAUNCHPADS, YAP_ROUND_HOURS, YAP_RULE_SET } from './yap.js';

/** The token presets. `PRESET_IDS` stays token-only so existing loops over it keep meaning "every ready-made rule set". */
export const PRESET_IDS = [
  'holder-lottery',
  'multi-raffle',
  'diamond',
  'diamond-strict',
  'whale-club',
  'flat-dividend',
  'shrimp-fund',
  'jeet-jail',
  'midcurve',
  'whale-tax',
  'gas-money',
] as const;
/** Presets that pay holders of a collection; they need a collection at launch and are gated separately. */
export const NFT_PRESET_IDS = ['nft-dividend', 'nft-raffle'] as const;
/**
 * The Yap preset: pays posters on X for their posts about the token. It has its own list and master switch, so it is in
 * neither `PRESET_IDS` (an empty server list never enables it) nor `ALL_PRESET_IDS` (the program library pages).
 */
export const YAP_PRESET_IDS = ['yap'] as const;
/**
 * The Security scan by Aeon: pays a fixed Revvy address a share of the token's part of the fees. Like Yap it has its own
 * list, so it is in neither `PRESET_IDS` nor `ALL_PRESET_IDS`, and it is never picked in `programs.presets`: a launch asks
 * for it with `programs.security`.
 */
export const SECURITY_PRESET_IDS = ['security-aeon'] as const;
export type TokenPresetId = (typeof PRESET_IDS)[number];
export type NftPresetId = (typeof NFT_PRESET_IDS)[number];
export type YapPresetId = (typeof YAP_PRESET_IDS)[number];
export type SecurityPresetId = (typeof SECURITY_PRESET_IDS)[number];
/** A preset of the programs library. Yap and Security are not: see `KnownPresetId`. */
export type PresetId = TokenPresetId | NftPresetId;
/** Any preset a launch can carry, Yap and Security included. */
export type KnownPresetId = PresetId | YapPresetId | SecurityPresetId | SnowballPresetId;
export const TOKEN_PRESET_IDS: readonly TokenPresetId[] = PRESET_IDS;
/** The token and NFT presets: the programs library. */
export const ALL_PRESET_IDS = [...PRESET_IDS, ...NFT_PRESET_IDS] as const;
/** Every preset id a launch can carry, Yap and Security included. */
export const KNOWN_PRESET_IDS = [
  ...ALL_PRESET_IDS,
  ...YAP_PRESET_IDS,
  ...SECURITY_PRESET_IDS,
  ...SNOWBALL_PRESET_IDS,
] as const;

export function isPresetId(v: string): v is PresetId {
  return (ALL_PRESET_IDS as readonly string[]).includes(v);
}
export function isKnownPresetId(v: string): v is KnownPresetId {
  return (KNOWN_PRESET_IDS as readonly string[]).includes(v);
}
export function isYapPresetId(v: string): v is YapPresetId {
  return (YAP_PRESET_IDS as readonly string[]).includes(v);
}
export function isSecurityPresetId(v: string): v is SecurityPresetId {
  return (SECURITY_PRESET_IDS as readonly string[]).includes(v);
}
export function isSnowballPresetId(v: string): v is SnowballPresetId {
  return (SNOWBALL_PRESET_IDS as readonly string[]).includes(v);
}
export function isTokenPresetId(v: string): v is TokenPresetId {
  return (PRESET_IDS as readonly string[]).includes(v);
}
export function isNftPresetId(v: string): v is NftPresetId {
  return (NFT_PRESET_IDS as readonly string[]).includes(v);
}

/**
 * The branch of an NFT preset without its source: the collection comes from the launch input, so this is not a valid
 * rule set on its own and must never be hashed or served as one.
 */
export type NftBranchTemplate = Omit<NftBranchV2, 'source'>;
export interface NftRuleTemplate {
  schema: 2;
  engine: 2;
  cadence: 'daily' | 'weekly';
  branches: [NftBranchTemplate];
}

/** Hours between a program's payouts: what a creator may pick and what a launch gets without a choice. */
export interface PresetSchedule {
  allowed: readonly number[];
  default: number;
}
/** Games pay every 1, 2, 3 or 7 days (default 7); dividends every 12 hours, 1, 2 or 7 days (default 1 day). */
const GAME_SCHEDULE: PresetSchedule = { allowed: [24, 48, 72, 168], default: 168 };
const DIVIDEND_SCHEDULE: PresetSchedule = { allowed: [12, 24, 48, 168], default: 24 };

interface PresetBase {
  id: PresetId;
  title: string;
  oneLine: string;
  category: 'game' | 'dividend';
  /** True for a rule that is mainly a holder-behaviour filter (jail) rather than a payout shape. */
  modifier: boolean;
  /** Farming risk disclosed to the creator and holders; null when the preset is not sybil-prone. */
  sybilNote: string | null;
  launchpads: readonly LaunchpadId[];
  /** The periods a creator can pick on a rule set of schema 4. */
  everyHours: PresetSchedule;
}
export interface TokenPresetMeta extends PresetBase {
  id: TokenPresetId;
  source: 'token';
  ruleSet: RuleSetV1;
}
export interface NftPresetMeta extends PresetBase {
  id: NftPresetId;
  source: 'nft';
  /** A template without a source: every consumer must branch on `source` before hashing or rendering it. */
  ruleSet: NftRuleTemplate;
}
export interface YapPresetMeta extends Omit<PresetBase, 'id' | 'category'> {
  id: YapPresetId;
  category: 'social';
  source: 'yap';
  /** The schema 3 rule set of a launch whose only program is Yap. */
  ruleSet: RuleSetV3;
}
/**
 * The Security scan by Aeon. Its branch pays one address, which comes from the environment's deployment record at launch
 * (the address is hashed into the pool address, and canary and production share a chain), so the preset carries no rule set.
 */
export interface SecurityPresetMeta extends Omit<PresetBase, 'id' | 'category'> {
  id: SecurityPresetId;
  category: 'security';
  source: 'payee';
  /** Share of the token's part of the fees (the vault share) the branch is paid, in bps. */
  shareOfVaultBps: number;
  /** Seconds a committed payment waits before it opens (it pays Revvy's own Safe, so the wait costs nothing). */
  claimDelay: number;
}
/**
 * Snowball. Its branch pays the drop clone of the token's vault, an address that depends on the vault of each launch
 * attempt, so the preset carries no rule set. It shares the programs' part with the reward programs by `shareBps`.
 */
export interface SnowballPresetMeta extends Omit<PresetBase, 'id' | 'category'> {
  id: SnowballPresetId;
  category: 'growth';
  source: 'payee';
}
/** A preset of the programs library (token and NFT presets). Yap, Security and Snowball are kept out so library code never meets them. */
export type PresetMeta = TokenPresetMeta | NftPresetMeta;
export type AnyPresetMeta = PresetMeta | YapPresetMeta | SecurityPresetMeta | SnowballPresetMeta;

const SYBIL =
  'Splitting a balance across many wallets can earn more; the holding floors limit but do not remove this.';
const LAUNCHPADS: readonly LaunchpadId[] = ['clanker', 'clanker-v5'];

const hold = (usd: number, hours = 24): Filter[] => [
  { kind: 'minHoldUsd', usd },
  { kind: 'minHoldHours', hours },
];

function rules(cadence: 'daily' | 'weekly', ...branches: Branch[]): RuleSetV1 {
  return { schema: 1, engine: 1, cadence, branches };
}

function draw(prizeBps: number[], weight: Branch['weight'], filters: Filter[], minPotUsd: number): Branch {
  return { bps: 10_000, filters, weight, payout: { kind: 'draw', prizeBps }, limits: { minPotUsd } };
}

function distribute(
  weight: Branch['weight'],
  filters: Filter[],
  maxPerWalletBps: number,
  minPotUsd: number,
): Branch {
  return {
    bps: 10_000,
    filters,
    weight,
    payout: { kind: 'distribute' },
    limits: { minPotUsd, maxPerWalletBps },
  };
}

type PresetInput<M extends PresetMeta> = Omit<
  M,
  'launchpads' | 'modifier' | 'sybilNote' | 'source' | 'everyHours'
> &
  Partial<Pick<M, 'launchpads' | 'modifier' | 'sybilNote'>>;

const scheduleOf = (category: PresetBase['category']): PresetSchedule =>
  category === 'game' ? GAME_SCHEDULE : DIVIDEND_SCHEDULE;

function preset(p: PresetInput<TokenPresetMeta>): TokenPresetMeta {
  return {
    modifier: false,
    sybilNote: null,
    launchpads: LAUNCHPADS,
    source: 'token',
    everyHours: scheduleOf(p.category),
    ...p,
  };
}

function nftPreset(p: PresetInput<NftPresetMeta>): NftPresetMeta {
  return {
    modifier: false,
    sybilNote: null,
    launchpads: LAUNCHPADS,
    source: 'nft',
    everyHours: scheduleOf(p.category),
    ...p,
  };
}

const nftBranch = (
  payout: NftBranchTemplate['payout'],
  limits: NftBranchTemplate['limits'],
): NftBranchTemplate => ({
  bps: 10_000,
  filters: [
    { kind: 'minNftCount', count: 1 },
    { kind: 'minHoldHours', hours: 24 },
  ],
  weight: { kind: 'count' },
  payout,
  limits,
});

export const TOKEN_PRESETS: Readonly<Record<TokenPresetId, TokenPresetMeta>> = {
  'holder-lottery': preset({
    id: 'holder-lottery',
    title: 'Holder lottery',
    oneLine: 'One weekly winner drawn from holders, weighted by how much and how long they hold.',
    category: 'game',
    ruleSet: rules('weekly', draw([10_000], { kind: 'twab' }, hold(10), 20)),
  }),
  'multi-raffle': preset({
    id: 'multi-raffle',
    title: 'Multi raffle',
    oneLine: 'Six weekly prizes drawn from holders: one big win and five smaller ones.',
    category: 'game',
    ruleSet: rules('weekly', draw([5000, 1000, 1000, 1000, 1000, 1000], { kind: 'twab' }, hold(10), 20)),
  }),
  diamond: preset({
    id: 'diamond',
    title: 'Diamond hands',
    oneLine: 'Weekly draw where odds grow the longer a wallet holds without selling, up to 3x.',
    category: 'game',
    ruleSet: rules(
      'weekly',
      draw([10_000], { kind: 'minStreak', rampDays: 7, maxMultBps: 30_000 }, hold(10), 20),
    ),
  }),
  'diamond-strict': preset({
    id: 'diamond-strict',
    title: 'Diamond hands (strict)',
    oneLine: 'Diamond hands draw that drops any wallet that sold during the epoch.',
    category: 'game',
    ruleSet: rules(
      'weekly',
      draw(
        [10_000],
        { kind: 'minStreak', rampDays: 14, maxMultBps: 50_000 },
        [...hold(10, 72), { kind: 'excludeSellersInEpoch' }],
        20,
      ),
    ),
  }),
  'whale-club': preset({
    id: 'whale-club',
    title: 'Whale club',
    oneLine: 'Daily dividend shared among the 100 biggest holders, weighted by average balance.',
    category: 'dividend',
    ruleSet: rules(
      'daily',
      distribute({ kind: 'twab' }, [...hold(10), { kind: 'bandTop', n: 100 }], 500, 20),
    ),
  }),
  'flat-dividend': preset({
    id: 'flat-dividend',
    title: 'Flat dividend',
    oneLine: 'Daily dividend split equally between every eligible holder, big or small.',
    category: 'dividend',
    sybilNote: SYBIL,
    ruleSet: rules('daily', distribute({ kind: 'flat' }, hold(25), 200, 20)),
  }),
  'shrimp-fund': preset({
    id: 'shrimp-fund',
    title: 'Shrimp fund',
    oneLine: 'Daily dividend equally shared by the smallest 30% of holders.',
    category: 'dividend',
    sybilNote: SYBIL,
    ruleSet: rules(
      'daily',
      distribute({ kind: 'flat' }, [...hold(25), { kind: 'bandBottom', pct: 30 }], 200, 20),
    ),
  }),
  'jeet-jail': preset({
    id: 'jeet-jail',
    title: 'Jeet jail',
    oneLine: 'Daily dividend by balance; a wallet whose balance drops is locked out for 3 cycles.',
    category: 'dividend',
    modifier: true,
    ruleSet: rules(
      'daily',
      distribute({ kind: 'spot' }, [...hold(10), { kind: 'jail', epochs: 3 }], 500, 20),
    ),
  }),
  midcurve: preset({
    id: 'midcurve',
    title: 'Midcurve',
    oneLine: 'Daily dividend for the middle of the pack: no top 10% whales, no bottom 20%.',
    category: 'dividend',
    sybilNote: SYBIL,
    ruleSet: rules(
      'daily',
      distribute(
        { kind: 'sqrt' },
        [...hold(25), { kind: 'bandMiddle', excludeTopPct: 10, excludeBottomPct: 20 }],
        300,
        20,
      ),
    ),
  }),
  'whale-tax': preset({
    id: 'whale-tax',
    title: 'Whale tax',
    oneLine: 'Daily dividend that skips the biggest holders and weights smaller ones by the square root.',
    category: 'dividend',
    sybilNote: SYBIL,
    ruleSet: rules(
      'daily',
      distribute(
        { kind: 'sqrt' },
        [...hold(25), { kind: 'bandBottom', pct: 50 }, { kind: 'excludeSellersInEpoch' }],
        300,
        20,
      ),
    ),
  }),
  'gas-money': preset({
    id: 'gas-money',
    title: 'Gas money',
    oneLine: 'Daily equal payout to wallets that just started holding, to cover their first costs.',
    category: 'dividend',
    sybilNote: SYBIL,
    ruleSet: rules(
      'daily',
      distribute({ kind: 'flat' }, [...hold(25), { kind: 'firstSeenWithinEpochs', epochs: 1 }], 100, 20),
    ),
  }),
};

export const NFT_PRESETS: Readonly<Record<NftPresetId, NftPresetMeta>> = {
  'nft-dividend': nftPreset({
    id: 'nft-dividend',
    title: 'NFT dividend',
    oneLine:
      'Daily dividend shared between holders of an NFT collection, in proportion to how many they hold.',
    category: 'dividend',
    sybilNote: 'Very large holders can bypass the 20% per-wallet cap by splitting wallets.',
    ruleSet: {
      schema: 2,
      engine: 2,
      cadence: 'daily',
      branches: [nftBranch({ kind: 'distribute' }, { minPotUsd: 20, maxPerWalletBps: 2000 })],
    },
  }),
  'nft-raffle': nftPreset({
    id: 'nft-raffle',
    title: 'NFT raffle',
    oneLine: 'One weekly winner drawn from holders of an NFT collection, weighted by how many they hold.',
    category: 'game',
    ruleSet: {
      schema: 2,
      engine: 2,
      cadence: 'weekly',
      branches: [nftBranch({ kind: 'draw', prizeBps: [10_000] }, { minPotUsd: 20 })],
    },
  }),
};

export const YAP_PRESETS: Readonly<Record<YapPresetId, YapPresetMeta>> = {
  yap: {
    id: 'yap',
    title: 'Yap',
    oneLine: 'Pays holders who post about the token on X, every round, by how much their posts get noticed.',
    category: 'social',
    modifier: false,
    sybilNote: null,
    launchpads: YAP_LAUNCHPADS,
    source: 'yap',
    // the round length; the rule set itself commits every hour
    everyHours: { allowed: YAP_ROUND_HOURS, default: DEFAULT_YAP_ROUND_HOURS },
    ruleSet: YAP_RULE_SET,
  },
};

/** Share of the token's part of the fees the Security branch is paid. */
export const SECURITY_SHARE_OF_VAULT_BPS = 500;
/** Claim delay of the Security branch, and what it is cut to in a pool that commits every hour (a delay must stay below the cadence). */
export const SECURITY_CLAIM_DELAY_SECONDS = 3600;
export const SECURITY_CLAIM_DELAY_HOURLY_POOL_SECONDS = 3000;
/** Launchpads that can carry the Security branch and a pool of mixed schedules (Clanker v4 on the newest pool factory only). */
export const COMPOSABLE_LAUNCHPADS: readonly LaunchpadId[] = ['clanker', 'clanker-v5'];

export const SECURITY_PRESETS: Readonly<Record<SecurityPresetId, SecurityPresetMeta>> = {
  'security-aeon': {
    id: 'security-aeon',
    title: 'Security scan by Aeon',
    oneLine: 'A share of the fees pays for an Aeon security scan of the token repo. It pays no holder.',
    category: 'security',
    modifier: false,
    sybilNote: null,
    launchpads: COMPOSABLE_LAUNCHPADS,
    source: 'payee',
    everyHours: { allowed: [24], default: 24 },
    shareOfVaultBps: SECURITY_SHARE_OF_VAULT_BPS,
    claimDelay: SECURITY_CLAIM_DELAY_SECONDS,
  },
};

export const SNOWBALL_PRESETS: Readonly<Record<SnowballPresetId, SnowballPresetMeta>> = {
  snowball: {
    id: 'snowball',
    title: 'Snowball',
    oneLine:
      'A share of the fees buys the token and drops equal amounts to Base traders who do not hold it yet.',
    category: 'growth',
    modifier: false,
    sybilNote: null,
    launchpads: COMPOSABLE_LAUNCHPADS,
    source: 'payee',
    everyHours: { allowed: [SNOWBALL_BRANCH_EVERY_HOURS], default: SNOWBALL_BRANCH_EVERY_HOURS },
  },
};

/** Indexing with a `TokenPresetId` gives a token preset (a valid rule set); with a library id the caller must check `source`. */
export const PRESETS: Readonly<Record<TokenPresetId, TokenPresetMeta> & Record<NftPresetId, NftPresetMeta>> =
  {
    ...TOKEN_PRESETS,
    ...NFT_PRESETS,
  };

/** Every preset by id, Yap and Security included: for code that must name any preset a launch can carry. */
export const ALL_PRESETS: Readonly<Record<KnownPresetId, AnyPresetMeta>> = {
  ...PRESETS,
  ...YAP_PRESETS,
  ...SECURITY_PRESETS,
  ...SNOWBALL_PRESETS,
};

/**
 * The ids the `program` filter of the token list takes: the library presets and the Security scan (Yap has no filter yet).
 * `ALL_PRESET_IDS` stays the library, which pages loop over and `PRESETS` is keyed by, and what a token row lists.
 */
export const PROGRAM_TAG_IDS = [...ALL_PRESET_IDS, ...SECURITY_PRESET_IDS] as const;
export type ProgramTagId = (typeof PROGRAM_TAG_IDS)[number];
export function isProgramTagId(v: string): v is ProgramTagId {
  return (PROGRAM_TAG_IDS as readonly string[]).includes(v);
}

/** Drops preset ids this build does not know, so a response from a newer release still parses. */
export function knownPresetIds(v: unknown): unknown {
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && isPresetId(x)) : v;
}
