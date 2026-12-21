import {
  BASE_BUILDER_CODE,
  CLANKER_V5_SUPPLY,
  clankerTaxVaultFactoryAbi,
  clankerTaxVaultFactoryV2Abi,
  clankerTaxVaultFactoryV3Abi,
  deployedLaunchFactories,
  deployedSecuritySafe,
  deployedSnowballFactory,
  expectedProgramPool,
  isExpectedPreparedCall,
  keyFeeSummary,
  keyLaunchBodySchema,
  type LaunchRecordReaders,
  type PreparedCallBody,
  resolveKeySplit,
  readAttributionCodes as sharedReadAttributionCodes,
  tokenMetadataUri,
} from '@revvy/shared';
import { type Address, decodeFunctionData, type Hex, isAddress, zeroAddress } from 'viem';
import { type PreparedMismatch, PreparedTxMismatch, RevvyError } from './errors.js';
import type { FeeSummary, LaunchInput } from './generated/contract.js';
import type { PreparedLaunch } from './types.js';

/** Base mainnet: the only chain Revvy launches on. */
export const BASE_CHAIN_ID = 8453;

/** Revvy's Base Builder Code: the first code of every launch's attribution suffix. */
export const REVVY_BUILDER_CODE: string = BASE_BUILDER_CODE;

/** The vault forwards Clanker's launch fee and refuses anything above 0.001 ETH, so no honest launch fee is higher. */
export const MAX_LAUNCH_FEE_WEI = 10n ** 15n;

/** The origin Revvy serves token images from. */
export const DEFAULT_MEDIA_URL = 'https://cdn.revvypad.fun';

/**
 * A deployment record in the shape of Revvy's own (`{ "8453": { "clankerTaxV3": { "factory": "0x…" }, … } }`). The SDK
 * bundles Revvy's production record; pass another one only for a canary or a fork stack you deployed yourself. It is the
 * caller's trust root: never build it from an API answer.
 */
export type DeploymentRecord = Record<string, Record<string, unknown> | undefined>;

type Records = Parameters<typeof deployedLaunchFactories>[1];

/** The record readers the shared check takes: the bundled record unless the caller names its own. */
function recordReaders(record: DeploymentRecord | undefined): LaunchRecordReaders | undefined {
  if (record === undefined) return undefined;
  const r = record as Records;
  return {
    deployedLaunchFactories: (chainId) => deployedLaunchFactories(chainId, r),
    deployedSecuritySafe: (chainId) => deployedSecuritySafe(chainId, r),
    deployedSnowballFactory: (chainId) => deployedSnowballFactory(chainId, r),
    expectedProgramPool: (a) => expectedProgramPool(a, r),
  };
}

/**
 * The Clanker v5 launch factories a launch transaction may target on Base, lowercase. Bundled with this SDK version from
 * Revvy's deployment record and never read from the API, so a compromised API cannot point a wallet at another contract.
 * When Revvy moves to a new factory, an older SDK refuses launches until it is updated.
 */
export function trustedLaunchFactories(record?: DeploymentRecord): readonly `0x${string}`[] {
  return deployedLaunchFactories(BASE_CHAIN_ID, record as Records | undefined)?.['clanker-v5'] ?? [];
}

/** The builder codes the ERC-8021 suffix at the end of `data` names, in order; `null` when it carries none. */
export function readAttributionCodes(data: string): string[] | null {
  return sharedReadAttributionCodes(data);
}

/**
 * True when `url` is `<mediaUrl>/images/<name>`: Revvy's media origin, one path segment, no `..`, query or fragment. A
 * one-signature launch deploys the token with this picture, so the SDK decides which pictures it accepts, never the API.
 */
export function isTrustedImageUrl(
  url: string | null | undefined,
  mediaUrl: string = DEFAULT_MEDIA_URL,
): boolean {
  if (!url) return false;
  let parsed: URL;
  let media: URL;
  try {
    parsed = new URL(url);
    media = new URL(mediaUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.search || parsed.hash || url.includes('?') || url.includes('#') || url.includes('..'))
    return false;
  const base = `${media.origin}${media.pathname.replace(/\/+$/, '')}/images/`;
  if (!url.startsWith(base)) return false;
  const name = url.slice(base.length);
  return name.length > 0 && !name.includes('/') && !name.includes('\\') && !name.includes('%2');
}

type NormalizedInput = ReturnType<typeof keyLaunchBodySchema.parse>;
type ResolvedSplit = Extract<ReturnType<typeof resolveKeySplit>, { ok: true }>['config'];

export type InputCheck =
  | { ok: true; body: NormalizedInput; split: ResolvedSplit }
  | { ok: false; error: RevvyError };

function invalid(
  code: 'VALIDATION_FAILED' | 'SPLITS_INVALID' | 'MIND_NOT_AVAILABLE',
  message: string,
  details?: Record<string, unknown>,
): InputCheck {
  return { ok: false, error: new RevvyError({ code, message, ...(details ? { details } : {}) }) };
}

/**
 * Validates a launch input as the API will, with the same schema and split rules, before anything is sent: the same
 * refusal comes back without a request. A treasury line with no programs must name its wallet, so the local check can hold
 * the recipient the prepared transaction pays.
 */
export function checkLaunchInput(input: LaunchInput): InputCheck {
  const parsed = keyLaunchBodySchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(body)'}: ${i.message}`)
      .join('; ');
    return invalid('VALIDATION_FAILED', `The launch input is not valid: ${issues}.`, {
      issues: parsed.error.issues.map((i) => ({ path: i.path.map(String), message: i.message })),
    });
  }
  const body = parsed.data;
  // starting credits fund a mind, and a key launch has none: the API refuses them at any amount, zero included
  const v5 = input.clankerV5 as Record<string, unknown> | undefined;
  if (v5 !== undefined && v5 !== null && 'startingCreditsWei' in v5) {
    return invalid(
      'MIND_NOT_AVAILABLE',
      'Launches made with an API key have no mind, so they take no starting credits. Leave `clankerV5.startingCreditsWei` out.',
      { field: 'clankerV5.startingCreditsWei' },
    );
  }
  const split = resolveKeySplit({
    config: body.config,
    programs: body.programs,
    mindDraftId: body.mindDraftId,
  });
  if (!split.ok) {
    const { code, message, details } = split.error;
    return invalid(code as 'VALIDATION_FAILED', message, details);
  }
  const treasuryTo = split.config.treasuryTo;
  if (treasuryTo !== undefined && !isAddress(treasuryTo)) {
    return invalid('VALIDATION_FAILED', '`config.treasuryTo` must be a wallet address.', {
      field: 'treasuryTo',
    });
  }
  if (!body.programs && split.config.treasuryBps > 0 && treasuryTo === undefined) {
    return invalid(
      'VALIDATION_FAILED',
      'A treasury line needs a wallet: set `config.treasuryTo` (it may be the creator or another wallet).',
      { field: 'treasuryTo' },
    );
  }
  return { ok: true, body, split: split.config };
}

/** Every Clanker v5 token has the same supply: 1,000,000,000 tokens of 18 decimals. */
const LAUNCH_SUPPLY = CLANKER_V5_SUPPLY * 10n ** 18n;

/** A vault factory `launch` call, field by field: `shape` says which of the three factories' calls it is. */
export interface DecodedLaunchCall {
  /** `v1`: the original factory; `any-quote`: the any-quote factory (it adds the dev buy route); `v3`: adds metadata */
  shape: 'v1' | 'any-quote' | 'v3';
  name: string;
  symbol: string;
  contractURI: string;
  quote: Address;
  deadline: bigint;
  launchSupply: bigint;
  antiSnipeEnabled: boolean;
  treasuryTo: Address;
  devBuy: bigint;
  devBuyQuotedOut: bigint;
  devBuyMinOut: bigint;
  /** `0x` for the original factory, which builds its own route */
  devBuyRoute: Hex;
}

type LaunchInputArg = {
  name: string;
  symbol: string;
  contractURI: string;
  quote: Address;
  deadline: bigint;
  launchSupply: bigint;
  antiSnipeEnabled: boolean;
};
type FundsArg = { devBuy: bigint; devBuyQuotedOut: bigint; devBuyMinOut: bigint; devBuyRoute?: Hex };

function decoded(
  shape: DecodedLaunchCall['shape'],
  cfg: { treasuryTo: Address },
  p: LaunchInputArg,
  f: FundsArg,
): DecodedLaunchCall {
  return {
    shape,
    name: p.name,
    symbol: p.symbol,
    contractURI: p.contractURI,
    quote: p.quote,
    deadline: p.deadline,
    launchSupply: p.launchSupply,
    antiSnipeEnabled: p.antiSnipeEnabled,
    treasuryTo: cfg.treasuryTo,
    devBuy: f.devBuy,
    devBuyQuotedOut: f.devBuyQuotedOut,
    devBuyMinOut: f.devBuyMinOut,
    devBuyRoute: f.devBuyRoute ?? '0x',
  };
}

/** Decodes a `launch` call of any of the three Clanker v5 vault factories; `null` for anything else. */
export function decodeLaunchCall(data: Hex): DecodedLaunchCall | null {
  try {
    const call = decodeFunctionData({ abi: clankerTaxVaultFactoryV3Abi, data });
    if (call.functionName === 'launch') {
      const [cfg, p, , f] = call.args;
      return decoded('v3', cfg, p, f);
    }
  } catch {
    // not the v3 call: try the older ones
  }
  try {
    const call = decodeFunctionData({ abi: clankerTaxVaultFactoryV2Abi, data });
    if (call.functionName === 'launch') {
      const [cfg, p, f] = call.args;
      return decoded('any-quote', cfg, p, f);
    }
  } catch {
    // not the any-quote call
  }
  try {
    const call = decodeFunctionData({ abi: clankerTaxVaultFactoryAbi, data });
    if (call.functionName === 'launch') {
      const [cfg, p, f] = call.args;
      return decoded('v1', cfg, p, f);
    }
  } catch {
    // not a factory launch call at all
  }
  return null;
}

/** True when the launch buys on a pair other than ETH: its dev buy goes through outside pools the API chose. */
export function hasRoutedDevBuy(call: Pick<DecodedLaunchCall, 'devBuy' | 'quote'>): boolean {
  return call.devBuy > 0n && call.quote.toLowerCase() !== zeroAddress;
}

const eq = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function amount(value: string | undefined): bigint {
  return BigInt(value ?? '0');
}

export interface CheckOptions {
  /** The account that will sign: it must be the launch's creator (`tx.from`). Leave out when no wallet is known yet. */
  account?: string;
  /** Epoch ms to hold the deadline against; now by default. */
  now?: number;
  /** The deployment record to trust instead of the bundled one (a canary or fork stack only; see `DeploymentRecord`). */
  deployments?: DeploymentRecord;
}

export type CheckResult = { ok: true } | { ok: false; mismatches: PreparedMismatch[] };

const ROUTE_NEEDS_CHAIN =
  'A dev buy on a pair other than ETH goes through outside pools the API chose: it is checked on chain only. Use `checkPreparedLaunchOnChain` with a Base public client (the client does this when it has `publicClient`), or launch without a dev buy.';

/**
 * Holds a prepared launch to what was asked for, before any signature: the call decodes to the input (name, symbol,
 * picture, description and links through the metadata document `contractURI` points to, supply, anti-snipe, pair, dev
 * buy and its minimum, split, treasury recipient, programs, tax), targets a factory bundled with this SDK, on Base, from
 * the creator, before its deadline, for exactly the amounts asked plus a bounded launch fee and within the spend cap, with
 * Revvy's attribution suffix. Every difference is listed. A dev buy on a pair other than ETH is refused here: its route and
 * price are held on chain by `checkPreparedLaunchOnChain`.
 */
export function checkPreparedLaunch(prepared: PreparedLaunch, options: CheckOptions = {}): CheckResult {
  return checkPrepared(prepared, options, false);
}

/** The local check; `routeHeldOnChain` when the caller checks a non-ETH dev buy's route and price on chain itself. */
export function checkPrepared(
  prepared: PreparedLaunch,
  options: CheckOptions,
  routeHeldOnChain: boolean,
): CheckResult {
  const mismatches: PreparedMismatch[] = [];
  const miss = (reason: PreparedMismatch['reason'], message: string) => mismatches.push({ reason, message });
  const { tx } = prepared;
  const now = options.now ?? Date.now();

  const input = checkLaunchInput(prepared.input);
  if (!input.ok) {
    miss('input', input.error.message);
    return { ok: false, mismatches };
  }
  const { body, split } = input;

  if (tx.chainId !== BASE_CHAIN_ID)
    miss('chain', `The transaction is for chain ${tx.chainId}, not Base (${BASE_CHAIN_ID}).`);
  if (!trustedLaunchFactories(options.deployments).some((f) => eq(f, tx.to))) {
    miss(
      'factory',
      `The transaction targets ${tx.to}, which is not a Revvy launch factory this SDK version knows. If Revvy moved to a new factory, update @tryrevvy/sdk.`,
    );
  }
  if (!eq(tx.from, body.creator))
    miss('creator', `The transaction is to be sent from ${tx.from}, not the creator ${body.creator}.`);
  if (options.account !== undefined && !eq(options.account, tx.from)) {
    miss(
      'account',
      `The wallet account ${options.account} is not the creator ${tx.from}, the only sender the factory accepts.`,
    );
  }

  const call = decodeLaunchCall(tx.data as Hex);
  const deadlineMs = Date.parse(prepared.clankerV5.deadline);
  if (Number.isNaN(deadlineMs) || deadlineMs <= now)
    miss('deadline', 'The launch deadline has passed: prepare it again.');
  if (call && BigInt(Math.floor(deadlineMs / 1000)) !== call.deadline) {
    miss('deadline', 'The deadline inside the transaction is not the one the API reported.');
  }

  const devBuy = amount(body.clankerV5.devBuyWei);
  const credits = amount(body.clankerV5.startingCreditsWei);
  const breakdown = tx.valueBreakdown;
  const launchFee = BigInt(breakdown.launchFeeWei);
  if (BigInt(breakdown.devBuyWei) !== devBuy || BigInt(breakdown.startingCreditsWei) !== credits) {
    miss('amounts', 'The dev buy or starting credits are not the amounts asked for.');
  }
  if (launchFee > MAX_LAUNCH_FEE_WEI)
    miss('launch-fee', `The launch fee of ${launchFee} wei is above what the vault accepts.`);
  const value = BigInt(tx.value);
  if (value !== launchFee + BigInt(breakdown.devBuyWei) + BigInt(breakdown.startingCreditsWei)) {
    miss('value', 'The transaction value is not the sum of its cost breakdown.');
  }
  if (value > BigInt(prepared.check.maxSpendWei)) {
    miss(
      'spend-cap',
      `The launch costs ${value} wei, above the spend cap of ${prepared.check.maxSpendWei} wei.`,
    );
  }

  if (!eq(tx.dataWithSuffix, `${tx.data}${tx.dataSuffix.slice(2)}`)) {
    miss('attribution', 'The data with suffix is not the call data followed by the attribution suffix.');
  }
  const codes = readAttributionCodes(tx.dataWithSuffix);
  if (
    !codes ||
    codes[0] !== REVVY_BUILDER_CODE ||
    !eq(`0x${tx.dataWithSuffix.slice(tx.data.length)}`, tx.dataSuffix)
  ) {
    miss('attribution', "The attribution suffix does not carry Revvy's Builder Code first.");
  }

  // every factory's token points at its metadata document (picture, description, links), and the v3 one also carries
  // the picture and metadata as fields: the SDK needs to know the picture either way
  const imageUrl = prepared.check.imageUrl;
  if (imageUrl === null) {
    miss(
      'image',
      `The SDK does not know the picture of image ${body.token.imageId}: upload it with this client, or pass \`imageUrl\` to prepare().`,
    );
  } else if (!isTrustedImageUrl(imageUrl, prepared.check.mediaUrl)) {
    miss('image', `The image ${imageUrl} is not served from ${prepared.check.mediaUrl}.`);
  } else if (call && call.contractURI !== tokenMetadataUri(prepared.check.mediaUrl, body.token, imageUrl)) {
    miss(
      'metadata',
      "The token's metadata document (contractURI) is not the one built from the name, symbol, picture, description and links asked for.",
    );
  }

  if (!call || call.name !== body.token.name || call.symbol !== body.token.symbol) {
    miss('call', 'The token name or symbol in the transaction is not the one asked for.');
  }
  if (call && call.launchSupply !== LAUNCH_SUPPLY) {
    miss(
      'call',
      'The token supply in the transaction is not the 1,000,000,000 tokens of every Clanker v5 launch.',
    );
  }
  if (call && call.antiSnipeEnabled !== body.params.antiSnipe) {
    miss('call', `Anti-snipe is ${call.antiSnipeEnabled ? 'on' : 'off'} in the transaction, not as asked.`);
  }
  const minOutFloor = body.clankerV5.devBuyMinOut;
  if (call && minOutFloor !== undefined && call.devBuyMinOut < BigInt(minOutFloor)) {
    miss(
      'dev-buy',
      `The dev buy's minimum output is ${call.devBuyMinOut}, below the ${minOutFloor} asked for.`,
    );
  }
  if (call && hasRoutedDevBuy(call) && !routeHeldOnChain) miss('dev-buy-route', ROUTE_NEEDS_CHAIN);
  const checkBody: PreparedCallBody = {
    launchpad: 'clanker-v5',
    token: body.token,
    clankerV5: body.clankerV5,
    config: {
      mindBps: split.mindBps,
      treasuryBps: split.treasuryBps,
      creatorBps: split.creatorBps,
      fallback: split.fallback,
      ...(split.treasuryTo !== undefined ? { treasuryTo: split.treasuryTo } : {}),
    },
    params: body.params,
    ...(body.programs ? { programs: body.programs } : {}),
  };
  const record = recordReaders(options.deployments);
  const callHeld = isExpectedPreparedCall(
    checkBody,
    {
      launchId: prepared.launchId,
      predictedVault: prepared.predictedVault,
      tx: { chainId: tx.chainId, to: tx.to, data: tx.data },
    },
    {
      flexible: prepared.check.flexible,
      factoryV5: prepared.check.factoryV5,
      securitySafe: prepared.check.securitySafe,
      snowballFactory: prepared.check.snowballFactory,
      imageUrl,
      production: true,
      isTrustedImageUrl: (url) => isTrustedImageUrl(url, prepared.check.mediaUrl),
      ...(record ? { record } : {}),
    },
  );
  if (!callHeld) {
    miss(
      'call',
      'The launch call does not carry what was asked for (launch id, pair, amounts, split, treasury recipient, programs, tax or picture).',
    );
  }
  return mismatches.length === 0 ? { ok: true } : { ok: false, mismatches };
}

/**
 * Who receives the token's creator fees, built here from the checked input and the decoded call (the program pool it
 * pays), never from the text the API wrote. Show this to the creator once the check passed.
 */
export function localFeeSummary(prepared: PreparedLaunch): FeeSummary {
  const input = checkLaunchInput(prepared.input);
  if (!input.ok) throw input.error;
  const { body, split } = input;
  const call = decodeLaunchCall(prepared.tx.data as Hex);
  return keyFeeSummary({
    creator: body.creator,
    config: split,
    programs: body.programs !== undefined,
    programPool: body.programs !== undefined ? (call?.treasuryTo ?? null) : null,
  });
}

/** `checkPreparedLaunch`, throwing `PreparedTxMismatch` when anything differs. */
export function assertPreparedLaunch(prepared: PreparedLaunch, options: CheckOptions = {}): void {
  const result = checkPreparedLaunch(prepared, options);
  if (!result.ok) throw new PreparedTxMismatch(result.mismatches, { launchId: prepared.id });
}
