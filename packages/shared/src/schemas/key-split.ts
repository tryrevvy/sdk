import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import { PROGRAM_DEFAULTS, TOTAL_BPS } from '../constants/defaults.js';
import type { ApiErrorCode } from '../errors/codes.js';
import { programsLineBounds } from '../rules/fee-split.js';
import { CLANKER_V5_FALLBACK_KINDS } from './config.js';

const lineBps = z.number().int().min(0).max(TOTAL_BPS);

/**
 * The vault split a launch made with an API key may send. Every field is optional and has no default, so the resolver
 * can tell a line the caller set from one it left out (the web schema fills a 37.5% mind share in, which keys never get).
 */
export const keyLaunchConfigSchema = z.strictObject({
  /** Always 0 for key launches; anything above is refused with `MIND_NOT_AVAILABLE`. */
  mindBps: lineBps.optional(),
  treasuryBps: lineBps.optional(),
  /** Whatever the treasury line leaves; when sent it must match. */
  creatorBps: lineBps.optional(),
  /** Where the treasury line pays; may be another wallet than the creator (a partner app). Ignored with programs. */
  treasuryTo: z.string().optional(),
  fallback: z.enum(CLANKER_V5_FALLBACK_KINDS).optional(),
});
export type KeyLaunchConfigInput = z.input<typeof keyLaunchConfigSchema>;

/** The split a key launch is prepared with: no mind line, the creator line takes what the treasury line leaves. */
export interface KeySplit {
  mindBps: 0;
  treasuryBps: number;
  creatorBps: number;
  treasuryTo?: string;
  fallback: (typeof CLANKER_V5_FALLBACK_KINDS)[number];
}

/** The program picks the split depends on (`programs` of the launch body). */
export interface KeySplitPrograms {
  presets: readonly unknown[];
  security?: unknown;
  snowball?: unknown;
}

export type KeySplitResult =
  | { ok: true; config: KeySplit }
  | { ok: false; error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> } };

const refuse = (code: ApiErrorCode, message: string, details?: Record<string, unknown>): KeySplitResult => ({
  ok: false,
  error: { code, message, ...(details ? { details } : {}) },
});

/**
 * The vault split of a launch made with an API key. Key launches have no mind, so the mind line is 0 and its share goes
 * to the creator:
 *  - no programs: an omitted split is creator 10,000; a treasury line leaves the rest to the creator;
 *  - with programs: the program default split with the mind share moved to the creator line, its Programs line held to
 *    the bounds the programs need (at least 5%, and exactly the Security share for the Security scan alone). An explicit
 *    treasury line outside them is refused, as the web refuses it.
 * A creator line that is sent must equal what the treasury line leaves. A treasury line without programs must name its
 * wallet (`treasuryTo`); with programs the pool receives it and a `treasuryTo` is ignored. A mind share or a mind draft is
 * refused with `MIND_NOT_AVAILABLE`.
 */
export function resolveKeySplit(input: {
  config?: KeyLaunchConfigInput | undefined;
  programs?: KeySplitPrograms | undefined;
  mindDraftId?: string | undefined;
}): KeySplitResult {
  const config = input.config ?? {};
  if ((config.mindBps ?? 0) > 0 || input.mindDraftId !== undefined) {
    return refuse('MIND_NOT_AVAILABLE', 'Launches made with an API key have no mind share.', {
      field: input.mindDraftId !== undefined ? 'mindDraftId' : 'config.mindBps',
    });
  }
  const fromCreator = config.creatorBps !== undefined ? TOTAL_BPS - config.creatorBps : undefined;
  let treasuryBps: number;
  if (input.programs) {
    const { min, max } = programsLineBounds({
      security: input.programs.security !== undefined,
      rewards: input.programs.presets.length > 0,
      snowball: input.programs.snowball !== undefined,
    });
    treasuryBps =
      config.treasuryBps ?? fromCreator ?? Math.min(Math.max(PROGRAM_DEFAULTS.splitV5.treasuryBps, min), max);
    if (treasuryBps < min || treasuryBps > max) {
      return refuse(
        'VALIDATION_FAILED',
        min === max
          ? `A launch with only the Security scan needs exactly ${min / 100}% on the treasury line.`
          : treasuryBps < min
            ? `A launch with programs needs at least ${min / 100}% on the treasury line.`
            : `A launch with programs needs at most ${max / 100}% on the treasury line.`,
        { field: 'treasuryBps', min, max },
      );
    }
  } else {
    treasuryBps = config.treasuryBps ?? fromCreator ?? 0;
  }
  const creatorBps = TOTAL_BPS - treasuryBps;
  if (config.creatorBps !== undefined && config.creatorBps !== creatorBps) {
    return refuse(
      'SPLITS_INVALID',
      `With no mind line the treasury and creator lines must sum to ${TOTAL_BPS} bps (got ${treasuryBps + config.creatorBps}).`,
      { field: 'creatorBps', expected: creatorBps },
    );
  }
  // the program pool receives the treasury line of a launch with programs; otherwise the line needs its wallet
  const treasuryTo = input.programs ? undefined : config.treasuryTo;
  if (!input.programs && treasuryBps > 0 && !treasuryTo) {
    return refuse(
      'VALIDATION_FAILED',
      'A treasury line needs a wallet: set `config.treasuryTo` (it may be the creator or another wallet).',
      { field: 'treasuryTo' },
    );
  }
  return {
    ok: true,
    config: {
      mindBps: 0,
      treasuryBps,
      creatorBps,
      ...(treasuryTo !== undefined ? { treasuryTo } : {}),
      fallback: config.fallback ?? 'creator',
    },
  };
}

export const FEE_SUMMARY_ROLES = ['creator', 'treasury', 'programs'] as const;
export type FeeSummaryRole = (typeof FEE_SUMMARY_ROLES)[number];

export interface FeeSummaryLine {
  role: FeeSummaryRole;
  /** The receiving address (checksummed); `null` for a program pool not predicted yet. */
  to: string | null;
  bps: number;
  text: string;
}

/**
 * Who receives what share of the creator side of a token's fees, creator first, in plain words. A partner app shows
 * `text` to the creator before their wallet signs.
 */
export interface FeeSummary {
  lines: FeeSummaryLine[];
  text: string;
}

const percent = (bps: number): string => `${Number((bps / 100).toFixed(2))}%`;
const checksum = (a: string): string => (isAddress(a) ? getAddress(a) : a);
const same = (a: string | null | undefined, b: string): boolean => !!a && a.toLowerCase() === b.toLowerCase();

/**
 * The fee summary of a key launch's split. The treasury line names its wallet and says when it is not the creator's,
 * so a partner routing fees to itself is always visible to the creator.
 */
export function keyFeeSummary(a: {
  creator: string;
  config: Pick<KeySplit, 'treasuryBps' | 'creatorBps' | 'treasuryTo'> & { fallback?: KeySplit['fallback'] };
  /** the launch carries programs: the treasury line funds the token's program pool */
  programs: boolean;
  /** the predicted program pool, when known */
  programPool?: string | null;
}): FeeSummary {
  const creator = checksum(a.creator);
  const lines: FeeSummaryLine[] = [];
  if (a.config.creatorBps > 0) {
    lines.push({
      role: 'creator',
      to: creator,
      bps: a.config.creatorBps,
      text: `${percent(a.config.creatorBps)} to the creator ${creator}`,
    });
  }
  if (a.config.treasuryBps > 0) {
    if (a.programs) {
      const pool = a.programPool ? checksum(a.programPool) : null;
      lines.push({
        role: 'programs',
        to: pool,
        bps: a.config.treasuryBps,
        text: `${percent(a.config.treasuryBps)} funds the token's programs${pool ? ` (program pool ${pool})` : ''}`,
      });
    } else {
      const to = a.config.treasuryTo ? checksum(a.config.treasuryTo) : null;
      lines.push({
        role: 'treasury',
        to,
        bps: a.config.treasuryBps,
        text: `${percent(a.config.treasuryBps)} to ${
          to === null
            ? 'a treasury wallet not set yet'
            : same(to, creator)
              ? `the creator's wallet ${to}`
              : `${to}, a wallet other than the creator`
        }`,
      });
    }
  }
  // the vault's fallback takes a mind share that cannot be paid; a key launch has none, but the vault still names it
  const fallback =
    a.config.fallback === undefined
      ? ''
      : ` No mind share; its fallback is ${a.config.fallback === 'burn' ? 'to burn it' : `the creator ${creator}`}.`;
  return { lines, text: `Creator fees of this token: ${lines.map((l) => l.text).join('; ')}.${fallback}` };
}
