import { z } from 'zod';
import { CLANKER_DEFAULTS, CLANKER_V5_DEFAULTS } from '../constants/defaults.js';
import {
  clankerConfigInputSchema,
  clankerLaunchConfigSchema,
  clankerV5ConfigInputSchema,
  clankerV5LaunchConfigSchema,
  configInputSchema,
} from '../schemas/config.js';

export {
  clankerConfigInputSchema,
  clankerLaunchConfigSchema,
  clankerV5ConfigInputSchema,
  clankerV5LaunchConfigSchema,
  configInputSchema,
};

/**
 * Creator-set tax of the token (`VaultParams`, committed through `paramsHash`). Rates are bps per side (the factory
 * enforces o1's 1-10% bounds); burn and dividend shares are bps of the post-protocol remainder. The creator share is
 * whatever they and the Revvy integrator share leave.
 */
export const vaultParamsInputSchema = z.strictObject({
  buyTaxBps: z.number().int(),
  sellTaxBps: z.number().int(),
  burnShareBps: z.number().int(),
  dividendShareBps: z.number().int(),
  antiSnipe: z.boolean().optional(),
});

/** Creator-set LP fee of a Clanker token, in bps of each trade (the factory enforces the same range on chain). */
export const clankerParamsInputSchema = z.strictObject({
  feeBps: z.number().int().min(CLANKER_DEFAULTS.feeRangeBps.min).max(CLANKER_DEFAULTS.feeRangeBps.max),
});

const inRange = (r: { readonly min: number; readonly max: number }) => z.number().int().min(r.min).max(r.max);

/**
 * Creator-set tax of a Clanker v5 token. Same fields as the o1 tax (rates per side; burn and dividend shares of what
 * is left after Clanker's fee; the Revvy share comes from the roles contract), with Clanker's bounds, and the smallest
 * balance that earns dividends. Omitted fields take the defaults.
 */
export const clankerV5ParamsInputSchema = z.strictObject({
  buyTaxBps: inRange(CLANKER_V5_DEFAULTS.taxRangeBps).default(CLANKER_V5_DEFAULTS.buyTaxBps),
  sellTaxBps: inRange(CLANKER_V5_DEFAULTS.taxRangeBps).default(CLANKER_V5_DEFAULTS.sellTaxBps),
  burnShareBps: inRange(CLANKER_V5_DEFAULTS.burnRangeBps).default(CLANKER_V5_DEFAULTS.burnShareBps),
  dividendShareBps: inRange(CLANKER_V5_DEFAULTS.dividendRangeBps).default(
    CLANKER_V5_DEFAULTS.dividendShareBps,
  ),
  minHoldingTokens: inRange(CLANKER_V5_DEFAULTS.minHoldingRangeTokens).default(
    CLANKER_V5_DEFAULTS.minHoldingTokens,
  ),
  antiSnipe: z.boolean().default(true),
});
