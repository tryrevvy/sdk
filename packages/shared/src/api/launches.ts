import { z } from 'zod';
import { hasLoneSurrogate, LONE_SURROGATE_MESSAGE } from '../clanker/clanker-metadata.js';
import { CLANKER_LIMITS, O1_LIMITS } from '../launchpads/registry.js';
import { programsInputSchema } from '../rules/resolve.js';
import { checkTreasuryAddress } from '../schemas/config.js';
import { FEE_SUMMARY_ROLES, keyLaunchConfigSchema } from '../schemas/key-split.js';
import {
  addressInputSchema,
  addressSchema,
  baseUnitsSchema,
  hex32Schema,
  hexDataSchema,
  isoDateTimeSchema,
  launchStatusSchema,
  stateErrorSchema,
  txHashSchema,
} from './common.js';
import {
  clankerLaunchConfigSchema,
  clankerParamsInputSchema,
  clankerV5LaunchConfigSchema,
  clankerV5ParamsInputSchema,
  configInputSchema,
  vaultParamsInputSchema,
} from './vault-config.js';

/** A public link shown on the token page and published as `external_url`: web links only, never `javascript:`/`data:`. */
const WEBSITE_MAX = 200;
const WEB_URL = /^https?:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?(?:[/?#]\S*)?$/i;
const website = z
  .string()
  .max(WEBSITE_MAX)
  .regex(WEB_URL, { message: 'Must be an http(s) URL.' })
  .refine((v) => !hasLoneSurrogate(v), { message: LONE_SURROGATE_MESSAGE });

/** A handle (`catcoin`, `@catcoin`, `cat.eth`), not a link. */
const handle = z.string().regex(/^@?[A-Za-z0-9_.-]{1,64}$/, { message: 'Must be a handle, not a link.' });

/** Optional request headers of `POST /launches`; a changed launch fee answers `O1_FEE_MISMATCH`. */
export const createLaunchHeadersSchema = z.object({
  'X-Expected-Launch-Fee-Wei': baseUnitsSchema
    .optional()
    .meta({ description: 'Launch fee in wei shown to the creator; a different current fee is a 409.' }),
});

/** The token block every launch carries; only the length limits differ per launchpad. */
const launchTokenSchema = (limits: { nameMax: number; symbolMax: number }) =>
  z.strictObject({
    name: z.string().min(1).max(limits.nameMax),
    symbol: z.string().min(1).max(limits.symbolMax),
    imageId: z.string().min(1).max(64),
    description: z
      .string()
      .max(1000)
      .refine((v) => !hasLoneSurrogate(v), { message: LONE_SURROGATE_MESSAGE })
      .optional(),
    socials: z
      .strictObject({
        website: website.optional(),
        x: handle.optional(),
        farcaster: handle.optional(),
        telegram: handle.optional(),
      })
      .optional(),
  });

/**
 * The mind draft (`POST /mind-drafts`) that becomes this token's mind. Required when the mind share is above 0; a
 * 0% launch sends none and can add a fuel-only mind later.
 */
const mindDraftId = z.uuid().optional();

/** The standalone prize draw is retired: a launch body naming one is refused with `PRIZE_RETIRED`. */
export const PRIZE_RETIRED_MESSAGE = 'The prize draw is retired. Add a draw program instead.';
const prizeRetired = z.never({ error: PRIZE_RETIRED_MESSAGE }).optional();

/** An o1 launch. `launchpad` may be left out: it means o1. */
export const createLaunchBodySchema = z.strictObject({
  launchpad: z.literal('o1').default('o1'),
  token: launchTokenSchema(O1_LIMITS),
  o1: z.strictObject({
    /** `ETH`, `USDC`, an enabled Stock Token symbol (`AAPL`) or its address. */
    quote: z.string().min(1).max(64),
    /** Only on ETH-paired launches. */
    devBuyWei: baseUnitsSchema.optional(),
    devBuyMinOut: baseUnitsSchema.optional(),
    /** ETH (wei) sent to the compute treasury in the launch transaction as the mind's starting credits. */
    startingCreditsWei: baseUnitsSchema.optional(),
  }),
  config: configInputSchema,
  params: vaultParamsInputSchema,
  mindDraftId,
  prize: prizeRetired,
  programs: programsInputSchema.optional(),
});

/** A Clanker launch. The pair is always WETH, so there is no quote to choose. */
export const clankerLaunchBodySchema = z
  .strictObject({
    launchpad: z.literal('clanker'),
    token: launchTokenSchema(CLANKER_LIMITS),
    clanker: z.strictObject({
      devBuyWei: baseUnitsSchema.optional(),
      devBuyMinOut: baseUnitsSchema.optional(),
      /** ETH (wei) sent to the compute treasury in the launch transaction as the mind's starting credits. */
      startingCreditsWei: baseUnitsSchema.optional(),
    }),
    config: clankerLaunchConfigSchema,
    params: clankerParamsInputSchema,
    mindDraftId,
    prize: prizeRetired,
    programs: programsInputSchema.optional(),
  })
  .superRefine(checkTreasuryAddress);

/** The Clanker v5 pair and amounts block. */
const clankerV5Block = z.strictObject({
  /**
   * `ETH`, `USDC`, or a quote's symbol (`AAPLc`, `cbBTC`) or address. Only the shape is checked here: the server
   * resolves it against the quote registry and refuses hidden, blocked or unknown quotes (`QUOTE_NOT_ENABLED`).
   */
  quote: z.string().trim().min(1).max(64).default('ETH'),
  devBuyWei: baseUnitsSchema.optional(),
  devBuyMinOut: baseUnitsSchema.optional(),
  /** ETH (wei) sent to the compute treasury in the launch transaction as the mind's starting credits. */
  startingCreditsWei: baseUnitsSchema.optional(),
});

/** A Clanker v5 launch. The pair is ETH (default), USDC or any visible Clanker quote. */
export const clankerV5LaunchBodySchema = z
  .strictObject({
    launchpad: z.literal('clanker-v5'),
    token: launchTokenSchema(CLANKER_LIMITS),
    clankerV5: clankerV5Block,
    config: clankerV5LaunchConfigSchema,
    params: clankerV5ParamsInputSchema,
    mindDraftId,
    prize: prizeRetired,
    programs: programsInputSchema.optional(),
  })
  .superRefine(checkTreasuryAddress);

/**
 * `POST /launches` with an API key: a Clanker v5 launch for a named creator wallet, which signs and owns it. The split has
 * no defaults here (`keyLaunchConfigSchema`): the key split resolver gives the mind share to the creator, as key launches
 * have no mind. Not a member of `launchBodySchema`; the web body is unchanged.
 */
export const keyLaunchBodySchema = z.strictObject({
  launchpad: z.literal('clanker-v5').default('clanker-v5'),
  /** The wallet that signs the launch transaction and becomes the token's creator. Revvy never signs for it. */
  creator: addressInputSchema,
  token: launchTokenSchema(CLANKER_LIMITS),
  clankerV5: clankerV5Block.prefault({}),
  config: keyLaunchConfigSchema.optional(),
  params: clankerV5ParamsInputSchema.prefault({}),
  /** Refused with `MIND_NOT_AVAILABLE`: key launches have no mind. Accepted here so the refusal says why. */
  mindDraftId,
  prize: prizeRetired,
  programs: programsInputSchema.optional(),
});
export type KeyLaunchBody = z.output<typeof keyLaunchBodySchema>;

/** What `POST /launches` accepts. The launchpad decides which `config` and `params` are valid. */
export const launchBodySchema = z.union([
  createLaunchBodySchema,
  clankerLaunchBodySchema,
  clankerV5LaunchBodySchema,
]);

const launchResponseFields = {
  id: z.string(),
  status: z.literal('pending_tx'),
  launchId: hex32Schema,
  /** Exact canonical params string hashed into `paramsHash`. */
  paramsJson: z.string(),
  paramsHash: hex32Schema,
  predictedVault: addressSchema,
  predictedToken: addressSchema,
  tx: z.object({
    chainId: z.number().int(),
    /** The Revvy factory. */
    to: addressSchema,
    data: hexDataSchema,
    value: baseUnitsSchema,
    valueBreakdown: z.object({
      launchFeeWei: baseUnitsSchema,
      devBuyWei: baseUnitsSchema,
      startingCreditsWei: baseUnitsSchema,
    }),
    /** Gas limit to send with, set when the API simulated the launch (a dev buy on the any-quote factory): the
     * simulated gas plus 30%. Absent: the wallet estimates. */
    gas: baseUnitsSchema.optional(),
  }),
  /** EIP-712 `RevvyConfig` digest the vault will store (shown to the creator, matched by the indexer). */
  configHash: hex32Schema,
  statusUrl: z.string(),
};

export const createLaunchResponseSchema = z.object({
  ...launchResponseFields,
  o1: z.object({
    creatorSalt: hex32Schema,
    expectedConfigVersion: baseUnitsSchema,
    deadline: isoDateTimeSchema,
  }),
});

export const createClankerLaunchResponseSchema = z.object({
  ...launchResponseFields,
  clanker: z.object({
    deadline: isoDateTimeSchema,
  }),
});

export const createClankerV5LaunchResponseSchema = z.object({
  ...launchResponseFields,
  clankerV5: z.object({
    /** Mined so the token address ends in 0xcccc; part of the transaction the creator signs. */
    creatorSalt: hex32Schema,
    /** Clanker's `configVersion` the plan was made against: the launch reverts as stale if it moved. */
    expectedConfigVersion: baseUnitsSchema,
    deadline: isoDateTimeSchema,
  }),
});

/** Who receives what share of the creator side of the token's fees, creator first (`keyFeeSummary`). */
export const feeSummarySchema = z
  .object({
    lines: z.array(
      z.object({
        role: z.enum(FEE_SUMMARY_ROLES),
        /** `null` for a program pool not predicted yet. */
        to: addressSchema.nullable(),
        bps: z.number().int().min(1).max(10_000),
        text: z.string(),
      }),
    ),
    /** One plain sentence a partner app shows the creator before the wallet signs. */
    text: z.string(),
  })
  .meta({ id: 'FeeSummary' });

/**
 * A launch prepared with an API key: the web's Clanker v5 answer, plus who must sign it and its attribution suffix. Send
 * `tx` from `tx.from` (the creator) only. An EOA signer sends `dataWithSuffix`; a smart wallet sends `data` with
 * `dataSuffix` as the ERC-5792 `dataSuffix` capability. Never both.
 */
export const keyLaunchResponseSchema = createClankerV5LaunchResponseSchema.extend({
  tx: launchResponseFields.tx.extend({
    /** The creator wallet: the only sender the factory accepts for this launch. */
    from: addressSchema,
    /** One ERC-8021 Schema 0 suffix: Revvy's Builder Code, then the project's when it has one. */
    dataSuffix: hexDataSchema,
    /** `data` with `dataSuffix` appended, for a signer that sends raw calldata. */
    dataWithSuffix: hexDataSchema,
  }),
  feeSummary: feeSummarySchema,
});

export const launchResponseSchema = z.union([
  createLaunchResponseSchema,
  createClankerLaunchResponseSchema,
  createClankerV5LaunchResponseSchema,
]);

export const idParamsSchema = z.object({ id: z.string().min(1).max(64) });

export const launchSubmittedBodySchema = z.strictObject({ txHash: txHashSchema });
/** Browser clock marks (epoch ms) of one launch, sent once for the server log; any subset may be missing. */
const launchMarkMs = z.number().int().min(1_000_000_000_000).max(10_000_000_000_000);
export const LAUNCH_TIMING_MARKS = [
  'click',
  'prepared',
  'walletResolved',
  'hash',
  'receipt',
  'live',
] as const;
export const launchTimingBodySchema = z.strictObject({
  marks: z.strictObject({
    click: launchMarkMs.optional(),
    prepared: launchMarkMs.optional(),
    walletResolved: launchMarkMs.optional(),
    hash: launchMarkMs.optional(),
    receipt: launchMarkMs.optional(),
    live: launchMarkMs.optional(),
  }),
});
export type LaunchTimingBody = z.infer<typeof launchTimingBodySchema>;

export const launchSubmittedResponseSchema = z.object({ status: z.literal('confirming') });

export const cancelLaunchResponseSchema = z.object({
  status: z.literal('failed'),
  error: stateErrorSchema,
});

export const launchStatusResponseSchema = z.object({
  id: z.string(),
  status: launchStatusSchema,
  steps: z.array(
    z.object({
      step: z.literal('launched'),
      token: addressSchema,
      txHash: txHashSchema,
      at: isoDateTimeSchema,
    }),
  ),
  error: stateErrorSchema.nullable(),
});

/** How a Quantum vault's keys are derived: 0 = wallet signature + passphrase, 1 = passphrase only (smart and passkey wallets). */
export const quantumKeyModeSchema = z.union([z.literal(0), z.literal(1)]);

/** `POST /launches/quantum`: a Clanker v4 or v5 launch body and the key mode the browser picked for the vault's keys. */
export const quantumLaunchBodySchema = z.strictObject({
  keyMode: quantumKeyModeSchema,
  launch: z.union([clankerLaunchBodySchema, clankerV5LaunchBodySchema]),
});

const quantumValueBreakdownSchema = z.object({
  launchFeeWei: baseUnitsSchema,
  devBuyWei: baseUnitsSchema,
  startingCreditsWei: baseUnitsSchema,
});

/**
 * The prepared Quantum launch. Everything the browser signs over is fixed here: it builds its key set for `wots` at
 * epoch 0, then signs the keygen digest (root, `keyOwner`, `keyMode`, `attestation`) with leaf 0 and sends it to finalize.
 */
export const quantumPrepareResponseSchema = z.object({
  id: z.string(),
  status: z.literal('pending_tx'),
  launchpad: z.enum(['clanker', 'clanker-v5']),
  launchId: hex32Schema,
  paramsJson: z.string(),
  paramsHash: hex32Schema,
  /** EIP-712 config digest the Revvy vault will store (its creator is `quantum.wots`). */
  configHash: hex32Schema,
  /** The Revvy vault: `factory.predictVault(wots, launchId)`. */
  predictedVault: addressSchema,
  predictedToken: addressSchema,
  statusUrl: z.string(),
  quantum: z.object({
    chainId: z.number().int(),
    launcher: addressSchema,
    /** The WotsVault that becomes the token's creator: `launcher.predictWots(keyOwner, launchId)`. */
    wots: addressSchema,
    /** The connected wallet: the vault's manager and the owner of its first key set. */
    keyOwner: addressSchema,
    keyMode: quantumKeyModeSchema,
    epoch: z.literal(0),
    /** 0 = Clanker v4 factory, 1 = Clanker v5 factory. */
    kind: z.union([z.literal(0), z.literal(1)]),
    /** The strings sent to the factory, which the attestation digest covers. */
    token: z.object({ name: z.string(), symbol: z.string(), image: z.string() }),
    /** `attestationDigest(...)`: goes into the keygen digest the browser signs with leaf 0. */
    attestation: hex32Schema,
    /** Mined so the token address ends in 0xcccc (Clanker v5). */
    creatorSalt: hex32Schema.optional(),
    deadline: isoDateTimeSchema,
    /** ETH (wei) the launch transaction carries. */
    value: baseUnitsSchema,
    valueBreakdown: quantumValueBreakdownSchema,
  }),
});

/** `POST /launches/{id}/quantum/finalize`: the root and the leaf-0 keygen signature. Never a passphrase, seed or other leaf. */
export const quantumFinalizeBodySchema = z.strictObject({
  keyMode: quantumKeyModeSchema,
  root: hex32Schema,
  /** The 67 chain values of the leaf-0 signature. */
  keygenSig: z.array(hex32Schema).length(67),
  /** The 10 Merkle siblings from leaf 0 to the root. */
  keygenProof: z.array(hex32Schema).length(10),
});

export const quantumFinalizeResponseSchema = z.object({
  id: z.string(),
  wots: addressSchema,
  predictedVault: addressSchema,
  predictedToken: addressSchema,
  /** Tokens the simulated launch left in the WotsVault (0 without a dev buy). */
  devBuyTokens: baseUnitsSchema,
  tx: z.object({
    chainId: z.number().int(),
    /** The QuantumLauncher. */
    to: addressSchema,
    data: hexDataSchema,
    value: baseUnitsSchema,
    valueBreakdown: quantumValueBreakdownSchema,
    /** Gas limit to send with: the simulated gas plus 30%, as a wallet's own estimate is tight for a call this deep. Absent: the wallet estimates. */
    gas: baseUnitsSchema.optional(),
  }),
});
