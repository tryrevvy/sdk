import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import { DEAD, ZERO_ADDRESS } from '../constants/chain.js';
import { CLANKER_V5_DEFAULTS, TOTAL_BPS } from '../constants/defaults.js';
import type { ApiErrorCode } from '../errors/codes.js';
import { API_FALLBACK_KINDS, type FallbackKind, fallbackKindFromApi } from '../types/config.js';

/** API shape of the vault split (`config` in POST /launches): bps of the creator allocation + the MIND fallback. */
export const configInputSchema = z.strictObject({
  mindBps: z.number(),
  treasuryBps: z.number(),
  creatorBps: z.number(),
  /** Required (a valid address) when `treasuryBps` > 0; ignored otherwise. */
  treasuryTo: z.string().optional(),
  /** Where the MIND share goes when it is not sent to the compute treasury. Fixed at launch. */
  fallback: z.enum(API_FALLBACK_KINDS),
});

export type ConfigInput = z.input<typeof configInputSchema>;

/** Where the Mind share goes on a Clanker token when it is not sent to the compute treasury. */
export const CLANKER_FALLBACK_KINDS = ['burn', 'creator'] as const;

const lineBps = z.number().int().min(0).max(TOTAL_BPS);

/**
 * API shape of the Clanker vault split: four lines of the vault's share, in bps, summing to 10,000. The Holders line is
 * pushed WETH, so a Holders fallback does not exist; the Mind share falls back to burn or to the creator.
 */
const clankerConfigBase = z.strictObject({
  mindBps: lineBps,
  treasuryBps: lineBps,
  holdersBps: lineBps,
  creatorBps: lineBps,
  /** Required (a valid address) when `treasuryBps` is above 0,. Ignored when the launch carries programs. */
  treasuryTo: z.string().optional(),
  fallback: z.enum(CLANKER_FALLBACK_KINDS),
});

const TREASURY_ADDRESS_MESSAGE = 'The treasury line needs a valid address.';
const hasTreasuryAddress = (c: { treasuryTo?: string | undefined }): boolean =>
  Boolean(c.treasuryTo && isAddress(c.treasuryTo, { strict: false }));

/** The split without the treasury address rule: a launch with programs points the TREASURY line at its pool. */
export const clankerLaunchConfigSchema = clankerConfigBase.superRefine((c, ctx) => {
  const sum = c.mindBps + c.treasuryBps + c.holdersBps + c.creatorBps;
  if (sum !== TOTAL_BPS) {
    ctx.addIssue({ code: 'custom', message: `The split must sum to ${TOTAL_BPS} bps (got ${sum}).` });
  }
});

export const clankerConfigInputSchema = clankerConfigBase.superRefine((c, ctx) => {
  const sum = c.mindBps + c.treasuryBps + c.holdersBps + c.creatorBps;
  if (sum !== TOTAL_BPS) {
    ctx.addIssue({ code: 'custom', message: `The split must sum to ${TOTAL_BPS} bps (got ${sum}).` });
  }
  if (c.treasuryBps > 0 && !hasTreasuryAddress(c)) {
    ctx.addIssue({ code: 'custom', path: ['treasuryTo'], message: TREASURY_ADDRESS_MESSAGE });
  }
});

/**
 * Body-level treasury rule: a treasury line needs its address unless the launch carries programs (the pool is the
 * recipient, and a `treasuryTo` next to `programs` is refused by the API as `PROGRAMS_TREASURY_CONFLICT`).
 */
export function checkTreasuryAddress(
  body: {
    config: { treasuryBps: number; treasuryTo?: string | undefined };
    programs?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  if (body.programs !== undefined) return;
  if (body.config.treasuryBps > 0 && !hasTreasuryAddress(body.config)) {
    ctx.addIssue({ code: 'custom', path: ['config', 'treasuryTo'], message: TREASURY_ADDRESS_MESSAGE });
  }
}

export type ClankerConfigInput = z.input<typeof clankerConfigInputSchema>;

/** Where the Mind share goes on a Clanker v5 token when it is not sent to the compute treasury. There is no Holders option. */
export const CLANKER_V5_FALLBACK_KINDS = ['burn', 'creator'] as const;

/**
 * API shape of the Clanker v5 vault split: three lines of the vault's share, in bps, summing to 10,000. Holders are paid
 * by Clanker's own dividends, so the vault has no Holders line. An omitted field takes the default split.
 */
const clankerV5ConfigBase = z.strictObject({
  mindBps: lineBps.default(CLANKER_V5_DEFAULTS.split.mindBps),
  treasuryBps: lineBps.default(CLANKER_V5_DEFAULTS.split.treasuryBps),
  creatorBps: lineBps.default(CLANKER_V5_DEFAULTS.split.creatorBps),
  /** Required (a valid address) when `treasuryBps` is above 0,. Ignored when the launch carries programs. */
  treasuryTo: z.string().optional(),
  fallback: z.enum(CLANKER_V5_FALLBACK_KINDS).default('creator'),
});

/** The v5 split without the treasury address rule (see `clankerLaunchConfigSchema`). */
export const clankerV5LaunchConfigSchema = clankerV5ConfigBase.superRefine((c, ctx) => {
  const sum = c.mindBps + c.treasuryBps + c.creatorBps;
  if (sum !== TOTAL_BPS) {
    ctx.addIssue({ code: 'custom', message: `The split must sum to ${TOTAL_BPS} bps (got ${sum}).` });
  }
});

export const clankerV5ConfigInputSchema = clankerV5ConfigBase.superRefine((c, ctx) => {
  const sum = c.mindBps + c.treasuryBps + c.creatorBps;
  if (sum !== TOTAL_BPS) {
    ctx.addIssue({ code: 'custom', message: `The split must sum to ${TOTAL_BPS} bps (got ${sum}).` });
  }
  if (c.treasuryBps > 0 && !hasTreasuryAddress(c)) {
    ctx.addIssue({ code: 'custom', path: ['treasuryTo'], message: TREASURY_ADDRESS_MESSAGE });
  }
});

export type ClankerV5ConfigInput = z.input<typeof clankerV5ConfigInputSchema>;

export interface ConfigValidationContext {
  /** Dividend share of the token's tax (bps); the Holders fallback needs a dividend pool to pay into. */
  dividendShareBps: number;
  /** Extra forbidden recipients: the (predicted) vault and Revvy / o1 contracts. */
  forbiddenRecipients?: readonly string[];
}

export interface ValidatedConfig {
  mindBps: number;
  treasuryBps: number;
  creatorBps: number;
  fallbackKind: FallbackKind;
  /** The zero address when `treasuryBps` is 0 (keeps the signed config deterministic). */
  treasuryTo: `0x${string}`;
}

export type ConfigValidationResult =
  | { ok: true; value: ValidatedConfig }
  | { ok: false; error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> } };

function fail(
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ConfigValidationResult {
  return { ok: false, error: details ? { code, message, details } : { code, message } };
}

/**
 * Validates the vault split: integer bps (each 0..10,000) summing to 10,000, a valid TREASURY recipient when that
 * line is used, and a fallback the token can actually serve (Holders needs a dividend share).
 */
export function validateConfig(input: unknown, ctx: ConfigValidationContext): ConfigValidationResult {
  const parsed = configInputSchema.safeParse(input);
  if (!parsed.success) {
    return fail('VALIDATION_FAILED', 'Config does not match the expected shape.', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  const { mindBps, treasuryBps, creatorBps, treasuryTo, fallback } = parsed.data;

  for (const [name, v] of [
    ['mindBps', mindBps],
    ['treasuryBps', treasuryBps],
    ['creatorBps', creatorBps],
  ] as const) {
    if (!Number.isInteger(v) || v < 0 || v > TOTAL_BPS) {
      return fail('SPLITS_INVALID', `${name} must be an integer between 0 and ${TOTAL_BPS}.`, {
        field: name,
        bps: v,
      });
    }
  }
  const sumBps = mindBps + treasuryBps + creatorBps;
  if (sumBps !== TOTAL_BPS) {
    return fail('SPLITS_INVALID', `The split must sum to ${TOTAL_BPS} bps (got ${sumBps}).`, { sumBps });
  }

  let recipient: `0x${string}` = ZERO_ADDRESS;
  if (treasuryBps > 0) {
    const forbidden = new Set(
      [ZERO_ADDRESS, DEAD, ...(ctx.forbiddenRecipients ?? [])].map((a) => a.toLowerCase()),
    );
    if (!treasuryTo || !isAddress(treasuryTo, { strict: false })) {
      return fail('RECIPIENT_INVALID', 'The treasury line needs a valid address.', {
        recipient: treasuryTo ?? null,
      });
    }
    if (forbidden.has(treasuryTo.toLowerCase())) {
      return fail('RECIPIENT_INVALID', "This address can't receive fees (zero, dead or vault address).", {
        recipient: treasuryTo,
      });
    }
    recipient = getAddress(treasuryTo);
  }

  if (fallback === 'holders' && ctx.dividendShareBps <= 0) {
    return fail(
      'FALLBACK_UNAVAILABLE',
      'Holders can only be the fallback when the token has a dividend share.',
      { fallback },
    );
  }

  return {
    ok: true,
    value: {
      mindBps,
      treasuryBps,
      creatorBps,
      fallbackKind: fallbackKindFromApi(fallback),
      treasuryTo: recipient,
    },
  };
}
