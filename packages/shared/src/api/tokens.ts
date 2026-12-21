import { z } from 'zod';
import { LAUNCHPADS } from '../launchpads/registry.js';
import { MIND_FLAGS, MIND_STATES } from '../minds/state.js';
import { ALL_PRESET_IDS, knownPresetIds, PROGRAM_TAG_IDS } from '../rules/presets.js';
import {
  addressSchema,
  baseUnitsSchema,
  fallbackKindSchema,
  fundingFields,
  hex32Schema,
  indexedBlockSchema,
  isoDateSchema,
  isoDateTimeSchema,
  lineKindSchema,
  pageSchema,
  paginationQuery,
  runOutcomeSchema,
  signedDecimalSchema,
  skipReasonSchema,
  tokenOriginSchema,
  txHashSchema,
  usdSchema,
  vaultStatusSchema,
} from './common.js';
import { snowballSummarySchema } from './snowball.js';

/** The funding facts on a token card or page: only a token with a program pool has them. */
const tokenFundingFields = { ...fundingFields, fundingStopped: z.boolean().optional() };

/** `split` is the creator-facing view of the vault split in whole percent (sums to 100; zero lines are omitted). */
export const splitEntrySchema = z.object({ kind: lineKindSchema, pct: z.number().int().min(0).max(100) });

// ---- GET /tokens ---------------------------------------------------------------------------------------------

export const TOKEN_SORTS = ['market_cap', 'fees_routed', 'volume_24h', 'newest'] as const;
/** Every sort the list accepts; `market_cap` is the default and `trending` is opt-in. */
export const TOKEN_LIST_SORTS = ['trending', ...TOKEN_SORTS] as const;

/** What put a token on the Trending row: the strongest weighted term of its score. */
export const TRENDING_REASON_KINDS = ['fees', 'volume', 'trades', 'holders', 'memes'] as const;

export const tokenListQuerySchema = paginationQuery(24).extend({
  pair: z.enum(['crypto', 'stock']).optional(),
  /** Only tokens whose pair quote is of this kind (`ecosystem`, `crypto`, `stock`, `native` = ETH, `stable` = USDC). */
  quoteKind: z.enum(['native', 'stable', 'stock', 'crypto', 'ecosystem']).optional(),
  quote: z.string().min(1).max(64).optional().meta({ description: 'ETH address, USDC or a stock symbol' }),
  new: z.literal('7d').optional(),
  q: z.string().min(1).max(100).optional(),
  /** `trending` lists the eligible tokens by score, then every other token by launch time (newest first). */
  sort: z.enum(TOKEN_LIST_SORTS).default('market_cap'),
  /** Only tokens whose draw is still running. */
  draw: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** Only tokens launched with this reward program preset. */
  program: z.enum(PROGRAM_TAG_IDS).optional(),
  /** Only tokens that have a mind. */
  hasMind: z.literal('1').optional(),
  /** Only tokens whose Yap program is running. */
  yapLive: z.literal('1').optional(),
  /** Only tokens whose pair is a stock. */
  stock: z.literal('1').optional(),
  /** Only tokens launched on this launchpad. */
  launchpad: z.enum(LAUNCHPADS).optional(),
  /** Only tokens connected from Clanker (`origin: connect`). */
  connected: z.literal('1').optional(),
  /** `true`: only Quantum tokens (the creator is a WotsVault); `false`: every other token. */
  quantum: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

/** The pair's quote asset as the UI shows it: `symbol` is the display symbol (`AAPL`, not the on-chain `AAPLc`). */
export const pairQuoteSchema = z.object({
  kind: z.enum(['crypto', 'stock']),
  /** The quote's own kind (`native` = ETH, `stable` = USDC, `ecosystem` = CLANKER...). Present on Clanker v5 tokens only; absent means read `kind`. */
  category: z.enum(['native', 'stable', 'stock', 'crypto', 'ecosystem']).optional(),
  symbol: z.string(),
  address: addressSchema,
  decimals: z.number().int().nonnegative(),
});

/** The mind of a token as a card shows it. Built only from what the public minds directory and gallery show. */
export const tokenMindSchema = z.object({
  slug: z.string().nullable(),
  state: z.enum(MIND_STATES),
  flags: z.array(z.enum(MIND_FLAGS)),
  /** The first sentence of the mind's public personality, at most 80 characters; null when it has none. */
  tagline: z.string().nullable(),
  /** The newest visible post; null before the first one. */
  lastPost: z
    .object({
      at: isoDateTimeSchema,
      kind: z.enum(['image', 'video', 'text']),
      mediaUrl: z.string().optional(),
      text: z.string().optional(),
    })
    .nullable(),
});

/** The Trending score and why: `value` is the raw figure behind the reason (USD, a count of trades or of posts). */
export const tokenTrendingSchema = z.object({
  score: z.number(),
  reason: z.object({ kind: z.enum(TRENDING_REASON_KINDS), value: z.number() }),
});

export const tokenListItemSchema = z.object({
  token: addressSchema,
  symbol: z.string(),
  name: z.string(),
  imageUrl: z.string().nullable(),
  vault: addressSchema,
  status: vaultStatusSchema,
  quote: pairQuoteSchema,
  priceUsd: usdSchema.nullable(),
  marketCapUsd: usdSchema.nullable(),
  volume24hUsd: usdSchema,
  feesRoutedUsd: usdSchema,
  split: z.array(splitEntrySchema),
  fallback: fallbackKindSchema,
  /** Present when the token launched with a prize draw. `active`: draws have not ended. */
  draw: z.object({ cadence: z.enum(['daily', 'weekly']), active: z.boolean() }).optional(),
  /** Reward program presets the token launched with; absent when it has none. */
  programs: z.preprocess(knownPresetIds, z.array(z.enum(ALL_PRESET_IDS))).optional(),
  /** The token's program pool (Yap included) and the kinds of program it runs; absent when the token has none. */
  programPool: addressSchema.optional(),
  programKinds: z.array(z.string()).optional(),
  /** True when the token's creator is a Quantum vault. Absent (an API from before Quantum mode) reads as false. */
  quantum: z.boolean().optional(),
  /** When the token went on Revvy: its launch, or for a connected token the moment its adopt vault was activated. */
  createdAt: isoDateTimeSchema,
  /** The API always sends it; absent (an API from before connected tokens) reads as `launch`. */
  origin: tokenOriginSchema.optional(),
  /** When the adopt vault was activated; null for a token Revvy launched. */
  connectedAt: isoDateTimeSchema.nullable().optional(),
  /** "Programs not funded" facts; present only for a token with a program pool (see `fundingFields`). */
  ...tokenFundingFields,
  // ---- rolling-24h market data; every field is null while it is unknown ----
  /** Price change over the last 24 h, in percent. */
  priceChange24hPct: signedDecimalSchema.nullable().optional(),
  /** Fees claimed in the last 24 h (rolling, not the UTC day), valued at the live pool price. */
  fees24hUsd: usdSchema.nullable().optional(),
  trades24h: z.number().int().nonnegative().nullable().optional(),
  /** Wallets holding the token, protocol addresses excluded; null where holders are not indexed. */
  holders: z.number().int().nonnegative().nullable().optional(),
  /** Hourly closes in USD, oldest first, at most 24. */
  sparkline24h: z.array(usdSchema).nullable().optional(),
  /** Set only for tokens eligible for the Trending row. */
  trending: tokenTrendingSchema.nullable().optional(),
  /** Null when the token has no mind. */
  mind: tokenMindSchema.nullable().optional(),
});
export const tokenListResponseSchema = pageSchema(tokenListItemSchema);

// ---- GET /tokens/{token} -------------------------------------------------------------------------------------

/** The o1 Tax settings of the token in bps (read from `LaunchTaxConfigured`); null until the indexer has them. */
export const tokenTaxSchema = z.object({
  buyTaxBps: z.number().int().nonnegative(),
  sellTaxBps: z.number().int().nonnegative(),
  /** Shares of the post-protocol remainder, in bps (sum 10,000). */
  creatorShareBps: z.number().int().nonnegative(),
  burnShareBps: z.number().int().nonnegative(),
  dividendShareBps: z.number().int().nonnegative(),
  integratorShareBps: z.number().int().nonnegative(),
  antiSnipe: z.boolean(),
  /** Clanker v5 only: whole tokens a holder needs to earn dividends; "0" when there is no dividend share. */
  minimumHoldingTokens: z.string().regex(/^\d+$/).optional(),
  /** Clanker v5 only: the Clanker policy the token was admitted under (frozen per pool). */
  admittedPolicy: z
    .object({
      protocolTaxShareBps: z.number().int().nonnegative(),
      minProtocolFeeBps: z.number().int().nonnegative(),
      maxProtocolFeeBps: z.number().int().nonnegative(),
      protocolFeeRecipient: addressSchema,
      antiSnipeStartBps: z.number().int().nonnegative(),
      antiSnipeWindowSeconds: z.number().int().nonnegative(),
      minimumHoldingFloorTokens: z.string().regex(/^\d+$/),
    })
    .optional(),
});

/** How the vault splits the creator allocation (fixed at launch, bps sum 10,000). */
export const tokenSplitSchema = z.object({
  mindBps: z.number().int().nonnegative(),
  treasuryBps: z.number().int().nonnegative(),
  /** The Holders line, Clanker only; 0 for every o1 token. */
  holdersBps: z.number().int().nonnegative(),
  creatorBps: z.number().int().nonnegative(),
  /** Receives the TREASURY line; null when that line is 0. */
  treasuryTo: addressSchema.nullable(),
  /** Where the MIND share goes when it is not sent to the compute treasury. */
  fallback: fallbackKindSchema,
});

/**
 * Clanker v5 only: whether the picture, description and links on Clanker match what the launch stored, read from the
 * token on chain. `on-clanker`: both match; `changed`: present but different (the creator wrote something else);
 * `missing`: not published yet; `unknown`: the chain could not be read, so nothing should change on screen.
 */
export const clankerMetadataStateSchema = z.enum(['on-clanker', 'changed', 'missing', 'unknown']);
export const clankerMetadataStatusSchema = z.object({
  state: clankerMetadataStateSchema,
  checkedAt: isoDateTimeSchema,
});

/**
 * One Clanker fee slot of a connected token, read from the chain (a short cache) with the vault's own join records.
 * `vault`: its fees go to the vault; `pending`: handed to the vault, the keeper's next run activates it; `outside`: Revvy does
 * not control it and its admin can change it at any time.
 */
export const tokenFeeSlotSchema = z.object({
  idx: z.number().int().min(0).max(7),
  /** the slot that carries the creator rights (named "Creator slot" on the page); absent from an API from before this field */
  isCreator: z.boolean().optional(),
  /** bps of the token's fee flow this slot carries */
  bps: z.number().int().min(0).max(10_000),
  destination: z.enum(['vault', 'pending', 'outside']),
  /** who the slot's creator part is paid to once it is in the vault; absent for a slot outside */
  payee: addressSchema.optional(),
  /** where the slot's fees go now (the vault once the slot is active) */
  recipient: addressSchema,
  admin: addressSchema,
  /** somebody can still change the slot (everything but a slot that is active in the vault) */
  changeable: z.boolean(),
});
export type TokenFeeSlot = z.infer<typeof tokenFeeSlotSchema>;

export const tokenDetailResponseSchema = z.object({
  token: addressSchema,
  symbol: z.string(),
  launchpad: z.enum(LAUNCHPADS),
  /** Whole tokens minted at launch; each launchpad mints its own supply. */
  supplyWhole: z.string().regex(/^\d+$/),
  vault: addressSchema,
  poolId: hex32Schema,
  /** Launch time of the vault, same value as `createdAt` in the list. */
  createdAt: isoDateTimeSchema,
  /** The API always sends it; absent (an API from before connected tokens) reads as `launch`. */
  origin: tokenOriginSchema.optional(),
  /** When the adopt vault was activated; null for a token Revvy launched. */
  connectedAt: isoDateTimeSchema.nullable().optional(),
  /** When the token itself was launched: for a connected token, its creation on Clanker, before it came to Revvy; else `createdAt`. The API always sends it; absent reads as `createdAt`. */
  launchedAt: isoDateTimeSchema.optional(),
  /** Where a connected token was launched (`clanker` v4, `clanker-v5`); null for a token Revvy launched. */
  launchedOn: z.enum(LAUNCHPADS).nullable().optional(),
  /**
   * A connected token only: the part of the token's fee flow that stays with recipients Revvy's vault did not take over (set
   * on Clanker, read-only here), in bps of the whole flow, and who they are. Null for every other token.
   */
  otherShares: z
    .object({
      bps: z.number().int().nonnegative(),
      recipients: z.array(z.object({ address: addressSchema, bps: z.number().int().nonnegative() })),
    })
    .nullable()
    .optional(),
  /**
   * A connected token only, when connecting tokens with several fee slots is on and the chain answered: every fee slot with where
   * it goes. Absent otherwise.
   */
  feeSlots: z.array(tokenFeeSlotSchema).optional(),
  /** With `feeSlots`: the vault takes slots in now (the on-chain switch). Absent or false: no way to add a slot is offered. */
  feeSlotsJoinOpen: z.boolean().optional(),
  ...tokenFundingFields,
  /** The public creator: for a Quantum token the Quantum vault itself. */
  creator: addressSchema,
  /** Who acts for the vault: the creator, or the Quantum vault's manager. Absent (an older API) reads as the creator. */
  controller: addressSchema.optional(),
  /** True when the creator is a Quantum vault. Absent reads as false. */
  quantum: z.boolean().optional(),
  status: vaultStatusSchema,
  /** The pair's quote asset, same shape as in the token list. */
  quote: pairQuoteSchema,
  metadata: z.object({
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    socials: z.object({
      website: z.string().nullable().optional(),
      x: z.string().nullable().optional(),
      farcaster: z.string().nullable().optional(),
      telegram: z.string().nullable().optional(),
    }),
  }),
  market: z.object({
    priceUsd: usdSchema.nullable(),
    marketCapUsd: usdSchema.nullable(),
    volume24hUsd: usdSchema,
    priceChange24hPct: signedDecimalSchema.nullable(),
    priceSource: z.string(),
  }),
  nextRunAt: isoDateTimeSchema.nullable(),
  verification: z.object({
    vault: addressSchema,
    factory: addressSchema,
    beacon: addressSchema,
    implementation: addressSchema,
    poolId: hex32Schema,
    configHash: hex32Schema,
    /** The launchpad's fee escrow (o1 FeeEscrow, Clanker FeeLocker) and the pool's hook. `null` where the launchpad has no configured deployment. */
    feeEscrow: addressSchema.nullable(),
    hook: addressSchema.nullable(),
  }),
  tax: tokenTaxSchema.nullable(),
  /** Clanker v5 only, and only when the token has a picture, description or links to compare. */
  clankerMetadata: clankerMetadataStatusSchema.optional(),
  /** Clanker v5 only: holders claim dividends on Clanker's own page; Revvy does not push them. */
  dividend: z.object({ contract: addressSchema, claimUrl: z.string().nullable() }).optional(),
  split: tokenSplitSchema,
  /** The token's program pool (Yap included) and the kinds of program it runs; absent when the token has none. */
  programPool: addressSchema.optional(),
  programKinds: z.array(z.string()).optional(),
  /** Present when the token runs Snowball: its state and reach, for the header pill and the Overview line. */
  snowball: snowballSummarySchema.optional(),
  disclosures: z.object({
    adminCanUpgrade: z.boolean(),
    upgradeTimelock: z.number().int().nullable().meta({ description: 'Seconds, or null when there is none' }),
    adminCanPause: z.boolean(),
    o1AdminCanReassignCreatorRights: z.boolean(),
  }),
  totals: z.object({
    feesClaimedUsd: usdSchema,
    mindFundedUsd: usdSchema,
    treasuryUsd: usdSchema,
    creatorUsd: usdSchema,
    burnedTokens: baseUnitsSchema,
    dividendsUsd: usdSchema,
  }),
  lastRun: z.object({ runId: z.string(), at: isoDateTimeSchema, outcome: runOutcomeSchema }).nullable(),
  indexedBlock: indexedBlockSchema,
});

// ---- GET /tokens/{token}/runs --------------------------------------------------------------------------------

export const tokenRunsQuerySchema = paginationQuery(25).extend({ outcome: runOutcomeSchema.optional() });

const runActionSchema = z.object({
  type: z.string(),
  amount: baseUnitsSchema.optional(),
  recipients: z.number().int().nonnegative().optional(),
  totalUsd: usdSchema.optional(),
});

const runBase = { runId: z.string(), startedAt: isoDateTimeSchema };

export const executedRunSchema = z.object({
  ...runBase,
  outcome: z.literal('executed'),
  claimedUsd: usdSchema,
  swap: z
    .object({
      from: z.string(),
      to: z.string(),
      amountIn: baseUnitsSchema,
      amountOut: baseUnitsSchema,
      minOut: baseUnitsSchema,
    })
    .nullable()
    .optional(),
  actions: z.array(runActionSchema),
  gasUsd: usdSchema.nullable(),
  txHashes: z.array(txHashSchema),
});
export const skippedRunSchema = z.object({
  ...runBase,
  outcome: z.literal('skipped'),
  skipReason: skipReasonSchema,
});
export const failedRunSchema = z.object({
  ...runBase,
  outcome: z.literal('failed'),
  txHashes: z.array(txHashSchema).optional(),
  error: z.string().nullable().optional(),
});
export const runSchema = z.discriminatedUnion('outcome', [
  executedRunSchema,
  skippedRunSchema,
  failedRunSchema,
]);
export const tokenRunsResponseSchema = pageSchema(runSchema);

// ---- GET /tokens/{token}/chart -------------------------------------------------------------------------------

export const tokenChartQuerySchema = z
  .object({
    series: z.enum(['price', 'fees']).default('price'),
    interval: z.enum(['1h', '1d']).default('1h'),
    from: isoDateTimeSchema.optional(),
    to: isoDateTimeSchema.optional(),
  })
  .refine((q) => q.series === 'price' || q.interval === '1d', {
    message: 'fees series only supports interval=1d',
    path: ['interval'],
  });

export const pricePointSchema = z.object({
  t: isoDateTimeSchema,
  o: usdSchema,
  h: usdSchema,
  l: usdSchema,
  c: usdSchema,
  volumeUsd: usdSchema,
  trades: z.number().int().nonnegative(),
});
export const feesPointSchema = z.object({
  t: isoDateSchema,
  feesClaimedUsd: usdSchema,
  burnedUsd: usdSchema,
  mindUsd: usdSchema,
  treasuryUsd: usdSchema,
  creatorUsd: usdSchema,
  dividendsUsd: usdSchema,
});
export const tokenChartResponseSchema = z.discriminatedUnion('series', [
  z.object({
    series: z.literal('price'),
    interval: z.enum(['1h', '1d']),
    quote: z.literal('USD'),
    points: z.array(pricePointSchema),
    indexedBlock: indexedBlockSchema,
  }),
  z.object({
    series: z.literal('fees'),
    interval: z.literal('1d'),
    points: z.array(feesPointSchema),
    indexedBlock: indexedBlockSchema,
  }),
]);
