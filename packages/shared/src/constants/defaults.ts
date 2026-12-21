/** Platform defaults for Tax launches and the keeper (tune with real data; every value is a policy, not a contract rule). */

export const TOTAL_BPS = 10_000;

/** o1 Tax percent scale (`percentageScale`): 1% = 1,000,000; one bps = 10,000. */
export const TAX_PERCENT_SCALE = 100_000_000;
export const TAX_SCALE_PER_BPS = TAX_PERCENT_SCALE / TOTAL_BPS;

/** o1 tax policy bounds per side, in bps (policy read 2026-10-27: 1%-10%; the factory re-checks on chain). */
export const TAX_RATE_BPS = { min: 100, max: 1000 } as const;

/** Share of the post-protocol remainder o1 credits to Revvy as integrator (RevvyRoles.integratorShare at deploy). */
export const DEFAULT_INTEGRATOR_SHARE_BPS = 1000;

/** Default MIND share of the creator allocation offered by the launch form (10%). */
export const DEFAULT_MIND_SHARE_BPS = 1000;

/**
 * o1 requires a minimum dividend holding of at least this many token wei whenever the dividend share is above zero
 * (policy `minimumDividendHoldingRequirement`, 10,000 tokens).
 */
export const MIN_DIVIDEND_HOLDING_WEI = 10n ** 22n;

/** Quotes a launch may use: the ledger needs a trusted USD price per quote, and only these have a source in the MVP. */
export const LAUNCH_QUOTE_ALLOW_LIST = ['ETH', 'USDC'] as const;

/**
 * Clanker launch defaults (the economic model of the fork findings): a 1% LP fee that costs a trader 1.2% after the
 * hook's own 20% on top, inside the 0.25-5% range the factory enforces. The four lines are bps of the vault's share of
 * the fee; Revvy's own reward slot is separate and immutable on the factory.
 */
export const CLANKER_DEFAULTS = {
  feeBps: 100,
  feeRangeBps: { min: 25, max: 500 },
  split: { mindBps: 3000, treasuryBps: 0, holdersBps: 2000, creatorBps: 5000 },
  revvyRewardBps: 1000,
  /**
   * API policy cap on the creator's dev buy. Clanker has no on-chain limit and ignores the minimum output on WETH
   * pairs: at the start price 10 ETH buys about 50% of the supply, 1 ETH about 9.1%. Beyond that a launch is a
   * takeover of the token before anyone can trade, so the API refuses it.
   */
  maxDevBuyWei: 1_000_000_000_000_000_000n,
} as const;

/** Clanker v5 (Tax suite) launch defaults and the bounds the API enforces; the vault enforces the same on chain. */
export const CLANKER_V5_DEFAULTS = {
  buyTaxBps: 200,
  sellTaxBps: 200,
  taxRangeBps: { min: 100, max: 1000 },
  /** Shares of the tax left after Clanker's fee, in bps. The Revvy share comes from the roles contract. */
  dividendShareBps: 2000,
  burnShareBps: 0,
  dividendRangeBps: { min: 0, max: 5000 },
  burnRangeBps: { min: 0, max: 5000 },
  /** Whole tokens a holder needs to earn dividends. The cap stops a creator from being the only eligible holder. */
  minHoldingTokens: 10_000,
  minHoldingRangeTokens: { min: 10_000, max: 1_000_000 },
  /** The vault's lines: Mind keeps v4's Mind:Creator ratio. There is no Holders line (Clanker pays dividends). */
  split: { mindBps: 3750, treasuryBps: 0, creatorBps: 6250 },
} as const;

export const KEEPER_DEFAULTS = {
  /** Skip when gas exceeds this share of the amount moved. */
  gasCeilingBps: 500,
  /** Slippage allowed on the dev buy and on the burn swap quote. */
  maxSlippageBps: 300,
  /** On-chain keeperGasCap defaults (RevvyRoles), in quote base units. */
  keeperGasCapEthWei: 500_000_000_000_000n, // 0.0005 ETH
  keeperGasCapUsdc: 1_500_000n, // 1.5 USDC (6 decimals)
  keeperGasCapUsd: '1.5',
  /** A vault is claimed and split once its owed creator credit is worth at least this much (USD). */
  claimThresholdUsd: '1',
  /** Pyth equity price older than this is stale (outside market hours the last price is used). */
  priceStalenessSeconds: 4 * 24 * 60 * 60,
  keeperMinEth: '0.05',
  /**
   * The indexer must be within this many seconds of the chain head before a run is planned. Base produces a block
   * every 200 ms, and the indexer writing to the managed database settles a few minutes behind the head, so the bound
   * is 5 minutes until the indexer database moves next to the indexer.
   */
  indexerMaxLagSeconds: 300,
} as const;

export const O1_LAUNCH_DEADLINE_SECONDS = 600;
/**
 * How long a launch still waiting for its transaction (`pending_tx`, `confirming`) stays open past its signing deadline
 * before it expires: a launch signed just before the deadline can still land and be indexed. Whole minutes.
 */
export const LAUNCH_CONFIRMATION_GRACE_SECONDS = 10 * 60;
/** When an open launch expires, as user and developer copy states it ("10 minutes after its deadline"). */
export const LAUNCH_EXPIRY_TEXT = `${LAUNCH_CONFIRMATION_GRACE_SECONDS / 60} minutes after its deadline`;
/**
 * How far below the API's own quote it sets a dev buy's minimum output. The caller cannot loosen it; a creator can only be
 * stricter, through `devBuyMinOut`.
 */
export const LAUNCH_DEV_BUY_SLIPPAGE_BPS = KEEPER_DEFAULTS.maxSlippageBps;
export const O1_SALT_MINING_TIMEOUT_MS = 5000;

export const LIST_PAGE_SIZE = 24;
export const MAX_PAGE_LIMIT = 100;
export const CSV_EXPORT_MAX_ROWS = 50_000;
export const LEADERBOARD_MIN_RUNS = 3;

export const LAUNCH_LIMITS = { perWalletPer24h: 2, concurrent: 1 } as const;

/**
 * Prize draw defaults. The draw is funded by the vault's TREASURY line, which points at a per-token prize pool; the
 * numbers below are the policy the ticket builder and the launch form share (the pool enforces the prize table).
 */
export const PRIZE_DEFAULTS = {
  presets: ['holder', 'diamond', 'multi'],
  cadences: ['daily', 'weekly'],
  cadence: 'weekly',
  /** Multi-raffle prize table, bps of the epoch pot (sums to 10,000). Single-winner presets always pay one prize. */
  multiPrizeBps: [5000, 1000, 1000, 1000, 1000, 1000],
  /** The vault split a launch with a draw starts from: the TREASURY line is the prize pot. */
  splitV4: { mindBps: 3000, treasuryBps: 2000, holdersBps: 0, creatorBps: 5000 },
  splitV5: { mindBps: 3750, treasuryBps: 2000, creatorBps: 4250 },
  /** An explicit split with a draw needs at least this much on the TREASURY line. */
  minTreasuryBps: 500,
  /** A pot below this is rolled into the next epoch instead of drawn. */
  minPotUsd: 25,
  /** A holder needs at least this much to get tickets. */
  minHoldingUsd: 10,
  /** Diamond hands: tickets ramp from 1x to 2x over this many days of continuous holding. */
  diamondRampDays: 3,
  diamondMinMultiplier: 1,
  diamondMaxMultiplier: 2,
  /** An unclaimed prize returns to the pot after this many days. */
  claimWindowDays: 30,
  /** After this many days without a draw the remaining pot goes to the Revvy treasury. */
  staleAfterDays: 90,
} as const;

/**
 * Reward program defaults. A launch with programs starts from the same split as a prize draw (the TREASURY line is the
 * funding) and needs the same minimum on that line.
 */
export const PROGRAM_DEFAULTS = {
  splitV4: PRIZE_DEFAULTS.splitV4,
  splitV5: PRIZE_DEFAULTS.splitV5,
  minTreasuryBps: PRIZE_DEFAULTS.minTreasuryBps,
} as const;
