import { z } from 'zod';
import { addressSchema, baseUnitsSchema, hex32Schema, isoDateTimeSchema, usdSchema } from './common.js';

export const quoteSchema = z.object({
  asset: addressSchema,
  kind: z.enum(['native', 'stable', 'stock', 'crypto', 'ecosystem']),
  symbol: z.string(),
  displaySymbol: z.string(),
  name: z.string(),
  decimals: z.number().int().nonnegative(),
  priceSource: z.enum(['chainlink', 'fixed', 'pyth', 'alpaca', 'pool']),
  price: usdSchema.nullable(),
  priceFeedId: hex32Schema.nullable().optional(),
  enabled: z.boolean(),
  comingSoon: z.boolean(),
  verifiedAt: isoDateTimeSchema.nullable(),
});
export const quotesResponseSchema = z.object({ data: z.array(quoteSchema) });

/** `GET /quote-logos/{file}`: `<lower-case quote address>.png`. */
export const quoteLogoParamsSchema = z.strictObject({
  file: z.string().regex(/^0x[0-9a-f]{40}\.png$/),
});

export const V5_QUOTE_KINDS = ['native', 'stable', 'stock', 'crypto', 'ecosystem'] as const;

/** `GET /quotes/clanker-v5`: the pairs a new Clanker v5 launch can pick (visible, registered, not blocked). */
export const v5QuotesQuerySchema = z.strictObject({
  /** Case-insensitive match on symbol, display symbol, name or address (substring). */
  q: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(V5_QUOTE_KINDS).optional(),
});

export const v5QuoteSchema = z.object({
  asset: addressSchema,
  kind: z.enum(V5_QUOTE_KINDS),
  /** On-chain symbol (`AAPLc`). */
  symbol: z.string(),
  /** The label (`AAPL`). */
  displaySymbol: z.string(),
  name: z.string(),
  decimals: z.number().int().nonnegative(),
  priceSource: z.enum(['chainlink', 'fixed', 'pyth', 'alpaca', 'pool']),
  /** USD per whole quote unit; null when there is no fresh price (display in quote units). */
  priceUsd: usdSchema.nullable(),
  /** A Pyth price feed exists for this quote (stocks). */
  hasPythFeed: z.boolean(),
  /** A dev buy can be routed on this pair. False: the pair launches without one. */
  devBuyAvailable: z.boolean(),
  /**
   * The pair has a trading route, so a mind can be used on it. A pair can have one while no dev buy is offered. Absent on
   * an older API: `devBuyAvailable` stands in.
   */
  mindAvailable: z.boolean().optional(),
  /** Largest dev buy in wei of ETH (the lower of the 1 ETH limit and the measured depth); null when none. */
  maxDevBuyWei: baseUnitsSchema.nullable(),
  /** Logo on Revvy's own origin (`/quote-logos/<address>.png|webp`): relative only, never absolute or third-party. Absent on an older API. */
  logoUrl: z
    .string()
    .regex(/^\/quote-logos\/0x[0-9a-f]{40}\.(png|webp)$/)
    .nullish(),
  /** Approximate pool depth in USD (twice the known side of the pool that holds the quote); null for ETH, USDC and unmeasured pairs. */
  liquidityUsd: usdSchema.nullish(),
  /** Distinct creators with a live Clanker v5 launch on this quote. Absent (0) on an older API. */
  launches: z.number().int().nonnegative().default(0),
});
export const v5QuotesResponseSchema = z.object({ data: z.array(v5QuoteSchema) });
