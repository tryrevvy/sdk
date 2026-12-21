import { decodeFunctionData, type Hex } from 'viem';
import { clankerVaultFactoryAbi } from '../generated/abis.js';
import { type ApiFallbackKind, fallbackKindFromApi } from '../types/config.js';
import { isKnownFactory } from './call-common.js';

export interface V4CallExpectation {
  launchId: string;
  devBuyWei: bigint;
  startingCreditsWei: bigint;
  mindBps: number;
  treasuryBps: number;
  holdersBps: number;
  creatorBps: number;
  feeBps: number;
  fallback: ApiFallbackKind;
  /** Where the treasury line pays; left out when it cannot be known here. */
  treasuryTo?: string | undefined;
  to?: string | undefined;
  /** `null` leaves the target unchecked (a chain with no deployment record). */
  knownFactories?: readonly string[] | null | undefined;
}

/**
 * True when the prepared transaction is a Clanker v4 factory `launch` call that carries the launch id Revvy returned and
 * the fee, split, amounts and treasury recipient the creator reviewed. Anything else is refused before the wallet opens.
 */
export function isExpectedV4Launch(data: Hex, expected: V4CallExpectation): boolean {
  if (!isKnownFactory(expected.to, expected.knownFactories)) return false;
  try {
    const call = decodeFunctionData({ abi: clankerVaultFactoryAbi, data });
    if (call.functionName !== 'launch') return false;
    const [cfg, , funds, launchId] = call.args;
    return (
      launchId.toLowerCase() === expected.launchId.toLowerCase() &&
      funds.devBuy === expected.devBuyWei &&
      funds.startingCredits === expected.startingCreditsWei &&
      cfg.mindBps === expected.mindBps &&
      cfg.treasuryBps === expected.treasuryBps &&
      cfg.holdersBps === expected.holdersBps &&
      cfg.creatorBps === expected.creatorBps &&
      cfg.feeBps === expected.feeBps &&
      cfg.fallbackKind === fallbackKindFromApi(expected.fallback) &&
      (expected.treasuryTo === undefined ||
        cfg.treasuryTo.toLowerCase() === expected.treasuryTo.toLowerCase())
    );
  } catch {
    return false;
  }
}
