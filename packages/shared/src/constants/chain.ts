import type { Address } from 'viem';

/** Base mainnet. Revvy MVP is Base-only. */
export const CHAIN_ID = 8453 as const;

/** Base mainnet moved to 200 ms blocks (it was 2 s); any block-count to time conversion uses this. */
export const BASE_BLOCK_TIME_MS = 200;

/** Native ETH asset id (o1 ETH markets pay native ETH, not WETH). */
export const NATIVE_ETH: Address = '0x0000000000000000000000000000000000000000';
export const ZERO_ADDRESS: Address = NATIVE_ETH;
/** Burn destination: o1 B20 tokens have no burn(). */
export const DEAD: Address = '0x000000000000000000000000000000000000dEaD';

export const USDC_BASE: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
/** Chainlink ETH/USD on Base. */
export const CHAINLINK_ETH_USD_FEED: Address = '0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70';

/**
 * o1.exchange Tax suite `base-mainnet-tax-token-v2` (o1 production-contracts docs; re-read before each deploy).
 * Every Revvy launch is a Tax token created through `factory` with the Revvy vault as creator.
 */
export const O1 = {
  factory: '0x53C59d8d335681d58F564cF62073fA3C57cF81ee',
  hook: '0x9C7155D7216454D9d894F792c8B5C564F2c66AcC',
  feeEscrow: '0xFae34Bd1311b37d315bF412cc1a4e441F07f4517',
  tokenDeployer: '0xBEcbA599C8bd5373ba9C680eA4B3AfFC5C7a4311',
  announcementRegistry: '0xBe3eE12329751f1A02aD01584a0E7Ff60589559d',
  launchBuyAdapter: '0xd9992A49ea2e5801ef3EF6c5C1462711961315FC',
  swapXRouterProxy: '0xC3aCE43169bbF51752B1603067F91eF60f8A662A',
} as const satisfies Record<string, Address>;

/** First block of the Tax factory on Base: the indexer starts o1 sources here. */
export const O1_TAX_START_BLOCK = 51_776_790;

/** Wrapped ether on Base (o1 dividends of an ETH-paired token are paid in WETH). */
export const WETH_BASE: Address = '0x4200000000000000000000000000000000000006';

export const UNISWAP_V4 = {
  poolManager: '0x498581fF718922c3f8e6A244956aF099B2652b2b',
  quoter: '0x0d5e0F971ED27FBfF6c2837bf31316121532048D',
  stateView: '0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71',
} as const satisfies Record<string, Address>;

/**
 * Chainalysis sanctions oracle on Base (`isSanctioned(address)`); verified live 2026-10-09: name "Chainalysis
 * sanctions oracle", returns true for OFAC-listed Ronin-exploit addresses. Not the 0x40C5… address used on other chains.
 */
export const CHAINALYSIS_SANCTIONS_ORACLE: Address = '0x3A91A31cB3dC49b4db9Ce721F50a9D076c8D739B';

export const O1_TICK_SPACING = 200 as const;
/** o1 token supply (whole tokens, 18 decimals). */
export const O1_SUPPLY = 1_000_000_000n;
/** Clanker token supply (whole tokens, 18 decimals): fixed by the Clanker factory. */
export const CLANKER_SUPPLY = 100_000_000_000n;
/** Clanker v5 token supply (whole tokens, 18 decimals), read from the factory on the fork. */
export const CLANKER_V5_SUPPLY = 1_000_000_000n;
/** o1 Tax launch tokens must end in 0x01 (the address suffix the factory enforces). */
export const O1_TOKEN_ADDRESS_SUFFIX = 0x01 as const;
