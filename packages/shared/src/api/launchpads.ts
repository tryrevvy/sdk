import { z } from 'zod';
import { LAUNCHPADS } from '../launchpads/registry.js';
import { ALL_PRESET_IDS, knownPresetIds } from '../rules/presets.js';
import { addressSchema, baseUnitsSchema } from './common.js';

/** The Clanker v5 tax policy a new launch is admitted under (the live values the watcher last read). */
export const launchpadPolicySchema = z.object({
  /** Clanker's share of the tax, in bps of the tax; held between the two rates below. */
  protocolTaxShareBps: z.number().int().nonnegative(),
  minProtocolFeeBps: z.number().int().nonnegative(),
  maxProtocolFeeBps: z.number().int().nonnegative(),
  /** The anti-snipe surcharge starts at this many bps of a trade and falls to the token's own rate. */
  antiSnipeStartBps: z.number().int().nonnegative(),
  antiSnipeWindowSeconds: z.number().int().nonnegative(),
  /** Whole tokens: the lowest minimum holding Clanker accepts. */
  minimumHoldingFloorTokens: z.string().regex(/^\d+$/),
});
export type LaunchpadPolicy = z.infer<typeof launchpadPolicySchema>;

export const launchpadSchema = z.object({
  id: z.enum(LAUNCHPADS),
  enabled: z.boolean(),
  /** The launchpad the launch page preselects (`DEFAULT_LAUNCHPAD`); at most one row is true. */
  isDefault: z.boolean(),
  launchMode: z.enum(['creator_tx', 'server']),
  creatorPaysLaunch: z.boolean(),
  launchFeeWei: baseUnitsSchema,
  supply: baseUnitsSchema,
  feeAssets: z.literal('quote_only'),
  quotes: z.array(z.string()),
  devBuy: z.boolean(),
  limits: z.object({
    nameMax: z.number().int(),
    symbolMax: z.number().int(),
    imageMaxBytes: z.number().int(),
  }),
  disclosures: z.array(z.string()),
  /** Reward program presets a launch on this launchpad may pick right now (server-enabled and supported here). Absent (an API
   *  from before reward programs) reads as none, so the frontend may go live first. */
  programs: z.preprocess(knownPresetIds, z.array(z.enum(ALL_PRESET_IDS))).default([]),
  /** True when a launch on this launchpad may pick the Yap program right now. Absent reads as false. */
  yap: z.boolean().default(false),
  /** True when a launch on this launchpad may carry `programs.security` (the Security scan by Aeon is enabled and set up). Absent reads as false. */
  security: z.boolean().default(false),
  /** The Security Safe this server hashes into the pool address of a launch that carries the scan. Present only with
   *  `security: true`; the launch form predicts the pool with it, because a canary stack names a Safe the deployment record
   *  does not hold. Absent: the scan is not offered. */
  securitySafe: addressSchema.optional(),
  /** True when a launch on this launchpad may carry `programs.snowball` right now. Absent reads as false. */
  snowball: z.boolean().default(false),
  /** The Snowball drop factory this server hashes into the rule set of a launch that carries Snowball; present only with
   *  `snowball: true`. The launch form checks it against its own trusted record before it asks for a signature. */
  snowballFactory: addressSchema.optional(),
  /** True when programs may run on their own schedules: Yap may share a pool with other programs and a pick may set `params.everyHours`. Absent reads as false. */
  composable: z.boolean().default(false),
  /** Which pairs a launch with reward programs may use right now, and the pairs an operator holds back. `eth` (also what an API
   *  from before pair-asset programs reads as) hides programs on every other pair; `any` offers them on every visible pair
   *  not listed in `heldQuotes`. */
  programCapability: z
    .object({
      pairs: z.enum(['eth', 'any']),
      heldQuotes: z.array(addressSchema),
      /** True when this launchpad's program launches use the flexible pool factory (Clanker v5 on the newest factory); the
       *  launch form predicts the pool the same way before it asks for a signature. Absent reads as false. */
      flexible: z.boolean().default(false),
      /** True when this launchpad's program launches go through the newest pool factory (it takes Clanker v4 vaults and a
       *  claim delay above the cadence); the launch form predicts the pool with it before it asks for a signature. It is true
       *  only while that factory is deployed, verified and switched on for this launchpad. Absent reads as false. */
      factoryV5: z.boolean().default(false),
    })
    .default({ pairs: 'eth', heldQuotes: [], flexible: false, factoryV5: false }),
  /** Why a listed launchpad cannot launch right now (`enabled: false`); absent when there is nothing to say. */
  unavailableReason: z.string().optional(),
  /** Clanker v5 only: the live policy, so the launch form can price a trade. Absent: the form uses the reference values. */
  policy: launchpadPolicySchema.optional(),
});
/** Quantum mode: `enabled` only while the server flag is on and a launcher is recorded; `launchers` lists every recorded one (the current one first). */
export const quantumLaunchpadSchema = z.object({
  enabled: z.boolean(),
  launchers: z.array(addressSchema),
});
export const launchpadsResponseSchema = z.object({
  data: z.array(launchpadSchema),
  /** Absent (an API from before Quantum mode) reads as off. */
  quantum: quantumLaunchpadSchema.default({ enabled: false, launchers: [] }),
});
