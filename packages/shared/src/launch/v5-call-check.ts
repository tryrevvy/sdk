import { decodeFunctionData, type Hex } from 'viem';
import { NATIVE_ETH, USDC_BASE } from '../constants/chain.js';
import { TAX_SCALE_PER_BPS } from '../constants/defaults.js';
import type { ClankerLaunchMetadata } from '../eip712/clanker-tax-config-v3.js';
import {
  clankerTaxVaultFactoryAbi,
  clankerTaxVaultFactoryV2Abi,
  clankerTaxVaultFactoryV3Abi,
} from '../generated/abis.js';
import { type ApiFallbackKind, fallbackKindFromApi } from '../types/config.js';
import { isKnownFactory } from './call-common.js';

export interface V5CallExpectation {
  launchId: string;
  devBuyWei: bigint;
  startingCreditsWei: bigint;
  /** A split line the request left out takes the API's default, so it is not compared. */
  mindBps?: number | undefined;
  treasuryBps?: number | undefined;
  creatorBps?: number | undefined;
  /** The pair the creator picked, as sent to the API: `ETH` (also when left out), `USDC` or the pair asset's address. */
  quote?: string | undefined;
  /** The transaction target and the factories it may be: `null` leaves the target unchecked (a chain with no record). */
  to?: string | undefined;
  knownFactories?: readonly string[] | null | undefined;
  /** The tax and shares the creator reviewed (bps, and whole tokens for the minimum holding). */
  taxes?:
    | {
        buyTaxBps: number;
        sellTaxBps: number;
        burnShareBps: number;
        dividendShareBps: number;
        minHoldingTokens: number;
      }
    | undefined;
  fallback?: ApiFallbackKind | undefined;
  /** Where the treasury line pays: the typed wallet, the program pool, or nothing (the zero address). */
  treasuryTo?: string | undefined;
  /**
   * The picture and metadata the creator's form stands for (built by the one shared builder). A call to the v3 vault factory
   * carries them as typed fields and must carry exactly these bytes. The check follows the call's own shape, never a server
   * switch: a v3 call with no expectation here is refused.
   */
  launchMetadata?: ClankerLaunchMetadata | undefined;
}

interface DecodedLaunch {
  cfg: { mindBps: number; treasuryBps: number; creatorBps: number; fallbackKind: number; treasuryTo: string };
  input: {
    buyTaxRate: number;
    sellTaxRate: number;
    burnShare: number;
    dividendShare: number;
    minimumDividendHolding: bigint;
  };
  quote: string;
  funds: { devBuy: bigint; startingCredits: bigint };
  launchId: string;
  /** set for a call of the v3 vault factory */
  metadata?: ClankerLaunchMetadata;
}

/** The `launch` call of the original factory, of the any-quote factory (plus a dev buy route) or of the v3 factory (plus metadata). */
function decodeLaunch(data: Hex): DecodedLaunch | null {
  try {
    const call = decodeFunctionData({ abi: clankerTaxVaultFactoryV3Abi, data });
    if (call.functionName === 'launch') {
      const [cfg, input, metadata, funds, launchId] = call.args;
      return {
        cfg,
        input,
        quote: input.quote,
        funds,
        launchId,
        metadata: { image: metadata.image, metadata: metadata.metadata },
      };
    }
  } catch {
    // not the v3 call: try the older ones
  }
  for (const abi of [clankerTaxVaultFactoryAbi, clankerTaxVaultFactoryV2Abi]) {
    try {
      const call = decodeFunctionData({ abi, data });
      if (call.functionName !== 'launch') continue;
      const [cfg, input, funds, launchId] = call.args;
      return { cfg, input, quote: input.quote, funds, launchId };
    } catch {
      // not this factory's ABI: try the next one
    }
  }
  return null;
}

/** True when the call is a `launch` of the v3 vault factory (it carries the token's picture and metadata). */
export function isV3LaunchCall(data: Hex): boolean {
  return decodeLaunch(data)?.metadata !== undefined;
}

/**
 * True when the prepared transaction is a Clanker v5 factory `launch` call (the original or the any-quote factory) that
 * carries the launch id Revvy returned and the amounts and split the creator reviewed. Nothing else is signed: an API
 * answer that points the wallet at some other call is refused before the wallet opens.
 */
export function isExpectedV5Launch(data: Hex, expected: V5CallExpectation): boolean {
  const decoded = decodeLaunch(data);
  if (!decoded) return false;
  const { cfg, funds, launchId } = decoded;
  if (!isKnownFactory(expected.to, expected.knownFactories)) return false;
  if (decoded.metadata) {
    // byte equality: one changed byte would also move the token address and the config hash
    if (
      !expected.launchMetadata ||
      decoded.metadata.image !== expected.launchMetadata.image ||
      decoded.metadata.metadata !== expected.launchMetadata.metadata
    ) {
      return false;
    }
  }
  if (expected.taxes && !taxesMatch(decoded, expected.taxes)) return false;
  if (expected.fallback !== undefined && cfg.fallbackKind !== fallbackKindFromApi(expected.fallback))
    return false;
  if (expected.treasuryTo !== undefined && cfg.treasuryTo.toLowerCase() !== expected.treasuryTo.toLowerCase())
    return false;
  return (
    decoded.quote.toLowerCase() === expectedQuoteAsset(expected.quote) &&
    launchId.toLowerCase() === expected.launchId.toLowerCase() &&
    funds.devBuy === expected.devBuyWei &&
    funds.startingCredits === expected.startingCreditsWei &&
    (expected.mindBps === undefined || cfg.mindBps === expected.mindBps) &&
    (expected.treasuryBps === undefined || cfg.treasuryBps === expected.treasuryBps) &&
    (expected.creatorBps === undefined || cfg.creatorBps === expected.creatorBps)
  );
}

function taxesMatch(decoded: DecodedLaunch, t: NonNullable<V5CallExpectation['taxes']>): boolean {
  const { input } = decoded;
  return (
    input.buyTaxRate === t.buyTaxBps * TAX_SCALE_PER_BPS &&
    input.sellTaxRate === t.sellTaxBps * TAX_SCALE_PER_BPS &&
    input.burnShare === t.burnShareBps * TAX_SCALE_PER_BPS &&
    input.dividendShare === t.dividendShareBps * TAX_SCALE_PER_BPS &&
    input.minimumDividendHolding === (t.dividendShareBps === 0 ? 0n : BigInt(t.minHoldingTokens) * 10n ** 18n)
  );
}

/** The asset address a reviewed pair name stands for (lowercase). */
function expectedQuoteAsset(quote: string | undefined): string {
  const q = (quote ?? 'ETH').trim();
  if (q.toUpperCase() === 'ETH') return NATIVE_ETH.toLowerCase();
  if (q.toUpperCase() === 'USDC') return USDC_BASE.toLowerCase();
  return q.toLowerCase();
}
