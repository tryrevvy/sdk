import { z } from 'zod';
import { SNOWBALL_TIERS } from '../rules/snowball.js';
import {
  addressInputSchema,
  addressSchema,
  baseUnitsSchema,
  isoDateTimeSchema,
  usdSchema,
} from './common.js';

/** Where a token's Snowball stands. `stopped`: the programs are no longer funded; `held`: no new money is committed to it. */
export const SNOWBALL_STATES = ['building', 'running', 'paused', 'held', 'stopped'] as const;
export type SnowballState = (typeof SNOWBALL_STATES)[number];

export const snowballTierSchema = z.enum(SNOWBALL_TIERS);

/** Why a wallet is not on the list of wallets a drop may reach. */
export const SNOWBALL_WALLET_REASONS = [
  'few_trades',
  'too_new',
  'bot',
  'contract_or_exchange',
  'opted_out',
  'not_seen',
] as const;
export type SnowballWalletReason = (typeof SNOWBALL_WALLET_REASONS)[number];

/** One published list of a round: the recipients of one transaction. `url` is null until the file is published. */
export const snowballRoundListSchema = z.object({
  index: z.number().int().nonnegative(),
  listHash: z.string(),
  url: z.string().nullable(),
  txHash: z.string().nullable(),
});

export const snowballRoundSchema = z.object({
  roundNo: z.number().int().positive(),
  status: z.enum(['planned', 'sending', 'done', 'failed']),
  /** When the round finished; its creation time while it has not. */
  at: isoDateTimeSchema,
  /** Wallets the round paid (recipients of the stored batches less the ones the contract skipped); null until it is done. */
  wallets: z.number().int().nonnegative().nullable(),
  /** Token bought, in base units; null until done. */
  bought: baseUnitsSchema.nullable(),
  /** What the gas refund took of the round's budget, in bps; null until done. */
  costBps: z.number().int().nonnegative().nullable(),
  /** `keccak256` of the batch list hashes: what the `Round` events commit to. */
  listHash: z.string(),
  lists: z.array(snowballRoundListSchema),
});
export type SnowballRound = z.infer<typeof snowballRoundSchema>;

/** `GET /tokens/{token}/snowball` */
export const snowballTokenResponseSchema = z.object({
  token: addressSchema,
  tier: snowballTierSchema,
  /** What each recipient is paid, USD. */
  tierUsd: z.number(),
  /** The Snowball branch's share of the pot (the token's whole Programs line), in bps. */
  potBps: z.number().int().nonnegative(),
  /** What the creator chose: Snowball's share of the programs' part after the Security scan, in bps. */
  shareBps: z.number().int().nonnegative(),
  clone: addressSchema,
  state: z.enum(SNOWBALL_STATES),
  /** Finished rounds. */
  rounds: z.number().int().nonnegative(),
  walletsReached: z.number().int().nonnegative(),
  /** Reached wallets that still hold the token, from the indexed balances; null while that read has no answer. */
  stillHolding: z.number().int().nonnegative().nullable(),
  stillHoldingPct: z.number().min(0).max(100).nullable(),
  /** What the clone holds now against what a round waits for, USD; `nowUsd` is null while the balance has no answer. */
  budget: z.object({ nowUsd: usdSchema.nullable(), thresholdUsd: usdSchema }),
  lastRoundAt: isoDateTimeSchema.nullable(),
  /** The newest three rounds. */
  recent: z.array(snowballRoundSchema),
});
export type SnowballTokenResponse = z.infer<typeof snowballTokenResponseSchema>;

/** The Snowball line of the token detail: what the header pill and the Overview line need. */
export const snowballSummarySchema = z.object({
  tier: snowballTierSchema,
  state: z.enum(SNOWBALL_STATES),
  walletsReached: z.number().int().nonnegative(),
  stillHoldingPct: z.number().min(0).max(100).nullable(),
});
export type SnowballSummary = z.infer<typeof snowballSummarySchema>;

/** `GET /tokens/{token}/snowball/rounds` */
export const snowballRoundsQuerySchema = z.object({
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const snowballRoundsResponseSchema = z.object({
  items: z.array(snowballRoundSchema),
  nextCursor: z.string().nullable(),
});

/** `GET /snowball/stats` */
export const snowballStatsResponseSchema = z.object({
  walletsReached: z.number().int().nonnegative(),
  rounds: z.number().int().nonnegative(),
  stillHoldingPct: z.number().min(0).max(100).nullable(),
  tokensRunning: z.number().int().nonnegative(),
  /** Wallets reached per UTC day for the last 30 days, oldest first, with no gaps. */
  series: z.array(z.object({ date: z.iso.date(), wallets: z.number().int().nonnegative() })),
  /** The five tokens that reached the most wallets. */
  top: z.array(
    z.object({
      token: addressSchema,
      symbol: z.string(),
      name: z.string(),
      imageUrl: z.string().nullable(),
      walletsReached: z.number().int().nonnegative(),
      stillHoldingPct: z.number().min(0).max(100).nullable(),
    }),
  ),
});
export type SnowballStatsResponse = z.infer<typeof snowballStatsResponseSchema>;

export const snowballWalletParamsSchema = z.object({ address: addressInputSchema });

/** `GET /snowball/wallets/{address}` */
export const snowballWalletResponseSchema = z.object({
  address: addressSchema,
  /** A drop may reach the wallet at the next pick. */
  inList: z.boolean(),
  /** Why it is not; null while `inList`. */
  reason: z.enum(SNOWBALL_WALLET_REASONS).nullable(),
  optedOut: z.boolean(),
  /** What the wallet received, newest first (up to 50). */
  drops: z.array(
    z.object({
      token: addressSchema,
      name: z.string(),
      symbol: z.string(),
      /** Token received, in base units (18 decimals). */
      amount: baseUnitsSchema,
      at: isoDateTimeSchema,
    }),
  ),
});
export type SnowballWalletResponse = z.infer<typeof snowballWalletResponseSchema>;

/** `POST /snowball/wallets/{address}/opt-out` and `/opt-in` */
export const snowballOptResponseSchema = z.object({ address: addressSchema, optedOut: z.boolean() });
