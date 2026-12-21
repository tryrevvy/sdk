import {
  CLANKER_DEFAULTS,
  DEFAULT_INTEGRATOR_SHARE_BPS,
  PROGRAM_DEFAULTS,
  TOTAL_BPS,
} from '../constants/defaults.js';
import { SECURITY_SHARE_OF_VAULT_BPS } from './presets.js';

/**
 * The Programs line (the vault's TREASURY line) funds every program of a launch. The Security scan takes
 * `SECURITY_SHARE_OF_VAULT_BPS` of the token's part of the fees (the vault share) out of that line; the reward programs
 * share the rest. This is the one place that turns the line into branch shares, so the backend (pool prediction) and the
 * launch form (what the creator sees) cannot drift.
 */

/**
 * What the Programs line may hold for these picks, in bps of the vault share. With reward programs it runs from their
 * floor (plus the Security share when it is picked) up to the whole vault share. With the Security scan alone the whole
 * pool goes to the Safe, so the line is exactly the Security share: any more would send the creator's money to the Safe.
 */
export function programsLineBounds(a: { security: boolean; rewards: boolean; snowball?: boolean }): {
  min: number;
  max: number;
} {
  if (a.security && !a.rewards && !a.snowball) {
    return { min: SECURITY_SHARE_OF_VAULT_BPS, max: SECURITY_SHARE_OF_VAULT_BPS };
  }
  return {
    min: PROGRAM_DEFAULTS.minTreasuryBps + (a.security ? SECURITY_SHARE_OF_VAULT_BPS : 0),
    max: TOTAL_BPS,
  };
}

/** Least a Programs line must hold: the reward programs' floor, plus the Security share when it is picked. */
export function minProgramsLineBps(a: { security: boolean; rewards: boolean; snowball?: boolean }): number {
  return programsLineBounds(a).min;
}

export interface ProgramsLineSplit {
  /** The Programs line, bps of the vault share (as given). */
  treasuryBps: number;
  /** Share of the pool the Security branch gets, in bps; 0 without Security. */
  securityBpsOfPool: number;
  /** Share of the pool the Snowball branch gets, in bps. Present only when Snowball is picked. */
  snowballBpsOfPool?: number;
  /** One entry per reward program, in order: its share of the pool, in bps. Together with Security and Snowball they sum to 10,000. */
  rewardBranchBps: number[];
  /** What the Security branch really gets of the vault share, in bps. Equals `SECURITY_SHARE_OF_VAULT_BPS` unless rounding the branch bps moved it. */
  securityBpsOfVault: number;
  /** True when the branch bps are exact (the Security branch gets exactly its share of the vault share). */
  exact: boolean;
}

export type ProgramsLineResult = ({ ok: true } & ProgramsLineSplit) | { ok: false; message: string };

/**
 * Splits the Programs line. `rewardShares` are the reward programs' shares of the rewards part (bps, summing to 10,000;
 * empty when only Security is picked). Without Security the shares are the branch bps unchanged. With it, the Security
 * branch gets `SECURITY_SHARE_OF_VAULT_BPS / treasuryBps` of the pool, rounded to a whole bps, and the rewards share the rest
 * by largest remainder. Security alone takes the whole pool, so its line must be exactly that share.
 */
export function splitProgramsLine(a: {
  treasuryBps: number;
  security: boolean;
  rewardShares: readonly number[];
  /** Snowball's share of the programs' part after the fixed Security part, in bps (100 to 10,000); left out without Snowball. */
  snowballShareBps?: number;
}): ProgramsLineResult {
  const { treasuryBps, rewardShares } = a;
  const rewards = rewardShares.length > 0;
  const snowball = a.snowballShareBps !== undefined;
  if (snowball) {
    const share = a.snowballShareBps as number;
    if (!Number.isInteger(share) || share < 1 || share > TOTAL_BPS) {
      return { ok: false, message: 'The Snowball share must be between 0.01% and 100% of the programs.' };
    }
    if (share === TOTAL_BPS && rewards) {
      return {
        ok: false,
        message: 'With all of the programs going to Snowball, no reward program can be picked.',
      };
    }
    if (share < TOTAL_BPS && !rewards) {
      return { ok: false, message: 'Snowball without a reward program takes all of the programs.' };
    }
  }
  if (!a.security && !snowball) {
    return {
      ok: true,
      treasuryBps,
      securityBpsOfPool: 0,
      rewardBranchBps: [...rewardShares],
      securityBpsOfVault: 0,
      exact: true,
    };
  }
  const { min, max } = programsLineBounds({ security: a.security, rewards, snowball });
  if (!Number.isInteger(treasuryBps) || treasuryBps < min || treasuryBps > max) {
    return {
      ok: false,
      message:
        rewards || snowball
          ? `The programs line must be between ${min / 100}% and ${max / 100}% of the token's fees${a.security ? ' with the Security scan' : ''}.`
          : `With only the Security scan the programs line is exactly ${min / 100}% of the token's fees.`,
    };
  }
  const others = rewards || snowball;
  const exactBps = a.security ? (SECURITY_SHARE_OF_VAULT_BPS * TOTAL_BPS) / treasuryBps : 0;
  const securityBpsOfPool = a.security
    ? others
      ? Math.min(TOTAL_BPS - rewardShares.length - (snowball ? 1 : 0), Math.max(1, Math.round(exactBps)))
      : TOTAL_BPS
    : 0;
  const rest = TOTAL_BPS - securityBpsOfPool;
  // Snowball takes its share of what the fixed Security part leaves, never so much that a reward branch rounds to nothing
  const snowballBpsOfPool = snowball
    ? Math.min(
        rest - rewardShares.length,
        Math.max(1, Math.round((rest * (a.snowballShareBps as number)) / TOTAL_BPS)),
      )
    : 0;
  const rewardBranchBps = allocate(rewardShares, rest - snowballBpsOfPool);
  const securityBpsOfVault = !a.security
    ? 0
    : others
      ? (securityBpsOfPool * treasuryBps) / TOTAL_BPS
      : SECURITY_SHARE_OF_VAULT_BPS;
  return {
    ok: true,
    treasuryBps,
    securityBpsOfPool,
    ...(snowball ? { snowballBpsOfPool } : {}),
    rewardBranchBps,
    securityBpsOfVault,
    exact: !a.security || securityBpsOfPool === exactBps || !others,
  };
}

/** `total` split by `shares` (bps summing to 10,000) in whole bps, largest remainder first, every part at least 1. */
function allocate(shares: readonly number[], total: number): number[] {
  if (shares.length === 0) return [];
  const raw = shares.map((s) => (s * total) / TOTAL_BPS);
  const out = raw.map((r) => Math.max(1, Math.floor(r)));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((x, y) => y.frac - x.frac || x.i - y.i);
  for (let k = 0; left > 0; k = (k + 1) % order.length) {
    const slot = order[k];
    if (slot) {
      out[slot.i] = (out[slot.i] ?? 0) + 1;
      left -= 1;
    }
  }
  // the floor of 1 bps can overshoot a tiny total: take it back from the largest part
  while (left < 0) {
    const big = out.indexOf(Math.max(...out));
    out[big] = (out[big] ?? 0) - 1;
    left += 1;
  }
  return out;
}

// ---- how much of the whole fee a share is --------------------------------------------------------------------------

/** What a trader pays on one side, and the part of it that reaches the vault, both as bps of the trade value. */
export interface VaultFee {
  totalBps: number;
  vaultBps: number;
}

/** Clanker v5's cut of a side's tax: a share of it, held between a floor and a ceiling (bps of the trade). */
export interface ProtocolRate {
  protocolTaxShareBps: number;
  minProtocolFeeBps: number;
  maxProtocolFeeBps: number;
}
/** The rate Clanker charges today; a live policy read at launch replaces it. */
export const REFERENCE_PROTOCOL_RATE: ProtocolRate = {
  protocolTaxShareBps: 1000,
  minProtocolFeeBps: 50,
  maxProtocolFeeBps: 100,
};

/** Clanker v4: the trader pays the pool fee plus 20% of it; the vault gets the pool fee less Revvy's slot. */
export function vaultFeeV4(a: { feeBps: number; revvyRewardBps?: number }): VaultFee {
  const revvy = a.revvyRewardBps ?? CLANKER_DEFAULTS.revvyRewardBps;
  return { totalBps: a.feeBps * 1.2, vaultBps: (a.feeBps * (TOTAL_BPS - revvy)) / TOTAL_BPS };
}

/**
 * Clanker v5, one side (`taxBps` is that side's tax): Clanker takes its rate off the top, Revvy's integrator share, the burn
 * and the dividends come off what is left, and the vault gets the rest. The two sides differ when the taxes do, because
 * Clanker's cut is held between its floor and ceiling on each side separately.
 */
export function vaultFeeV5(a: {
  taxBps: number;
  burnShareBps: number;
  dividendShareBps: number;
  policy?: ProtocolRate;
}): VaultFee {
  const p = a.policy ?? REFERENCE_PROTOCOL_RATE;
  const protocol = Math.min(
    p.maxProtocolFeeBps,
    Math.max(p.minProtocolFeeBps, (a.taxBps * p.protocolTaxShareBps) / TOTAL_BPS),
  );
  const rest = Math.max(0, a.taxBps - protocol);
  const vaultShare = TOTAL_BPS - DEFAULT_INTEGRATOR_SHARE_BPS - a.burnShareBps - a.dividendShareBps;
  return { totalBps: a.taxBps, vaultBps: (rest * vaultShare) / TOTAL_BPS };
}

/** What a share of the vault's part is worth as a percent of the whole fee a trader pays. */
export function pctOfTotalFee(fee: VaultFee, shareOfVaultBps: number): number {
  return fee.totalBps === 0 ? 0 : ((fee.vaultBps * shareOfVaultBps) / TOTAL_BPS / fee.totalBps) * 100;
}

/** The Security scan's share of the whole fee on one side: the number the launch form and the docs show. */
export function securityPctOfTotalFee(
  fee: VaultFee,
  split: Pick<ProgramsLineSplit, 'securityBpsOfVault'>,
): number {
  return pctOfTotalFee(fee, split.securityBpsOfVault);
}
