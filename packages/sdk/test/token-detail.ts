import { tokenDetailResponseSchema } from '@revvy/shared';
import { getAddress, zeroAddress } from 'viem';
import { CREATOR, HASH, TOKEN, VAULT } from './fixtures.js';

const A = (n: string) => getAddress(`0x${n.repeat(40)}`);

/** `GET /tokens/{token}` for a Clanker v5 test token, parsed with the shared response schema. */
export const tokenDetail = () =>
  tokenDetailResponseSchema.parse({
    token: TOKEN,
    symbol: 'DTA',
    launchpad: 'clanker-v5',
    supplyWhole: '100000000000',
    vault: VAULT,
    poolId: HASH('3'),
    createdAt: '2026-12-20T00:00:00Z',
    creator: CREATOR,
    status: 'active',
    quote: { kind: 'crypto', symbol: 'ETH', address: zeroAddress, decimals: 18 },
    metadata: {
      name: 'Dev Test A',
      description: 'A test token.',
      imageUrl: 'https://cdn.revvypad.fun/images/0f00ba.png',
      socials: { website: null, x: 'tryrevvy', farcaster: null, telegram: null },
    },
    market: {
      priceUsd: null,
      marketCapUsd: null,
      volume24hUsd: '0',
      priceChange24hPct: null,
      priceSource: 'pool_spot',
    },
    nextRunAt: null,
    verification: {
      vault: VAULT,
      factory: A('8'),
      beacon: A('9'),
      implementation: A('a'),
      poolId: HASH('3'),
      configHash: HASH('5'),
      feeEscrow: A('b'),
      hook: A('c'),
    },
    tax: {
      buyTaxBps: 200,
      sellTaxBps: 200,
      creatorShareBps: 7000,
      burnShareBps: 0,
      dividendShareBps: 2000,
      integratorShareBps: 1000,
      antiSnipe: true,
    },
    split: {
      mindBps: 0,
      treasuryBps: 0,
      holdersBps: 0,
      creatorBps: 10000,
      treasuryTo: null,
      fallback: 'creator',
    },
    disclosures: {
      adminCanUpgrade: true,
      upgradeTimelock: null,
      adminCanPause: true,
      o1AdminCanReassignCreatorRights: false,
    },
    totals: {
      feesClaimedUsd: '0',
      mindFundedUsd: '0',
      treasuryUsd: '0',
      creatorUsd: '0',
      burnedTokens: '0',
      dividendsUsd: '0',
    },
    lastRun: null,
    indexedBlock: 21_000_150,
  });
