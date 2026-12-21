/**
 * Generated from the zod schemas of the Revvy API by scripts/gen-contract-types.ts. Do not edit by hand: run
 * `pnpm --filter @tryrevvy/sdk gen:types` after a contract change (a spec fails while this file is stale).
 */

/**
 * Address, lowercase or EIP-55 checksummed
 */
export type AddressInput = string;
/**
 * Token amount in base units, decimal string
 */
export type BaseUnits = string;
/**
 * 32-byte hex value
 */
export type Hex32 = string;
/**
 * EIP-55 checksummed address
 */
export type Address = string;
/**
 * Hex-encoded bytes
 */
export type HexBytes = string;
/**
 * Non-negative decimal string
 */
export type DecimalString = string;
/**
 * Signed decimal string
 */
export type SignedDecimalString = string;

export interface RevvyApiContract {
  LaunchInput: LaunchInput;
  QuotesQuery: QuotesQuery;
  KeyLaunchResponse: KeyLaunchResponse;
  LaunchStatusResponse: LaunchStatusResponse;
  LaunchSubmittedResponse: LaunchSubmittedResponse;
  CancelLaunchResponse: CancelLaunchResponse;
  Quote: Quote;
  Launchpad: Launchpad;
  UploadImageResponse: UploadImageResponse;
  TokenDetail: TokenDetail;
}
export interface LaunchInput {
  launchpad?: 'clanker-v5';
  creator: AddressInput;
  token: {
    name: string;
    symbol: string;
    imageId: string;
    description?: string;
    socials?: {
      website?: string;
      x?: string;
      farcaster?: string;
      telegram?: string;
    };
  };
  clankerV5?: {
    quote?: string;
    devBuyWei?: BaseUnits;
    devBuyMinOut?: BaseUnits;
    startingCreditsWei?: BaseUnits;
  };
  config?: {
    mindBps?: number;
    treasuryBps?: number;
    creatorBps?: number;
    treasuryTo?: string;
    fallback?: 'burn' | 'creator';
  };
  params?: {
    buyTaxBps?: number;
    sellTaxBps?: number;
    burnShareBps?: number;
    dividendShareBps?: number;
    minHoldingTokens?: number;
    antiSnipe?: boolean;
  };
  programs?: {
    /**
     * @maxItems 4
     */
    presets: {
      id:
        | 'holder-lottery'
        | 'multi-raffle'
        | 'diamond'
        | 'diamond-strict'
        | 'whale-club'
        | 'flat-dividend'
        | 'shrimp-fund'
        | 'jeet-jail'
        | 'midcurve'
        | 'whale-tax'
        | 'gas-money'
        | 'nft-dividend'
        | 'nft-raffle'
        | 'yap';
      params?: {
        bps?: number;
        nft?: {
          chain: 'base';
          collection: string;
          startAfterDays?: number;
          minNftCount?: number;
          minHoldHours?: number;
        };
        everyHours?: number;
        roundHours?: 1 | 2 | 4 | 6 | 12 | 24;
        gates?: {
          holdTokens?: number;
          accountAgeDays?: number;
          followers?: number;
        };
        /**
         * @minItems 1
         * @maxItems 3
         */
        mentions?: ['ticker' | 'contract' | 'handle', ...('ticker' | 'contract' | 'handle')[]];
      };
    }[];
    security?: {
      repoUrl: string;
    };
    snowball?: {
      shareBps: number;
      tier: 'd005' | 'd01' | 'd05';
    };
    cadence?: 'daily' | 'weekly';
  };
}
export interface QuotesQuery {
  q?: string;
  kind?: 'native' | 'stable' | 'stock' | 'crypto' | 'ecosystem';
}
export interface KeyLaunchResponse {
  id: string;
  status: 'pending_tx';
  launchId: Hex32;
  paramsJson: string;
  paramsHash: Hex32;
  predictedVault: Address;
  predictedToken: Address;
  tx: {
    chainId: number;
    to: Address;
    data: HexBytes;
    value: BaseUnits;
    valueBreakdown: {
      launchFeeWei: BaseUnits;
      devBuyWei: BaseUnits;
      startingCreditsWei: BaseUnits;
    };
    gas?: BaseUnits;
    from: Address;
    dataSuffix: HexBytes;
    dataWithSuffix: HexBytes;
  };
  configHash: Hex32;
  statusUrl: string;
  clankerV5: {
    creatorSalt: Hex32;
    expectedConfigVersion: BaseUnits;
    deadline: string;
  };
  feeSummary: FeeSummary;
}
export interface FeeSummary {
  lines: {
    role: 'creator' | 'treasury' | 'programs';
    to: Address | null;
    bps: number;
    text: string;
  }[];
  text: string;
}
export interface LaunchStatusResponse {
  id: string;
  status: 'pending_tx' | 'confirming' | 'live' | 'failed' | 'expired' | 'vault_made' | 'handed_over';
  steps: {
    step: 'launched';
    token: Address;
    /**
     * Transaction hash
     */
    txHash: string;
    at: string;
  }[];
  error: {
    code: string;
    message: string;
    retryable?: boolean;
  } | null;
}
export interface LaunchSubmittedResponse {
  status: 'confirming';
}
export interface CancelLaunchResponse {
  status: 'failed';
  error: {
    code: string;
    message: string;
    retryable?: boolean;
  };
}
export interface Quote {
  asset: Address;
  kind: 'native' | 'stable' | 'stock' | 'crypto' | 'ecosystem';
  symbol: string;
  displaySymbol: string;
  name: string;
  decimals: number;
  priceSource: 'chainlink' | 'fixed' | 'pyth' | 'alpaca' | 'pool';
  priceUsd: DecimalString | null;
  hasPythFeed: boolean;
  devBuyAvailable: boolean;
  mindAvailable?: boolean;
  maxDevBuyWei: BaseUnits | null;
  logoUrl?: string | null;
  liquidityUsd?: DecimalString | null;
  launches: number;
}
export interface Launchpad {
  id: 'o1' | 'clanker' | 'clanker-v5';
  enabled: boolean;
  isDefault: boolean;
  launchMode: 'creator_tx' | 'server';
  creatorPaysLaunch: boolean;
  launchFeeWei: BaseUnits;
  supply: BaseUnits;
  feeAssets: 'quote_only';
  quotes: string[];
  devBuy: boolean;
  limits: {
    nameMax: number;
    symbolMax: number;
    imageMaxBytes: number;
  };
  disclosures: string[];
  programs: (
    | 'holder-lottery'
    | 'multi-raffle'
    | 'diamond'
    | 'diamond-strict'
    | 'whale-club'
    | 'flat-dividend'
    | 'shrimp-fund'
    | 'jeet-jail'
    | 'midcurve'
    | 'whale-tax'
    | 'gas-money'
    | 'nft-dividend'
    | 'nft-raffle'
  )[];
  yap: boolean;
  security: boolean;
  securitySafe?: Address;
  snowball: boolean;
  snowballFactory?: Address;
  composable: boolean;
  programCapability: {
    pairs: 'eth' | 'any';
    heldQuotes: Address[];
    flexible: boolean;
    factoryV5: boolean;
  };
  unavailableReason?: string;
  policy?: {
    protocolTaxShareBps: number;
    minProtocolFeeBps: number;
    maxProtocolFeeBps: number;
    antiSnipeStartBps: number;
    antiSnipeWindowSeconds: number;
    minimumHoldingFloorTokens: string;
  };
}
export interface UploadImageResponse {
  imageId: string;
  url: string;
  sha256: string;
}
export interface TokenDetail {
  token: Address;
  symbol: string;
  launchpad: 'o1' | 'clanker' | 'clanker-v5';
  supplyWhole: string;
  vault: Address;
  poolId: Hex32;
  createdAt: string;
  origin?: 'launch' | 'connect';
  connectedAt?: string | null;
  launchedAt?: string;
  launchedOn?: ('o1' | 'clanker' | 'clanker-v5') | null;
  otherShares?: {
    bps: number;
    recipients: {
      address: Address;
      bps: number;
    }[];
  } | null;
  feeSlots?: {
    idx: number;
    isCreator?: boolean;
    bps: number;
    destination: 'vault' | 'pending' | 'outside';
    payee?: Address;
    recipient: Address;
    admin: Address;
    changeable: boolean;
  }[];
  feeSlotsJoinOpen?: boolean;
  fundingStopped?: boolean;
  fundingCause?: ('moved_pool' | 'moved_creator' | 'ended') | null;
  since?: string | null;
  newPool?: Address | null;
  creator: Address;
  controller?: Address;
  quantum?: boolean;
  status: 'active' | 'paused' | 'detached';
  quote: {
    kind: 'crypto' | 'stock';
    category?: 'native' | 'stable' | 'stock' | 'crypto' | 'ecosystem';
    symbol: string;
    address: Address;
    decimals: number;
  };
  metadata: {
    name: string;
    description: string | null;
    imageUrl: string | null;
    socials: {
      website?: string | null;
      x?: string | null;
      farcaster?: string | null;
      telegram?: string | null;
    };
  };
  market: {
    priceUsd: DecimalString | null;
    marketCapUsd: DecimalString | null;
    volume24hUsd: DecimalString;
    priceChange24hPct: SignedDecimalString | null;
    priceSource: string;
  };
  nextRunAt: string | null;
  verification: {
    vault: Address;
    factory: Address;
    beacon: Address;
    implementation: Address;
    poolId: Hex32;
    configHash: Hex32;
    feeEscrow: Address | null;
    hook: Address | null;
  };
  tax: {
    buyTaxBps: number;
    sellTaxBps: number;
    creatorShareBps: number;
    burnShareBps: number;
    dividendShareBps: number;
    integratorShareBps: number;
    antiSnipe: boolean;
    minimumHoldingTokens?: string;
    admittedPolicy?: {
      protocolTaxShareBps: number;
      minProtocolFeeBps: number;
      maxProtocolFeeBps: number;
      protocolFeeRecipient: Address;
      antiSnipeStartBps: number;
      antiSnipeWindowSeconds: number;
      minimumHoldingFloorTokens: string;
    };
  } | null;
  clankerMetadata?: {
    state: 'on-clanker' | 'changed' | 'missing' | 'unknown';
    checkedAt: string;
  };
  dividend?: {
    contract: Address;
    claimUrl: string | null;
  };
  split: {
    mindBps: number;
    treasuryBps: number;
    holdersBps: number;
    creatorBps: number;
    treasuryTo: Address | null;
    fallback: 'burn' | 'holders' | 'creator';
  };
  programPool?: Address;
  programKinds?: string[];
  snowball?: {
    tier: 'd005' | 'd01' | 'd05';
    state: 'building' | 'running' | 'paused' | 'held' | 'stopped';
    walletsReached: number;
    stillHoldingPct: number | null;
  };
  disclosures: {
    adminCanUpgrade: boolean;
    /**
     * Seconds, or null when there is none
     */
    upgradeTimelock: number | null;
    adminCanPause: boolean;
    o1AdminCanReassignCreatorRights: boolean;
  };
  totals: {
    feesClaimedUsd: DecimalString;
    mindFundedUsd: DecimalString;
    treasuryUsd: DecimalString;
    creatorUsd: DecimalString;
    burnedTokens: BaseUnits;
    dividendsUsd: DecimalString;
  };
  lastRun: {
    runId: string;
    at: string;
    outcome: 'executed' | 'skipped' | 'failed';
  } | null;
  /**
   * Latest block the indexer has processed
   */
  indexedBlock: number;
}

/** Every error code the Revvy API answers with, in `error.code` of its error body. */
export type ApiErrorCode = 'VALIDATION_FAILED' | 'SPLITS_INVALID' | 'TAX_RATE_INVALID' | 'SHARES_INVALID' | 'FALLBACK_UNAVAILABLE' | 'RECIPIENT_INVALID' | 'LAUNCHPAD_DISABLED' | 'CONNECT_DISABLED' | 'QUANTUM_DISABLED' | 'O1_QUOTE_UNSUPPORTED' | 'QUOTE_NOT_ENABLED' | 'DEV_BUY_ETH_ONLY' | 'DEV_BUY_UNAVAILABLE' | 'PRIZE_RETIRED' | 'PROGRAMS_DISABLED' | 'PROGRAMS_PRESET_DISABLED' | 'PROGRAMS_QUOTE_UNSUPPORTED' | 'PROGRAMS_NFT_NOT_ERC721' | 'PROGRAMS_NFT_SUPPLY_TOO_LARGE' | 'PROGRAMS_NFT_IDS_UNSCANNABLE' | 'PROGRAMS_YAP_EXCLUSIVE' | 'PROGRAMS_YAP_LAUNCHPAD' | 'PROGRAMS_YAP_GATES' | 'MIX_NEEDS_FACTORY_V5' | 'INSUFFICIENT_ETH' | 'IDEMPOTENCY_KEY_REQUIRED' | 'MIND_NOT_AVAILABLE' | 'LAUNCHPAD_NOT_AVAILABLE' | 'CREATOR_REQUIRED' | 'IMAGE_INVALID' | 'TURNSTILE_REQUIRED' | 'SIWE_EXPIRED' | 'AUTH_INVALID_MESSAGE' | 'AUTH_INVALID_SIGNATURE' | 'API_KEY_INVALID' | 'API_KEY_REVOKED' | 'API_KEY_EXPIRED' | 'FORBIDDEN' | 'TURNSTILE_FAILED' | 'WALLET_BALANCE_LOW' | 'SANCTIONED_ADDRESS' | 'REGION_BLOCKED' | 'IP_NOT_ALLOWED' | 'RULE_BLOCKED' | 'KEY_CAP_EXCEEDED' | 'NOT_FOUND' | 'TX_NOT_FOUND' | 'DEVELOPER_API_DISABLED' | 'REPORT_HIDDEN' | 'O1_FEE_MISMATCH' | 'PROGRAMS_TREASURY_CONFLICT' | 'PROGRAMS_FACTORY_MISMATCH' | 'PROGRAMS_V5_NOT_READY' | 'IDEMPOTENCY_CONFLICT' | 'LAUNCH_IN_PROGRESS' | 'CONNECT_NOT_ELIGIBLE' | 'CONNECT_IN_PROGRESS' | 'CONNECT_HANDED_OVER' | 'INVALID_STATE' | 'ALREADY_REPORTED' | 'MIND_EXISTS' | 'PROJECT_EXISTS' | 'KEY_LIMIT' | 'TX_REVERTED' | 'FIXED_SETTING' | 'CREATOR_MISMATCH' | 'RATE_LIMITED' | 'GENERATION_LIMIT' | 'LAUNCH_QUOTA' | 'INTERNAL' | 'O1_SALT_MINING_TIMEOUT' | 'UPSTREAM_UNAVAILABLE' | 'GENERATION_UNAVAILABLE' | 'INDEXER_LAGGING';
