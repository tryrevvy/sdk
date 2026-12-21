import type { Address } from 'viem';
import type { LaunchpadId } from '../launchpads/registry.js';
import deployments from './deployments.json' with { type: 'json' };

/**
 * Claim delays (seconds) a production program factory may carry: the first factory's 12 h, and 4 h for the second and the
 * generic (pair-asset) one.
 */
export const PROGRAM_FACTORY_CLAIM_DELAYS = [43_200, 14_400] as const;

/**
 * Claim delay (seconds) a flexible-factory pool gives every distribute branch of a program whose rule set does not carry
 * one (schema 1 and 2). Fixed here, not configured, because the pool address is derived from it: a launch predicts it and
 * the worker deploys it later, and both must agree. A factory whose bounds do not allow it gets the nearest bound.
 */
export const PROGRAM_V4_DEFAULT_CLAIM_DELAY = 14_400;

/**
 * The program factories of a deployment record: the first, the second, the generic pair-asset one, the flexible one and the
 * newest one (per-branch claim delays that may exceed the cadence, a list of vault registries that includes Clanker v4's).
 */
export const PROGRAM_FACTORY_KEYS = [
  'programPool',
  'programPoolV2',
  'programPoolV3',
  'programPoolV4',
  'programPoolV5',
] as const;
export type ProgramFactoryKey = (typeof PROGRAM_FACTORY_KEYS)[number];

/**
 * True for the pair-asset factories (generic and flexible): their pools pay the vault quote, not ETH. The one place that
 * decides this, so a new generic factory is added here and not at every call site.
 */
export function isGenericKind(kind: ProgramFactoryKey | null | undefined): boolean {
  return kind === 'programPoolV3' || isFlexibleKind(kind);
}

/**
 * True for the factories whose pools are `ProgramPoolV4` clones (a claim delay per branch, draw calls that name their
 * branch): the flexible factory and the newest one. The one place that decides this, so a call site never compares a kind
 * with `'programPoolV4'` alone.
 */
export function isFlexibleKind(kind: ProgramFactoryKey | null | undefined): boolean {
  return kind === 'programPoolV4' || kind === 'programPoolV5';
}

/**
 * Record key of the second flexible-factory instance, the one that takes vaults of the v3 vault factory. It is the same
 * contract code as `programPoolV4`, so everything that treats a flexible pool treats its pools as `programPoolV4`.
 */
export const PROGRAM_FACTORY_V4B_RECORD = 'programPoolV4b';

/**
 * Record key of the second instance of the newest factory: the same contract code as `programPoolV5`, with the adopt vault
 * factories (Clanker tokens connected to Revvy) added to its vault factory list. It is mapped to kind `programPoolV5`, so
 * everything that treats a newest-factory pool treats its pools alike. Once it is in the record, new launches and connects
 * use it; pools of the first instance keep their factory.
 */
export const PROGRAM_FACTORY_V5B_RECORD = 'programPoolV5b';

/**
 * Record key of the third instance of the newest factory: the same contract code, with the second-generation Clanker v5 adopt
 * vault factory (tokens with several fee slots) added to its vault factory list. Mapped to kind `programPoolV5` like the
 * second instance; once it is in the record, new launches and connects use it.
 */
export const PROGRAM_FACTORY_V5C_RECORD = 'programPoolV5c';

/** `deployments.json` as far as the program factories are concerned (a key exists once its factory is deployed). */
type ProgramFactoryRecord = {
  factory: string;
  implementation?: string;
  /** the newest factory only: the vault factories it accepts, for good */
  vaultRegistries?: readonly string[];
  minClaimDelay?: number;
  maxClaimDelay?: number;
  cadenceStep?: number;
};
type ChainDeployments = {
  [K in
    | ProgramFactoryKey
    | typeof PROGRAM_FACTORY_V4B_RECORD
    | typeof PROGRAM_FACTORY_V5B_RECORD
    | typeof PROGRAM_FACTORY_V5C_RECORD]?: ProgramFactoryRecord;
};
type DeploymentRecords = Record<string, ChainDeployments | undefined>;

/**
 * The program factories the deployment record knows on `chainId`, lowercase, in `PROGRAM_FACTORY_KEYS` order. A factory
 * outside this list is never trusted in production. `records` is the deployment file; only a test passes another.
 */
export function deployedProgramFactories(
  chainId: number,
  records: DeploymentRecords = deployments as DeploymentRecords,
): Address[] {
  const entry = records[String(chainId)];
  const keys: readonly (
    | ProgramFactoryKey
    | typeof PROGRAM_FACTORY_V4B_RECORD
    | typeof PROGRAM_FACTORY_V5B_RECORD
    | typeof PROGRAM_FACTORY_V5C_RECORD
  )[] = [
    ...PROGRAM_FACTORY_KEYS,
    PROGRAM_FACTORY_V4B_RECORD,
    PROGRAM_FACTORY_V5B_RECORD,
    PROGRAM_FACTORY_V5C_RECORD,
  ];
  return keys
    .map((k) => entry?.[k]?.factory)
    .filter((a): a is string => typeof a === 'string')
    .map((a) => a.toLowerCase() as Address);
}

/** What a verifier holds the newest factory against: its record, lowercase. */
export interface ProgramFactoryV5Record {
  factory: Address;
  implementation: Address;
  /** every vault factory the factory accepts: nothing else may be on chain, nothing missing */
  vaultRegistries: Address[];
  minClaimDelay: number;
  maxClaimDelay: number;
  cadenceStep: number;
}

function toV5Record(r: ProgramFactoryRecord | undefined): ProgramFactoryV5Record | null {
  if (!r?.factory || !r.implementation || !r.vaultRegistries?.length) return null;
  if (r.minClaimDelay === undefined || r.maxClaimDelay === undefined || r.cadenceStep === undefined)
    return null;
  return {
    factory: r.factory.toLowerCase() as Address,
    implementation: r.implementation.toLowerCase() as Address,
    vaultRegistries: r.vaultRegistries.map((a) => a.toLowerCase() as Address),
    minClaimDelay: r.minClaimDelay,
    maxClaimDelay: r.maxClaimDelay,
    cadenceStep: r.cadenceStep,
  };
}

/**
 * The newest program factory of the deployment record on `chainId`; `null` while it has not been deployed or the record is
 * missing a field the verifier needs. Until this returns a record, every launch behaves as it did before the factory.
 */
export function deployedProgramFactoryV5(
  chainId: number,
  records: DeploymentRecords = deployments as DeploymentRecords,
): ProgramFactoryV5Record | null {
  return toV5Record(records[String(chainId)]?.programPoolV5);
}

/**
 * The second instance of the newest factory (the one that also takes adopt vaults) of the deployment record on `chainId`;
 * `null` while it has not been deployed. Same record shape as the first instance.
 */
export function deployedProgramFactoryV5b(
  chainId: number,
  records: DeploymentRecords = deployments as DeploymentRecords,
): ProgramFactoryV5Record | null {
  return toV5Record(records[String(chainId)]?.[PROGRAM_FACTORY_V5B_RECORD]);
}

/**
 * The third instance of the newest factory (the one that also takes second-generation Clanker v5 adopt vaults) of the
 * deployment record on `chainId`; `null` while it has not been deployed. Same record shape as the first instance.
 */
export function deployedProgramFactoryV5c(
  chainId: number,
  records: DeploymentRecords = deployments as DeploymentRecords,
): ProgramFactoryV5Record | null {
  return toV5Record(records[String(chainId)]?.[PROGRAM_FACTORY_V5C_RECORD]);
}

/** Factories that are configured but not in the deployment record yet, per key (lowercase or checksummed). */
export type ProgramFactoryExtra = Partial<Record<ProgramFactoryKey, readonly string[]>>;

/**
 * Which program factory created a pool, from the factory address stored with the pool's launch row (lowercase or checksummed).
 * `null` is a row from before the column existed: the first factory. `extra` lists factories that are configured but not in
 * the deployment record yet, per key. An address that matches none returns `null` too: the pool's asset is unknown and the
 * caller must not read it as an ETH pool (a generic-factory pool would then be valued in the wrong unit).
 */
export function programFactoryKeyOf(
  chainId: number,
  factory: string | null,
  extra: ProgramFactoryExtra = {},
  records: DeploymentRecords = deployments as DeploymentRecords,
): ProgramFactoryKey | null {
  if (factory === null) return 'programPool';
  const f = factory.toLowerCase();
  const entry = records[String(chainId)];
  for (const k of PROGRAM_FACTORY_KEYS) {
    if (entry?.[k]?.factory?.toLowerCase() === f) return k;
    if (extra[k]?.some((a) => a.toLowerCase() === f)) return k;
  }
  // the second flexible instance is the same code as the first: its pools are flexible pools
  if (entry?.[PROGRAM_FACTORY_V4B_RECORD]?.factory?.toLowerCase() === f) return 'programPoolV4';
  // the second instance of the newest factory is the same code as the first: its pools are newest-factory pools
  if (entry?.[PROGRAM_FACTORY_V5B_RECORD]?.factory?.toLowerCase() === f) return 'programPoolV5';
  if (entry?.[PROGRAM_FACTORY_V5C_RECORD]?.factory?.toLowerCase() === f) return 'programPoolV5';
  return null;
}

/**
 * Launchpads whose programs of the newer kinds (Yap, the Security scan, a chosen period) run on the newest factory only: the
 * older factories take no Clanker v4 vault with them. Without that factory a launch there carries the library programs as
 * before and nothing else.
 */
export const FACTORY_V5_ONLY_LAUNCHPADS: readonly LaunchpadId[] = ['clanker'];

/**
 * The factory a NEW program launch on a launchpad goes through: Clanker v4 stays on the second factory, Clanker v5 uses
 * the generic factory (every pair, ETH included). `null` where the launchpad has no program factory. Pools that already
 * exist keep the factory that created them. `viaV5` is the newest factory's route, taken only when it is deployed and
 * switched on: both Clanker launchpads then use it.
 */
export const PROGRAM_LAUNCH_FACTORY: Readonly<Record<LaunchpadId, ProgramFactoryKey | null>> = {
  o1: null,
  clanker: 'programPoolV2',
  'clanker-v5': 'programPoolV3',
};

export function programLaunchFactoryKey(launchpad: LaunchpadId, viaV5 = false): ProgramFactoryKey | null {
  if (viaV5 && PROGRAM_LAUNCH_FACTORY[launchpad] !== null) return 'programPoolV5';
  return PROGRAM_LAUNCH_FACTORY[launchpad];
}
