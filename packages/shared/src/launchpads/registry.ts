import {
  CLANKER_SUPPLY,
  CLANKER_V5_SUPPLY,
  O1,
  O1_SUPPLY,
  O1_TICK_SPACING,
  UNISWAP_V4,
} from '../constants/chain.js';

/** Launchpads Revvy can integrate with: o1 Tax tokens, Clanker v4 tokens and Clanker v5 (Tax suite) tokens. */
export const LAUNCHPADS = ['o1', 'clanker', 'clanker-v5'] as const;
export type LaunchpadId = (typeof LAUNCHPADS)[number];

export function isLaunchpadId(v: string): v is LaunchpadId {
  return (LAUNCHPADS as readonly string[]).includes(v);
}

/** A launchpad id read from an untyped column (the indexer stores it as text). An unknown value is a bug, not a default. */
export function parseLaunchpadId(v: string): LaunchpadId {
  if (!isLaunchpadId(v)) throw new Error(`Unknown launchpad id: ${v}`);
  return v;
}

/** adapters.md -> AdapterCapabilities. */
export interface AdapterCapabilities {
  launchMode: 'server' | 'creatorTx';
  creatorPaysLaunch: boolean;
  feeAssets: 'quoteOnly';
  permissionlessClaim: boolean;
  /** Whole tokens. */
  supply: bigint;
  quotes: readonly ('eth' | 'usdc')[];
  /** Dev buy only on ETH-paired launches (the vault forwards exact ETH; no approve tx in the MVP). */
  devBuy: 'ethOnly';
  limits: { nameMax: number; symbolMax: number; imageMaxBytes: number; imageTypes: readonly string[] };
  disclosures: readonly string[];
}

export const O1_LIMITS = {
  nameMax: 50,
  symbolMax: 11,
  imageMaxBytes: 2 * 1024 * 1024,
  imageTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
} as const;

export const O1_CAPABILITIES: AdapterCapabilities = {
  launchMode: 'creatorTx',
  creatorPaysLaunch: true,
  feeAssets: 'quoteOnly',
  permissionlessClaim: true,
  supply: O1_SUPPLY,
  quotes: ['eth', 'usdc'],
  devBuy: 'ethOnly',
  limits: O1_LIMITS,
  disclosures: [
    'o1 admin can reassign creator rights and fee routing of any Tax token.',
    'Revvy can update vault code (upgradeable beacon).',
  ],
};

/**
 * Clanker enforces no string limits on chain, so these are Revvy's own: the name and symbol must stay readable on
 * trading platforms, and the factory bounds the lengths too. The image is stored by Revvy and referenced over http(s).
 */
export const CLANKER_LIMITS = {
  nameMax: 32,
  symbolMax: 12,
  imageMaxBytes: 2 * 1024 * 1024,
  imageTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
} as const;

export const CLANKER_CAPABILITIES: AdapterCapabilities = {
  launchMode: 'creatorTx',
  creatorPaysLaunch: false,
  feeAssets: 'quoteOnly',
  permissionlessClaim: true,
  supply: CLANKER_SUPPLY,
  quotes: ['eth'],
  devBuy: 'ethOnly',
  limits: CLANKER_LIMITS,
  disclosures: [
    'Clanker can deprecate its factory or disable its hook, locker or MEV module for new launches.',
    'Revvy can update vault code (upgradeable beacon).',
  ],
};

export const CLANKER_V5_CAPABILITIES: AdapterCapabilities = {
  launchMode: 'creatorTx',
  creatorPaysLaunch: false,
  feeAssets: 'quoteOnly',
  permissionlessClaim: true,
  supply: CLANKER_V5_SUPPLY,
  quotes: ['eth', 'usdc'],
  devBuy: 'ethOnly',
  limits: CLANKER_LIMITS,
  disclosures: [
    'Clanker takes at least 0.5% of every trade, and up to 99% in the first 20 seconds after launch.',
    "Clanker's factory owner (a single wallet) can redirect or withdraw holder dividends.",
    'Revvy can update vault code (upgradeable beacon).',
  ],
};

export const LAUNCHPAD_REGISTRY = {
  o1: {
    id: 'o1',
    name: 'o1.exchange',
    capabilities: O1_CAPABILITIES,
    contracts: { ...O1, ...UNISWAP_V4 },
    tickSpacing: O1_TICK_SPACING,
  },
  clanker: {
    id: 'clanker',
    name: 'Clanker',
    capabilities: CLANKER_CAPABILITIES,
  },
  'clanker-v5': {
    id: 'clanker-v5',
    name: 'Clanker v5',
    capabilities: CLANKER_V5_CAPABILITIES,
  },
} as const satisfies Record<LaunchpadId, unknown>;
