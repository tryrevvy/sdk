import {
  CLANKER_V5_DEFAULTS,
  CLANKER_V5_SUPPLY,
  clankerLaunchMetadata,
  clankerTaxVaultFactoryAbi,
  clankerTaxVaultFactoryV2Abi,
  clankerTaxVaultFactoryV3Abi,
  deployedLaunchFactoryV3,
  expectedTreasuryTo,
  fallbackKindFromApi,
  generateApiKey,
  keyFeeSummary,
  keyLaunchBodySchema,
  keyLaunchResponseSchema,
  launchAttributionSuffix,
  resolveKeySplit,
  TAX_SCALE_PER_BPS,
  tokenMetadataUri,
} from '@revvy/shared';
import { type Address, encodeFunctionData, getAddress, type Hex, zeroAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { KeyLaunchResponse, LaunchInput } from '../src/generated/contract.js';
import type { PreparedLaunch } from '../src/types.js';

/** A well-formed key made up for the tests (fixed bytes): never a real one. */
export const API_KEY = generateApiKey(new Uint8Array(32).fill(7));

/** A made-up test wallet (fixed key, holds nothing anywhere). */
export const CREATOR_ACCOUNT = privateKeyToAccount(`0x${'11'.repeat(32)}`);
export const CREATOR = CREATOR_ACCOUNT.address;
export const OTHER_ACCOUNT = privateKeyToAccount(`0x${'22'.repeat(32)}`);
export const PARTNER = getAddress('0x5555555555555555555555555555555555555555');

/** An invented project Builder Code. */
export const PROJECT_CODE = 'bc_devtst01';
export const MEDIA = 'https://cdn.revvypad.fun';
export const IMAGE_ID = 'img_test_1';
export const IMAGE_URL = `${MEDIA}/images/0f00ba.png`;
export const VAULT = getAddress('0x4444444444444444444444444444444444444444');
export const TOKEN = getAddress('0x3333333333333333333333333333333333333ccc');
export const LAUNCH_ID = `0x${'ab'.repeat(32)}` as Hex;
export const HASH = (c: string): Hex => `0x${c.repeat(64)}` as Hex;
export const TX_HASH = HASH('7');

const factoryV3 = deployedLaunchFactoryV3(8453);
if (!factoryV3) throw new Error('the bundled deployment record has no v3 vault factory on Base');
export const FACTORY_V3 = getAddress(factoryV3);

/** Neutral test token names only. */
export const baseInput = (over: Partial<LaunchInput> = {}): LaunchInput => ({
  creator: CREATOR,
  token: { name: 'Dev Test A', symbol: 'DTA', imageId: IMAGE_ID, description: 'A test token.' },
  clankerV5: { quote: 'ETH', devBuyWei: '1000000000000000' },
  ...over,
});

/** Which of the bundled vault factories' `launch` the call is: the original, the any-quote one or the v3 one. */
export type CallShape = 'v1' | 'v2' | 'v3';

export interface CallOverrides {
  shape?: CallShape;
  name?: string;
  contractURI?: string;
  launchSupply?: bigint;
  antiSnipe?: boolean;
  devBuyQuotedOut?: bigint;
  devBuyMinOut?: bigint;
  devBuyRoute?: Hex;
  symbol?: string;
  image?: string;
  metadata?: string;
  quote?: Address;
  devBuy?: bigint;
  credits?: bigint;
  mindBps?: number;
  treasuryBps?: number;
  creatorBps?: number;
  treasuryTo?: Address;
  fallbackKind?: number;
  buyTaxBps?: number;
  launchId?: Hex;
  deadlineSeconds?: bigint;
}

/** The deadline the fixtures use: well ahead of the real clock. */
export const DEADLINE_SECONDS = BigInt(Math.floor(Date.now() / 1000) + 600);

/**
 * The real v3 vault factory `launch` calldata for `input`, as an honest API would prepare it: the key split, the default
 * tax, the picture and metadata the shared builder makes, and the treasury recipient the shared prediction gives.
 */
export function launchCalldata(
  input: LaunchInput,
  over: CallOverrides = {},
  imageUrl: string = IMAGE_URL,
): Hex {
  const split = resolveKeySplit({ config: input.config, programs: input.programs });
  if (!split.ok) throw new Error(split.error.message);
  const cfg = split.config;
  const meta = clankerLaunchMetadata({
    imageUrl,
    description: input.token.description ?? '',
    socials: input.token.socials ?? {},
  });
  const treasuryTo =
    expectedTreasuryTo(
      {
        config: { treasuryBps: cfg.treasuryBps, treasuryTo: cfg.treasuryTo },
        programs: input.programs as never,
      },
      'clanker-v5',
      8453,
      VAULT,
      { v3: true, production: true },
    ) ?? zeroAddress;
  const p = { ...CLANKER_V5_DEFAULTS, ...input.params };
  const token = keyLaunchBodySchema.parse(input).token;
  const cfgArg = {
    mindBps: over.mindBps ?? 0,
    treasuryBps: over.treasuryBps ?? cfg.treasuryBps,
    creatorBps: over.creatorBps ?? cfg.creatorBps,
    fallbackKind: over.fallbackKind ?? fallbackKindFromApi(cfg.fallback),
    treasuryTo: over.treasuryTo ?? (treasuryTo as Address),
    paramsHash: HASH('2'),
  };
  const launchInput = {
    name: over.name ?? input.token.name,
    symbol: over.symbol ?? input.token.symbol,
    contractURI: over.contractURI ?? tokenMetadataUri(MEDIA, token, imageUrl),
    quote: over.quote ?? zeroAddress,
    creatorSalt: HASH('c'),
    expectedConfigVersion: 22n,
    deadline: over.deadlineSeconds ?? DEADLINE_SECONDS,
    buyTaxRate: (over.buyTaxBps ?? p.buyTaxBps) * TAX_SCALE_PER_BPS,
    sellTaxRate: p.sellTaxBps * TAX_SCALE_PER_BPS,
    burnShare: p.burnShareBps * TAX_SCALE_PER_BPS,
    dividendShare: p.dividendShareBps * TAX_SCALE_PER_BPS,
    minimumDividendHolding: p.dividendShareBps === 0 ? 0n : BigInt(p.minHoldingTokens) * 10n ** 18n,
    launchSupply: over.launchSupply ?? CLANKER_V5_SUPPLY * 10n ** 18n,
    antiSnipeEnabled: over.antiSnipe ?? input.params?.antiSnipe ?? true,
  };
  const funds = {
    devBuy: over.devBuy ?? BigInt(input.clankerV5?.devBuyWei ?? '0'),
    devBuyQuotedOut: over.devBuyQuotedOut ?? 0n,
    devBuyMinOut: over.devBuyMinOut ?? 0n,
    startingCredits: over.credits ?? BigInt(input.clankerV5?.startingCreditsWei ?? '0'),
  };
  const launchId = over.launchId ?? LAUNCH_ID;
  const shape = over.shape ?? 'v3';
  if (shape === 'v1') {
    return encodeFunctionData({
      abi: clankerTaxVaultFactoryAbi,
      functionName: 'launch',
      args: [cfgArg, launchInput, funds, launchId],
    });
  }
  const fundsV2 = { ...funds, devBuyRoute: over.devBuyRoute ?? ('0x' as Hex) };
  if (shape === 'v2') {
    return encodeFunctionData({
      abi: clankerTaxVaultFactoryV2Abi,
      functionName: 'launch',
      args: [cfgArg, launchInput, fundsV2, launchId],
    });
  }
  return encodeFunctionData({
    abi: clankerTaxVaultFactoryV3Abi,
    functionName: 'launch',
    args: [
      cfgArg,
      launchInput,
      { image: over.image ?? meta.image, metadata: over.metadata ?? meta.metadata },
      fundsV2,
      launchId,
    ],
  });
}

export interface ResponseOverrides {
  call?: CallOverrides;
  imageUrl?: string;
  to?: string;
  chainId?: number;
  from?: string;
  launchFeeWei?: bigint;
  devBuyWei?: bigint;
  value?: bigint;
  deadline?: string;
  dataSuffix?: Hex;
  dataWithSuffix?: Hex;
  launchId?: Hex;
}

/** `POST /launches` with a key, as the API answers it; parsed with the shared response schema so it holds to the contract. */
export function launchResponse(input: LaunchInput, over: ResponseOverrides = {}): KeyLaunchResponse {
  const data = launchCalldata(input, over.call, over.imageUrl);
  const suffix = over.dataSuffix ?? launchAttributionSuffix(PROJECT_CODE);
  const devBuy = over.devBuyWei ?? BigInt(input.clankerV5?.devBuyWei ?? '0');
  const credits = BigInt(input.clankerV5?.startingCreditsWei ?? '0');
  const fee = over.launchFeeWei ?? 0n;
  const split = resolveKeySplit({ config: input.config, programs: input.programs });
  if (!split.ok) throw new Error(split.error.message);
  return keyLaunchResponseSchema.parse({
    id: 'lch_test_1',
    status: 'pending_tx',
    launchId: over.launchId ?? LAUNCH_ID,
    paramsJson: '{}',
    paramsHash: HASH('2'),
    predictedVault: VAULT,
    predictedToken: TOKEN,
    tx: {
      chainId: over.chainId ?? 8453,
      to: getAddress(over.to ?? FACTORY_V3),
      data,
      value: String(over.value ?? fee + devBuy + credits),
      valueBreakdown: {
        launchFeeWei: String(fee),
        devBuyWei: String(devBuy),
        startingCreditsWei: String(credits),
      },
      from: getAddress(over.from ?? input.creator),
      dataSuffix: suffix,
      dataWithSuffix: over.dataWithSuffix ?? `${data}${suffix.slice(2)}`,
    },
    configHash: HASH('3'),
    statusUrl: '/v1/launches/lch_test_1',
    clankerV5: {
      creatorSalt: HASH('c'),
      expectedConfigVersion: '22',
      deadline:
        over.deadline ??
        new Date(Number(over.call?.deadlineSeconds ?? DEADLINE_SECONDS) * 1000).toISOString(),
    },
    feeSummary: keyFeeSummary({
      creator: input.creator,
      config: split.config,
      programs: input.programs !== undefined,
    }),
  });
}

/** A prepared launch as `prepare()` hands it over. */
export function preparedLaunch(
  input: LaunchInput = baseInput(),
  over: ResponseOverrides = {},
  check: Partial<PreparedLaunch['check']> = {},
): PreparedLaunch {
  const devBuy = BigInt(input.clankerV5?.devBuyWei ?? '0');
  return {
    ...launchResponse(input, over),
    input,
    check: {
      imageUrl: IMAGE_URL,
      maxSpendWei: String(devBuy + 10n ** 15n),
      mediaUrl: MEDIA,
      flexible: false,
      factoryV5: false,
      securitySafe: null,
      snowballFactory: null,
      ...check,
    },
  };
}
