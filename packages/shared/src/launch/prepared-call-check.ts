import type { Hex } from 'viem';
import type { z } from 'zod';
import type { launchBodySchema } from '../api/launches.js';
import { clankerLaunchMetadata } from '../clanker/clanker-metadata.js';
import { BUNDLED_LAUNCH_RECORD, expectedTreasuryTo, type LaunchRecordReaders } from './call-common.js';
import { isExpectedV4Launch } from './v4-call-check.js';
import { isExpectedV5Launch, isV3LaunchCall } from './v5-call-check.js';

/** The launch body the creator reviewed, as sent to `POST /launches`. */
export type PreparedCallBody = z.input<typeof launchBodySchema>;

/** The parts of the prepared launch the wallet is about to sign. */
export interface PreparedCall {
  launchId: string;
  predictedVault: string;
  tx: { chainId: number; to: string; data: string };
}

export interface PreparedCallCheckOptions {
  /** the server's v5 program launches use the flexible factory (`programCapability.flexible` of the launchpad) */
  flexible?: boolean;
  /** the public URL of the uploaded token image, as the client shows it */
  imageUrl?: string | null;
  /** the Security Safe the launchpad served with the scan: used only off production, and checked against the record on it */
  securitySafe?: string | null;
  /** the server's program launches on this launchpad use the newest factory (`programCapability.factoryV5` of the launchpad) */
  factoryV5?: boolean;
  /** the Snowball factory the launchpad served: used only off production, and checked against the record on it */
  snowballFactory?: string | null;
  /**
   * `launcher`: `data` is the factory call inside a Quantum launcher call. Its target is the launcher's own pinned factory,
   * which a client cannot read, so the target is held to nothing here; the launcher itself is checked by its caller.
   */
  target?: 'factory' | 'launcher';
  /** the client runs against production: the deployment record alone decides the Safe and the Snowball factory */
  production: boolean;
  /**
   * Whether `url` is a picture this client trusts (its own media origin). A v3 call carries the picture the token deploys
   * with, so the client decides which pictures it accepts, never the API.
   */
  isTrustedImageUrl: (url: string) => boolean;
  /** the deployment record the factories and the program pool are read from; the bundled one by default */
  record?: LaunchRecordReaders;
}

/**
 * Holds the transaction the API prepared against what the creator reviewed, before the wallet opens: the target is a
 * Revvy factory, and the decoded call carries the launch id, amounts, tax, shares and the treasury recipient (the typed
 * wallet, or the program pool computed here; a launch whose pool cannot be computed here is refused). o1 launches are
 * checked by value only. Pure (viem only, with the bundled deployment record), so the web, the SDK and the MCP signer
 * run the same check.
 */
export function isExpectedPreparedCall(
  body: PreparedCallBody,
  prepared: PreparedCall,
  options: PreparedCallCheckOptions,
): boolean {
  const flexible = options.flexible ?? false;
  const imageUrl = options.imageUrl ?? null;
  const data = prepared.tx.data as Hex;
  const record = options.record ?? BUNDLED_LAUNCH_RECORD;
  const known = options.target === 'launcher' ? null : record.deployedLaunchFactories(prepared.tx.chainId);
  const launchpad = body.launchpad ?? 'o1';
  const treasuryTo =
    launchpad === 'o1'
      ? undefined
      : expectedTreasuryTo(body, launchpad, prepared.tx.chainId, prepared.predictedVault, {
          flexible,
          v3: launchpad === 'clanker-v5' && isV3LaunchCall(data),
          servedSecuritySafe: options.securitySafe ?? null,
          factoryV5: options.factoryV5 ?? false,
          production: options.production,
          servedSnowballFactory: options.snowballFactory ?? null,
          record,
        });
  // a launch with programs whose pool cannot be computed here is not signed: the recipient could be anyone
  if (treasuryTo === null) return false;
  // the picture a v3 call deploys the token with is the one the client trusts, not whatever address the API returned
  if (
    body.launchpad === 'clanker-v5' &&
    isV3LaunchCall(data) &&
    imageUrl !== null &&
    !options.isTrustedImageUrl(imageUrl)
  )
    return false;
  switch (body.launchpad) {
    case 'clanker-v5': {
      const { config, clankerV5, params } = body;
      return isExpectedV5Launch(data, {
        launchId: prepared.launchId,
        devBuyWei: BigInt(clankerV5.devBuyWei ?? 0),
        startingCreditsWei: BigInt(clankerV5.startingCreditsWei ?? 0),
        mindBps: config?.mindBps,
        treasuryBps: config?.treasuryBps,
        creatorBps: config?.creatorBps,
        quote: clankerV5.quote,
        to: prepared.tx.to,
        knownFactories: known?.['clanker-v5'] ?? null,
        ...(params &&
        params.buyTaxBps !== undefined &&
        params.sellTaxBps !== undefined &&
        params.burnShareBps !== undefined &&
        params.dividendShareBps !== undefined &&
        params.minHoldingTokens !== undefined
          ? {
              taxes: {
                buyTaxBps: params.buyTaxBps,
                sellTaxBps: params.sellTaxBps,
                burnShareBps: params.burnShareBps,
                dividendShareBps: params.dividendShareBps,
                minHoldingTokens: params.minHoldingTokens,
              },
            }
          : {}),
        ...(config?.fallback ? { fallback: config.fallback } : {}),
        treasuryTo,
        launchMetadata: clankerLaunchMetadata({
          imageUrl,
          description: body.token.description ?? '',
          socials: body.token.socials ?? {},
        }),
      });
    }
    case 'clanker': {
      const { config, clanker, params } = body;
      return isExpectedV4Launch(data, {
        launchId: prepared.launchId,
        devBuyWei: BigInt(clanker.devBuyWei ?? 0),
        startingCreditsWei: BigInt(clanker.startingCreditsWei ?? 0),
        mindBps: config.mindBps,
        treasuryBps: config.treasuryBps,
        holdersBps: config.holdersBps,
        creatorBps: config.creatorBps,
        feeBps: params.feeBps,
        fallback: config.fallback,
        treasuryTo,
        to: prepared.tx.to,
        knownFactories: known?.clanker ?? null,
      });
    }
    default:
      return true;
  }
}
