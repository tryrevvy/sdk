import { encodeAbiParameters, type Hex, keccak256 } from 'viem';
import { CHAIN_ID } from '../constants/chain.js';
import {
  type AnyRuleSet,
  type BranchV2,
  type BranchV3,
  type BranchV4,
  type Filter,
  type NftBranchV4,
  type NftFilter,
  type Payout,
  type RuleSetV1,
  ruleSetV1Schema,
  ruleSetV2Schema,
  ruleSetV3Schema,
  ruleSetV4Schema,
  type TokenBranchV4,
  type YapBranchV3,
  type YapBranchV4,
} from './schema.js';

const RULE_SET_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'schema', type: 'uint8' },
      { name: 'engine', type: 'uint8' },
      { name: 'cadence', type: 'uint8' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          { name: 'bps', type: 'uint16' },
          { name: 'minHoldUsd', type: 'uint32' },
          { name: 'minHoldHours', type: 'uint16' },
          { name: 'bandKind', type: 'uint8' },
          { name: 'bandA', type: 'uint16' },
          { name: 'bandB', type: 'uint16' },
          { name: 'jailEpochs', type: 'uint8' },
          { name: 'excludeSellers', type: 'bool' },
          { name: 'firstSeenEpochs', type: 'uint8' },
          { name: 'weightKind', type: 'uint8' },
          { name: 'rampDays', type: 'uint16' },
          { name: 'maxMultBps', type: 'uint32' },
          { name: 'payoutKind', type: 'uint8' },
          { name: 'prizeBps', type: 'uint16[]' },
          { name: 'minPotUsd', type: 'uint32' },
          { name: 'maxPerWalletBps', type: 'uint16' },
        ],
      },
    ],
  },
] as const;

/** Schema 2: the v1 branch row followed by the source columns, so a token branch is a v1 row plus zeros. */
const RULE_SET_V2_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'schema', type: 'uint8' },
      { name: 'engine', type: 'uint8' },
      { name: 'cadence', type: 'uint8' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          ...RULE_SET_ABI[0].components[3].components,
          { name: 'sourceKind', type: 'uint8' },
          { name: 'sourceChainId', type: 'uint32' },
          { name: 'collection', type: 'address' },
          { name: 'minNftCount', type: 'uint16' },
          { name: 'startAfterDays', type: 'uint16' },
        ],
      },
    ],
  },
] as const;

/** Schema 3: the v2 branch row, the branch's claim delay, then the poster scoring columns (zeros on other branches). */
const RULE_SET_V3_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'schema', type: 'uint8' },
      { name: 'engine', type: 'uint8' },
      { name: 'cadence', type: 'uint32' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          ...RULE_SET_V2_ABI[0].components[3].components,
          { name: 'claimDelay', type: 'uint32' },
          { name: 'yapBasePoints', type: 'uint16' },
          { name: 'yapWeightLikes', type: 'uint16' },
          { name: 'yapWeightReposts', type: 'uint16' },
          { name: 'yapWeightReplies', type: 'uint16' },
          { name: 'yapWeightQuotes', type: 'uint16' },
          { name: 'yapRankDecayPct', type: 'uint16[]' },
          { name: 'yapTrackPosts', type: 'uint8' },
          { name: 'yapCountPosts', type: 'uint8' },
          { name: 'yapCopyThresholdPct', type: 'uint8' },
        ],
      },
    ],
  },
] as const;

/**
 * Schema 4: the v3 row with the filters in real hours (`jailHours`, `firstSeenHours`; `excludeSellers` means "within the
 * period being paid") and, after the claim delay, the branch period and the payee address (zero on other branches).
 */
const RULE_SET_V4_ABI = [
  {
    type: 'tuple',
    components: [
      { name: 'schema', type: 'uint8' },
      { name: 'engine', type: 'uint8' },
      { name: 'cadence', type: 'uint32' },
      {
        name: 'branches',
        type: 'tuple[]',
        components: [
          { name: 'bps', type: 'uint16' },
          { name: 'minHoldUsd', type: 'uint32' },
          { name: 'minHoldHours', type: 'uint16' },
          { name: 'bandKind', type: 'uint8' },
          { name: 'bandA', type: 'uint16' },
          { name: 'bandB', type: 'uint16' },
          { name: 'jailHours', type: 'uint16' },
          { name: 'excludeSellers', type: 'bool' },
          { name: 'firstSeenHours', type: 'uint16' },
          { name: 'weightKind', type: 'uint8' },
          { name: 'rampDays', type: 'uint16' },
          { name: 'maxMultBps', type: 'uint32' },
          { name: 'payoutKind', type: 'uint8' },
          { name: 'prizeBps', type: 'uint16[]' },
          { name: 'minPotUsd', type: 'uint32' },
          { name: 'maxPerWalletBps', type: 'uint16' },
          { name: 'sourceKind', type: 'uint8' },
          { name: 'sourceChainId', type: 'uint32' },
          { name: 'collection', type: 'address' },
          { name: 'minNftCount', type: 'uint16' },
          { name: 'startAfterDays', type: 'uint16' },
          { name: 'claimDelay', type: 'uint32' },
          { name: 'everyHours', type: 'uint16' },
          { name: 'payee', type: 'address' },
          { name: 'yapBasePoints', type: 'uint16' },
          { name: 'yapWeightLikes', type: 'uint16' },
          { name: 'yapWeightReposts', type: 'uint16' },
          { name: 'yapWeightReplies', type: 'uint16' },
          { name: 'yapWeightQuotes', type: 'uint16' },
          { name: 'yapRankDecayPct', type: 'uint16[]' },
          { name: 'yapTrackPosts', type: 'uint8' },
          { name: 'yapCountPosts', type: 'uint8' },
          { name: 'yapCopyThresholdPct', type: 'uint8' },
        ],
      },
    ],
  },
] as const;

const CADENCE = { daily: 0, weekly: 1 } as const;
const BAND = { none: 0, bandTop: 1, bandBottom: 2, bandMiddle: 3 } as const;
const WEIGHT = { spot: 0, twab: 1, minStreak: 2, flat: 3, sqrt: 4 } as const;
/** Schema 2 only: appended after the v1 ordinals, which never change. */
const WEIGHT_V2 = { ...WEIGHT, count: 5 } as const;
/** Schema 3 only: appended after the v2 ordinals. */
const WEIGHT_V3 = { ...WEIGHT_V2, xScore: 6 } as const;
/** Schema 4 only: appended after the v3 ordinals. */
const WEIGHT_V4 = { ...WEIGHT_V3, payee: 7 } as const;
const PAYOUT = { distribute: 0, draw: 1 } as const;
const SOURCE_KIND = { token: 0, nftHolders: 1, xPosters: 2 } as const;
/** Schema 4 only: appended after the v3 ordinals. */
const SOURCE_KIND_V4 = { ...SOURCE_KIND, payee: 3 } as const;
/** Base mainnet: the chain id an NFT source on `base` hashes as. */
const CHAIN_ID_BY_NAME = { base: CHAIN_ID } as const;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

/** The enum ordinals bound into the hash; pinned by a test because a change here changes every hash. */
export const ENCODING_ORDINALS = {
  v1: { cadence: CADENCE, band: BAND, weight: WEIGHT, payout: PAYOUT },
  v2: { weight: WEIGHT_V2, sourceKind: SOURCE_KIND },
  v3: { weight: WEIGHT_V3 },
  v4: { weight: WEIGHT_V4, sourceKind: SOURCE_KIND_V4 },
} as const;

type AnyFilter = Filter | NftFilter;
type BranchRowInput = {
  bps: number;
  filters: readonly AnyFilter[];
  weight: { kind: keyof typeof WEIGHT_V4; rampDays?: number; maxMultBps?: number };
  payout: Payout;
  limits: { minPotUsd: number; maxPerWalletBps?: number | undefined };
};

function find<K extends AnyFilter['kind']>(
  filters: readonly AnyFilter[],
  kind: K,
): Extract<AnyFilter, { kind: K }> | undefined {
  return filters.find((f): f is Extract<AnyFilter, { kind: K }> => f.kind === kind);
}

/** One flat row per branch: absent optional blocks encode as 0, so filter order and omitted keys cannot change the hash. */
function encodeBranch(b: BranchRowInput) {
  const usd = find(b.filters, 'minHoldUsd');
  const hours = find(b.filters, 'minHoldHours');
  const top = find(b.filters, 'bandTop');
  const bottom = find(b.filters, 'bandBottom');
  const middle = find(b.filters, 'bandMiddle');
  const jail = find(b.filters, 'jail');
  const firstSeen = find(b.filters, 'firstSeenWithinEpochs');

  let bandKind: number = BAND.none;
  let bandA = 0;
  let bandB = 0;
  if (top) [bandKind, bandA] = [BAND.bandTop, top.n];
  else if (bottom) [bandKind, bandA] = [BAND.bandBottom, bottom.pct];
  else if (middle)
    [bandKind, bandA, bandB] = [BAND.bandMiddle, middle.excludeTopPct, middle.excludeBottomPct];

  const streak = b.weight.kind === 'minStreak' ? b.weight : undefined;
  // Only v2 rule sets can carry `count`; the schema keeps it out of v1, so the v1 ordinals are untouched.
  return {
    bps: b.bps,
    minHoldUsd: usd?.usd ?? 0,
    minHoldHours: hours?.hours ?? 0,
    bandKind,
    bandA,
    bandB,
    jailEpochs: jail?.epochs ?? 0,
    excludeSellers: find(b.filters, 'excludeSellersInEpoch') !== undefined,
    firstSeenEpochs: firstSeen?.epochs ?? 0,
    weightKind: WEIGHT_V4[b.weight.kind],
    rampDays: streak?.rampDays ?? 0,
    maxMultBps: streak?.maxMultBps ?? 0,
    payoutKind: PAYOUT[b.payout.kind],
    prizeBps: b.payout.kind === 'draw' ? [...b.payout.prizeBps] : [],
    minPotUsd: b.limits.minPotUsd,
    maxPerWalletBps: b.limits.maxPerWalletBps ?? 0,
  };
}

function encodeBranchV2(b: BranchV2) {
  const row = encodeBranch(b);
  if (b.source.kind === 'token') {
    return {
      ...row,
      sourceKind: SOURCE_KIND.token,
      sourceChainId: 0,
      collection: ZERO_ADDRESS,
      minNftCount: 0,
      startAfterDays: 0,
    };
  }
  return {
    ...row,
    sourceKind: SOURCE_KIND.nftHolders,
    sourceChainId: CHAIN_ID_BY_NAME[b.source.chain],
    collection: b.source.collection as `0x${string}`,
    minNftCount: find(b.filters, 'minNftCount')?.count ?? 0,
    startAfterDays: b.source.startAfterDays,
  };
}

const NO_YAP = {
  yapBasePoints: 0,
  yapWeightLikes: 0,
  yapWeightReposts: 0,
  yapWeightReplies: 0,
  yapWeightQuotes: 0,
  yapRankDecayPct: [] as number[],
  yapTrackPosts: 0,
  yapCountPosts: 0,
  yapCopyThresholdPct: 0,
};

function encodeYapBranch(b: YapBranchV3) {
  const row = encodeBranch({
    bps: b.bps,
    filters: [],
    weight: { kind: 'xScore' },
    payout: b.payout,
    limits: { minPotUsd: 0, maxPerWalletBps: b.limits.maxPerWalletBps },
  });
  return {
    ...row,
    sourceKind: SOURCE_KIND.xPosters,
    sourceChainId: 0,
    collection: ZERO_ADDRESS,
    minNftCount: 0,
    startAfterDays: 0,
    claimDelay: b.claimDelay,
    yapBasePoints: b.scoring.basePoints,
    yapWeightLikes: b.scoring.weights.likes,
    yapWeightReposts: b.scoring.weights.reposts,
    yapWeightReplies: b.scoring.weights.replies,
    yapWeightQuotes: b.scoring.weights.quotes,
    yapRankDecayPct: [...b.scoring.rankDecayPct],
    yapTrackPosts: b.scoring.trackPosts,
    yapCountPosts: b.scoring.countPosts,
    yapCopyThresholdPct: b.scoring.copyThresholdPct,
  };
}

function encodeBranchV3(b: BranchV3) {
  if (b.source.kind === 'xPosters') return encodeYapBranch(b as YapBranchV3);
  const { claimDelay, ...v2 } = b as Exclude<BranchV3, YapBranchV3>;
  return { ...encodeBranchV2(v2 as BranchV2), claimDelay, ...NO_YAP };
}

const HOUR_FILTER_KINDS: readonly string[] = ['jail', 'excludeSellersInPeriod', 'firstSeenWithinHours'];

/** One flat schema 4 row per branch, built from the v2/v3 row of the same branch. */
function encodeBranchV4(b: BranchV4) {
  const { schedule } = b;
  const v4 = { everyHours: schedule.everyHours, payee: ZERO_ADDRESS as `0x${string}` };
  if (b.source.kind === 'payee') {
    // a payee branch has no filters and no weight: the row carries zeros and the payee weight ordinal
    const row = encodeBranchV2({
      bps: b.bps,
      filters: [],
      weight: { kind: 'payee' },
      payout: b.payout,
      limits: { minPotUsd: 0, maxPerWalletBps: b.limits.maxPerWalletBps },
      source: { kind: 'token' },
    } as unknown as BranchV2);
    return v4Row({ ...row, ...NO_YAP }, b.claimDelay, {
      ...v4,
      sourceKind: SOURCE_KIND_V4.payee,
      payee: b.source.address as `0x${string}`,
    });
  }
  if (b.source.kind === 'xPosters') {
    const { schedule: _schedule, ...v3 } = b as YapBranchV4;
    const { claimDelay, ...row } = encodeYapBranch(v3);
    return v4Row(row, claimDelay, v4);
  }
  const { schedule: _schedule, ...rest } = b as TokenBranchV4 | NftBranchV4;
  if (rest.source.kind === 'nftHolders') {
    const { claimDelay, ...v2 } = rest as Omit<NftBranchV4, 'schedule'>;
    return v4Row({ ...encodeBranchV2(v2 as BranchV2), ...NO_YAP }, claimDelay, v4);
  }
  const token = rest as Omit<TokenBranchV4, 'schedule'>;
  const hours = (kind: 'jail' | 'firstSeenWithinHours') => {
    const f = token.filters.find((x) => x.kind === kind);
    return f && 'hours' in f ? f.hours : 0;
  };
  // the filters both schemas share go through the common row; the hour filters are schema 4 columns
  const shared = token.filters.filter((f) => !HOUR_FILTER_KINDS.includes(f.kind));
  const row = encodeBranchV2({ ...token, filters: shared } as unknown as BranchV2);
  return v4Row({ ...row, ...NO_YAP }, token.claimDelay, {
    ...v4,
    jailHours: hours('jail'),
    firstSeenHours: hours('firstSeenWithinHours'),
    excludeSellers: token.filters.some((f) => f.kind === 'excludeSellersInPeriod'),
  });
}

/** Swaps the epoch filter columns of a v2/v3 row for the schema 4 ones and adds the claim delay, period and payee. */
function v4Row<R extends { jailEpochs: number; firstSeenEpochs: number; excludeSellers: boolean }>(
  row: R,
  claimDelay: number,
  extra: {
    everyHours: number;
    payee: `0x${string}`;
    sourceKind?: number;
    jailHours?: number;
    firstSeenHours?: number;
    excludeSellers?: boolean;
  },
) {
  const { jailEpochs: _jail, firstSeenEpochs: _first, ...rest } = row;
  const { jailHours, firstSeenHours, excludeSellers, sourceKind, ...tail } = extra;
  return {
    ...rest,
    ...(sourceKind === undefined ? {} : { sourceKind }),
    jailHours: jailHours ?? 0,
    firstSeenHours: firstSeenHours ?? 0,
    excludeSellers: excludeSellers ?? false,
    claimDelay,
    ...tail,
  };
}

/**
 * Canonical ABI encoding of the resolved rule set. Validates first, so an invalid or hand-edited object can never be
 * hashed; the same bytes are what an off-chain verifier or a future on-chain reader would decode. Schema 1 and schema 2
 * use separate layouts, so a v1 hash can never change when v2 evolves.
 */
export function encodeRuleSet(input: AnyRuleSet): Hex {
  const version = (input as { schema?: unknown }).schema;
  if (version === 4) {
    const rs = ruleSetV4Schema.parse(input);
    return encodeAbiParameters(RULE_SET_V4_ABI, [
      {
        schema: rs.schema,
        engine: rs.engine,
        cadence: rs.cadenceHours * 3600,
        branches: rs.branches.map(encodeBranchV4),
      },
    ]);
  }
  if (version === 3) {
    const rs = ruleSetV3Schema.parse(input);
    return encodeAbiParameters(RULE_SET_V3_ABI, [
      {
        schema: rs.schema,
        engine: rs.engine,
        cadence: rs.cadenceHours * 3600,
        branches: rs.branches.map(encodeBranchV3),
      },
    ]);
  }
  if (version === 2) {
    const rs = ruleSetV2Schema.parse(input);
    return encodeAbiParameters(RULE_SET_V2_ABI, [
      {
        schema: rs.schema,
        engine: rs.engine,
        cadence: CADENCE[rs.cadence],
        branches: rs.branches.map(encodeBranchV2),
      },
    ]);
  }
  return encodeRuleSetV1(input as RuleSetV1);
}

function encodeRuleSetV1(input: RuleSetV1): Hex {
  const rs = ruleSetV1Schema.parse(input);
  return encodeAbiParameters(RULE_SET_ABI, [
    {
      schema: rs.schema,
      engine: rs.engine,
      cadence: CADENCE[rs.cadence],
      branches: rs.branches.map(encodeBranch),
    },
  ]);
}

/** `keccak256(encodeRuleSet(rs))`: the value bound into the pool params, CREATE2 salt and launch config. */
export function ruleSetHash(rs: AnyRuleSet): Hex {
  return keccak256(encodeRuleSet(rs));
}
