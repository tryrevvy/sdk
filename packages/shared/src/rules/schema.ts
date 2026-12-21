import { z } from 'zod';

/** Rule-set schema version; bumping it is a new schema, never an edit of this one. */
export const RULE_SCHEMA_VERSION = 1;
/** Engine version the rule set is pinned to; defaults and system exclusions are fixed per engine version. */
export const RULE_ENGINE_VERSION = 1;

export const MAX_BRANCHES = 3;
export const MAX_PRIZES = 10;
export const MAX_PER_WALLET_BPS_CAP = 2000;
/** Floors against throwaway wallets, enforced for every branch. */
export const MIN_HOLD_HOURS_FLOOR = 24;
export const MIN_HOLD_USD_FLOOR = 10;
/** Raised floor for weights/filters where each extra wallet earns as much as a big one. */
export const MIN_HOLD_USD_STRICT_FLOOR = 25;

const int = (min: number, max: number) => z.number().int().min(min).max(max);

const minHoldUsdFilter = z.strictObject({
  kind: z.literal('minHoldUsd'),
  usd: int(MIN_HOLD_USD_FLOOR, 100_000),
});
const minHoldHoursFilter = z.strictObject({
  kind: z.literal('minHoldHours'),
  hours: int(MIN_HOLD_HOURS_FLOOR, 720),
});
const bandTopFilter = z.strictObject({ kind: z.literal('bandTop'), n: int(25, 1000) });
const bandBottomFilter = z.strictObject({ kind: z.literal('bandBottom'), pct: int(5, 50) });
const bandMiddleFilter = z.strictObject({
  kind: z.literal('bandMiddle'),
  excludeTopPct: int(5, 50),
  excludeBottomPct: int(5, 50),
});

export const filterSchema = z.discriminatedUnion('kind', [
  minHoldUsdFilter,
  minHoldHoursFilter,
  bandTopFilter,
  bandBottomFilter,
  bandMiddleFilter,
  /** Excluded for `epochs` epochs after a balance drop between two consecutive samples. */
  z.strictObject({ kind: z.literal('jail'), epochs: int(1, 8) }),
  /** Excluded from an epoch in which the balance dropped between two consecutive samples. */
  z.strictObject({ kind: z.literal('excludeSellersInEpoch') }),
  z.strictObject({ kind: z.literal('firstSeenWithinEpochs'), epochs: int(1, 4) }),
]);
export type Filter = z.infer<typeof filterSchema>;
export type FilterKind = Filter['kind'];

export const weightSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('spot') }),
  z.strictObject({ kind: z.literal('twab') }),
  z.strictObject({
    kind: z.literal('minStreak'),
    rampDays: int(1, 30),
    maxMultBps: int(10_001, 50_000),
  }),
  z.strictObject({ kind: z.literal('flat') }),
  z.strictObject({ kind: z.literal('sqrt') }),
]);
export type Weight = z.infer<typeof weightSchema>;

export const payoutSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('distribute') }),
  z.strictObject({ kind: z.literal('draw'), prizeBps: z.array(int(1, 10_000)).min(1).max(MAX_PRIZES) }),
]);
export type Payout = z.infer<typeof payoutSchema>;

export const limitsSchema = z.strictObject({
  minPotUsd: int(1, 100_000),
  maxPerWalletBps: int(1, MAX_PER_WALLET_BPS_CAP).optional(),
});
export type Limits = z.infer<typeof limitsSchema>;

type Issue = (path: (string | number)[], message: string) => void;

/** Payout and limit rules shared by every branch flavour. */
function refinePayout(b: { payout: Payout; limits: Limits }, issue: Issue): void {
  if (b.payout.kind === 'distribute') {
    if (b.limits.maxPerWalletBps === undefined) {
      issue(['limits', 'maxPerWalletBps'], 'maxPerWalletBps is required on distribute');
    }
  } else {
    if (b.limits.maxPerWalletBps !== undefined) {
      issue(['limits', 'maxPerWalletBps'], 'maxPerWalletBps does not apply to a draw');
    }
    if (b.payout.prizeBps.reduce((a, c) => a + c, 0) !== 10_000) {
      issue(['payout', 'prizeBps'], 'prizeBps must sum to 10000');
    }
  }
}

/** Branch bps sum and draw count, shared by every rule-set version. */
function refineBranchSet(
  rs: { branches: readonly { bps: number; payout: Payout }[] },
  ctx: z.RefinementCtx,
): void {
  if (rs.branches.reduce((a, b) => a + b.bps, 0) !== 10_000) {
    ctx.addIssue({ code: 'custom', path: ['branches'], message: 'branch bps must sum to 10000' });
  }
  let draws = 0;
  rs.branches.forEach((b, i) => {
    if (b.payout.kind !== 'draw') return;
    draws += 1;
    if (draws > 1) {
      ctx.addIssue({ code: 'custom', path: ['branches', i, 'payout'], message: 'at most one draw branch' });
    }
  });
}

const BAND_KINDS: readonly string[] = ['bandTop', 'bandBottom', 'bandMiddle'];
const STRICT_FLOOR_KINDS: readonly string[] = ['bandBottom', 'bandMiddle', 'firstSeenWithinEpochs'];

/** The part of a token filter the shared floor rules read; every filter flavour of every schema fits it. */
interface TokenFilterShape {
  kind: string;
  usd?: number;
  excludeTopPct?: number;
  excludeBottomPct?: number;
}

/**
 * Filter set and floor rules of a token branch, shared by every schema: no duplicate filter group, both holding floors
 * present, the raised USD floor on branches where each extra wallet earns as much as a big one, and a middle band that
 * keeps at least 10% of holders. `strictKinds` names the filters that raise the floor.
 */
function refineTokenFilters(
  b: { filters: readonly TokenFilterShape[]; weight: Weight },
  strictKinds: readonly string[],
  issue: Issue,
): void {
  const seen = new Set<string>();
  b.filters.forEach((f, i) => {
    const group = BAND_KINDS.includes(f.kind) ? 'band' : f.kind;
    if (seen.has(group)) issue(['filters', i], `duplicate ${group} filter`);
    seen.add(group);
  });

  const usdIdx = b.filters.findIndex((f) => f.kind === 'minHoldUsd');
  if (usdIdx < 0) issue(['filters'], 'minHoldUsd filter is required');
  if (!b.filters.some((f) => f.kind === 'minHoldHours'))
    issue(['filters'], 'minHoldHours filter is required');

  const strict =
    b.weight.kind === 'flat' ||
    b.weight.kind === 'sqrt' ||
    b.filters.some((f) => strictKinds.includes(f.kind));
  const usd = b.filters[usdIdx];
  if (strict && usd?.kind === 'minHoldUsd' && (usd.usd ?? 0) < MIN_HOLD_USD_STRICT_FLOOR) {
    issue(
      ['filters', usdIdx, 'usd'],
      `minHoldUsd must be at least ${MIN_HOLD_USD_STRICT_FLOOR} for this branch`,
    );
  }

  const mid = b.filters.find((f) => f.kind === 'bandMiddle');
  if (mid && (mid.excludeTopPct ?? 0) + (mid.excludeBottomPct ?? 0) > 90) {
    issue(['filters', b.filters.indexOf(mid)], 'middle band must keep at least 10% of holders');
  }
}

export const branchSchema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(filterSchema).min(2).max(8),
    weight: weightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
  })
  .superRefine((b, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    refineTokenFilters(b, STRICT_FLOOR_KINDS, issue);
    refinePayout(b, issue);
  });
export type Branch = z.infer<typeof branchSchema>;

export const ruleSetV1Schema = z
  .strictObject({
    schema: z.literal(RULE_SCHEMA_VERSION),
    engine: z.literal(RULE_ENGINE_VERSION),
    cadence: z.enum(['daily', 'weekly']),
    branches: z.array(branchSchema).min(1).max(MAX_BRANCHES),
  })
  .superRefine(refineBranchSet);
export type RuleSetV1 = z.infer<typeof ruleSetV1Schema>;

// ---------------------------------------------------------------------------------------------------------------------
// Schema 2 / engine 2: every branch carries a source. A token branch is a v1 branch; an NFT branch pays holders of an
// ERC721 collection. Schema 1 stays exactly as above and refuses everything below.
// ---------------------------------------------------------------------------------------------------------------------

export const RULE_SCHEMA_VERSION_V2 = 2;
export const RULE_ENGINE_VERSION_V2 = 2;

export const MAX_NFT_COUNT_FLOOR = 100;
export const MAX_START_AFTER_DAYS = 30;
/** Chains an NFT collection may live on; more are added here and never change the hash format. */
export const NFT_CHAINS = ['base'] as const;

const collectionSchema = z
  .string()
  .regex(/^0x[0-9a-f]{40}$/, 'collection must be a lowercase 0x address')
  .refine((a) => !/^0x0{40}$/.test(a), 'collection must not be the zero address');

export const tokenSourceSchema = z.strictObject({ kind: z.literal('token') });
export const nftSourceSchema = z.strictObject({
  kind: z.literal('nftHolders'),
  chain: z.enum(NFT_CHAINS),
  collection: collectionSchema,
  /** Epochs ending before launch + this many days roll, so the first payout pays the whole pile. */
  startAfterDays: int(0, MAX_START_AFTER_DAYS).default(0),
});
export type TokenSource = z.infer<typeof tokenSourceSchema>;
export type NftSource = z.infer<typeof nftSourceSchema>;
export type Source = TokenSource | NftSource;

export const nftFilterSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('minNftCount'), count: int(1, MAX_NFT_COUNT_FLOOR) }),
  z.strictObject({ kind: z.literal('minHoldHours'), hours: int(MIN_HOLD_HOURS_FLOOR, 720) }),
]);
export type NftFilter = z.infer<typeof nftFilterSchema>;

/** The minimum NFT count held across the epoch's samples. */
export const nftWeightSchema = z.strictObject({ kind: z.literal('count') });
export type NftWeight = z.infer<typeof nftWeightSchema>;

const tokenBranchV2Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(filterSchema).min(2).max(8),
    weight: weightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: tokenSourceSchema,
  })
  .superRefine((b, ctx) => {
    // the v1 rules apply to the token part unchanged
    const { source: _source, ...v1 } = b;
    const parsed = branchSchema.safeParse(v1);
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ ...i, code: 'custom' });
  });

const nftBranchV2Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(nftFilterSchema).length(2),
    weight: nftWeightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: nftSourceSchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    for (const kind of ['minNftCount', 'minHoldHours'] as const) {
      if (b.filters.filter((f) => f.kind === kind).length !== 1) {
        issue(['filters'], `exactly one ${kind} filter is required`);
      }
    }
    refinePayout(b, issue);
  });

export const branchV2Schema = z.union([tokenBranchV2Schema, nftBranchV2Schema]);
export type TokenBranchV2 = z.infer<typeof tokenBranchV2Schema>;
export type NftBranchV2 = z.infer<typeof nftBranchV2Schema>;
export type BranchV2 = TokenBranchV2 | NftBranchV2;

export const ruleSetV2Schema = z
  .strictObject({
    schema: z.literal(RULE_SCHEMA_VERSION_V2),
    engine: z.literal(RULE_ENGINE_VERSION_V2),
    cadence: z.enum(['daily', 'weekly']),
    branches: z.array(branchV2Schema).min(1).max(MAX_BRANCHES),
  })
  .superRefine(refineBranchSet);
export type RuleSetV2 = z.infer<typeof ruleSetV2Schema>;
/** What a hand-written or stored v2 rule set may omit (`startAfterDays` defaults to 0). */
export type RuleSetV2Input = z.input<typeof ruleSetV2Schema>;

/** Any readable rule set, told apart by `schema`. */
export const ruleSetSchema = z.discriminatedUnion('schema', [ruleSetV1Schema, ruleSetV2Schema]);
export type RuleSet = RuleSetV1 | RuleSetV2;

/** Validates a stored or submitted rule set of any known version; throws a `ZodError` on an unknown version. */
export function parseRuleSet(input: unknown): RuleSet {
  return ruleSetSchema.parse(input);
}
export function safeParseRuleSet(input: unknown) {
  return ruleSetSchema.safeParse(input);
}

/** Narrows to schema 1 for code paths (engine v1, today's launch flow) that cannot handle a source yet; throws otherwise. */
export function asRuleSetV1(rs: RuleSet): RuleSetV1 {
  if (rs.schema !== 1) throw new Error(`expected a schema 1 rule set, got schema ${rs.schema}`);
  return rs;
}

// ---------------------------------------------------------------------------------------------------------------------
// Schema 3 / engine 3: pools on the flexible factory. The cadence is any whole number of hours, every distribute branch
// carries its own claim delay, up to eight branches, several draws, and a branch can pay posters on X. Schemas 1 and 2
// stay exactly as above and refuse everything below. Round length, join gates and counted mentions of a poster branch
// are NOT part of the rule set: a creator can change them without changing the hash.
// ---------------------------------------------------------------------------------------------------------------------

export const RULE_SCHEMA_VERSION_V3 = 3;
export const RULE_ENGINE_VERSION_V3 = 3;

/** Branches the flexible factory accepts per pool. Schemas 1 and 2 keep `MAX_BRANCHES`. */
export const MAX_BRANCHES_V4 = 8;
export const MIN_CADENCE_HOURS = 1;
export const MAX_CADENCE_HOURS = 168;
/** Bounds of a distribute branch's claim delay, as the production factory enforces them. */
export const MIN_CLAIM_DELAY_SECONDS = 120;
export const MAX_CLAIM_DELAY_SECONDS = 604_800;
/** The pool cadence of a poster branch: every UTC hour is a commit point, rounds are whole hours of it. */
export const YAP_POOL_CADENCE_HOURS = 1;
/** One wallet may take any share of a poster branch: a round can have a single poster. */
export const YAP_MAX_PER_WALLET_BPS = 10_000;

export const xPostersSourceSchema = z.strictObject({ kind: z.literal('xPosters') });
export type XPostersSource = z.infer<typeof xPostersSourceSchema>;

/**
 * How a poster's round is scored; every value is hashed. Post score = likes x `likes` + reposts x `reposts` + replies x
 * `replies` + quotes x `quotes` (the author's own reposts, replies and quotes are taken off first). A poster is tracked on
 * the first `trackPosts` posts of a round, the best `countPosts` count with `rankDecayPct` by rank, and `basePoints` are
 * added once per round. A post at least `copyThresholdPct` similar to another poster's scores nothing.
 */
export const yapScoringSchema = z
  .strictObject({
    basePoints: int(0, 100),
    weights: z.strictObject({
      likes: int(0, 20),
      reposts: int(0, 20),
      replies: int(0, 20),
      quotes: int(0, 20),
    }),
    rankDecayPct: z.tuple([int(1, 100), int(1, 100), int(1, 100)]),
    trackPosts: int(1, 20),
    countPosts: int(1, 3),
    copyThresholdPct: int(50, 100),
  })
  .superRefine((s, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    if (s.countPosts > s.trackPosts) issue(['countPosts'], 'countPosts cannot exceed trackPosts');
    const [a, b, c] = s.rankDecayPct;
    if (a < b || b < c) issue(['rankDecayPct'], 'rankDecayPct must not rise with rank');
  });
export type YapScoring = z.infer<typeof yapScoringSchema>;

const claimDelaySchema = int(0, MAX_CLAIM_DELAY_SECONDS);

/** A distribute branch waits at least the production floor; a draw has no claim list, so its delay is 0. */
function refineClaimDelay(b: { payout: Payout; claimDelay: number }, issue: Issue): void {
  if (b.payout.kind === 'draw') {
    if (b.claimDelay !== 0) issue(['claimDelay'], 'claimDelay does not apply to a draw');
  } else if (b.claimDelay < MIN_CLAIM_DELAY_SECONDS) {
    issue(['claimDelay'], `claimDelay must be at least ${MIN_CLAIM_DELAY_SECONDS} seconds`);
  }
}

const tokenBranchV3Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(filterSchema).min(2).max(8),
    weight: weightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: tokenSourceSchema,
    claimDelay: claimDelaySchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    const { claimDelay: _delay, ...v2 } = b;
    const parsed = tokenBranchV2Schema.safeParse(v2);
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ ...i, code: 'custom' });
    refineClaimDelay(b, issue);
  });

const nftBranchV3Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(nftFilterSchema).length(2),
    weight: nftWeightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: nftSourceSchema,
    claimDelay: claimDelaySchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    const { claimDelay: _delay, ...v2 } = b;
    const parsed = nftBranchV2Schema.safeParse(v2);
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ ...i, code: 'custom' });
    refineClaimDelay(b, issue);
  });

const yapBranchV3Schema = z
  .strictObject({
    bps: int(1, 10_000),
    source: xPostersSourceSchema,
    scoring: yapScoringSchema,
    payout: z.strictObject({ kind: z.literal('distribute') }),
    limits: z.strictObject({ maxPerWalletBps: int(1, YAP_MAX_PER_WALLET_BPS) }),
    claimDelay: claimDelaySchema,
  })
  .superRefine((b, ctx) =>
    refineClaimDelay(b, (path, message) => ctx.addIssue({ code: 'custom', path, message })),
  );

export const branchV3Schema = z.union([tokenBranchV3Schema, nftBranchV3Schema, yapBranchV3Schema]);
export type TokenBranchV3 = z.infer<typeof tokenBranchV3Schema>;
export type NftBranchV3 = z.infer<typeof nftBranchV3Schema>;
export type YapBranchV3 = z.infer<typeof yapBranchV3Schema>;
export type BranchV3 = TokenBranchV3 | NftBranchV3 | YapBranchV3;

export const ruleSetV3Schema = z
  .strictObject({
    schema: z.literal(RULE_SCHEMA_VERSION_V3),
    engine: z.literal(RULE_ENGINE_VERSION_V3),
    /** Whole hours between epochs: the pool cadence is `cadenceHours` x 3600 seconds. */
    cadenceHours: int(MIN_CADENCE_HOURS, MAX_CADENCE_HOURS),
    branches: z.array(branchV3Schema).min(1).max(MAX_BRANCHES_V4),
  })
  .superRefine((rs, ctx) => {
    if (rs.branches.reduce((a, b) => a + b.bps, 0) !== 10_000) {
      ctx.addIssue({ code: 'custom', path: ['branches'], message: 'branch bps must sum to 10000' });
    }
    if (rs.branches.some((b) => b.source.kind === 'xPosters')) {
      if (rs.branches.length !== 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['branches'],
          message: 'a poster branch must be the only branch',
        });
      }
      if (rs.cadenceHours !== YAP_POOL_CADENCE_HOURS) {
        ctx.addIssue({
          code: 'custom',
          path: ['cadenceHours'],
          message: `a poster pool commits every ${YAP_POOL_CADENCE_HOURS} hour`,
        });
      }
    }
  });
export type RuleSetV3 = z.infer<typeof ruleSetV3Schema>;

export function parseAnyRuleSet(input: unknown): AnyRuleSet {
  return anyRuleSetSchema.parse(input);
}
export function safeParseAnyRuleSet(input: unknown) {
  return anyRuleSetSchema.safeParse(input);
}

// ---------------------------------------------------------------------------------------------------------------------
// Schema 4 / engine 4: composable pools. Schema 3 plus a schedule on every branch (hours between its payouts, counted
// from the pool start), a payee source that pays one fixed address, and filters measured in real hours instead of epochs,
// so a filter means the same thing whatever the branch's period is. A poster branch may share a pool with other
// branches. Schemas 1 to 3 stay exactly as above and refuse everything below.
// ---------------------------------------------------------------------------------------------------------------------

export const RULE_SCHEMA_VERSION_V4 = 4;
export const RULE_ENGINE_VERSION_V4 = 4;

/** Longest branch period, in hours: a week, the longest pool cadence the factories accept. */
export const MAX_EVERY_HOURS = MAX_CADENCE_HOURS;
/** Token and NFT branches (the reward programs) one pool may carry; the poster and payee branches are outside this count. */
export const MAX_REWARD_BRANCHES_V4 = 3;
/** Payee branches one pool may carry: the Security scan and Snowball. */
export const MAX_PAYEE_BRANCHES_V4 = 2;
/** Longest jail, and the furthest "first seen holding" looks back, in hours. */
export const MAX_JAIL_HOURS = 720;
export const MAX_FIRST_SEEN_HOURS = 96;

export const payeeSourceSchema = z.strictObject({
  kind: z.literal('payee'),
  /** The one address the branch pays: lowercase, never the zero address. */
  address: collectionSchema,
});
export type PayeeSource = z.infer<typeof payeeSourceSchema>;

export const filterV4Schema = z.discriminatedUnion('kind', [
  minHoldUsdFilter,
  minHoldHoursFilter,
  bandTopFilter,
  bandBottomFilter,
  bandMiddleFilter,
  /** Excluded for `hours` hours after a balance drop between two consecutive samples. */
  z.strictObject({ kind: z.literal('jail'), hours: int(1, MAX_JAIL_HOURS) }),
  /** Excluded when the balance dropped between two consecutive samples inside the period being paid. */
  z.strictObject({ kind: z.literal('excludeSellersInPeriod') }),
  /** Only wallets first seen holding within the last `hours` hours. */
  z.strictObject({ kind: z.literal('firstSeenWithinHours'), hours: int(1, MAX_FIRST_SEEN_HOURS) }),
]);
export type FilterV4 = z.infer<typeof filterV4Schema>;

/** Hours between a branch's payouts, counted from the pool start (the pool starts at the deploy hour, so there are no clock anchors). */
export const branchScheduleSchema = z.strictObject({ everyHours: int(MIN_CADENCE_HOURS, MAX_EVERY_HOURS) });
export type BranchSchedule = z.infer<typeof branchScheduleSchema>;

const STRICT_FLOOR_KINDS_V4: readonly string[] = ['bandBottom', 'bandMiddle', 'firstSeenWithinHours'];

/** A distribute branch's list opens before its next one can be committed, so its claim delay is shorter than its period. */
function refineSchedule(
  b: { payout: Payout; claimDelay: number; schedule: BranchSchedule },
  issue: Issue,
): void {
  if (b.payout.kind === 'distribute' && b.claimDelay >= b.schedule.everyHours * 3600) {
    issue(['claimDelay'], 'claimDelay must be shorter than the branch period');
  }
}

const tokenBranchV4Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(filterV4Schema).min(2).max(8),
    weight: weightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: tokenSourceSchema,
    claimDelay: claimDelaySchema,
    schedule: branchScheduleSchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    refineTokenFilters(b, STRICT_FLOOR_KINDS_V4, issue);
    refinePayout(b, issue);
    refineClaimDelay(b, issue);
    refineSchedule(b, issue);
  });

const nftBranchV4Schema = z
  .strictObject({
    bps: int(1, 10_000),
    filters: z.array(nftFilterSchema).length(2),
    weight: nftWeightSchema,
    payout: payoutSchema,
    limits: limitsSchema,
    source: nftSourceSchema,
    claimDelay: claimDelaySchema,
    schedule: branchScheduleSchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    const { schedule: _schedule, ...v3 } = b;
    const parsed = nftBranchV3Schema.safeParse(v3);
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ ...i, code: 'custom' });
    refineSchedule(b, issue);
  });

/** A poster branch commits at every hourly point; its round length is a creator setting outside the rule set. */
const yapBranchV4Schema = z
  .strictObject({
    bps: int(1, 10_000),
    source: xPostersSourceSchema,
    scoring: yapScoringSchema,
    payout: z.strictObject({ kind: z.literal('distribute') }),
    limits: z.strictObject({ maxPerWalletBps: int(1, YAP_MAX_PER_WALLET_BPS) }),
    claimDelay: claimDelaySchema,
    schedule: branchScheduleSchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    const { schedule: _schedule, ...v3 } = b;
    const parsed = yapBranchV3Schema.safeParse(v3);
    if (!parsed.success) for (const i of parsed.error.issues) ctx.addIssue({ ...i, code: 'custom' });
    if (b.schedule.everyHours !== YAP_POOL_CADENCE_HOURS) {
      issue(['schedule', 'everyHours'], `a poster branch commits every ${YAP_POOL_CADENCE_HOURS} hour`);
    }
    refineSchedule(b, issue);
  });

/** Pays one fixed address everything the branch is allocated. No filters, no weight, one wallet may take all of it. */
const payeeBranchV4Schema = z
  .strictObject({
    bps: int(1, 10_000),
    source: payeeSourceSchema,
    payout: z.strictObject({ kind: z.literal('distribute') }),
    limits: z.strictObject({ maxPerWalletBps: z.literal(10_000) }),
    claimDelay: claimDelaySchema,
    schedule: branchScheduleSchema,
  })
  .superRefine((b, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    refineClaimDelay(b, issue);
    refineSchedule(b, issue);
  });

export const branchV4Schema = z.union([
  tokenBranchV4Schema,
  nftBranchV4Schema,
  yapBranchV4Schema,
  payeeBranchV4Schema,
]);
export type TokenBranchV4 = z.infer<typeof tokenBranchV4Schema>;
export type NftBranchV4 = z.infer<typeof nftBranchV4Schema>;
export type YapBranchV4 = z.infer<typeof yapBranchV4Schema>;
export type PayeeBranchV4 = z.infer<typeof payeeBranchV4Schema>;
export type BranchV4 = TokenBranchV4 | NftBranchV4 | YapBranchV4 | PayeeBranchV4;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * The pool cadence of a schema 4 rule set, in hours: one hour when a poster branch is in (every UTC hour is a commit
 * point), otherwise the greatest common divisor of the branch periods, so every period is a whole number of epochs.
 */
export function poolCadenceHours(
  branches: readonly { source: { kind: string }; schedule: { everyHours: number } }[],
): number {
  if (branches.some((b) => b.source.kind === 'xPosters')) return YAP_POOL_CADENCE_HOURS;
  return branches.reduce((g, b) => gcd(g, b.schedule.everyHours), 0) || MIN_CADENCE_HOURS;
}

export const ruleSetV4Schema = z
  .strictObject({
    schema: z.literal(RULE_SCHEMA_VERSION_V4),
    engine: z.literal(RULE_ENGINE_VERSION_V4),
    /** Whole hours between epochs. Always `poolCadenceHours(branches)`: one canonical value per set of branches. */
    cadenceHours: int(MIN_CADENCE_HOURS, MAX_CADENCE_HOURS),
    branches: z.array(branchV4Schema).min(1).max(MAX_BRANCHES_V4),
  })
  .superRefine((rs, ctx) => {
    const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
    if (rs.branches.reduce((a, b) => a + b.bps, 0) !== 10_000) {
      issue(['branches'], 'branch bps must sum to 10000');
    }
    const count = (kind: string) => rs.branches.filter((b) => b.source.kind === kind).length;
    if (count('xPosters') > 1) issue(['branches'], 'at most one poster branch');
    // one payee for the Security scan and one for Snowball; the address tells them apart, so the two must differ
    if (count('payee') > MAX_PAYEE_BRANCHES_V4) {
      issue(['branches'], `at most ${MAX_PAYEE_BRANCHES_V4} payee branches`);
    }
    const payees = new Set<string>();
    rs.branches.forEach((b, i) => {
      if (b.source.kind !== 'payee') return;
      if (payees.has(b.source.address)) {
        issue(['branches', i, 'source', 'address'], 'two payee branches cannot pay the same address');
      }
      payees.add(b.source.address);
    });
    if (count('token') + count('nftHolders') > MAX_REWARD_BRANCHES_V4) {
      issue(['branches'], `at most ${MAX_REWARD_BRANCHES_V4} reward branches`);
    }
    let draws = 0;
    rs.branches.forEach((b, i) => {
      if (b.payout.kind !== 'draw') return;
      draws += 1;
      if (draws > 1) issue(['branches', i, 'payout'], 'at most one draw branch');
    });
    const cadence = poolCadenceHours(rs.branches);
    if (rs.cadenceHours !== cadence) {
      issue(['cadenceHours'], `the pool cadence of these branches is ${cadence} hours`);
    }
    rs.branches.forEach((b, i) => {
      if (b.schedule.everyHours % rs.cadenceHours !== 0) {
        issue(['branches', i, 'schedule', 'everyHours'], 'a branch period must be a whole number of epochs');
      }
    });
  });
export type RuleSetV4 = z.infer<typeof ruleSetV4Schema>;

/** Any rule set the platform can store or show, schemas 1 to 4. `ruleSetSchema` keeps meaning schemas 1 and 2. */
export const anyRuleSetSchema = z.discriminatedUnion('schema', [
  ruleSetV1Schema,
  ruleSetV2Schema,
  ruleSetV3Schema,
  ruleSetV4Schema,
]);
export type AnyRuleSet = RuleSet | RuleSetV3 | RuleSetV4;
