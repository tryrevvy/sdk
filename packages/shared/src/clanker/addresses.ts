import type { Address } from 'viem';

/**
 * Clanker v4 on Base mainnet (verified on chain at fork block 53511838, see the launchpad plan's fork findings).
 * The indexer takes env overrides for chains with other deployments (Base Sepolia has a different locker and hook).
 */
export const CLANKER = {
  factory: '0xE85A59c628F7d27878ACeB4bf3b35733630083a9',
  locker: '0xffA37784D619F228D8B379d287a4D7282e500762',
  feeLocker: '0xF3622742b1E446D92e45E22923Ef11C2fcD55D68',
  hook: '0xb429d62f8f3bFFb98CdB9569533eA23bF0Ba28CC',
  mevModule: '0xebB25BB797D82CB78E1bc70406b13233c0854413',
  devBuy: '0x1331f0788F9c08C8F38D52c7a1152250A9dE00be',
} as const satisfies Record<string, Address>;

/**
 * Clanker pools carry the dynamic-fee flag in their pool key, so the fee is not in the key: it is the vault's
 * `feeBps` (on-chain enforced by the Clanker hook from the config the vault passed at launch).
 */
export const CLANKER_DYNAMIC_FEE_FLAG = 0x800000 as const;

/** Clanker v5 (the Tax suite) on Base mainnet, verified on a block-pinned fork and by one real launch. */
export const CLANKER_V5 = {
  factory: '0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0',
  hook: '0x5E320eA6278107968C119942E57d876c5F922AcC',
  feeEscrow: '0x5dd237d1f716C65426CCd2FAe82B95109825FA61',
  claimHelper: '0xe896454E417400a9d7766497764e4dEBf91534BD',
  /** Immutable code; the factory owner can repoint it, and the router behind it is an EIP-1967 proxy. */
  launchBuyAdapter: '0xb1C24BF5dD08f8EEB948f6911ab253B482Ede544',
} as const satisfies Record<string, Address>;

/**
 * Clanker's launch-buy adapter swap, reviewed and accepted on 2026-11-25 (tx 0x5afd4b38812691330fe2256a356e5f8a9f0532c61aa8fd1db0564682d7c1f203,
 * `setLaunchBuyAdapter` by the factory owner). A fork pinned before `block` still runs `previousAdapter`.
 */
export const CLANKER_V5_ADAPTER_UPGRADE = {
  block: 61449428,
  previousAdapter: '0x5C65823dC5eaf0C37205F73213fC2f73D359DA4d',
} as const satisfies { block: number; previousAdapter: Address };

/** Token addresses of a v5 launch end in these 16 bits: the vault checks the mined salt against it. */
export const CLANKER_V5_TOKEN_ADDRESS_SUFFIX = 0xcccc as const;

/** Router behind the v5 launch-buy adapter: an EIP-1967 proxy whose implementation the router admin can change. */
export const CLANKER_V5_ROUTER = {
  router: '0xC3aCE43169bbF51752B1603067F91eF60f8A662A',
  implementation: '0x3ED7f40F2bd6FC6f94CF15270B4D498f847e7EBb',
} as const satisfies Record<string, Address>;

/**
 * Clanker's router upgrade, reviewed and accepted on 2026-11-22 (tx 0x2d5c6d93917605e7fbebe08c718fecada83a53539f912bb03c89a83cd1d3fdca).
 * A fork pinned before `block` still runs `previousImplementation`. One upgrade only: a later one needs a list here.
 */
export const CLANKER_V5_ROUTER_UPGRADE = {
  block: 60666713,
  previousImplementation: '0x8B36252c30347E484D5c76E2Ad0319416dec53D0',
} as const satisfies { block: number; previousImplementation: Address };
